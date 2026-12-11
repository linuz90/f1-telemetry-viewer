import type { DriverData } from "../types/telemetry";
import { buildStintComparisonRows } from "../analysis/resultsAnalysis";
import { formatFade, formatLapSpan, msToLapTime } from "../utils/format";
import { cn } from "../utils/cn";
import { CompoundSwatchLabel } from "./ui/CompoundSwatchLabel";
import { ScrollArea } from "./ui/ScrollArea";
import {
  tableCellClass,
  tableClassDense,
  tableHeadCellClass,
  tableHeadClass,
  tableRowClass,
} from "./ui/table";

interface StintComparisonTableProps {
  player: DriverData;
  allDrivers: DriverData[];
}

/**
 * Per-stint comparison: each of your stints against the quickest driver on
 * the same compound, pace and fade over the laps both ran (named in the last
 * column). The page's panel supplies the title.
 */
export function StintComparisonTable({
  player,
  allDrivers,
}: StintComparisonTableProps) {
  const rows = buildStintComparisonRows({ player, allDrivers });
  if (!rows.length) return null;

  return (
    <div>
      <ScrollArea axis="x">
        <table className={cn(tableClassDense, "min-w-[640px]")}>
          <thead className={tableHeadClass}>
            <tr>
              <th className={tableHeadCellClass({ layout: "flush" })}>Stint</th>
              <th className={tableHeadCellClass({ layout: "flush" })}>
                Compound
              </th>
              <th
                className={tableHeadCellClass({
                  layout: "flush",
                  align: "right",
                })}
              >
                Laps
              </th>
              <th
                className={tableHeadCellClass({
                  layout: "flush",
                  align: "right",
                })}
              >
                Pace
              </th>
              <th
                className={tableHeadCellClass({
                  layout: "flush",
                  align: "right",
                })}
              >
                Wear a lap
              </th>
              <th
                className={tableHeadCellClass({
                  layout: "flush",
                  align: "right",
                })}
              >
                Fade a lap
              </th>
              <th className={tableHeadCellClass({ layout: "flush" })}>
                Best on compound
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              return (
                <tr key={row.stintNumber} className={tableRowClass}>
                  <td
                    className={tableCellClass({
                      layout: "flush",
                      className: "font-medium text-tone-300",
                    })}
                  >
                    {row.stintNumber}
                  </td>
                  <td className={tableCellClass({ layout: "flush" })}>
                    <CompoundSwatchLabel compound={row.compound} />
                  </td>
                  <td
                    className={tableCellClass({
                      layout: "flush",
                      align: "right",
                      mono: true,
                      className: "text-tone-300",
                    })}
                  >
                    {row.stint["stint-length"]}
                  </td>
                  <td
                    className={tableCellClass({
                      layout: "flush",
                      align: "right",
                      mono: true,
                      className: "whitespace-nowrap",
                    })}
                  >
                    <span className="text-tone-300">
                      {row.playerPaceMs != null
                        ? msToLapTime(row.playerPaceMs)
                        : "–"}
                    </span>
                    {row.paceDeltaMs != null && (
                      <Delta value={row.paceDeltaMs / 1000} unit="s" />
                    )}
                  </td>
                  <td
                    className={tableCellClass({
                      layout: "flush",
                      align: "right",
                      mono: true,
                      className: "whitespace-nowrap",
                    })}
                  >
                    <span className="text-tone-300">
                      {row.playerWearRate > 0
                        ? `${row.playerWearRate.toFixed(1)}%`
                        : "–"}
                    </span>
                    {row.wearDelta !== 0 && (
                      <Delta value={row.wearDelta} unit="%" />
                    )}
                  </td>
                  <td
                    className={tableCellClass({
                      layout: "flush",
                      align: "right",
                      mono: true,
                      className: "whitespace-nowrap",
                    })}
                  >
                    <span className="text-tone-300">
                      {row.playerFadeSPerLap != null
                        ? `${formatFade(row.playerFadeSPerLap)} s`
                        : "–"}
                    </span>
                    {row.fadeDeltaS != null && (
                      <Delta value={row.fadeDeltaS} unit="s" digits={2} />
                    )}
                  </td>
                  <td
                    className={tableCellClass({
                      layout: "flush",
                      className: "text-2xs text-tone-500",
                    })}
                  >
                    {row.bestDriverName
                      ? `${row.bestDriverName} · ${formatLapSpan(row.comparedLaps)}`
                      : "–"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </ScrollArea>
    </div>
  );
}

function Delta({
  value,
  unit,
  digits = unit === "%" ? 1 : 3,
}: {
  value: number;
  unit: string;
  digits?: number;
}) {
  if (Math.abs(value) < 0.5 / 10 ** digits) return null;
  const positive = value > 0;
  return (
    <span
      className={cn("ml-1.5 text-2xs", positive ? "text-behind" : "text-ahead")}
    >
      {positive ? "+" : "−"}
      {Math.abs(value).toFixed(digits)}
      {unit}
    </span>
  );
}
