import type { DriverData } from "../types/telemetry";
import { sectorTimeMs } from "../utils/format";
import { isCompleteValidLap } from "../utils/stats/laps";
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

function bestValidLap(driver: DriverData) {
  const laps = driver["session-history"]?.["lap-history-data"] ?? [];
  let best: {
    lapNumber: number;
    ms: number;
    sectors: [number, number, number];
  } | null = null;
  laps.forEach((lap, index) => {
    if (!isCompleteValidLap(lap)) return;
    if (best && lap["lap-time-in-ms"] >= best.ms) return;
    best = {
      lapNumber: index + 1,
      ms: lap["lap-time-in-ms"],
      sectors: [
        sectorTimeMs(lap, 1),
        sectorTimeMs(lap, 2),
        sectorTimeMs(lap, 3),
      ],
    };
  });
  return best as {
    lapNumber: number;
    ms: number;
    sectors: [number, number, number];
  } | null;
}

export function buildQualiDriverCard(
  driver: DriverData,
  you: DriverData | undefined,
): QualiDriverCard {
  const laps = driver["session-history"]?.["lap-history-data"] ?? [];
  const best = bestValidLap(driver);
  const mine = you && you.index !== driver.index ? bestValidLap(you) : null;
  const sectors =
    best && best.sectors.every((ms) => ms > 0) ? best.sectors : null;
  const mySectors =
    mine && mine.sectors.every((ms) => ms > 0) ? mine.sectors : null;
  return {
    bestMs: best?.ms ?? null,
    sectors,
    bestLapNumber: best?.lapNumber ?? null,
    compound: best
      ? (getLapCompoundMap(driver).get(best.lapNumber) ?? null)
      : null,
    lapsRun: laps.filter((lap) => lap["lap-time-in-ms"] > 0).length,
    validLaps: laps.filter(isCompleteValidLap).length,
    deltaMs: best && mine ? best.ms - mine.ms : null,
    sectorDeltasMs:
      sectors && mySectors
        ? [
            sectors[0] - mySectors[0],
            sectors[1] - mySectors[1],
            sectors[2] - mySectors[2],
          ]
        : null,
  };
}
