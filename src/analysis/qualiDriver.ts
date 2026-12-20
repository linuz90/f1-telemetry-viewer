import type { DriverData } from "../types/telemetry";
import { sectorTimeMs } from "../utils/format";
import { hasCompleteLapTiming, isCompleteValidLap } from "../utils/stats/laps";
import {
  driverBestLapTimeMs,
  isRestrictedTelemetry,
} from "../utils/stats/drivers";
import { getLapCompoundMap } from "../utils/stats/tyres";

/**
 * One driver's qualifying for the Results drawer: their best lap and its
 * sectors, the tyre it was on and how much they ran, each figure set beside
 * yours.
 */
export interface QualiDriverCard {
  bestMs: number | null;
  /** Sector times of the best lap; null when it has no complete sectors. */
  sectors: [number, number, number] | null;
  bestLapNumber: number | null;
  compound: string | null;
  /** Timed laps, and how many of them were valid. */
  lapsRun: number;
  validLaps: number;
  /** Their best minus yours (ms); negative means they were quicker. */
  deltaMs: number | null;
  sectorDeltasMs: [number, number, number] | null;
}

/** The classified best lap (history's best valid lap when the export has
 *  none) and the history lap that set it, which lends its sectors. */
function bestLap(driver: DriverData) {
  const ms = driverBestLapTimeMs(driver) || null;
  const laps = driver["session-history"]?.["lap-history-data"] ?? [];
  const index =
    ms == null
      ? -1
      : laps.findIndex(
          (lap) =>
            isCompleteValidLap(lap) && Math.abs(lap["lap-time-in-ms"] - ms) < 1,
        );
  const lap = index >= 0 ? laps[index] : undefined;
  const sectors = lap
    ? ([1, 2, 3].map((s) => sectorTimeMs(lap, s as 1 | 2 | 3)) as [
        number,
        number,
        number,
      ])
    : null;
  return {
    ms,
    lapNumber: index >= 0 ? index + 1 : null,
    sectors: sectors?.every((t) => t > 0) ? sectors : null,
  };
}

export function buildQualiDriverCard(
  driver: DriverData,
  you: DriverData | undefined,
): QualiDriverCard {
  const laps = driver["session-history"]?.["lap-history-data"] ?? [];
  const best = bestLap(driver);
  const mine = you && you.index !== driver.index ? bestLap(you) : null;
  return {
    bestMs: best.ms,
    sectors: best.sectors,
    bestLapNumber: best.lapNumber,
    // A Restricted rival's tyre isn't in the save.
    compound:
      best.lapNumber != null && !isRestrictedTelemetry(driver)
        ? (getLapCompoundMap(driver).get(best.lapNumber) ?? null)
        : null,
    lapsRun: laps.filter(hasCompleteLapTiming).length,
    validLaps: laps.filter(isCompleteValidLap).length,
    deltaMs: best.ms != null && mine?.ms != null ? best.ms - mine.ms : null,
    sectorDeltasMs:
      best.sectors && mine?.sectors
        ? [
            best.sectors[0] - mine.sectors[0],
            best.sectors[1] - mine.sectors[1],
            best.sectors[2] - mine.sectors[2],
          ]
        : null,
  };
}
