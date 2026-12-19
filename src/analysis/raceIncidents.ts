import type {
  DriverData,
  RaceControlEvent,
  TelemetrySession,
} from "../types/telemetry";
import { hasCompleteLapTiming } from "../utils/stats/laps";

/**
 * Race-control incidents worth reviewing in Lap telemetry: two cars in one
 * place, each on its own recorded lap, compared at the spot it happened.
 */

/** Messages that put two cars side by side at one spot on the lap. */
const INCIDENT_TYPES = new Set(["COLLISION", "OVERTAKE"]);

export interface IncidentLap {
  driverIndex: number;
  lapNumber: number;
}

export interface RaceIncident {
  /**
   * The cars' own laps where they could be told, the focused driver first
   * when involved. A car whose lap cannot be told is left out.
   */
  laps: IncidentLap[];
  /** Lap distance of the first involved car when the message fired. */
  distanceM: number;
}

export function raceIncident(
  session: TelemetrySession,
  event: RaceControlEvent,
  focusedDriverIndex?: number,
): RaceIncident | null {
  if (!INCIDENT_TYPES.has(event["message-type"])) return null;
  // A swap with a car in the pit lane is a pit stop, not a pass.
  if (event["overtaker-pitting"] || event["overtaken-pitting"]) return null;
  const involved = event["involved-drivers"];
  const distanceM = event["lap-distance"];
  if (involved?.length !== 2 || typeof distanceM !== "number") return null;
  if (!Number.isFinite(distanceM)) return null;

  const ownLaps = carLaps(session, event, distanceM);
  const laps = involved.flatMap((driverIndex, i) => {
    const lapNumber = ownLaps[i];
    return lapNumber === null ? [] : [{ driverIndex, lapNumber }];
  });
  if (laps.length === 0) return null;
  if (laps.length === 2 && laps[1].driverIndex === focusedDriverIndex)
    laps.reverse();
  return { laps, distanceM };
}

function isLapNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1;
}

/**
 * Each involved car's own lap, or null where it cannot be told. Pits n'
 * Giggles' incident viewer branch stores them (`car-laps`, null for an
 * unknown car); `lap-number` is the leader's lap, not the cars'. A lap it
 * leaves out comes from the lap history: see `inferLap()`.
 */
function carLaps(
  session: TelemetrySession,
  event: RaceControlEvent,
  distanceM: number,
): (number | null)[] {
  const stored = event["car-laps"];
  const laps = event["involved-drivers"].map((_, i) => {
    const lap = Array.isArray(stored) ? stored[i] : undefined;
    return isLapNumber(lap) ? lap : null;
  });
  if (laps.every((lap) => lap !== null)) return laps;

  const leaderLap = event["lap-number"];
  if (!isLapNumber(leaderLap)) return laps;
  // Nobody can be behind the leader's first lap.
  if (leaderLap === 1) return laps.map((lap) => lap ?? 1);
  const trackLengthM = session["session-info"]?.["track-length"];
  if (!(trackLengthM > 0)) return laps;

  const drivers = session["classification-data"] ?? [];
  const times = event["involved-drivers"].map((index) =>
    timedLaps(drivers.find((driver) => driver.index === index)),
  );
  const fraction = Math.min(1, Math.max(0, distanceM / trackLengthM));
  const context: InferContext = {
    leaderLap,
    fraction,
    allTimes: drivers.map(timedLaps),
  };
  // A car whose lap is known pins the moment the other car is matched to.
  let anchorMs = laps
    .map((lap, i) =>
      lap === null ? undefined : passMs(times[i], lap, fraction),
    )
    .find((ms) => ms !== undefined);
  return laps.map((lap, i) => {
    if (lap !== null) return lap;
    const inferred = inferLap(times[i], context, anchorMs);
    if (inferred !== null && anchorMs === undefined)
      anchorMs = passMs(times[i], inferred, fraction);
    return inferred;
  });
}

interface InferContext {
  leaderLap: number;
  /** How far round the lap the incident was, 0 to 1. */
  fraction: number;
  allTimes: number[][];
}

/**
 * A car's own lap from race time, summed from lap times (flashbacks and
 * pauses drop out, unlike the wall clock). With a moment pinned by the other
 * car, it is the lap that put this car at the spot closest to that moment,
 * whole laps apart for a car being lapped. Without one, it is the lap that
 * put it there while the leader drove the message's lap: between the first
 * car starting that lap and the first starting the next. A car still
 * finishing the lap before while the leader has crossed the line is the
 * common case, about one incident in six. A lap whose passage lands more than
 * half a lap from that moment is not the car's: its history was cut short,
 * so it is left out rather than guessed.
 */
function inferLap(
  times: readonly number[],
  { leaderLap, fraction, allTimes }: InferContext,
  anchorMs: number | undefined,
): number | null {
  const firstStartMs = (lap: number) => {
    const starts = allTimes
      .map((driverTimes) => lapStartMs(driverTimes, lap))
      .filter((start): start is number => start !== undefined);
    return starts.length > 0 ? Math.min(...starts) : undefined;
  };
  const windowStart = firstStartMs(leaderLap) ?? 0;
  const windowEnd = firstStartMs(leaderLap + 1);
  const missMs = (atMs: number) =>
    anchorMs !== undefined
      ? Math.abs(atMs - anchorMs)
      : atMs < windowStart
        ? windowStart - atMs
        : windowEnd !== undefined && atMs >= windowEnd
          ? atMs - windowEnd
          : 0;
  let best: { lap: number; missMs: number } | undefined;
  // From the leader's lap down: no car is ahead of the leader, and on a tie
  // the later lap wins.
  for (let lap = leaderLap; lap >= 1; lap--) {
    const atMs = passMs(times, lap, fraction);
    const duration = lapDurationMs(times, lap);
    if (atMs === undefined || duration === undefined) continue;
    const miss = missMs(atMs);
    if (miss > duration / 2) continue;
    if (!best || miss < best.missMs) best = { lap, missMs: miss };
  }
  return best?.lap ?? null;
}

/**
 * Lap times in ms up to the first lap without full timing: a partial sector
 * fragment counted as a lap would shift every later lap's start.
 */
function timedLaps(driver: DriverData | undefined): number[] {
  const times: number[] = [];
  for (const lap of driver?.["session-history"]?.["lap-history-data"] ?? []) {
    if (!hasCompleteLapTiming(lap)) break;
    times.push(lap["lap-time-in-ms"]);
  }
  return times;
}

/** Race time (ms of driving, from the start) at which a car began this lap. */
function lapStartMs(times: readonly number[], lap: number): number | undefined {
  if (lap - 1 > times.length) return undefined;
  let total = 0;
  for (let i = 0; i < lap - 1; i++) total += times[i];
  return total;
}

/**
 * A lap's time; a lap still running when the save ended, or the car stopped,
 * borrows the lap before's.
 */
function lapDurationMs(
  times: readonly number[],
  lap: number,
): number | undefined {
  return times[lap - 1] ?? times[lap - 2];
}

/** When a car passed `fraction` of the way round this lap. */
function passMs(
  times: readonly number[],
  lap: number,
  fraction: number,
): number | undefined {
  const start = lapStartMs(times, lap);
  const duration = lapDurationMs(times, lap);
  return start === undefined || duration === undefined
    ? undefined
    : start + fraction * duration;
}
