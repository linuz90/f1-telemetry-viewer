import type { DriverData, TelemetrySession } from "../types/telemetry";
import { bestSectorTimeMs } from "../utils/format";
import { getFormulaComparisonKey } from "../utils/sessionTypes";
import { isSameTrack } from "../utils/tracks";
import { findPlayer, isRaceSession } from "../utils/stats/drivers";
import { avgErsDeployMj } from "../utils/stats/energy";
import type {
  CompoundLifeStats,
  TrackFuelStats,
} from "../utils/stats/trackAggregates";
import {
  aggregateCompoundLife,
  aggregateFuelData,
} from "../utils/stats/trackAggregates";
import {
  getBestLapTime,
  getRacePaceLapSamples,
  getRacePaceLaps,
} from "../utils/stats/laps";
import { avgWearRate } from "../utils/stats/tyres";
import {
  synthesizeStrategies,
  synthesizeWetStrategies,
} from "./trackStrategySynthesis";
import type {
  BucketRaceEntry,
  TrackBestRaceLap,
  TrackFuelTarget,
  TrackRaceRecommendation,
  TrackRaceRecommendationOptions,
  TrackSinceLastRaceDelta,
} from "./trackStrategyTypes";

/** A race counts as "near full distance" when the player completed >= totalLaps - 1 laps */
function isNearFullDistanceRace(
  session: TelemetrySession,
  player: DriverData,
): boolean {
  const totalLaps = session["session-info"]["total-laps"];
  if (!Number.isFinite(totalLaps) || totalLaps <= 0) return false;
  const lapsCompleted = player["session-history"]["num-laps"] ?? 0;
  return lapsCompleted >= totalLaps - 1;
}

/** Short (5-lap) races and F2 sprints ("Race"; the feature race is "Race 2")
 *  need no pit stop: 413 of 419 finishers in 22 dry Short races ran to the
 *  flag on one set, as do almost all sprint finishers. Every other dry race
 *  here must use two compounds. */
function hasMandatoryPitStop(entry: BucketRaceEntry): boolean {
  const info = entry.session["session-info"];
  if (info["session-length"] === "Short") return false;
  return !(info.formula === "F2" && info["session-type"] === "Race");
}

function buildBucketEntries(sessions: TelemetrySession[]): BucketRaceEntry[] {
  const entries: BucketRaceEntry[] = [];
  for (const session of sessions) {
    if (!isRaceSession(session)) continue;
    const player = findPlayer(session);
    if (!player) continue;
    const totalLaps = session["session-info"]["total-laps"];
    if (!Number.isFinite(totalLaps) || totalLaps <= 0) continue;
    entries.push({
      session,
      player,
      totalLaps: Math.round(totalLaps),
      isFullDistance: isNearFullDistanceRace(session, player),
    });
  }
  return entries;
}

/** Sum-of-best-sectors across the player's race-pace laps in the bucket. */
function theoreticalBestFromRacePaceLaps(entries: BucketRaceEntry[]): number {
  let bestS1 = 0;
  let bestS2 = 0;
  let bestS3 = 0;
  for (const entry of entries) {
    const racePaceLaps = getRacePaceLaps(entry.player);
    if (racePaceLaps.length === 0) continue;
    const s1 = bestSectorTimeMs(racePaceLaps, 1);
    const s2 = bestSectorTimeMs(racePaceLaps, 2);
    const s3 = bestSectorTimeMs(racePaceLaps, 3);
    if (s1 > 0 && (bestS1 === 0 || s1 < bestS1)) bestS1 = s1;
    if (s2 > 0 && (bestS2 === 0 || s2 < bestS2)) bestS2 = s2;
    if (s3 > 0 && (bestS3 === 0 || s3 < bestS3)) bestS3 = s3;
  }
  return bestS1 > 0 && bestS2 > 0 && bestS3 > 0 ? bestS1 + bestS2 + bestS3 : 0;
}

interface BestRacePaceLap {
  timeMs: number;
  compound: string | null;
}

function bestRacePaceLapWithCompound(
  entries: BucketRaceEntry[],
): BestRacePaceLap | null {
  let best: BestRacePaceLap | null = null;
  for (const entry of entries) {
    const samples = getRacePaceLapSamples(entry.player);
    for (const sample of samples) {
      if (sample.timeMs <= 0) continue;
      if (!best || sample.timeMs < best.timeMs) {
        best = { timeMs: sample.timeMs, compound: sample.compound ?? null };
      }
    }
  }
  return best;
}

/** Build the Race tab "Key Insights" recommendation for the selected race-length bucket.
 *
 *  Inputs are already-bucketed so the recommendation always tracks the
 *  SegmentedControl above the tyre-life cards. Practice/qualifying sessions are
 *  excluded by the race filter inside this function (defense in depth).
 *
 *  Returns null only when the bucket has zero race entries. The strategy
 *  evidence gate is exposed on the result (`hasEvidence`, `recommended`,
 *  `alternative`, `wetStrategies`) so the UI can render the always-on chips
 *  (best lap, fuel, ERS) even when strategy data is too thin. */
export function buildTrackRaceRecommendation(
  bucketRaceSessions: TelemetrySession[],
  bucketCompoundLifeStats: CompoundLifeStats[],
  bucketFuelStats: TrackFuelStats | null,
  options: TrackRaceRecommendationOptions = {},
): TrackRaceRecommendation | null {
  const allEntries = buildBucketEntries(bucketRaceSessions);
  if (allEntries.length === 0) return null;

  const totalLaps = allEntries[0].totalLaps;
  const entries = allEntries.filter((entry) => entry.totalLaps === totalLaps);
  // Strategy timing is race-distance sensitive in the F1 games: 25% and 50%
  // races scale tyre wear differently. Defensively re-bucket here so a broad
  // caller cannot leak tyre pace/wear evidence across distances.
  const strategyCompoundLifeStats =
    entries.length === allEntries.length
      ? bucketCompoundLifeStats
      : aggregateCompoundLife(entries.map((entry) => entry.session));
  const fullDistanceEntries = entries.filter((e) => e.isFullDistance);
  const representative = entries[0];
  const representativeTrackId =
    representative.session["session-info"]["track-id"];
  const representativeFormulaKey = getFormulaComparisonKey(
    representative.session["session-info"].formula,
    representative.session["game-year"],
  );
  const sameTrackPitLossEntries = buildBucketEntries(
    options.pitLossRaceSessions ?? bucketRaceSessions,
  ).filter((entry) => {
    if (
      !isSameTrack(
        entry.session["session-info"]["track-id"],
        representativeTrackId,
      )
    ) {
      return false;
    }
    return (
      getFormulaComparisonKey(
        entry.session["session-info"].formula,
        entry.session["game-year"],
      ) === representativeFormulaKey
    );
  });
  const pitLossEntries =
    sameTrackPitLossEntries.length > 0 ? sameTrackPitLossEntries : entries;

  // ── Best race-pace lap + compound + theoretical-best gap ────────────────
  const bestLap = bestRacePaceLapWithCompound(entries);
  const theoreticalBestMs = theoreticalBestFromRacePaceLaps(entries);
  const bestRaceLap: TrackBestRaceLap | null = bestLap
    ? {
        bestLapMs: bestLap.timeMs,
        compound: bestLap.compound,
        theoreticalBestMs,
        gapToTheoreticalMs:
          theoreticalBestMs > 0 && bestLap.timeMs > 0
            ? bestLap.timeMs - theoreticalBestMs
            : 0,
      }
    : null;

  // ── Race vs Quali delta (negative = race lap was faster) ────────────────
  const bestQuali = options.bestQualiLapMs ?? 0;
  const raceVsQualiDeltaMs =
    bestRaceLap && bestRaceLap.bestLapMs > 0 && bestQuali > 0
      ? bestRaceLap.bestLapMs - bestQuali
      : 0;

  // ── Avg ERS deployed (MJ/lap) across the bucket ─────────────────────────
  const ersValues = entries
    .map((e) => avgErsDeployMj(e.player))
    .filter((v) => v > 0);
  const avgErsMj =
    ersValues.length > 0
      ? ersValues.reduce((a, b) => a + b, 0) / ersValues.length
      : 0;

  // ── Recommended + alternative strategy ──────────────────────────────────
  // Synthesized from compound pace + wear stats (see synthesizeStrategies).
  // We don't replay the most common sequence, but projected wear does prefer
  // long-enough real stints from the same sequence slot when available. That
  // lets a Hard-Medium alternative use Hard-opening evidence without letting
  // one weird historical strategy dictate the whole recommendation shape.
  const { recommended, alternative } = synthesizeStrategies(
    strategyCompoundLifeStats,
    totalLaps,
    entries.length,
    fullDistanceEntries.length,
    entries,
    pitLossEntries,
    { requiresPitStop: entries.some(hasMandatoryPitStop) },
  );
  const wetStrategies = synthesizeWetStrategies(
    strategyCompoundLifeStats,
    totalLaps,
    entries.length,
    fullDistanceEntries.length,
    entries,
    pitLossEntries,
  );
  const hasEvidence = recommended != null || wetStrategies.length > 0;

  // ── Fuel targets ─────────────────────────────────────────────────────────
  // The bucket's fuel stats are the dry plan; wet laps get their own, since
  // Inters burn more per lap and a wet race would skew the dry load.
  const fuelTarget = toFuelTarget(bucketFuelStats);
  const wetFuelTarget = toFuelTarget(
    aggregateFuelData(bucketRaceSessions, "wet"),
  );

  // ── Since last race here ────────────────────────────────────────────────
  let sinceLastRace: TrackSinceLastRaceDelta | null = null;
  if (entries.length >= 2) {
    // entries follow input order (sessions are already date-sorted from the page).
    const latest = entries[entries.length - 1];
    const previous = entries[entries.length - 2];
    const latestBest = getBestLapTime(getRacePaceLaps(latest.player));
    const prevBest = getBestLapTime(getRacePaceLaps(previous.player));
    const latestWear = avgWearRate(latest.player);
    const prevWear = avgWearRate(previous.player);
    sinceLastRace = {
      bestLapDeltaMs:
        latestBest > 0 && prevBest > 0 ? latestBest - prevBest : 0,
      wearRateDelta: latestWear > 0 && prevWear > 0 ? latestWear - prevWear : 0,
    };
  }

  return {
    raceCount: entries.length,
    fullDistanceRaceCount: fullDistanceEntries.length,
    hasEvidence,
    bestRaceLap,
    raceVsQualiDeltaMs,
    avgErsDeployMj: avgErsMj,
    totalLaps,
    recommended,
    alternative,
    wetStrategies,
    fuelTarget,
    wetFuelTarget,
    sinceLastRace,
  };
}

/** Share above the measured burn from which the game's kg per lap is read as
 *  wrong for the circuit rather than cautious. Across 14 F1 26 circuits it
 *  sits 3-12% above (1-19% run by run), except Imola at 47%: the game kept
 *  F1 25's 1.61 kg/lap there while the 2026 car burns 1.10, so a full race
 *  of fuel shows as ten laps short on the slider. */
export const FUEL_GAME_LAPS_OFF = 0.25;

function toFuelTarget(stats: TrackFuelStats | null): TrackFuelTarget | null {
  return stats
    ? {
        recommendedDeltaLaps: stats.avgRecommendedFuelLaps,
        recommendedFuelKg: stats.avgRecommendedFuelKg,
        neededFuelKg: stats.neededFuelKg,
        gameMinFuelKg: stats.gameMinFuelKg,
        atGameMinimum: stats.atGameMinimum,
        realDeltaLaps: stats.recommendedRealLaps,
        gameKgPerLap: stats.gameKgPerLap,
        gameLapsOff:
          stats.gameKgPerLap / stats.burnRateKgPerLap - 1 > FUEL_GAME_LAPS_OFF,
        gameDeltaClimbPerLap: 1 - stats.burnRateKgPerLap / stats.gameKgPerLap,
        burnRateKgPerLap: stats.burnRateKgPerLap,
        startLapBurnKg: stats.startLapBurnKg,
        excessAtFinishLaps: stats.avgExcessAtFinishLaps,
        eligibleAttemptCount: stats.eligibleAttemptCount,
        consecutiveGreenPairCount: stats.consecutiveGreenPairCount,
        completedRaceCount: stats.completedRaceCount,
        confidence: stats.confidence,
      }
    : null;
}
