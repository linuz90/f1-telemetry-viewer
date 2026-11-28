import { BatteryMedium } from "lucide-react";
import { useId, useState } from "react";
import type {
  EnergyLedger as Ledger,
  EnergyLedgerRow,
} from "../../analysis/lapEnergy";
import { LAP_LEDGER_OPEN_STORAGE_KEY } from "../../constants/storage";
import type { LabFlags } from "../../lab/flags";
import { cn } from "../../utils/cn";
import { pluralize } from "../../utils/format";
import { readStoredBoolean, writeStoredBoolean } from "../../utils/storage";
import { DisclosureToggle } from "../ui/DisclosureToggle";
import { ersModeLabel } from "./ers";
import type { SlotLap } from "./types";

const mj = (value: number) => value.toFixed(2);

function signedMj(value: number): string {
  // Under half a hundredth prints as 0.00: neither lap deployed more.
  if (Math.abs(value) < 0.005) return "±0.00";
  return `${value > 0 ? "+" : "−"}${Math.abs(value).toFixed(2)}`;
}

function signedS(value: number): string {
  return `${value > 0 ? "+" : value < 0 ? "−" : "±"}${Math.abs(value).toFixed(3)}`;
}

/** Metres in the strongest mode the lap used on the stretch: "Boost 434 m". */
function modeMetres(
  row: EnergyLedgerRow,
  lap: 0 | 1,
  is2026: boolean,
  recorded: boolean,
) {
  if (!recorded) return "mode not recorded";
  const { modeM } = row.laps[lap];
  for (const mode of [3, 2, 1] as const) {
    if (modeM[mode] >= 1)
      return `${ersModeLabel(mode, is2026)} ${Math.round(modeM[mode])} m`;
  }
  return "none";
}

/**
 * Where each lap spent its battery: the lap's totals, then one row per
 * stretch with the energy both laps deployed there and the time the stretch
 * moved. Picking a row zooms the traces to it, like a tip.
 */
export function EnergyLedger({
  ledger,
  slots,
  variant,
  rowsShown,
  is2026,
  selectedUnitIndex,
  onSelectRow,
  onHoverRow,
}: {
  ledger: Ledger;
  slots: readonly SlotLap[];
  variant: Exclude<LabFlags["energyLedger"], "off">;
  rowsShown: LabFlags["ledgerRows"];
  is2026: boolean;
  selectedUnitIndex: number | null;
  onSelectRow: (row: EnergyLedgerRow | null) => void;
  /** Hovering a row lights up its stretch on the map. */
  onHoverRow: (row: EnergyLedgerRow | null) => void;
}) {
  const [open, setOpen] = useState(() =>
    readStoredBoolean(LAP_LEDGER_OPEN_STORAGE_KEY),
  );
  const listId = useId();
  const rows =
    rowsShown === "all" ? ledger.rows : ledger.rows.filter((r) => r.differs);
  const largest = Math.max(
    ...ledger.rows.flatMap((row) => row.laps.map((lap) => lap.deployedMj)),
    0.01,
  );
  const [a, b] = slots;

  return (
    <div className="min-w-0 border-t border-tone-800/80 pt-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <span className="flex items-center gap-1.5 text-sm font-medium text-tone-200">
          <BatteryMedium className="size-4 text-tone-500" />
          Battery
        </span>
        <DisclosureToggle
          open={open}
          onOpenChange={(next) => {
            setOpen(next);
            writeStoredBoolean(LAP_LEDGER_OPEN_STORAGE_KEY, next);
          }}
          controls={listId}
          className="bg-tone-800/60 px-2.5 py-1 text-xs font-medium text-tone-300 hover:bg-tone-800 hover:text-tone-100"
        >
          {open
            ? "Hide stretches"
            : rowsShown === "all"
              ? `Show ${pluralize(rows.length, "stretch", "stretches")}`
              : rows.length === 0
                ? "No stretch differs"
                : `Show ${pluralize(rows.length, "difference")}`}
        </DisclosureToggle>
      </div>

      {/* Fixed layout: the name column takes what the four numbers leave. */}
      <table className="mt-2 w-full max-w-md table-fixed font-mono text-xs tabular-nums">
        <colgroup>
          <col />
          <col className="w-12" />
          <col className="w-[4.5rem]" />
          <col className="w-[4.5rem]" />
          <col className="w-16" />
        </colgroup>
        <thead>
          <tr className="text-right text-2xs text-tone-600">
            <th className="text-left font-normal" />
            {["Start", "Deployed", "Recovered", "End"].map((label) => (
              <th key={label} className="font-normal whitespace-nowrap">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {[a, b].map((slot, index) => {
            const totals = ledger.totals[index];
            return (
              <tr key={slot.key} className="text-right text-tone-200">
                <td className="truncate py-0.5 text-left font-sans text-tone-300">
                  <span
                    className="mr-1.5 inline-block size-2 rounded-full align-middle"
                    style={{ backgroundColor: slot.color }}
                  />
                  <span className="text-tone-500">{slot.slot}</span>{" "}
                  {slot.label}
                </td>
                <td>{mj(totals.startMj)}</td>
                <td>{mj(totals.deployedMj)}</td>
                <td>{mj(totals.recoveredMj)}</td>
                <td>
                  {mj(totals.endMj)}
                  <span className="ml-1 font-sans text-tone-600">MJ</span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {open && rows.length > 0 && (
        <ol id={listId} className="mt-2">
          {rows.map((row) => {
            const selected = row.unitIndex === selectedUnitIndex;
            return (
              <li key={row.unitIndex}>
                <button
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onSelectRow(selected ? null : row)}
                  onPointerEnter={() => onHoverRow(row)}
                  onPointerLeave={() => onHoverRow(null)}
                  onFocus={() => onHoverRow(row)}
                  onBlur={() => onHoverRow(null)}
                  className={cn(
                    "grid w-full grid-cols-[2.75rem_minmax(0,1fr)_auto] items-center gap-x-3 rounded-xl px-2.5 py-1.5 text-left transition-colors",
                    selected
                      ? "bg-tone-800/70 ring-1 ring-tone-0/[0.06] ring-inset"
                      : "hover:bg-tone-800/40",
                  )}
                >
                  <span
                    aria-hidden
                    className="flex h-5 min-w-5 items-center justify-center justify-self-start rounded-full px-1.5 font-mono text-2xs font-semibold whitespace-nowrap text-tone-400 ring-1 ring-tone-700 ring-inset"
                  >
                    {row.marker || "·"}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-tone-100">
                      {row.title}
                    </span>
                    {variant === "bars" ? (
                      <span className="mt-1 block space-y-0.5">
                        {[a, b].map((slot, index) => {
                          const lap = row.laps[index];
                          return (
                            <span
                              key={slot.key}
                              className="flex items-center gap-2"
                              title={`${slot.label}: ${modeMetres(row, index as 0 | 1, is2026, ledger.modeRecorded[index])}`}
                            >
                              <span className="h-1.5 min-w-0 flex-1 rounded-full bg-tone-800/80">
                                <span
                                  className="block h-full rounded-full"
                                  style={{
                                    width: `${(lap.deployedMj / largest) * 100}%`,
                                    backgroundColor: slot.color,
                                  }}
                                />
                              </span>
                              <span className="w-9 shrink-0 text-right font-mono text-2xs tabular-nums text-tone-400">
                                {mj(lap.deployedMj)}
                              </span>
                            </span>
                          );
                        })}
                      </span>
                    ) : (
                      <span className="mt-0.5 block font-mono text-2xs tabular-nums text-tone-500">
                        {[a, b].map((slot, index) => (
                          <span key={slot.key} className="mr-3 inline-block">
                            <span style={{ color: slot.color }}>
                              {slot.slot}
                            </span>{" "}
                            {mj(row.laps[index].deployedMj)} MJ ·{" "}
                            {modeMetres(
                              row,
                              index as 0 | 1,
                              is2026,
                              ledger.modeRecorded[index],
                            )}
                          </span>
                        ))}
                      </span>
                    )}
                  </span>
                  <span className="flex flex-col items-end font-mono tabular-nums">
                    <span
                      className={cn(
                        "text-sm font-semibold",
                        row.differs ? "text-tone-100" : "text-tone-500",
                      )}
                      title={`${a.label} deployed ${mj(Math.abs(row.extraMj))} MJ ${row.extraMj > 0 ? "more" : "less"} here`}
                    >
                      {signedMj(row.extraMj)}
                      <span className="ml-1 font-sans text-2xs font-normal text-tone-600">
                        MJ
                      </span>
                    </span>
                    <span
                      className={cn(
                        "text-2xs",
                        row.timeS > 0.0005
                          ? "text-behind"
                          : row.timeS < -0.0005
                            ? "text-ahead"
                            : "text-tone-500",
                      )}
                      title="Time this stretch moved"
                    >
                      {signedS(row.timeS)} s
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
      {open && rows.length === 0 && (
        <p id={listId} className="mt-2 text-xs text-tone-500">
          Both laps deployed within 0.05 MJ of each other on every stretch.
        </p>
      )}
    </div>
  );
}
