import { buildQualifyingTableModel } from "../analysis/resultsAnalysis";
import type { DriverData, TelemetrySession } from "../types/telemetry";
import { usePlayerOnly } from "../hooks/usePlayerOnly";
import { msToLapTime, msToSectorTime } from "../utils/format";
import { getTeamColor, getTeamName } from "../utils/colors";
import { cn } from "../utils/cn";
import { isTimeTrialSessionType } from "../utils/sessionTypes";
import { FocusToggle } from "./ui/FocusToggle";
import { ScrollArea } from "./ui/ScrollArea";
import { SectionHeader } from "./ui/SectionHeader";
import {
  tableCellClass,
  tableClass,
  tableHeadCellClass,
  tableHeadClass,
  tableRowClass,
  tableRowFocusedClass,
} from "./ui/table";

interface QualifyingTableProps {
  session: TelemetrySession;
  focusedDriverIndex: number;
  /** Row click: open that driver's drawer. */
  onDriverSelect?: (driver: DriverData) => void;
  selectedDriverIndex?: number;
}

/**
 * Qualifying results table: all drivers ranked by best valid lap.
 */
export function QualifyingTable({
  session,
  focusedDriverIndex,
  onDriverSelect,
  selectedDriverIndex,
}: QualifyingTableProps) {
  const [focusedOnly, toggleFocusedOnly] = usePlayerOnly();
  const model = buildQualifyingTableModel({
    session,
    focusedOnly,
    focusedDriverIndex,
  });

  return (
    <div>
      <SectionHeader
        size="sm"
        title={formatQualifyingTableTitle(session)}
        hint={
          onDriverSelect ? "Click a driver to see their session" : undefined
        }
        action={
          <FocusToggle value={focusedOnly} onChange={toggleFocusedOnly} />
        }
      />
      <ScrollArea axis="x">
        <table className={tableClass}>
          <thead className={tableHeadClass}>
            <tr>
              <th className={tableHeadCellClass()}>Pos</th>
              <th className={tableHeadCellClass()}>Driver</th>
              <th className={tableHeadCellClass()}>Team</th>
              <th className={tableHeadCellClass({ align: "right" })}>
                Best lap
              </th>
              <th className={tableHeadCellClass({ align: "right" })}>S1</th>
              <th className={tableHeadCellClass({ align: "right" })}>S2</th>
              <th className={tableHeadCellClass({ align: "right" })}>S3</th>
              <th className={tableHeadCellClass({ align: "right" })}>Gap</th>
            </tr>
          </thead>
          <tbody>
            {model.rows.map((row) => {
              const isFocused = row.driver.index === focusedDriverIndex;
              const name = row.driver["driver-name"];
              const clickable = !!onDriverSelect && !isFocused;
              const [rowS1, rowS2, rowS3] = row.sectorTimes;
              const gap =
                row.position === 1
                  ? "–"
                  : row.bestTime === Infinity
                    ? row.allInvalid
                      ? "ALL INVALID"
                      : "NO TIME"
                    : `+${((row.bestTime - model.p1Time) / 1000).toFixed(3)}`;

              return (
                <tr
                  key={row.driver.index}
                  onClick={
                    clickable ? () => onDriverSelect?.(row.driver) : undefined
                  }
                  className={cn(
                    tableRowClass,
                    isFocused && tableRowFocusedClass,
                    clickable && "cursor-pointer hover:bg-tone-800/50",
                    selectedDriverIndex === row.driver.index &&
                      "bg-tone-800/60",
                  )}
                >
                  <td className={tableCellClass()}>{row.position}</td>
                  <td className={tableCellClass()}>
                    <span
                      className="inline-block w-1 h-3 rounded-sm mr-1.5 align-middle"
                      style={{ backgroundColor: getTeamColor(row.driver.team) }}
                    />
                    {clickable ? (
                      <button
                        type="button"
                        className="text-left focus:outline-none focus-visible:underline"
                        onClick={(event) => {
                          event.stopPropagation();
                          onDriverSelect?.(row.driver);
                        }}
                      >
                        {row.driver["is-player"] ? "You" : name}
                      </button>
                    ) : row.driver["is-player"] ? (
                      "You"
                    ) : (
                      name
                    )}
                  </td>
                  <td
                    className={tableCellClass({ className: "text-tone-400" })}
                  >
                    {getTeamName(row.driver.team)}
                  </td>
                  <td
                    className={cn(
                      tableCellClass({ align: "right", mono: true }),
                      model.bestLapTime !== null &&
                        row.bestTime === model.bestLapTime &&
                        "text-best font-bold",
                    )}
                  >
                    {row.bestTime !== Infinity
                      ? msToLapTime(row.bestTime)
                      : "–"}
                  </td>
                  <td
                    className={cn(
                      tableCellClass({ align: "right", mono: true }),
                      row.bestLap &&
                        model.bestS1 !== null &&
                        rowS1 === model.bestS1
                        ? "text-best font-bold"
                        : "text-tone-400",
                    )}
                  >
                    {row.bestLap ? msToSectorTime(rowS1) : "–"}
                  </td>
                  <td
                    className={cn(
                      tableCellClass({ align: "right", mono: true }),
                      row.bestLap &&
                        model.bestS2 !== null &&
                        rowS2 === model.bestS2
                        ? "text-best font-bold"
                        : "text-tone-400",
                    )}
                  >
                    {row.bestLap ? msToSectorTime(rowS2) : "–"}
                  </td>
                  <td
                    className={cn(
                      tableCellClass({ align: "right", mono: true }),
                      row.bestLap &&
                        model.bestS3 !== null &&
                        rowS3 === model.bestS3
                        ? "text-best font-bold"
                        : "text-tone-400",
                    )}
                  >
                    {row.bestLap ? msToSectorTime(rowS3) : "–"}
                  </td>
                  <td
                    className={cn(
                      tableCellClass({ align: "right", mono: true }),
                      row.allInvalid && "text-behind",
                    )}
                  >
                    {gap}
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

function formatQualifyingTableTitle(session: TelemetrySession): string {
  const type = session["session-info"]["session-type"];
  if (isTimeTrialSessionType(type)) return "Time Trial Laps";
  if (/shootout/i.test(type)) return "Shootout Results";
  return "Results";
}
