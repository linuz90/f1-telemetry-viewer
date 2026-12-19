import { useState, useMemo, type KeyboardEvent, type ReactNode } from "react";
import {
  buildFallbackRaceRows,
  buildPenaltiesByDriver,
  buildRaceDriverStats,
  buildRaceResultHighlights,
  formatFallbackRaceGap,
  formatRaceGap,
  listRacePaceCompounds,
  resolveRaceResultDriverIndex,
  sortRaceStintHistoryRows,
  type RaceResultSortKey,
  type SortDirection,
  type RaceDriverStats,
} from "../analysis/resultsAnalysis";
import {
  buildDriverRace,
  wearPerLapOn,
  type DriverRace,
} from "../analysis/fieldStrategy";
import type { LapChartBand } from "../analysis/lapChartModel";
import type { SessionSpeedAnalysis } from "../analysis/speedAnalysis";
import type {
  DriverData,
  RaceControlEvent,
  TelemetrySession,
  TyreStint,
} from "../types/telemetry";
import { getCompoundColor, getTeamColor, getTeamName } from "../utils/colors";
import { msToLapTime } from "../utils/format";
import {
  ERS_HARVEST_UTILIZATION_TOOLTIP,
  RACE_PACE_TOOLTIP,
} from "../utils/stats/insightTypes";
import { cn } from "../utils/cn";
import { AlertTriangle, ChevronUp, ChevronDown } from "lucide-react";
import { Tooltip } from "./Tooltip";
import { Badge } from "./ui/Badge";
import { ScrollArea } from "./ui/ScrollArea";
import { SectionHeader } from "./ui/SectionHeader";
import { SegmentedControl } from "./ui/SegmentedControl";
import {
  tableCellClass,
  tableClassDense,
  tableHeadCellClass,
  tableHeadClass,
  tableRowClass,
  tableRowFocusedClass,
} from "./ui/table";
import { formatPenaltySummary } from "../utils/raceControl";
import { StrategyAxis, StrategyStrip } from "./StrategyStrip";

interface RaceResultsTableProps {
  session: TelemetrySession;
  speedAnalysis?: SessionSpeedAnalysis;
  /** The driver the page is about: their row is highlighted. */
  focusedDriverIndex: number;
  raceControlEvents?: RaceControlEvent[];
  /** Safety-car laps, washed behind every strategy strip. */
  bands?: readonly LapChartBand[];
  /** Row click: open that driver's drawer. */
  onDriverSelect?: (driver: DriverData) => void;
  selectedDriverIndex?: number;
}

type ResultsView = "strategy" | "pace" | "speed";

const VIEW_OPTIONS = [
  { value: "strategy" as const, label: "Strategy" },
  { value: "pace" as const, label: "Pace" },
  { value: "speed" as const, label: "Speed & ERS", mobileLabel: "Speed" },
];

/** Wear a lap sorts here rather than in `sortRaceStintHistoryRows()`: it
 *  reads each driver's stints, which only this table builds. */
type SortKey = RaceResultSortKey | "wear";

const HIGH_VALUE_FIRST_SORT_KEYS = new Set<SortKey>([
  "sessionPeak",
  "speedTrap",
  "ers",
  "ersHarv",
  "ersHarvestPct",
]);

const ALL_COMPOUNDS = "all";

/** One classification row, from the exporter's v2 results or, for older
 *  saves, from each driver's final classification. */
interface ResultRow {
  key: string;
  position: number;
  name: string;
  team: string;
  grid: number;
  gap: string;
  status: string;
  driver?: DriverData;
  /** The exporter's own stints for this row, for saves whose drivers lack them. */
  v2Stints?: TyreStint[];
}

function SortIcon({
  column,
  sortKey,
  sortDir,
  side = "right",
}: {
  column: SortKey;
  sortKey: SortKey;
  sortDir: SortDirection;
  side?: "left" | "right";
}) {
  const margin = side === "left" ? "mr-1" : "ml-1";
  if (column !== sortKey)
    return (
      <ChevronDown
        className={cn(
          "inline w-3 h-3",
          margin,
          "opacity-0 group-hover:opacity-30",
        )}
      />
    );
  return sortDir === "asc" ? (
    <ChevronDown className={cn("inline w-3 h-3", margin, "text-active")} />
  ) : (
    <ChevronUp className={cn("inline w-3 h-3", margin, "text-active")} />
  );
}

function racePaceEvidenceLabel(
  stats: RaceDriverStats | undefined,
  compound: string | null,
): string {
  const sampleCount = stats?.racePaceLapCount ?? 0;
  const laps = `${sampleCount} ${sampleCount === 1 ? "lap" : "laps"}`;

  if (!stats || stats.racePace <= 0) {
    if (sampleCount > 0) return `${laps} · need 3`;
    return compound ? `no ${compound} laps` : "0 clean laps";
  }
  if (!stats.racePaceRankEligible) {
    return `${laps} · need ${stats.racePaceRankingSampleThreshold}`;
  }
  return `${laps} · ${stats.racePaceConfidence}`;
}

/** Compound dot after a header, matching the selector's swatch, so a
 *  compound-scoped column says so without widening the header. */
function CompoundScope({ compound }: { compound: string | null }) {
  if (!compound) return null;
  return (
    <>
      <span
        aria-hidden
        title={`On ${compound} laps only`}
        className="ml-1 inline-block size-2 rounded-full align-middle"
        style={{ backgroundColor: getCompoundColor(compound) }}
      />
      <span className="sr-only"> on {compound}</span>
    </>
  );
}

function SessionPeakValue({
  kmh,
  limited,
}: {
  kmh: number | null;
  limited: boolean;
}) {
  return (
    <span className="inline-flex items-center justify-end gap-1.5">
      {kmh != null ? Math.round(kmh) : "–"}
      {limited && (
        <Badge size="xs" shape="square" tone="zinc">
          Limited
        </Badge>
      )}
    </span>
  );
}

function shortStatus(status: string): string | undefined {
  if (/DISQUALIFIED|DSQ/i.test(status)) return "DSQ";
  if (/RETIRED|DID_NOT_FINISH|DNF/i.test(status)) return "DNF";
  return undefined;
}

/**
 * The race's classification. Strategy (the default) draws every driver's
 * stints on one lap axis, so pit laps read straight down the column; Pace
 * and Speed & ERS swap the right-hand columns.
 */
export function RaceResultsTable({
  session,
  speedAnalysis,
  focusedDriverIndex,
  raceControlEvents = [],
  bands = [],
  onDriverSelect,
  selectedDriverIndex,
}: RaceResultsTableProps) {
  const [view, setView] = useState<ResultsView>("strategy");
  const [sortKey, setSortKey] = useState<SortKey>("pos");
  const tableSortKey: RaceResultSortKey = sortKey === "wear" ? "pos" : sortKey;
  const [sortDir, setSortDir] = useState<SortDirection>("asc");
  const [compoundChoice, setCompoundChoice] = useState<string>(ALL_COMPOUNDS);
  const stintHistory = session["tyre-stint-history-v2"];
  const drivers = session["classification-data"];

  // Mixed strategies make whole-race pace compare different tyres; picking a
  // compound recomputes Best Lap and Race Pace on that compound's laps only.
  // One compound in the whole race means there is nothing to filter.
  const raceCompounds = useMemo(
    () => listRacePaceCompounds(session),
    [session],
  );
  const compound = raceCompounds.includes(compoundChoice)
    ? compoundChoice
    : null;
  const compoundOptions = [
    { value: ALL_COMPOUNDS, label: "All" },
    ...raceCompounds.map((value) => ({
      value,
      label: value,
      mobileLabel: value.slice(0, 1),
      swatch: getCompoundColor(value),
    })),
  ];

  const driverStats = useMemo(
    () => buildRaceDriverStats(session, speedAnalysis, compound),
    [session, speedAnalysis, compound],
  );
  const races = useMemo(
    () =>
      new Map<number, DriverRace>(
        drivers.map((d) => [d.index, buildDriverRace(session, d)]),
      ),
    [session, drivers],
  );
  const penaltiesByDriver = useMemo(
    () => buildPenaltiesByDriver(raceControlEvents),
    [raceControlEvents],
  );

  const rows = useMemo<ResultRow[]>(() => {
    if (stintHistory?.length) {
      return sortRaceStintHistoryRows({
        entries: stintHistory,
        sortKey: tableSortKey,
        sortDir,
        drivers,
        driverStats,
      }).map((entry) => {
        const index = resolveRaceResultDriverIndex(entry, drivers);
        return {
          key: `${entry.name}-${entry.team}`,
          position: entry.position,
          name: entry.name,
          team: entry.team,
          grid: entry["grid-position"],
          gap: formatRaceGap(entry),
          status: entry["result-status"] ?? "",
          driver: drivers.find((d) => d.index === index),
          v2Stints: entry["tyre-stint-history"],
        };
      });
    }
    const leader = drivers.find(
      (d) => d["final-classification"]?.position === 1,
    );
    return buildFallbackRaceRows({
      drivers,
      sortKey: tableSortKey,
      sortDir,
      driverStats,
    }).map((d) => ({
      key: String(d.index),
      position: d["final-classification"]!.position,
      name: d["driver-name"],
      team: d.team,
      grid: d["final-classification"]!["grid-position"],
      gap: formatFallbackRaceGap(d, leader),
      status: d["final-classification"]!["result-status"] ?? "",
      driver: d,
    }));
  }, [stintHistory, tableSortKey, sortDir, drivers, driverStats]);

  // Lowest wear first; drivers without a figure stay last either way.
  const wearOf = (row: ResultRow) => {
    const race = row.driver ? races.get(row.driver.index) : undefined;
    return race ? wearPerLapOn(race, compound) : null;
  };
  const shownRows =
    sortKey === "wear"
      ? [...rows].sort((a, b) => {
          const wa = wearOf(a);
          const wb = wearOf(b);
          if (wa == null || wb == null)
            return wa == null && wb == null ? 0 : wa == null ? 1 : -1;
          return sortDir === "asc" ? wa - wb : wb - wa;
        })
      : rows;

  const laps = Math.max(
    session["session-info"]["total-laps"] ?? 0,
    ...[...races.values()].map((r) => r.lastLap),
    1,
  );

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      if (sortDir === "asc") {
        setSortDir("desc");
      } else {
        // Third click: reset to default (position)
        setSortKey("pos");
        setSortDir("asc");
      }
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  }

  function changeView(next: ResultsView) {
    setView(next);
    // A sort on a column the new view hides would order rows by nothing visible.
    if (sortKey !== "pos" && sortKey !== "gap") {
      setSortKey("pos");
      setSortDir("asc");
    }
  }

  function sortableHeaderProps(key: SortKey) {
    const highValueFirst = HIGH_VALUE_FIRST_SORT_KEYS.has(key);
    const visuallyAscending = highValueFirst
      ? sortDir === "desc"
      : sortDir === "asc";
    const ariaSort: "none" | "ascending" | "descending" =
      sortKey === key
        ? visuallyAscending
          ? "ascending"
          : "descending"
        : "none";
    return {
      tabIndex: 0,
      "aria-sort": ariaSort,
      onClick: () => toggleSort(key),
      onKeyDown: (event: KeyboardEvent<HTMLTableCellElement>) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        toggleSort(key);
      },
    };
  }

  const thClass = (align: "left" | "right" = "left") =>
    tableHeadCellClass({ align, sortable: true });
  const highlights = buildRaceResultHighlights(driverStats);
  const sortable = !!stintHistory?.length;
  // On a phone the strategy view keeps Pos, Driver and the strips on screen;
  // grid and gap are one switch away in Pace.
  const phoneHidden = view === "strategy" ? "max-sm:hidden" : undefined;

  const sortHeader = (
    key: SortKey,
    label: ReactNode,
    tooltip?: string,
    className?: string,
  ) => {
    const content = (
      <span>
        <SortIcon
          column={key}
          sortKey={sortKey}
          sortDir={sortDir}
          side="left"
        />
        {label}
      </span>
    );
    return (
      <th
        className={cn(thClass("right"), className)}
        {...sortableHeaderProps(key)}
      >
        {tooltip ? <Tooltip text={tooltip}>{content}</Tooltip> : content}
      </th>
    );
  };

  return (
    <div>
      <SectionHeader
        size="sm"
        hint={onDriverSelect ? "Click a driver to see their race" : undefined}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {view === "pace" && raceCompounds.length > 1 && (
              <SegmentedControl
                ariaLabel="Pace compound"
                options={compoundOptions}
                value={compound ?? ALL_COMPOUNDS}
                onChange={setCompoundChoice}
                size="sm"
              />
            )}
            <SegmentedControl
              ariaLabel="Columns"
              options={VIEW_OPTIONS}
              value={view}
              onChange={changeView}
              size="sm"
            />
          </div>
        }
      />
      <ScrollArea axis="x">
        <table className={tableClassDense}>
          <thead className={tableHeadClass}>
            <tr>
              <th
                className={cn(thClass(), "whitespace-nowrap")}
                {...sortableHeaderProps("pos")}
              >
                Pos
                <SortIcon column="pos" sortKey={sortKey} sortDir={sortDir} />
              </th>
              <th className={tableHeadCellClass()}>Driver</th>
              <th
                className={tableHeadCellClass({
                  align: "right",
                  className: phoneHidden,
                })}
              >
                Grid
              </th>
              {sortable ? (
                sortHeader("gap", "Gap", undefined, phoneHidden)
              ) : (
                <th
                  className={tableHeadCellClass({
                    align: "right",
                    className: phoneHidden,
                  })}
                >
                  Gap
                </th>
              )}
              {view === "strategy" && (
                <th
                  className={tableHeadCellClass({
                    className: "w-1/2 min-w-40 sm:min-w-56",
                  })}
                >
                  <StrategyAxis laps={laps} />
                </th>
              )}
              {view === "pace" && (
                <>
                  {sortHeader(
                    "bestLap",
                    <span className="whitespace-nowrap">
                      Best lap
                      <CompoundScope compound={compound} />
                    </span>,
                  )}
                  {sortable ? (
                    sortHeader(
                      "racePace",
                      <span className="whitespace-nowrap">
                        Race Pace
                        <CompoundScope compound={compound} />
                      </span>,
                      RACE_PACE_TOOLTIP,
                    )
                  ) : (
                    <th className={tableHeadCellClass({ align: "right" })}>
                      Race Pace
                    </th>
                  )}
                  {sortHeader(
                    "wear",
                    <span className="whitespace-nowrap">
                      Wear a lap
                      <CompoundScope compound={compound} />
                    </span>,
                    "Worst-wheel tyre wear per green-flag lap, averaged over the stints on this tyre.",
                  )}
                </>
              )}
              {view === "speed" && (
                <>
                  {sortHeader(
                    "sessionPeak",
                    "Peak (km/h)",
                    "Highest credible speed recorded anywhere in the session. Session-only fallback values remain visible but are not ranked.",
                  )}
                  {highlights.hasSpeedTrap &&
                    sortHeader(
                      "speedTrap",
                      "Trap (km/h)",
                      "Best speed recorded at the circuit's fixed speed-trap point.",
                    )}
                  {sortable &&
                    sortHeader(
                      "ers",
                      "ERS Dep",
                      "Average ERS energy deployed per lap. Green-flag laps only; pre-race baseline and final reset snapshot excluded.",
                    )}
                  {sortable &&
                    highlights.hasErsHarv &&
                    sortHeader(
                      "ersHarv",
                      <span aria-label="ERS harvested energy">ERS Harv</span>,
                      "Average ERS energy recovered per lap, MGU-K + MGU-H combined. Green-flag laps only; pre-race baseline and final reset snapshot excluded.",
                    )}
                  {sortable &&
                    highlights.hasErsHarvestPct &&
                    sortHeader(
                      "ersHarvestPct",
                      <span aria-label="ERS harvest utilization percentage">
                        Harv %
                      </span>,
                      ERS_HARVEST_UTILIZATION_TOOLTIP,
                    )}
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {shownRows.map((row) => {
              const driver = row.driver;
              const isFocused = driver?.index === focusedDriverIndex;
              const stats = driver ? driverStats.get(driver.index) : undefined;
              const ownRace = driver ? races.get(driver.index) : undefined;
              const race =
                driver && ownRace?.stints.length === 0 && row.v2Stints?.length
                  ? buildDriverRace(session, {
                      ...driver,
                      "tyre-set-history": row.v2Stints,
                    })
                  : ownRace;
              const bestLap = stats?.bestLap ?? 0;
              const racePace = stats?.racePace ?? 0;
              // Restricted telemetry zeroes or garbles a rival's ERS.
              const ers = race?.restricted ? 0 : (stats?.ers ?? 0);
              const ersHarv = race?.restricted ? 0 : (stats?.ersHarv ?? 0);
              const ersHarvestPct = race?.restricted
                ? null
                : (stats?.ersHarvestPct ?? null);
              const isBestLap =
                bestLap > 0 && Math.abs(bestLap - highlights.bestLapMs) < 1;
              const isBestPace =
                stats?.racePaceRankEligible === true &&
                racePace > 0 &&
                Math.abs(racePace - highlights.bestPaceMs) < 1;
              const penalties = penaltiesByDriver.get(row.name) ?? [];
              const gridGain = row.grid > 0 ? row.grid - row.position : null;
              const wear = race ? wearPerLapOn(race, compound) : null;
              const clickable = !!onDriverSelect && !!driver && !isFocused;
              const selectDriver = () => driver && onDriverSelect?.(driver);

              return (
                <tr
                  key={row.key}
                  onClick={clickable ? selectDriver : undefined}
                  className={cn(
                    tableRowClass,
                    isFocused && tableRowFocusedClass,
                    clickable && "cursor-pointer hover:bg-tone-800/50",
                    driver != null &&
                      selectedDriverIndex === driver.index &&
                      "bg-tone-800/60",
                  )}
                >
                  <td className={tableCellClass({ className: "tabular-nums" })}>
                    {row.position}
                  </td>
                  <td className={tableCellClass()}>
                    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                      <span
                        className="h-3 w-1 shrink-0 rounded-sm"
                        style={{ backgroundColor: getTeamColor(row.team) }}
                      />
                      {clickable ? (
                        <button
                          type="button"
                          className="text-left focus:outline-none focus-visible:underline"
                          onClick={(event) => {
                            event.stopPropagation();
                            selectDriver();
                          }}
                        >
                          {driver?.["is-player"] ? "You" : row.name}
                        </button>
                      ) : (
                        <span>{driver?.["is-player"] ? "You" : row.name}</span>
                      )}
                      {view !== "strategy" && (
                        <span className="text-xs font-normal text-tone-500">
                          {getTeamName(row.team)}
                        </span>
                      )}
                      <span
                        className={cn(
                          "inline-flex items-center gap-1.5",
                          phoneHidden,
                        )}
                      >
                        <PenaltyBadge penalties={penalties} />
                        {race?.restricted && (
                          <Tooltip text="Restricted telemetry: their tyres, wear and damage aren't in the save.">
                            <Badge size="xs" shape="square" tone="zinc">
                              Restricted
                            </Badge>
                          </Tooltip>
                        )}
                      </span>
                    </span>
                  </td>
                  <td
                    className={tableCellClass({
                      align: "right",
                      className: phoneHidden,
                    })}
                  >
                    <span className="whitespace-nowrap tabular-nums">
                      {row.grid > 0 ? `P${row.grid}` : "–"}{" "}
                      {gridGain != null && (
                        <span
                          className={cn(
                            "text-xs",
                            gridGain > 0
                              ? "text-ahead"
                              : gridGain < 0
                                ? "text-behind"
                                : "text-tone-500",
                          )}
                        >
                          {gridGain > 0
                            ? `+${gridGain}`
                            : gridGain < 0
                              ? `−${-gridGain}`
                              : "0"}
                        </span>
                      )}
                    </span>
                  </td>
                  <td
                    className={cn(
                      tableCellClass({ align: "right", mono: true }),
                      "whitespace-nowrap",
                      phoneHidden,
                      shortStatus(row.status) && "text-behind",
                    )}
                  >
                    {row.gap}
                  </td>
                  {view === "strategy" && (
                    <td className={tableCellClass()}>
                      {race && race.stints.length > 0 ? (
                        <StrategyStrip
                          race={race}
                          laps={laps}
                          bands={bands}
                          endLabel={shortStatus(row.status)}
                        />
                      ) : (
                        <span className="text-tone-600">–</span>
                      )}
                    </td>
                  )}
                  {view === "pace" && (
                    <>
                      <td
                        className={cn(
                          tableCellClass({ align: "right", mono: true }),
                          isBestLap && "text-best",
                        )}
                      >
                        {bestLap > 0 ? msToLapTime(bestLap) : "–"}
                      </td>
                      <td
                        className={cn(
                          tableCellClass({ align: "right", mono: true }),
                          isBestPace && "text-best",
                          racePace > 0 &&
                            !stats?.racePaceRankEligible &&
                            "text-tone-500",
                        )}
                      >
                        <div>{racePace > 0 ? msToLapTime(racePace) : "–"}</div>
                        <div className="mt-0.5 whitespace-nowrap font-sans text-2xs font-normal text-tone-500">
                          {racePaceEvidenceLabel(stats, compound)}
                        </div>
                      </td>
                      <td
                        className={tableCellClass({
                          align: "right",
                          mono: true,
                        })}
                      >
                        {wear != null ? `${wear.toFixed(1)}%` : "–"}
                      </td>
                    </>
                  )}
                  {view === "speed" && (
                    <>
                      <td
                        className={cn(
                          tableCellClass({ align: "right", mono: true }),
                          stats?.sessionPeakRank === 1 && "text-best",
                          stats?.sessionPeakQuality === "limited" &&
                            "text-tone-500",
                        )}
                        title={
                          stats?.sessionPeakQuality === "limited"
                            ? "Limited: only the session-level speed was available, so this value is not ranked."
                            : undefined
                        }
                      >
                        <SessionPeakValue
                          kmh={stats?.sessionPeakKmh ?? null}
                          limited={stats?.sessionPeakQuality === "limited"}
                        />
                      </td>
                      {highlights.hasSpeedTrap && (
                        <td
                          className={cn(
                            tableCellClass({ align: "right", mono: true }),
                            stats?.speedTrapRank === 1 && "text-best",
                          )}
                        >
                          {stats?.speedTrapKmh != null
                            ? stats.speedTrapKmh.toFixed(1)
                            : "–"}
                        </td>
                      )}
                      {sortable && (
                        <td
                          className={cn(
                            tableCellClass({ align: "right", mono: true }),
                            ers > 0 &&
                              Math.abs(ers - highlights.bestErs) < 0.1 &&
                              "text-best",
                          )}
                        >
                          {ers > 0 ? ers.toFixed(1) : "–"}
                        </td>
                      )}
                      {sortable && highlights.hasErsHarv && (
                        <td
                          className={cn(
                            tableCellClass({ align: "right", mono: true }),
                            ersHarv > 0 &&
                              Math.abs(ersHarv - highlights.bestErsHarv) <
                                0.1 &&
                              "text-best",
                          )}
                        >
                          {ersHarv > 0 ? ersHarv.toFixed(1) : "–"}
                        </td>
                      )}
                      {sortable && highlights.hasErsHarvestPct && (
                        <td
                          className={tableCellClass({
                            align: "right",
                            mono: true,
                          })}
                        >
                          {ersHarvestPct != null
                            ? `${(ersHarvestPct * 100).toFixed(1)}%`
                            : "–"}
                        </td>
                      )}
                    </>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </ScrollArea>
    </div>
  );
}

function PenaltyBadge({ penalties }: { penalties: RaceControlEvent[] }) {
  if (penalties.length === 0) return null;

  return (
    <Tooltip text={penalties.map(formatPenaltySummary).join(" | ")}>
      <Badge size="xs" shape="square" tone="amber" className="gap-0.5">
        <AlertTriangle className="size-2.5" />
        {penalties.length}
      </Badge>
    </Tooltip>
  );
}
