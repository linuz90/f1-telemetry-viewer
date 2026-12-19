import type {
  DriverData,
  LapHistoryEntry,
  RaceControlEvent,
  TelemetrySession,
  TyreStint,
  TyreStintHistoryV2Entry,
} from "../types/telemetry";
import { bestSectorTimeMs, sectorTimeMs } from "../utils/format";
import {
  avgErsDeployMj,
  avgErsHarvestMj,
  avgErsHarvestUtilization,
} from "../utils/stats/energy";
import {
  driverBestLapTimeMs,
  isRestrictedTelemetry,
  sessionDriverBestLapTimeMs,
} from "../utils/stats/drivers";
import {
  getPitLapNumbers,
  getRacePaceLapSamples,
  getValidLaps,
  isCompleteValidLap,
} from "../utils/stats/laps";
import {
  calculateRacePaceEstimate,
  getRacePaceEstimate,
  getRacePaceRankingSampleThreshold,
  getRacePaceReferenceSampleCount,
  isRacePaceRankEligible,
  meanPaceMs,
  MIN_RACE_PACE_SAMPLE_COUNT,
  RACE_PACE_RANKING_REFERENCE_FRACTION,
  type RacePaceConfidence,
} from "../utils/stats/racePace";
import { paceFadeSPerLap } from "../utils/stats/pace";
import {
  getDriverStints,
  getLapCompoundMap,
  getNeutralisedLaps,
  stintWearRate,
} from "../utils/stats/tyres";
import { compoundDisplayRank } from "../constants/compounds";
import {
  buildSessionSpeedAnalysis,
  type SessionSpeedAnalysis,
  type SpeedQuality,
} from "./speedAnalysis";

/**
 * Session-result and comparison table models.
 *
 * These helpers turn raw classification, stint, lap, ERS, and penalty telemetry
 * into sortable rows for race/quali tables. They intentionally return plain
 * data only; display formatting stays in components so table styling can evolve
 * without changing race intelligence.
 */

export type RaceResultSortKey =
  | "pos"
  | "bestLap"
  | "racePace"
  | "gap"
  | "sessionPeak"
  | "speedTrap"
  | "ers"
  | "ersHarv"
  | "ersHarvestPct";
export type SortDirection = "asc" | "desc";

export interface RaceDriverStats {
  bestLap: number;
  racePace: number;
  racePaceLapCount: number;
  racePaceConfidence: RacePaceConfidence | null;
  racePaceRankEligible: boolean;
  racePaceRankingSampleThreshold: number;
  sessionPeakKmh: number | null;
  sessionPeakQuality: SpeedQuality | null;
  sessionPeakRank: number | null;
  speedTrapKmh: number | null;
  speedTrapQuality: "good" | "unattributed" | "suspect" | null;
  speedTrapRank: number | null;
  ers: number;
  ersHarv: number;
  ersHarvestPct: number | null;
}

export interface RaceResultHighlights {
  bestLapMs: number;
  bestPaceMs: number;
  bestSessionPeakKmh: number;
  bestSpeedTrapKmh: number;
  hasSpeedTrap: boolean;
  bestErs: number;
  bestErsHarv: number;
  hasErsHarv: boolean;
  hasErsHarvestPct: boolean;
}

export interface QualifyingTableRow {
  driver: DriverData;
  bestLap: LapHistoryEntry | null;
  bestTime: number;
  allInvalid: boolean;
  position: number;
  sectorTimes: [number, number, number];
}

export interface QualifyingTableModel {
  rows: QualifyingTableRow[];
  p1Time: number;
  bestLapTime: number | null;
  bestS1: number | null;
  bestS2: number | null;
  bestS3: number | null;
}

export interface StintComparisonRow {
  stint: TyreStint;
  stintNumber: number;
  compound: string;
  playerWearRate: number;
  /** The race laps the deltas cover: the laps both drivers' Race Pace
   *  counts beside a rival, the stint's own counted laps without one. */
  comparedLaps: number[];
  /** The stint's pace, `meanPaceMs()` of every lap of it Race Pace counts:
   *  the number the Stints table shows, so the tab has one pace per stint. */
  playerPaceMs: number | null;
  /** `paceFadeSPerLap()` of those same laps. */
  playerFadeSPerLap: number | null;
  bestDriverName?: string;
  /** Player minus rival over `comparedLaps`; null without a rival. */
  paceDeltaMs: number | null;
  fadeDeltaS: number | null;
  wearDelta: number;
}

function minPositive(values: Iterable<number>): number {
  const positive = [...values].filter((value) => value > 0);
  return positive.length > 0 ? Math.min(...positive) : 0;
}

function maxPositive(values: Iterable<number>): number {
  const positive = [...values].filter((value) => value > 0);
  return positive.length > 0 ? Math.max(...positive) : 0;
}

/**
 * Compounds the Classification table can filter by: those on which at least
 * one driver has enough eligible laps for a Race Pace. A compound that only
 * appears in a two-lap stint would filter to a column of dashes. Softest first.
 */
export function listRacePaceCompounds(session: TelemetrySession): string[] {
  const lapCounts = new Map<string, number>();
  for (const driver of session["classification-data"]) {
    const perDriver = new Map<string, number>();
    for (const sample of getRacePaceLapSamples(driver)) {
      if (!sample.compound) continue;
      perDriver.set(sample.compound, (perDriver.get(sample.compound) ?? 0) + 1);
    }
    for (const [compound, count] of perDriver) {
      lapCounts.set(compound, Math.max(lapCounts.get(compound) ?? 0, count));
    }
  }
  return [...lapCounts]
    .filter(([, count]) => count >= MIN_RACE_PACE_SAMPLE_COUNT)
    .map(([compound]) => compound)
    .sort((a, b) => compoundDisplayRank(a) - compoundDisplayRank(b));
}

/** Fastest complete valid lap the driver set on one compound (0 if none).
 *  Pit in/out laps are skipped: a late stop leaves a slow out-lap as the only
 *  lap on the new compound, which is not a best lap on it. */
function bestLapOnCompoundMs(driver: DriverData, compound: string): number {
  const compoundByLap = getLapCompoundMap(driver);
  const pitLaps = getPitLapNumbers(driver);
  let best = 0;
  for (const [index, lap] of driver["session-history"][
    "lap-history-data"
  ].entries()) {
    if (compoundByLap.get(index + 1) !== compound) continue;
    if (pitLaps.has(index + 1)) continue;
    if (!isCompleteValidLap(lap)) continue;
    const timeMs = lap["lap-time-in-ms"];
    if (best === 0 || timeMs < best) best = timeMs;
  }
  return best;
}

/**
 * Per-driver table stats. With `compound` set, Best Lap and Race Pace use only
 * laps on that compound, so a driver who ran it is compared like-for-like and
 * one who did not shows no value. Race Pace keeps its definition (mean of
 * eligible laps) and its half-the-reference ranking floor, applied within the
 * compound, so a short stint never outranks a full one.
 */
export function buildRaceDriverStats(
  session: TelemetrySession,
  speedAnalysis: SessionSpeedAnalysis = buildSessionSpeedAnalysis(session),
  compound: string | null = null,
): Map<number, RaceDriverStats> {
  const drivers = session["classification-data"];
  const paceEstimates = new Map(
    drivers.map((driver) => [
      driver.index,
      compound
        ? calculateRacePaceEstimate(
            getRacePaceLapSamples(driver).filter(
              (sample) => sample.compound === compound,
            ),
          )
        : getRacePaceEstimate(driver),
    ]),
  );
  const referenceSampleCount = getRacePaceReferenceSampleCount(
    paceEstimates.values(),
  );
  const rankingSampleThreshold =
    getRacePaceRankingSampleThreshold(referenceSampleCount);
  const map = new Map<number, RaceDriverStats>();
  for (const driver of drivers) {
    const bestLap = compound
      ? bestLapOnCompoundMs(driver, compound)
      : driverBestLapTimeMs(driver);
    const racePaceEstimate = paceEstimates.get(driver.index)!;
    const speedProfile = speedAnalysis.profiles.get(driver.index);
    const restricted = isRestrictedTelemetry(driver);

    // Race pace uses eligible racing laps, not all valid laps, because pit
    // transitions and neutralized laps are valid telemetry but poor pace samples.
    map.set(driver.index, {
      bestLap,
      racePace: racePaceEstimate.timeMs ?? 0,
      racePaceLapCount: racePaceEstimate.sampleCount,
      racePaceConfidence: racePaceEstimate.confidence,
      racePaceRankEligible: isRacePaceRankEligible(
        racePaceEstimate,
        referenceSampleCount,
      ),
      racePaceRankingSampleThreshold: rankingSampleThreshold,
      sessionPeakKmh: speedProfile?.sessionPeak?.kmh ?? null,
      sessionPeakQuality: speedProfile?.sessionPeak?.quality ?? null,
      sessionPeakRank: speedProfile?.sessionPeak?.rank ?? null,
      speedTrapKmh: speedProfile?.speedTrap?.kmh ?? null,
      speedTrapQuality: speedProfile?.speedTrap?.quality ?? null,
      speedTrapRank: speedProfile?.speedTrap?.rank ?? null,
      // Restricted telemetry garbles ERS: no figure, so it never ranks.
      ers: restricted ? 0 : avgErsDeployMj(driver),
      ersHarv: restricted ? 0 : avgErsHarvestMj(driver),
      ersHarvestPct: restricted ? null : avgErsHarvestUtilization(driver),
    });
  }
  return map;
}

export function buildRaceResultHighlights(
  driverStats: Map<number, RaceDriverStats>,
): RaceResultHighlights {
  const values = [...driverStats.values()];
  return {
    bestLapMs: minPositive(values.map((stats) => stats.bestLap)),
    bestPaceMs: minPositive(
      values
        .filter((stats) => stats.racePaceRankEligible)
        .map((stats) => stats.racePace),
    ),
    bestSessionPeakKmh: maxPositive(
      values
        .filter((stats) => stats.sessionPeakRank === 1)
        .map((stats) => stats.sessionPeakKmh ?? 0),
    ),
    bestSpeedTrapKmh: maxPositive(
      values
        .filter((stats) => stats.speedTrapRank === 1)
        .map((stats) => stats.speedTrapKmh ?? 0),
    ),
    hasSpeedTrap: values.some((stats) => stats.speedTrapKmh != null),
    bestErs: maxPositive(values.map((stats) => stats.ers)),
    bestErsHarv: maxPositive(values.map((stats) => stats.ersHarv)),
    hasErsHarv: values.some((stats) => stats.ersHarv > 0),
    hasErsHarvestPct: values.some((stats) => stats.ersHarvestPct != null),
  };
}

function normalizeDriverName(name: string): string {
  return name.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

/**
 * Modern stint rows carry the car index. Legacy exports only have names, so
 * fall back to a normalized name only when it identifies exactly one driver.
 */
export function resolveRaceResultDriverIndex(
  entry: Pick<TyreStintHistoryV2Entry, "index" | "name">,
  drivers: readonly DriverData[],
): number | undefined {
  if (
    typeof entry.index === "number" &&
    drivers.some((driver) => driver.index === entry.index)
  ) {
    return entry.index;
  }

  const key = normalizeDriverName(entry.name);
  const matches = drivers.filter(
    (driver) => normalizeDriverName(driver["driver-name"]) === key,
  );
  return matches.length === 1 ? matches[0]!.index : undefined;
}

export function raceDriverStatsForEntry(
  entry: Pick<TyreStintHistoryV2Entry, "index" | "name">,
  drivers: readonly DriverData[],
  driverStats: Map<number, RaceDriverStats>,
): RaceDriverStats | undefined {
  const driverIndex = resolveRaceResultDriverIndex(entry, drivers);
  return driverIndex == null ? undefined : driverStats.get(driverIndex);
}

function speedSortBucket(
  value: number | null | undefined,
  quality: SpeedQuality | "unattributed" | null | undefined,
  metric: "sessionPeak" | "speedTrap",
): number {
  if (value == null || !Number.isFinite(value) || value <= 0) return 2;
  if (metric === "sessionPeak") return quality === "good" ? 0 : 1;
  return quality === "suspect" ? 1 : 0;
}

function compareSpeedStats(
  statsA: RaceDriverStats | undefined,
  statsB: RaceDriverStats | undefined,
  metric: "sessionPeak" | "speedTrap",
  sortDir: SortDirection,
): number {
  const valueA =
    metric === "sessionPeak" ? statsA?.sessionPeakKmh : statsA?.speedTrapKmh;
  const qualityA =
    metric === "sessionPeak"
      ? statsA?.sessionPeakQuality
      : statsA?.speedTrapQuality;
  const valueB =
    metric === "sessionPeak" ? statsB?.sessionPeakKmh : statsB?.speedTrapKmh;
  const qualityB =
    metric === "sessionPeak"
      ? statsB?.sessionPeakQuality
      : statsB?.speedTrapQuality;
  const bucketDelta =
    speedSortBucket(valueA, qualityA, metric) -
    speedSortBucket(valueB, qualityB, metric);
  if (bucketDelta !== 0) return bucketDelta;
  const comparison = (valueB ?? 0) - (valueA ?? 0);
  return sortDir === "desc" ? -comparison : comparison;
}

/** One driver's penalties: by car index when the event names one, by name
 *  only when no one else in the session shares it. */
export function penaltiesForDriver(
  raceControlEvents: readonly RaceControlEvent[],
  driver: DriverData,
  drivers: readonly DriverData[],
): RaceControlEvent[] {
  const uniqueName =
    drivers.filter((d) => d["driver-name"] === driver["driver-name"]).length ===
    1;
  return raceControlEvents.filter((event) => {
    if (event["message-type"] !== "PENALTY") return false;
    const index = event["vehicle-index"];
    if (typeof index === "number" && index !== 255)
      return index === driver.index;
    return uniqueName && event["driver-info"]?.name === driver["driver-name"];
  });
}

export function buildPenaltiesByDriver(
  raceControlEvents: readonly RaceControlEvent[],
): Map<string, RaceControlEvent[]> {
  const map = new Map<string, RaceControlEvent[]>();
  for (const event of raceControlEvents) {
    if (event["message-type"] !== "PENALTY" || !event["driver-info"]?.name) {
      continue;
    }

    const driverName = event["driver-info"].name;
    // Keep the full event objects; the table may need more than a count for
    // tooltips or future steward-context UI.
    const penalties = map.get(driverName) ?? [];
    penalties.push(event);
    map.set(driverName, penalties);
  }
  return map;
}

function compareRaceGap(
  a: TyreStintHistoryV2Entry,
  b: TyreStintHistoryV2Entry,
): number {
  const gapA =
    typeof a["delta-to-leader"] === "number" ? a["delta-to-leader"] : 0;
  const gapB =
    typeof b["delta-to-leader"] === "number" ? b["delta-to-leader"] : 0;
  return gapA - gapB;
}

export function sortRaceStintHistoryRows({
  entries,
  sortKey,
  sortDir,
  drivers,
  driverStats,
}: {
  entries: readonly TyreStintHistoryV2Entry[];
  sortKey: RaceResultSortKey;
  sortDir: SortDirection;
  drivers: readonly DriverData[];
  driverStats: Map<number, RaceDriverStats>;
}): TyreStintHistoryV2Entry[] {
  return [...entries].sort((a, b) => {
    const statsA = raceDriverStatsForEntry(a, drivers, driverStats);
    const statsB = raceDriverStatsForEntry(b, drivers, driverStats);

    // Limited-evidence values stay inspectable but never lead a user-sorted
    // pace table in either direction; they are not part of the ranked field.
    if (
      sortKey === "racePace" &&
      statsA?.racePaceRankEligible !== statsB?.racePaceRankEligible
    ) {
      return statsA?.racePaceRankEligible ? -1 : 1;
    }

    if (sortKey === "ersHarvestPct") {
      const valueA = statsA?.ersHarvestPct;
      const valueB = statsB?.ersHarvestPct;

      // Missing diagnostic data stays at the bottom in both directions.
      if (valueA == null && valueB != null) return 1;
      if (valueA != null && valueB == null) return -1;
    }

    let comparison = 0;

    switch (sortKey) {
      case "pos":
        comparison = (a.position ?? 99) - (b.position ?? 99);
        break;
      case "bestLap":
        // A driver with no lap (common with a compound selected) stays at the
        // bottom in both directions instead of leading a descending sort.
        if (!statsA?.bestLap !== !statsB?.bestLap) {
          return statsA?.bestLap ? -1 : 1;
        }
        comparison =
          (statsA?.bestLap || Infinity) - (statsB?.bestLap || Infinity);
        break;
      case "racePace":
        comparison =
          (statsA?.racePace || Infinity) - (statsB?.racePace || Infinity);
        break;
      case "sessionPeak":
      case "speedTrap":
        return compareSpeedStats(statsA, statsB, sortKey, sortDir);
      case "ers":
        comparison = (statsB?.ers || 0) - (statsA?.ers || 0);
        break;
      case "ersHarv":
        comparison = (statsB?.ersHarv || 0) - (statsA?.ersHarv || 0);
        break;
      case "ersHarvestPct":
        comparison =
          (statsB?.ersHarvestPct ?? 0) - (statsA?.ersHarvestPct ?? 0);
        break;
      case "gap":
        // Gap comes from the exporter summary and may be a final-classification
        // delta, so keep it separate from lap-derived pace metrics.
        comparison = compareRaceGap(a, b);
        break;
    }

    return sortDir === "desc" ? -comparison : comparison;
  });
}

export function buildFallbackRaceRows({
  drivers,
  sortKey = "pos",
  sortDir = "asc",
  driverStats,
}: {
  drivers: readonly DriverData[];
  sortKey?: RaceResultSortKey;
  sortDir?: SortDirection;
  driverStats?: Map<number, RaceDriverStats>;
}): DriverData[] {
  const filtered = [...drivers].filter(
    (driver) => driver["final-classification"],
  );

  return filtered.sort((a, b) => {
    const statsA = driverStats?.get(a.index);
    const statsB = driverStats?.get(b.index);
    let comparison = 0;
    switch (sortKey) {
      case "bestLap":
        // A driver with no lap (common with a compound selected) stays at the
        // bottom in both directions instead of leading a descending sort.
        if (!statsA?.bestLap !== !statsB?.bestLap) {
          return statsA?.bestLap ? -1 : 1;
        }
        comparison =
          (statsA?.bestLap || Infinity) - (statsB?.bestLap || Infinity);
        break;
      case "sessionPeak":
      case "speedTrap":
        return compareSpeedStats(statsA, statsB, sortKey, sortDir);
      case "pos":
      default:
        comparison =
          (a["final-classification"]?.position ?? 99) -
          (b["final-classification"]?.position ?? 99);
        break;
    }
    return sortDir === "desc" ? -comparison : comparison;
  });
}

/** A lapped or unclassified car's total is over a shorter distance, so only
 *  same-lap finishers get a time gap. */
export function formatFallbackRaceGap(
  driver: DriverData,
  leader: DriverData | undefined,
): string {
  const fc = driver["final-classification"]!;
  const status = fc["result-status"];
  if (status && !/FINISHED/i.test(status)) return status;
  if (fc.position === 1 || !leader) return "Leader";
  const lfc = leader["final-classification"]!;
  const down = lfc["num-laps"] - fc["num-laps"];
  if (down > 0) return `+${down} lap${down === 1 ? "" : "s"}`;
  const total = (c: typeof fc) =>
    c["total-race-time"] + (c["penalties-time"] ?? 0);
  return `+${(total(fc) - total(lfc)).toFixed(3)}s`;
}

export function formatRaceGap(entry: TyreStintHistoryV2Entry): string {
  const gap = entry["delta-to-leader"];
  const status = entry["result-status"];

  if (status && status !== "FINISHED") return status;
  if (gap == null || gap === 0 || gap === "") return "Leader";
  if (typeof gap === "number") return `+${(gap / 1000).toFixed(3)}s`;
  return String(gap);
}

function driverBestLap(driver: DriverData): LapHistoryEntry | null {
  const laps = driver["session-history"]["lap-history-data"];
  const valid = getValidLaps(laps);
  if (valid.length === 0) return null;
  return valid.reduce((best, lap) =>
    lap["lap-time-in-ms"] < best["lap-time-in-ms"] ? lap : best,
  );
}

function hasOnlyInvalidLaps(driver: DriverData): boolean {
  const laps = driver["session-history"]["lap-history-data"];
  const timed = laps.filter((lap) => lap["lap-time-in-ms"] > 0);
  return timed.length > 0 && getValidLaps(laps).length === 0;
}

/**
 * Build qualifying rows from best valid laps, while preserving "all invalid"
 * drivers. They still need a row so the user can distinguish no telemetry from
 * a session where every timed lap was invalidated.
 */
export function buildQualifyingTableModel({
  session,
  focusedOnly,
  focusedDriverIndex,
}: {
  session: TelemetrySession;
  focusedOnly: boolean;
  focusedDriverIndex: number;
}): QualifyingTableModel {
  const rows = session["classification-data"]
    .map((driver) => {
      const historyBestLap = driverBestLap(driver);
      const bestTime =
        sessionDriverBestLapTimeMs(session, driver) || Number.POSITIVE_INFINITY;
      // Sector cells must describe the displayed lap. When the exporter only
      // gives us an official classification time, do not attach sectors from a
      // different (slower) history lap.
      const bestLap =
        historyBestLap &&
        Math.abs(historyBestLap["lap-time-in-ms"] - bestTime) < 1
          ? historyBestLap
          : null;
      return {
        driver,
        bestLap,
        bestTime,
        allInvalid:
          bestTime === Number.POSITIVE_INFINITY && hasOnlyInvalidLaps(driver),
        position: 0,
        sectorTimes: bestLap
          ? ([
              sectorTimeMs(bestLap, 1),
              sectorTimeMs(bestLap, 2),
              sectorTimeMs(bestLap, 3),
            ] as [number, number, number])
          : ([0, 0, 0] as [number, number, number]),
      };
    })
    .filter(
      (row) => row.bestTime !== Number.POSITIVE_INFINITY || row.allInvalid,
    )
    .filter((row) => !focusedOnly || row.driver.index === focusedDriverIndex)
    .sort((a, b) => a.bestTime - b.bestTime)
    .map((row, index) => ({ ...row, position: index + 1 }));

  const allBestLaps = rows
    .filter((row) => row.bestLap)
    .map((row) => row.bestLap!);
  const allBestTimes = rows
    .map((row) => row.bestTime)
    .filter((time) => time !== Number.POSITIVE_INFINITY);

  return {
    rows,
    p1Time: allBestTimes.length > 0 ? Math.min(...allBestTimes) : 0,
    bestLapTime: allBestTimes.length > 0 ? Math.min(...allBestTimes) : null,
    bestS1:
      allBestLaps.length > 0 ? bestSectorTimeMs(allBestLaps, 1) || null : null,
    bestS2:
      allBestLaps.length > 0 ? bestSectorTimeMs(allBestLaps, 2) || null : null,
    bestS3:
      allBestLaps.length > 0 ? bestSectorTimeMs(allBestLaps, 3) || null : null,
  };
}

/**
 * Each player stint against the same-compound stint in the rest of the field
 * that gained the most on it, on the one pace formula (`meanPaceMs()`). The
 * deltas cover exactly the race laps both drivers' Race Pace counts: sharing
 * race laps keeps fuel load and track state equal (a late hard stint never
 * meets somebody else's opening one), and sharing the lap set keeps one
 * driver's safety car or pit lap out of both averages. The pace and fade
 * shown beside them are the whole stint's, the Stints table's numbers.
 */
export function buildStintComparisonRows({
  player,
  allDrivers,
}: {
  player: DriverData;
  allDrivers: readonly DriverData[];
}): StintComparisonRow[] {
  const neutralisedLaps = getNeutralisedLaps(player["per-lap-info"]);
  const paceLaps = (driver: DriverData) =>
    new Map(
      getRacePaceLapSamples(driver).map((sample) => [
        sample.lapNumber,
        sample.timeMs,
      ]),
    );
  const playerLaps = paceLaps(player);
  const others = allDrivers
    .filter((driver) => driver.index !== player.index)
    .map((driver) => ({
      driver,
      laps: paceLaps(driver),
      neutralised: getNeutralisedLaps(driver["per-lap-info"]),
    }));
  const over = (laps: ReadonlyMap<number, number>, lapNumbers: number[]) =>
    lapNumbers.map((lap) => ({ lap, ms: laps.get(lap)! }));

  return getDriverStints(player).map((stint, index) => {
    const compound = stint["tyre-set-data"]["visual-tyre-compound"];
    const playerWearRate = stintWearRate(stint, neutralisedLaps);
    const ownLaps = [...playerLaps.keys()].filter(
      (lap) => lap >= stint["start-lap"] && lap <= stint["end-lap"],
    );

    const candidates = others.flatMap((other) =>
      getDriverStints(other.driver).flatMap((rivalStint) => {
        if (rivalStint["tyre-set-data"]["visual-tyre-compound"] !== compound)
          return [];
        const laps = ownLaps.filter(
          (lap) =>
            lap >= rivalStint["start-lap"] &&
            lap <= rivalStint["end-lap"] &&
            other.laps.has(lap),
        );
        const paceMs = meanPaceMs(laps.map((lap) => other.laps.get(lap)!));
        const ownPaceMs = meanPaceMs(laps.map((lap) => playerLaps.get(lap)!));
        return paceMs == null || ownPaceMs == null
          ? []
          : [{ other, rivalStint, laps, paceMs, gainMs: ownPaceMs - paceMs }];
      }),
    );
    // A rival sharing only a few late laps runs them on less fuel, so the
    // reference shares at least half the stint's laps, Race Pace's own
    // ranking floor; only when nobody does is a shorter overlap used.
    const floor = Math.ceil(
      ownLaps.length * RACE_PACE_RANKING_REFERENCE_FRACTION,
    );
    const solid = candidates.filter((c) => c.laps.length >= floor);
    // The rival who gained the most on the player over the laps both ran.
    const best = (solid.length > 0 ? solid : candidates).sort(
      (x, y) => y.gainMs - x.gainMs,
    )[0];

    const comparedLaps = best?.laps ?? ownLaps;
    const stintTimes = over(playerLaps, ownLaps);
    const sharedFade = best
      ? paceFadeSPerLap(over(playerLaps, comparedLaps))
      : null;
    const rivalFade = best
      ? paceFadeSPerLap(over(best.other.laps, comparedLaps))
      : null;
    const rivalWearRate = best
      ? stintWearRate(best.rivalStint, best.other.neutralised)
      : 0;

    return {
      stint,
      stintNumber: index + 1,
      compound,
      playerWearRate,
      comparedLaps,
      playerPaceMs: meanPaceMs(stintTimes.map((lap) => lap.ms)),
      playerFadeSPerLap: paceFadeSPerLap(stintTimes),
      bestDriverName: best?.other.driver["driver-name"],
      paceDeltaMs: best ? best.gainMs : null,
      fadeDeltaS:
        sharedFade != null && rivalFade != null ? sharedFade - rivalFade : null,
      wearDelta:
        playerWearRate > 0 && rivalWearRate > 0
          ? playerWearRate - rivalWearRate
          : 0,
    };
  });
}
