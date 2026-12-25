import { BatteryMedium } from "lucide-react";
import { useId, useState } from "react";
import {
  ersModeLabel,
  LEDGER_DIFF_MJ,
  shownErsMode,
  type EnergyLedger as Ledger,
  type EnergyLedgerRow,
} from "../../analysis/lapEnergy";
import { overtakeAlwaysOn } from "../../analysis/overtakeMode";
import { LAP_LEDGER_OPEN_STORAGE_KEY } from "../../constants/storage";
import { cn } from "../../utils/cn";
import { pluralize } from "../../utils/format";
import { readStoredBoolean, writeStoredBoolean } from "../../utils/storage";
import { DisclosureToggle } from "../ui/DisclosureToggle";
import type { SlotLap } from "./types";

const mj = (value: number) => `${value.toFixed(2)} MJ`;

/**
 * Energy as a share of the battery, as the tips and the game's gauge read
 * it. A lap can deploy more than 100%: it harvests along the way.
 */
function percent(valueMj: number, batteryMj: number): string {
  return `${Math.round((Math.abs(valueMj) / batteryMj) * 100)}%`;
}

function signedPercent(valueMj: number, batteryMj: number): string {
  const share = Math.round((valueMj / batteryMj) * 100);
  // Under half a percent: neither lap deployed more.
  if (share === 0) return "±0%";
  return `${share > 0 ? "+" : "−"}${Math.abs(share)}%`;
}

function signedS(value: number): string {
  return `${value > 0 ? "+" : value < 0 ? "−" : "±"}${Math.abs(value).toFixed(3)}`;
}

/** Metres in the strongest mode the lap used on the stretch: "Boost 434 m". */
function modeMetres(
  row: EnergyLedgerRow,
  lap: 0 | 1,
  is2026: boolean,
  /** Overtake Mode was unlocked all lap, which renames Boost. */
  overtake: boolean,
  recorded: boolean,
) {
  if (!recorded) return "mode not recorded";
  const { modeM } = row.laps[lap];
  for (const mode of [3, 2, 1] as const) {
    if (modeM[mode] >= 1)
      return `${ersModeLabel(shownErsMode(mode, overtake), is2026)} ${Math.round(modeM[mode])} m`;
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
  is2026,
  batteryMj,
  selectedUnitIndex,
  onSelectRow,
  onHoverRow,
}: {
  ledger: Ledger;
  slots: readonly SlotLap[];
  is2026: boolean;
  /** Lap A's battery size, MJ, which every amount is shown as a share of. */
  batteryMj: number;
  selectedUnitIndex: number | null;
  onSelectRow: (row: EnergyLedgerRow | null) => void;
  /** Hovering a row lights up its stretch on the map. */
  onHoverRow: (row: EnergyLedgerRow | null) => void;
}) {
  const [open, setOpen] = useState(() =>
    readStoredBoolean(LAP_LEDGER_OPEN_STORAGE_KEY),
  );
  const listId = useId();
  const rows = ledger.rows.filter((row) => row.differs);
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
                {(
                  [
                    totals.startMj,
                    totals.deployedMj,
                    totals.recoveredMj,
                    totals.endMj,
                  ] as const
                ).map((value, cell) => (
                  <td key={cell} title={mj(value)}>
                    {percent(value, batteryMj)}
                  </td>
                ))}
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
                    <span className="mt-1 block space-y-0.5">
                      {[a, b].map((slot, index) => {
                        const lap = row.laps[index];
                        return (
                          <span
                            key={slot.key}
                            className="flex items-center gap-2"
                            title={`${slot.label}: ${modeMetres(row, index as 0 | 1, is2026, is2026 && overtakeAlwaysOn(slot.candidate.recording.type), ledger.modeRecorded[index])}`}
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
                            <span
                              className="w-9 shrink-0 text-right font-mono text-2xs tabular-nums text-tone-400"
                              title={mj(lap.deployedMj)}
                            >
                              {percent(lap.deployedMj, batteryMj)}
                            </span>
                          </span>
                        );
                      })}
                    </span>
                  </span>
                  <span className="flex flex-col items-end font-mono tabular-nums">
                    <span
                      className="text-sm font-semibold text-tone-100"
                      title={`${a.label} deployed ${mj(Math.abs(row.extraMj))} ${row.extraMj > 0 ? "more" : "less"} here`}
                    >
                      {signedPercent(row.extraMj, batteryMj)}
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
          On every stretch, both laps deployed within{" "}
          {percent(LEDGER_DIFF_MJ, batteryMj)} of the battery of each other.
        </p>
      )}
    </div>
  );
}
