import { X } from "lucide-react";
import type { DriverRace, FieldStint } from "../analysis/fieldStrategy";
import type { LapChartBand } from "../analysis/lapChartModel";
import { getCompoundColor } from "../utils/colors";
import { msToLapTime } from "../utils/format";
import { cn } from "../utils/cn";
import { Tooltip } from "./Tooltip";

/** Share of the strip a stint needs before it carries its compound letter,
 *  and before it also carries its wear at the stop. */
const LETTER_MIN_SHARE = 0.07;
const WEAR_MIN_SHARE = 0.16;
const WEAR_MIN_SHARE_PHONE = 0.3;

const pct = (laps: number, total: number) => `${(laps / total) * 100}%`;

function stintTitle(stint: FieldStint): string {
  const laps = `laps ${stint.from}–${stint.to}`;
  const parts = [
    `${stint.compound ?? "Unknown tyre"}, ${laps}`,
    stint.endWear != null
      ? `${Math.round(stint.endWear)}% worst wheel ${stint.pitted ? "at the stop" : "at the end"}${
          stint.endWheels
            ? ` (FL ${Math.round(stint.endWheels.fl)}, FR ${Math.round(stint.endWheels.fr)}, RL ${Math.round(stint.endWheels.rl)}, RR ${Math.round(stint.endWheels.rr)})`
            : ""
        }`
      : null,
    stint.paceMs != null ? `pace ${msToLapTime(stint.paceMs)}` : null,
    stint.pitted ? `pitted on lap ${stint.to}` : null,
  ];
  return parts.filter(Boolean).join(" · ");
}

/** Lap ticks for the strip column's header: every 10 laps, or 5 in a short
 *  race, placed on the same scale as the strips below. */
export function StrategyAxis({ laps }: { laps: number }) {
  const step = laps > 24 ? 10 : 5;
  const ticks = [1];
  for (let lap = step; lap <= laps; lap += step) ticks.push(lap);
  return (
    <div className="relative h-4 w-full" aria-hidden>
      {ticks.map((lap) => (
        <span
          key={lap}
          className="absolute -translate-x-1/2 font-normal tabular-nums"
          style={{ left: pct(lap - 0.5, laps) }}
        >
          {lap === 1 ? "L1" : lap}
        </span>
      ))}
    </div>
  );
}

/**
 * One driver's race on the shared lap axis: a bar per stint in its
 * compound's colour with the worst wheel's wear when it ended, a ✕ where
 * something broke, and safety-car laps washed grey behind.
 */
export function StrategyStrip({
  race,
  laps,
  bands = [],
  endLabel,
}: {
  race: DriverRace;
  laps: number;
  bands?: readonly LapChartBand[];
  /** "DNF" after a bar that stops short. */
  endLabel?: string;
}) {
  const total = Math.max(laps, race.lastLap, 1);
  const hitLaps = [...new Set(race.hits.map((h) => h.lap))];
  const lastTo = race.stints.at(-1)?.to ?? 0;
  return (
    <div className="relative h-5 w-full min-w-36">
      {bands.map((band) => (
        <div
          key={`${band.label}-${band.from}`}
          title={band.label === "SC" ? "Safety car" : "Virtual safety car"}
          className="absolute inset-y-0 bg-tone-500/20"
          style={{
            left: pct(band.from - 1, total),
            width: pct(band.to - band.from + 1, total),
          }}
        />
      ))}
      {race.stints.map((stint) => {
        const share = stint.laps / total;
        const color = stint.compound
          ? getCompoundColor(stint.compound)
          : "var(--color-tone-600)";
        return (
          <Tooltip key={stint.from} text={stintTitle(stint)}>
            <div
              className={cn(
                "absolute inset-y-0.5 flex items-center justify-between overflow-hidden rounded-[3px] px-1 text-[10px] leading-none font-semibold text-zinc-950",
                !stint.compound && "text-tone-200",
              )}
              style={{
                left: `calc(${pct(stint.from - 1, total)} + 1px)`,
                width: `calc(${pct(stint.laps, total)} - 2px)`,
                backgroundColor: stint.compound
                  ? `color-mix(in oklab, ${color} 82%, transparent)`
                  : color,
              }}
            >
              <span>
                {share >= LETTER_MIN_SHARE && stint.compound
                  ? stint.compound[0]
                  : ""}
              </span>
              {share >= WEAR_MIN_SHARE && stint.endWear != null && (
                <span
                  className={cn(
                    "font-medium tabular-nums opacity-75",
                    // A phone's strip is too narrow for a short stint's label.
                    share < WEAR_MIN_SHARE_PHONE && "max-sm:hidden",
                  )}
                >
                  {Math.round(stint.endWear)}%
                </span>
              )}
            </div>
          </Tooltip>
        );
      })}
      {hitLaps.map((lap) => (
        <Tooltip
          key={lap}
          text={race.hits
            .filter((h) => h.lap === lap)
            .map(
              (h) =>
                `${h.part} ${Math.round(h.from)}% → ${Math.round(h.to)}% on lap ${lap}`,
            )
            .join(" · ")}
        >
          <span
            className="absolute -top-1.5 z-10 grid size-3 -translate-x-1/2 place-items-center rounded-full bg-tone-950 text-behind ring-1 ring-behind/60"
            style={{ left: pct(lap - 0.5, total) }}
          >
            <X className="size-2" strokeWidth={3.5} />
          </span>
        </Tooltip>
      ))}
      {endLabel && lastTo < total && (
        <span
          className="absolute top-1/2 -translate-y-1/2 pl-1 text-[10px] font-medium text-tone-500"
          style={{ left: pct(lastTo, total) }}
        >
          {endLabel}
        </span>
      )}
    </div>
  );
}
