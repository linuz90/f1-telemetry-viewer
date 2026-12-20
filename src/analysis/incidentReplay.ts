import type { RaceControlEvent, TelemetrySession } from "../types/telemetry";
import type { LapTrace } from "../utils/lapRecording/types";
import { lowerBound, valueAt, type PreparedLap } from "./lapTelemetryAnalysis";
import { driverRaceClock, raceIncident } from "./raceIncidents";

/**
 * An incident replayed in race time: every car near the spot, where it was
 * and what it was doing at the same moment, across lap lines. Lap telemetry
 * lines laps up by distance, which suits comparing driving; an incident needs
 * the moment, so this lines cars up by the race clock (lap starts summed from
 * the lap history, plus each lap's own clock).
 */

/** The run-up a replay opens with, where the moves that led to it are. */
export const REPLAY_BEFORE_S = 10;
/** The aftermath. */
export const REPLAY_AFTER_S = 5;
/** Cars within this lap distance of the spot at the moment join the replay. */
const NEARBY_M = 250;
/** Beyond the two involved cars, the closest: each car costs a lap trace or two to load. */
const MAX_NEARBY_CARS = 4;
/**
 * How far the first car's own passage of the spot may move the lap
 * history's estimate of the moment (pit laps put it seconds out), and so how
 * much wider than the window laps are loaded.
 */
const MOMENT_SLACK_S = 8;

export interface ReplayCarPlan {
  driverIndex: number;
  name: string;
  isPlayer: boolean;
  /** Named in the race-control message. */
  involved: boolean;
  /** Recorded laps that overlap the replay window, in order. */
  laps: number[];
}

export interface ReplayPlan {
  /** Race time of the message, seconds from the start (an estimate until refined). */
  momentS: number;
  distanceM: number;
  /** The involved cars first, the focused driver leading. */
  cars: ReplayCarPlan[];
}

/**
 * Which cars and laps an incident's replay needs. `recordedLaps` lists the
 * laps the recording holds for a car, complete or not: a car that crashed out
 * has only part of its last lap, and that part is the incident.
 */
export function planIncidentReplay(
  session: TelemetrySession,
  event: RaceControlEvent,
  focusedDriverIndex: number | undefined,
  recordedLaps: (driverIndex: number) => readonly number[],
): ReplayPlan | null {
  const incident = raceIncident(session, event, focusedDriverIndex);
  const trackLengthM = session["session-info"]?.["track-length"];
  if (!incident || incident.momentS === undefined || !(trackLengthM > 0))
    return null;
  const { momentS, distanceM } = incident;
  const from = momentS - REPLAY_BEFORE_S - MOMENT_SLACK_S;
  const to = momentS + REPLAY_AFTER_S + MOMENT_SLACK_S;
  const drivers = session["classification-data"] ?? [];

  const lapsInWindow = (driverIndex: number) => {
    const clock = driverRaceClock(
      drivers.find((driver) => driver.index === driverIndex),
    );
    const recorded = new Set(recordedLaps(driverIndex));
    const laps: number[] = [];
    for (let lap = 1; ; lap += 1) {
      const start = clock.lapStartS(lap);
      if (start === undefined || start > to) break;
      const end = start + (clock.lapTimeS(lap) ?? Number.POSITIVE_INFINITY);
      if (end >= from && recorded.has(lap)) laps.push(lap);
    }
    return laps;
  };
  const carPlan = (driverIndex: number, involved: boolean): ReplayCarPlan => {
    const driver = drivers.find((entry) => entry.index === driverIndex);
    return {
      driverIndex,
      name: driver?.["driver-name"] ?? `Car ${driverIndex}`,
      isPlayer: !!driver?.["is-player"],
      involved,
      laps: lapsInWindow(driverIndex),
    };
  };

  const involved = [...event["involved-drivers"]];
  if (involved[1] === focusedDriverIndex) involved.reverse();
  const nearby = drivers
    .filter((driver) => !involved.includes(driver.index))
    .map((driver) => ({
      driver,
      offM: offFromSpotM(driver, momentS, distanceM, trackLengthM),
    }))
    .filter(
      (entry): entry is { driver: (typeof drivers)[number]; offM: number } =>
        entry.offM !== undefined && entry.offM <= NEARBY_M,
    )
    .sort((a, b) => a.offM - b.offM)
    .map(({ driver }) => carPlan(driver.index, false))
    .filter((car) => car.laps.length > 0)
    .slice(0, MAX_NEARBY_CARS);

  return {
    momentS,
    distanceM,
    cars: [...involved.map((index) => carPlan(index, true)), ...nearby],
  };
}

/** How far round the lap a car was from the spot at a race time, by its lap history. */
function offFromSpotM(
  driver: TelemetrySession["classification-data"][number],
  atS: number,
  spotM: number,
  trackLengthM: number,
): number | undefined {
  const clock = driverRaceClock(driver);
  for (let lap = 1; ; lap += 1) {
    const start = clock.lapStartS(lap);
    const time = clock.lapTimeS(lap);
    if (start === undefined || time === undefined || start > atS)
      return undefined;
    if (atS < start + time) {
      const d = ((atS - start) / time) * trackLengthM;
      const off = Math.abs(d - spotM);
      return Math.min(off, trackLengthM - off);
    }
  }
}

/** One car through the replay, sample by sample in race time. */
export interface CarTimeline {
  trackLengthM: number;
  /** Race seconds, strictly increasing. */
  t: Float64Array;
  lap: Int16Array;
  /** Lap distance, metres. */
  d: Float64Array;
  /** Game world position, when the recording has it. */
  x?: Float64Array;
  z?: Float64Array;
  /** Heading, radians in the world frame, when recorded. */
  yaw?: Float64Array;
  speed: Float64Array;
  throttle: Float64Array;
  brake: Float64Array;
  steering: Float64Array;
  gear: Float64Array;
}

export interface TimedLap {
  lapNumber: number;
  /** Race time the lap began, seconds. */
  startS: number;
  lap: PreparedLap;
}

/**
 * A car's laps joined on the race clock. Each prepared lap's first and last
 * points are the lines it was stretched to, not samples, so they are left out:
 * a lap a crash cut short would otherwise jump to the line.
 */
export function buildCarTimeline(
  laps: readonly TimedLap[],
): CarTimeline | null {
  const rows: number[] = [];
  const sources: { lap: TimedLap; index: number }[] = [];
  let lastT = Number.NEGATIVE_INFINITY;
  for (const timed of [...laps].sort((a, b) => a.startS - b.startS)) {
    const n = timed.lap.d.length;
    for (let i = 1; i < n - 1; i += 1) {
      const t = timed.startS + timed.lap.t[i];
      // Clocks can overlap by a few samples at the line.
      if (!(t > lastT)) continue;
      rows.push(t);
      sources.push({ lap: timed, index: i });
      lastT = t;
    }
  }
  if (rows.length < 2) return null;
  const take = (pick: (lap: PreparedLap) => ArrayLike<number> | undefined) => {
    if (sources.some(({ lap }) => !pick(lap.lap))) return undefined;
    return Float64Array.from(
      sources,
      ({ lap, index }) => pick(lap.lap)![index],
    );
  };
  return {
    trackLengthM: sources[0].lap.lap.trackLengthM,
    t: Float64Array.from(rows),
    lap: Int16Array.from(sources, ({ lap }) => lap.lapNumber),
    d: take((lap) => lap.d)!,
    x: take((lap) => lap.position?.x),
    z: take((lap) => lap.position?.z),
    yaw: take((lap) => lap.yaw),
    speed: take((lap) => lap.speed)!,
    throttle: take((lap) => lap.throttle)!,
    brake: take((lap) => lap.brake)!,
    steering: take((lap) => lap.steering)!,
    gear: take((lap) => lap.gear)!,
  };
}

export interface CarState {
  lap: number;
  d: number;
  x?: number;
  z?: number;
  yaw?: number;
  speed: number;
  throttle: number;
  brake: number;
  steering: number;
  gear: number;
}

/** Where a car was at a race time; null outside what was recorded. */
export function carStateAt(
  timeline: CarTimeline,
  atS: number,
): CarState | null {
  const { t } = timeline;
  const n = t.length;
  if (atS < t[0] || atS > t[n - 1]) return null;
  const j = Math.max(1, lowerBound(t, atS));
  const i = j - 1;
  const w = t[j] === t[i] ? 0 : (atS - t[i]) / (t[j] - t[i]);
  const mix = (values: Float64Array) => values[i] + (values[j] - values[i]) * w;
  // Across the line distance runs on past the lap's end into the next lap.
  const crossing = timeline.lap[j] === timeline.lap[i] + 1;
  const runOn = crossing
    ? timeline.d[i] +
      (timeline.d[j] + timeline.trackLengthM - timeline.d[i]) * w
    : mix(timeline.d);
  const past = crossing && runOn >= timeline.trackLengthM;
  const d = past ? runOn - timeline.trackLengthM : runOn;
  const lap = crossing
    ? timeline.lap[past ? j : i]
    : timeline.lap[w < 0.5 ? i : j];
  let yaw: number | undefined;
  if (timeline.yaw) {
    // Each lap's yaw is unwrapped on its own, so take the short way round.
    const a = timeline.yaw[i];
    const b = timeline.yaw[j];
    const turn = b - a - 2 * Math.PI * Math.round((b - a) / (2 * Math.PI));
    yaw = a + turn * w;
  }
  return {
    lap,
    d,
    x: timeline.x && mix(timeline.x),
    z: timeline.z && mix(timeline.z),
    yaw,
    speed: mix(timeline.speed),
    throttle: mix(timeline.throttle),
    brake: mix(timeline.brake),
    steering: mix(timeline.steering),
    // A step: blending two gears would invent one.
    gear: timeline.gear[w < 0.5 ? i : j],
  };
}

/**
 * The race time a car passed a lap distance, nearest an estimate: the
 * message's moment from the first involved car's own samples, which the lap
 * history only puts within a few tenths.
 */
export function passageNear(
  timeline: CarTimeline,
  distanceM: number,
  estimateS: number,
): number | undefined {
  const { t, d, lap, trackLengthM } = timeline;
  let best: number | undefined;
  for (let i = 1; i < t.length; i += 1) {
    // Across the line, distance runs on past the lap's end as in `carStateAt`.
    const crossing = lap[i] === lap[i - 1] + 1;
    if (lap[i] !== lap[i - 1] && !crossing) continue;
    const end = crossing ? d[i] + trackLengthM : d[i];
    const target =
      crossing && distanceM < d[i - 1] ? distanceM + trackLengthM : distanceM;
    if (!(d[i - 1] <= target && target <= end)) continue;
    const w = end === d[i - 1] ? 0 : (target - d[i - 1]) / (end - d[i - 1]);
    const at = t[i - 1] + (t[i] - t[i - 1]) * w;
    if (
      Math.abs(at - estimateS) <= MOMENT_SLACK_S &&
      (best === undefined ||
        Math.abs(at - estimateS) < Math.abs(best - estimateS))
    )
      best = at;
  }
  return best;
}

/**
 * A lap without an official time (a crash or the save's end cut it short)
 * keeps its recorded clock: `prepareLap()` stretches a lap's clock to reach
 * its lap time at the line, which such a lap never got to.
 */
export function withRecordedClock(
  lap: PreparedLap,
  trace: LapTrace,
): PreparedLap {
  const distance = trace.lap_distance;
  const clock = trace.lap_time_ms;
  if (!distance || !clock) return lap;
  const ds: number[] = [];
  const ts: number[] = [];
  for (let i = 0; i < distance.length; i += 1) {
    if (!(distance[i] > (ds.at(-1) ?? Number.NEGATIVE_INFINITY))) continue;
    if (!Number.isFinite(clock[i])) continue;
    ds.push(distance[i]);
    ts.push(clock[i] / 1000);
  }
  if (ds.length < 2) return lap;
  return { ...lap, t: Float64Array.from(lap.d, (d) => valueAt(ds, ts, d)) };
}
