import type { RaceControlEvent, TelemetrySession } from "../types/telemetry";
import { isStandingStart } from "../utils/lapRecording/reader";
import { curveAcross } from "./carMotion";
import type {
  LapTrace,
  LapRecordingManifest,
  RecordedLap,
  RecordedDriver,
} from "../utils/lapRecording/types";
import {
  ersCapacityJ,
  fillGaps,
  prepareLap,
  lowerBound,
  valueAt,
  RECORDED_MIN_SHARE,
  type PreparedLap,
} from "./lapTelemetryAnalysis";
import { driverRaceClock, raceIncident } from "./raceIncidents";

/**
 * An incident replayed in time: every car near the spot, where it was and
 * what it was doing at the same moment, across lap lines. Lap telemetry lines
 * laps up by distance, which suits comparing driving; an incident needs the
 * moment, so this lines cars up by the game's frame numbers. Older recordings
 * have none and use the race clock (lap starts summed from the lap history,
 * plus each lap's own clock).
 */

/** The run-up a replay opens with, where the moves that led to it are. */
export const REPLAY_BEFORE_S = 10;
/** The aftermath. */
export const REPLAY_AFTER_S = 5;
/** Cars within this lap distance of the involved cars at the moment join the replay. */
const NEARBY_M = 250;
/** Beyond the two involved cars, the closest. */
const MAX_NEARBY_CARS = 4;
/**
 * The lap history places a car only roughly (an even pace round the lap),
 * so twice the cars, from twice as far, are loaded, and their own samples
 * then pick the closest. Each costs a lap trace or two.
 */
const NEARBY_CANDIDATES = 8;
const NEARBY_CANDIDATE_M = 500;
/**
 * How far the first car's own passage of the spot may move the lap
 * history's estimate of the moment (pit laps put it seconds out), and so how
 * much wider than the window laps are loaded.
 */
export const MOMENT_SLACK_S = 20;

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
  /**
   * Race time of the message, seconds from the start (an estimate until
   * refined). Undefined when only its frame is known.
   */
  momentS?: number;
  /** The game's frame the message was logged on, when the save has it. */
  frame?: number;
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
  if (!incident || !(trackLengthM > 0)) return null;
  const { momentS, frame, distanceM } = incident;
  if (momentS === undefined && frame === undefined) return null;
  // An overtake can open on a pass up to the slack again before its message.
  const passSearchS = event["message-type"] === "OVERTAKE" ? MOMENT_SLACK_S : 0;
  const drivers = session["classification-data"] ?? [];

  // An involved car's own lap is kept whatever its estimated end: a borrowed
  // lap time (a car that stopped on it) can end it before the moment.
  const incidentLap = new Map(
    incident.laps.map((lap) => [lap.driverIndex, lap.lapNumber]),
  );
  const lapsInWindow = (driverIndex: number) => {
    const recorded = new Set(recordedLaps(driverIndex));
    const own = incidentLap.get(driverIndex);
    const laps = new Set<number>();
    // By frame, a car's own lap and the ones either side of it hold the window.
    if (frame !== undefined && own !== undefined)
      for (const lap of [own - 1, own, own + 1])
        if (recorded.has(lap)) laps.add(lap);
    if (momentS === undefined) return [...laps];
    const from = momentS - REPLAY_BEFORE_S - MOMENT_SLACK_S - passSearchS;
    const to = momentS + REPLAY_AFTER_S + MOMENT_SLACK_S;
    const clock = driverRaceClock(
      drivers.find((driver) => driver.index === driverIndex),
    );
    for (let lap = 1; ; lap += 1) {
      const start = clock.lapStartS(lap);
      if (start === undefined || start > to) break;
      const end = start + (clock.lapTimeS(lap) ?? Number.POSITIVE_INFINITY);
      if ((end >= from || lap === own) && recorded.has(lap)) laps.add(lap);
    }
    return [...laps].sort((a, b) => a - b);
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
      offM:
        momentS === undefined
          ? undefined
          : offFromSpotM(driver, momentS, distanceM, trackLengthM),
    }))
    .filter(
      (entry): entry is { driver: (typeof drivers)[number]; offM: number } =>
        entry.offM !== undefined && entry.offM <= NEARBY_CANDIDATE_M,
    )
    .sort((a, b) => a.offM - b.offM)
    .map(({ driver }) => carPlan(driver.index, false))
    .filter((car) => car.laps.length > 0)
    .slice(0, NEARBY_CANDIDATES);

  return {
    momentS,
    frame,
    distanceM,
    cars: [...involved.map((index) => carPlan(index, true)), ...nearby],
  };
}

/**
 * The involved cars, then the planned nearby ones that their own samples put
 * closest to the involved cars at the moment (to the spot when neither was
 * recorded then), up to the limit.
 */
export function keepNearestCars<
  Car extends { involved: boolean; timeline: CarTimeline | null },
>(
  cars: readonly Car[],
  momentS: number,
  spotM: number,
  trackLengthM: number,
): Car[] {
  const around = (d: number, from: number) => {
    const off = Math.abs(d - from) % trackLengthM;
    return Math.min(off, trackLengthM - off);
  };
  const involved = cars.filter((car) => car.involved);
  const anchors = involved.flatMap((car) => {
    const state = car.timeline && carStateAt(car.timeline, momentS);
    return state ? [state.d] : [];
  });
  if (anchors.length === 0) anchors.push(spotM);
  const nearby = cars
    .filter((car) => !car.involved)
    .flatMap((car) => {
      const state = car.timeline && carStateAt(car.timeline, momentS);
      if (!state) return [];
      const offM = Math.min(...anchors.map((d) => around(state.d, d)));
      return offM <= NEARBY_M ? [{ car, offM }] : [];
    })
    .sort((a, b) => a.offM - b.offM)
    .slice(0, MAX_NEARBY_CARS)
    .map(({ car }) => car);
  return [...involved, ...nearby];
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

/** One car through the replay, sample by sample. */
export interface CarTimeline {
  trackLengthM: number;
  /**
   * Seconds, strictly increasing: from the incident's frame, or race time in a
   * recording without frame numbers.
   */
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
  rpm?: Float64Array;
  /** Charge left in the battery, 0 to 1. Unset without its sensor. */
  battery?: Float64Array;
  /** The game's deploy mode (`ersModeLabel`). Unset without its sensor. */
  ersMode?: Float64Array;
  /**
   * Samples further apart than this are a stretch nobody recorded, or in race
   * time a car that stood still, which left none.
   */
  maxGapS?: number;
  /** Raw frame IDs, aligned with t after flashbacks have been cut out. */
  frames?: Float64Array;
  /** A game frame inside a flashback cannot be recovered by interpolation. */
  cuts?: ReadonlyMap<number, number>;
  /** A held position can keep a marker visible, but cannot measure clearance. */
  recordedPose?: Uint8Array;
}

/** A lap a crash or the save's end cut short has no official time: its clock's last value stands in. */
export function lastClockMs(trace: LapTrace): number {
  const clock = trace.lap_time_ms;
  let last = 0;
  if (clock) for (const value of clock) if (value > last) last = value;
  return last;
}

/** The same repaired lap clock for Race control and full-session playback. */
export function prepareReplayLap(
  manifest: LapRecordingManifest,
  driver: RecordedDriver,
  lap: RecordedLap,
  trace: LapTrace,
) {
  try {
    return prepareLap(
      trace,
      {
        key: `${driver.index}~${lap.lapNumber}`,
        driverName: driver.name,
        isPlayer: manifest.playerIndex === driver.index,
        sessionType: manifest.type,
        lapNumber: lap.lapNumber,
        standingStart: isStandingStart(lap, manifest.type),
        lapTimeMs: lap.lapTime ?? lastClockMs(trace),
        untimed: lap.lapTime === null,
        sectorEndsMs: lap.sectorEndsMs,
        ersMaxCapacityJ: manifest.ersMaxCapacityJ,
      },
      manifest.trackLengthM,
      manifest.sectorStartsM,
    );
  } catch {
    // A very short fragment may not have two usable samples.
    return null;
  }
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
    maxGapS: MAX_RACE_GAP_S,
    t: Float64Array.from(rows),
    lap: Int16Array.from(sources, ({ lap }) => lap.lapNumber),
    d: take((lap) => lap.d)!,
    x: take((lap) => lap.position?.x),
    z: take((lap) => lap.position?.z),
    yaw: take((lap) => lap.yaw),
    speed: Float64Array.from(sources, ({ lap: { lap }, index }) =>
      lap.missingSpeed?.[index] ? NaN : lap.speed[index],
    ),
    throttle: take((lap) => lap.throttle)!,
    brake: take((lap) => lap.brake)!,
    steering: take((lap) => lap.steering)!,
    gear: take((lap) => lap.gear)!,
    rpm: take((lap) => (lap.recorded?.rpm ? lap.rpm : undefined)),
    battery: take((lap) => (lap.ersRecorded.store ? lap.ersJ : undefined))?.map(
      (joules) => joules / ersCapacityJ(sources[0].lap.lap.context),
    ),
    ersMode: take((lap) => (lap.ersRecorded.mode ? lap.ersMode : undefined)),
  };
}

/** A recorded lap as it is: `prepareLap` drops samples of a car that stops or reverses. */
export interface RawLap {
  lapNumber: number;
  trace: LapTrace;
}

/** Longest gap between samples a car is drawn through. Judgement. */
export const MAX_FRAME_GAP_S = 0.25;
/**
 * And in race time, whose recordings lose half a second for the whole field
 * at once. Along a curve a car stays within 0.5 m of where it was in 19 of 20
 * holes of 0.75 s. In 3 s that is 8 m, so past this it isn't drawn.
 */
export const MAX_RACE_GAP_S = 1;
/** No frame takes this long: the game corrected the lap timer. */
const MAX_FRAME_MS = 100;
/** Nor this little (500 fps): a timer that barely moved over many frames crossed a flashback's gap. */
const MIN_FRAME_MS = 2;
/** The frames around the incident that frame length is measured on, about the replay's own window. */
const FRAMES_BEFORE = 900;
const FRAMES_AFTER = 600;

/**
 * How long one game frame lasted around the incident, from the cars' lap
 * timers. Measured from one timer change to the next: online the timer often
 * repeats a value and then moves two frames at once, a low telemetry rate
 * samples every few frames, and on the grid the timer stands at 0.
 */
function msPerFrame(
  laps: readonly RawLap[],
  eventFrame: number,
): number | undefined {
  let ms = 0;
  let count = 0;
  for (const { trace } of laps) {
    const { frame_id: frames, lap_time_ms: timer } = trace;
    if (!frames || !timer) continue;
    let last = lowerBound(frames, eventFrame - FRAMES_BEFORE);
    const end = lowerBound(frames, eventFrame + FRAMES_AFTER);
    for (let i = last + 1; i < end; i += 1) {
      const stepMs = timer[i] - timer[last];
      if (stepMs === 0) continue;
      const step = frames[i] - frames[last];
      // A timer leaving 0 says nothing about the frames it stood through.
      const fromRest = timer[last] === 0;
      last = i;
      if (fromRest || !(step > 0)) continue;
      // Too long, too short or backwards is a recording gap, a flashback
      // or a timer correction, not frames going by.
      const frameMs = stepMs / step;
      if (stepMs > MAX_FRAME_GAP_S * 1000) continue;
      if (!(frameMs >= MIN_FRAME_MS && frameMs <= MAX_FRAME_MS)) continue;
      ms += stepMs;
      count += step;
    }
  }
  return count > 0 ? ms / count : undefined;
}

/** Whether any of these laps has samples around the incident's frame, where frame length is measured. */
export function recordedAround(
  laps: readonly RawLap[],
  eventFrame: number,
): boolean {
  return laps.some(({ trace }) => {
    const frames = trace.frame_id;
    if (!frames) return false;
    const i = lowerBound(frames, eventFrame - FRAMES_BEFORE);
    return i < frames.length && frames[i] < eventFrame + FRAMES_AFTER;
  });
}

/**
 * Each car's timeline from the game's frame numbers, in seconds from the
 * incident's frame. Two samples with the same number are the same instant,
 * so nothing is estimated between cars, and a car may stand still or
 * reverse. A flashback drops what it undid while the numbers count on; that
 * empty stretch is cut out.
 */
export function buildFrameTimelines(
  cars: readonly (readonly RawLap[])[],
  incident: FramedIncident,
): (CarTimeline | null)[] {
  const timeline = frameTimelines(cars, incident);
  return cars.map((_, car) => timeline?.(car) ?? null);
}

interface FramedIncident {
  eventFrame: number;
  /** A full session has one car's lap timer as a shared time base. */
  clock?: { frames: number[]; seconds: number[] };
  /** Raw laps can be minutes long. Decode only the needed part of them. */
  span?: (car: number) => readonly [number, number];
  /** Frames of the save's `FLASHBACK` messages. */
  flashbackFrames: readonly number[];
  trackLengthM: number;
  /** The battery's size, for its charge. */
  ersMaxCapacityJ?: number;
}

/**
 * The same, one car at a time, for a replay that must not stop to decode the
 * whole field. Null when the recording can't say how long a frame is.
 */
export function frameTimelines(
  cars: readonly (readonly RawLap[])[],
  incident: FramedIncident,
): ((car: number) => CarTimeline | null) | null {
  const { eventFrame, flashbackFrames, trackLengthM } = incident;
  const capacityJ = ersCapacityJ(incident);
  const allLaps = cars.flat();
  const frameMs = msPerFrame(allLaps, eventFrame);
  if (frameMs === undefined) return null;

  // From the last frame kept before each flashback, over every car, to the
  // frame after its message, where driving resumes: a later first sample is
  // a stretch nobody recorded, and stays a gap. Two flashbacks can share
  // one empty stretch.
  const cuts = new Map<number, number>();
  for (const flashback of flashbackFrames) {
    let before = Number.NEGATIVE_INFINITY;
    for (const { trace } of allLaps) {
      const frames = trace.frame_id;
      if (!frames) continue;
      const next = lowerBound(frames, flashback + 1);
      if (next > 0) before = Math.max(before, frames[next - 1]);
    }
    const after = flashback + 1;
    if (Number.isFinite(before) && after > before + 1)
      cuts.set(before, Math.max(after, cuts.get(before) ?? after));
  }
  const played = (frame: number) => {
    let count = frame;
    for (const [before, after] of cuts)
      if (frame > before) count -= Math.min(frame, after) - before - 1;
    return count;
  };
  const eventAt = played(eventFrame);
  const clock = incident.clock;
  const ticks = clock?.frames.map(played);
  const timeAt = (frame: number) => {
    const at = played(frame);
    if (!clock || !ticks) return ((at - eventAt) * frameMs) / 1000;
    // Outside the reference lap continue at the measured local rate.
    const nearest = Math.max(ticks[0], Math.min(at, ticks[ticks.length - 1]));
    return (
      valueAt(ticks, clock.seconds, nearest) + ((at - nearest) * frameMs) / 1000
    );
  };

  return (car) => {
    const samples: { lapNumber: number; trace: LapTrace; index: number }[] = [];
    for (const { lapNumber, trace } of [...cars[car]].sort(
      (a, b) => a.lapNumber - b.lapNumber,
    )) {
      const ids = trace.frame_id;
      if (!ids) continue;
      const span = incident.span?.(car);
      // Include a point across each edge so a seek on it can interpolate.
      let from = 0,
        to = ids.length;
      if (span) {
        const bound = (target: number) => {
          let lo = 0,
            hi = ids.length;
          while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (timeAt(ids[mid]) < target) lo = mid + 1;
            else hi = mid;
          }
          return lo;
        };
        from = Math.max(0, bound(span[0]) - 1);
        to = Math.min(ids.length, bound(span[1]) + 1);
      }
      for (let index = from; index < to; index += 1)
        if (Number.isFinite(trace.lap_distance?.[index]))
          samples.push({ lapNumber, trace, index });
    }
    if (samples.length < 2) return null;
    const raw = (name: string) => {
      const values = new Float64Array(samples.length);
      for (let i = 0; i < samples.length; i++) {
        const { trace, index } = samples[i];
        values[i] = trace[name]?.[index] ?? Number.NaN;
      }
      return values;
    };
    const channel = (name: string) => {
      const values = raw(name);
      fillGaps(values);
      return values;
    };
    const recorded = (name: string) => {
      let valid = 0;
      for (const { trace, index } of samples)
        if (Number.isFinite(trace[name]?.[index])) valid++;
      return valid >= samples.length * RECORDED_MIN_SHARE;
    };
    const input = clock ? raw : channel;
    const hasPosition =
      recorded("motion.position.x") && recorded("motion.position.z");
    const hasYaw = recorded("motion.yaw");
    const frames = raw("frame_id");
    return {
      trackLengthM,
      frames,
      cuts,
      recordedPose:
        hasPosition && hasYaw
          ? Uint8Array.from(samples, ({ trace, index }) =>
              Number(
                Number.isFinite(trace["motion.position.x"]?.[index]) &&
                  Number.isFinite(trace["motion.position.z"]?.[index]) &&
                  Number.isFinite(trace["motion.yaw"]?.[index]),
              ),
            )
          : undefined,
      maxGapS: MAX_FRAME_GAP_S,
      t: frames.map(timeAt),
      lap: Int16Array.from(samples, ({ lapNumber }) => lapNumber),
      d: raw("lap_distance"),
      x: hasPosition ? channel("motion.position.x") : undefined,
      z: hasPosition ? channel("motion.position.z") : undefined,
      yaw: hasYaw ? channel("motion.yaw") : undefined,
      speed: raw("speed"),
      throttle: input("throttle"),
      brake: input("brake"),
      steering: input("steering"),
      gear: input("gear"),
      rpm: recorded("engine_rpm") ? channel("engine_rpm") : undefined,
      battery: recorded("ers.store_energy_j")
        ? channel("ers.store_energy_j").map((joules) => joules / capacityJ)
        : recorded("ers.store_energy")
          ? channel("ers.store_energy").map((percent) => percent / 100)
          : undefined,
      ersMode: recorded("ers.deploy_mode")
        ? channel("ers.deploy_mode")
        : undefined,
    };
  };
}

export interface CarState {
  lap: number;
  d: number;
  x?: number;
  z?: number;
  yaw?: number;
  hasRecordedPose: boolean;
  speed: number;
  throttle: number;
  brake: number;
  steering: number;
  gear: number;
  rpm?: number;
  /** 0 to 1, when recorded. */
  battery?: number;
  ersMode?: number;
}

/** Whether the car was in another place at sample `i` than at the one before. */
const movedOn = ({ lap, d }: CarTimeline, i: number) =>
  lap[i] !== lap[i - 1] || Math.abs(d[i] - d[i - 1]) > 1;

/**
 * Whether nothing was recorded between samples `i - 1` and `i`: a gap
 * longer than the timeline allows, or a whole lap the recording lacks.
 */
function gapBefore(timeline: CarTimeline, i: number): boolean {
  const { t, lap, maxGapS = Number.POSITIVE_INFINITY } = timeline;
  if (lap[i] - lap[i - 1] > 1) return true;
  return (
    t[i] - t[i - 1] > maxGapS && (!!timeline.frames || movedOn(timeline, i))
  );
}

/** Where a car was at a time on its timeline; null where it was not recorded. */
export function carStateAt(
  timeline: CarTimeline,
  atS: number,
): CarState | null {
  const { t } = timeline;
  const n = t.length;
  if (atS < t[0] || atS > t[n - 1]) return null;
  const j = Math.max(1, lowerBound(t, atS));
  const i = j - 1;
  // A sample either side of a gap is still a sample.
  const between = atS > t[i] && atS < t[j];
  if (between && gapBefore(timeline, j)) return null;
  // Before v3 a stopped car didn't produce samples until distance advanced.
  // Hold the pose only if its next point is still within a metre of this one.
  const hole = between && t[j] - t[i] > MAX_FRAME_GAP_S;
  const held = hole && !movedOn(timeline, j);
  const w = held || t[j] === t[i] ? 0 : (atS - t[i]) / (t[j] - t[i]);
  const mix = (values: Float64Array) =>
    w === 0
      ? values[i]
      : w === 1
        ? values[j]
        : values[i] + (values[j] - values[i]) * w;
  // Through a hole the car keeps to its curve: a straight line cuts corners.
  const place = (values: Float64Array) =>
    hole && !held ? curveAcross(t, values, j, atS) : mix(values);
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
    x: timeline.x && place(timeline.x),
    z: timeline.z && place(timeline.z),
    yaw,
    hasRecordedPose:
      !!timeline.recordedPose &&
      (w === 1 || !!timeline.recordedPose[i]) &&
      (w === 0 || !!timeline.recordedPose[j]),
    speed: held ? NaN : mix(timeline.speed),
    throttle: held ? NaN : mix(timeline.throttle),
    brake: held ? NaN : mix(timeline.brake),
    steering: mix(timeline.steering),
    // A step: blending two gears would invent one.
    gear: held ? NaN : timeline.gear[w < 0.5 ? i : j],
    rpm: timeline.rpm && mix(timeline.rpm),
    battery: timeline.battery && mix(timeline.battery),
    ersMode: timeline.ersMode?.[w < 0.5 ? i : j],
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
    if (gapBefore(timeline, i)) continue;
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

/** How finely an overtake's pass is searched for. */
const PASS_STEP_S = 0.05;
/** A pass this soon after the message still counts as the one it logged. */
const PASS_AFTER_MESSAGE_S = 1;
/**
 * Two cars this close at the message are side by side: the pass is the
 * message itself, whichever car's lap distance reads ahead.
 */
const SIDE_BY_SIDE_M = 10;

/**
 * When an overtake happened on the road: the last moment, up to the
 * message, that the overtaker drew level with the other car, by their
 * places round the lap (a lap apart counts the same, so passing a lapped
 * car works too). The game logs an overtake when the running order
 * changes, which can trail the move by seconds. Cars side by side at the
 * message pass there; otherwise undefined: no pass on the road in view.
 */
export function passOnTrack(
  overtaker: CarTimeline,
  overtaken: CarTimeline,
  messageS: number,
): number | undefined {
  const lapLengthM = overtaker.trackLengthM;
  // The overtaker's lead round the lap, a fraction in (-0.5, 0.5].
  const lead = (atS: number) => {
    const a = carStateAt(overtaker, atS);
    const b = carStateAt(overtaken, atS);
    if (!a || !b) return undefined;
    const fraction = (a.d - b.d) / lapLengthM;
    return fraction - Math.round(fraction);
  };
  let previous: { atS: number; lead: number } | undefined;
  let pass: number | undefined;
  const end = messageS + PASS_AFTER_MESSAGE_S;
  for (let atS = messageS - MOMENT_SLACK_S; atS <= end; atS += PASS_STEP_S) {
    const now = lead(atS);
    if (now === undefined) {
      previous = undefined;
      continue;
    }
    // Half a lap apart the wrapped lead jumps from -0.5 to 0.5: no pass.
    if (previous && previous.lead <= 0 && now > 0 && now - previous.lead < 0.5)
      pass =
        previous.atS +
        ((atS - previous.atS) * -previous.lead) / (now - previous.lead);
    previous = { atS, lead: now };
  }
  if (pass !== undefined) return pass;
  const atMessage = lead(messageS);
  return atMessage !== undefined &&
    Math.abs(atMessage) * lapLengthM <= SIDE_BY_SIDE_M
    ? messageS
    : undefined;
}

/** Whether a timeline was recorded the whole way from one time to another. */
export function coversSpan(
  timeline: CarTimeline,
  fromS: number,
  toS: number,
): boolean {
  const { t } = timeline;
  if (t[0] > fromS || t[t.length - 1] < toS) return false;
  // Every pair of samples that overlaps the span: a gap can already be open
  // at `fromS`, while one that closes exactly there is behind it.
  for (let i = Math.max(1, lowerBound(t, fromS)); i < t.length; i += 1) {
    if (t[i - 1] >= toS) break;
    if (t[i] > fromS && gapBefore(timeline, i)) return false;
  }
  return true;
}

/** The span before an overtake's message that `passOnTrack()` searches. */
export const PASS_SEARCH_S = MOMENT_SLACK_S;

/** Keep the two original drivers in view even when a third car hits one of them. */
export function relatedContactTimes(
  events: readonly RaceControlEvent[],
  selected: RaceControlEvent,
  involved: readonly { driverIndex: number; timeline: CarTimeline | null }[],
  fromS: number,
  toS: number,
): number[] {
  const times = new Set<number>();
  for (const event of events) {
    const frame = event["frame-id"];
    if (
      event === selected ||
      event.id === selected.id ||
      event["message-type"] !== "COLLISION" ||
      frame == null
    )
      continue;
    for (const { driverIndex, timeline } of involved) {
      if (
        !timeline?.frames ||
        !event["involved-drivers"]?.includes(driverIndex)
      )
        continue;
      const i = lowerBound(timeline.frames, frame);
      // A frame discarded by a flashback must not reappear at its boundary.
      if (timeline.frames[i] !== frame) continue;
      const at = timeline.t[i];
      if (at >= fromS && at <= toS) times.add(at);
    }
  }
  return [...times].sort((a, b) => a - b);
}

/** Split the line at missing laps, lost packets and absent speed readings. */
export function replaySpeedRuns(
  car: CarTimeline | null,
  fromS: number,
  toS: number,
) {
  const runs: { t: number; speed: number }[][] = [];
  if (!car) return runs;
  let drawing = false;
  for (
    let i = lowerBound(car.t, fromS);
    i < car.t.length && car.t[i] <= toS;
    i++
  ) {
    const speed = car.speed[i];
    if (!Number.isFinite(speed)) {
      drawing = false;
      continue;
    }
    if (!drawing || gapBefore(car, i)) runs.push([]);
    runs[runs.length - 1].push({ t: car.t[i], speed });
    drawing = true;
  }
  return runs;
}

/** A session list has the roster. A manifest can also rule out missing laps. */
export function canReplayFrom(
  session: TelemetrySession,
  event: RaceControlEvent,
  drivers: readonly {
    index: number;
    laps?: readonly { lapNumber: number }[];
  }[],
) {
  const incident = raceIncident(session, event);
  return (
    !!incident &&
    (incident.momentS !== undefined || incident.frame !== undefined) &&
    incident.laps.some(({ driverIndex, lapNumber }) => {
      const driver = drivers.find((d) => d.index === driverIndex);
      return (
        !!driver &&
        (!driver.laps || driver.laps.some((lap) => lap.lapNumber === lapNumber))
      );
    })
  );
}
