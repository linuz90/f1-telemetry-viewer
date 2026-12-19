import type {
  DriverData,
  RaceControlEvent,
  TelemetrySession,
} from "../types/telemetry";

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
  /** Both cars' own laps, the focused driver first when involved. */
  laps: [IncidentLap, IncidentLap];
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

  const ownLaps =
    recordedCarLaps(event) ?? lapsFromTiming(session, event, distanceM);
  if (!ownLaps) return null;
  const laps: [IncidentLap, IncidentLap] = [
    { driverIndex: involved[0], lapNumber: ownLaps[0] },
    { driverIndex: involved[1], lapNumber: ownLaps[1] },
  ];
  if (laps[1].driverIndex === focusedDriverIndex) laps.reverse();
  return { laps, distanceM };
}

function isLapNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1;
}

/**
 * Each car's own lap, as Pits n' Giggles stores it from its incident viewer
 * branch on (`car-laps`, in `involved-drivers` order). `lap-number` alone is
 * the leader's lap, not the cars'.
 */
function recordedCarLaps(event: RaceControlEvent): [number, number] | null {
  const carLaps = event["car-laps"];
  if (!Array.isArray(carLaps) || carLaps.length !== 2) return null;
  const [first, second] = carLaps;
  return isLapNumber(first) && isLapNumber(second) ? [first, second] : null;
}

/** Completed lap times in ms, up to the first lap without one. */
function completedLapTimes(driver: DriverData | undefined): number[] {
  const times: number[] = [];
  for (const lap of driver?.["session-history"]?.["lap-history-data"] ?? []) {
    const ms = lap["lap-time-in-ms"];
    if (!(ms > 0)) break;
    times.push(ms);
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
 * When a car passed `fraction` of the way round this lap. A lap still running
 * when the save ended, or the car stopped, borrows the lap before's time.
 */
function passMs(
  times: readonly number[],
  lap: number,
  fraction: number,
): number | undefined {
  const start = lapStartMs(times, lap);
  const duration = times[lap - 1] ?? times[lap - 2];
  return start === undefined || duration === undefined
    ? undefined
    : start + fraction * duration;
}

/**
 * Each car's own lap for saves without `car-laps`. The message carries the
 * leader's lap, so the incident happened while the leader drove it: between
 * the first car starting that lap and the first starting the next, in race
 * time summed from lap times (flashbacks and pauses drop out, unlike the wall
 * clock). The first car's lap is the one that put it at the spot inside that
 * window; the second car's, the one that put it there at the closest time,
 * whole laps apart for a car being lapped. A car still on the lap before
 * while the leader has already crossed the line is the common case, about one
 * incident in six.
 */
function lapsFromTiming(
  session: TelemetrySession,
  event: RaceControlEvent,
  distanceM: number,
): [number, number] | null {
  const leaderLap = event["lap-number"];
  const trackLengthM = session["session-info"]?.["track-length"];
  if (!isLapNumber(leaderLap) || !(trackLengthM > 0)) return null;
  const drivers = session["classification-data"] ?? [];
  const timesOf = (index: number) =>
    completedLapTimes(drivers.find((driver) => driver.index === index));
  const allTimes = drivers.map((driver) => completedLapTimes(driver));
  const firstStartMs = (lap: number) => {
    const starts = allTimes
      .map((times) => lapStartMs(times, lap))
      .filter((start): start is number => start !== undefined);
    return starts.length > 0 ? Math.min(...starts) : undefined;
  };
  const windowStart = firstStartMs(leaderLap) ?? 0;
  const windowEnd = firstStartMs(leaderLap + 1);
  const fraction = Math.min(1, Math.max(0, distanceM / trackLengthM));
  const [firstIndex, secondIndex] = event["involved-drivers"];

  const firstTimes = timesOf(firstIndex);
  let first: { lap: number; atMs: number; missMs: number } | undefined;
  for (let lap = leaderLap; lap >= 1; lap--) {
    const atMs = passMs(firstTimes, lap, fraction);
    if (atMs === undefined) continue;
    const missMs =
      atMs < windowStart
        ? windowStart - atMs
        : windowEnd !== undefined && atMs >= windowEnd
          ? atMs - windowEnd
          : 0;
    if (!first || missMs < first.missMs) first = { lap, atMs, missMs };
  }
  if (!first) return null;

  const secondTimes = timesOf(secondIndex);
  let second: { lap: number; offMs: number } | undefined;
  for (let lap = 1; lap <= leaderLap + 1; lap++) {
    const atMs = passMs(secondTimes, lap, fraction);
    if (atMs === undefined) continue;
    const offMs = Math.abs(atMs - first.atMs);
    if (!second || offMs < second.offMs) second = { lap, offMs };
  }
  return second ? [first.lap, second.lap] : null;
}
