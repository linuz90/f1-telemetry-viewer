import type { RaceControlEvent, TelemetrySession } from "../types/telemetry";
import type {
  LapChannel,
  LapRecordingManifest,
  LapTrace,
  RecordedDriver,
  RecordedLap,
} from "../utils/lapRecording/types";
import { getTeamColor } from "../utils/colors";
import { getRaceControlEvents } from "../utils/raceControl";
import { hasErs, isRaceSessionType } from "../utils/sessionTypes";
import { curveThrough, eased } from "./carMotion";
import {
  driverRaceClock,
  raceIncident,
  type DriverRaceClock,
} from "./raceIncidents";
import {
  MAX_FRAME_GAP_S,
  buildCarTimeline,
  carStateAt,
  frameTimelines,
  passageNear,
  passOnTrack,
  prepareReplayLap,
  type CarTimeline,
  type TimedLap,
} from "./incidentReplay";
import {
  lowerBound,
  RECORDED_MIN_SHARE,
  valueAt,
  type PreparedLap,
} from "./lapTelemetryAnalysis";
import { LAP_START_M, startsInPits } from "./pitExit";
import { mapPoint } from "./replayGeometry";
import { acrossRoad, toMapFrame, type TrackMapGeometry } from "./trackMap";

export interface ReplayLap {
  driver: RecordedDriver;
  lap: RecordedLap;
  startS: number;
  endS: number;
}

export interface ReplayDriver {
  index: number;
  name: string;
  /** The race number on the car. */
  number?: number;
  /** Where it started the race. */
  grid?: number;
  /** When it ended each of its laps by the save's own history, which holds
   * ones the recording lacks. */
  lapEndsS?: number[];
  color: string;
  laps: ReplayLap[];
}

export interface ReplayMoment {
  event: RaceControlEvent;
  atS: number;
  drivers: number[];
}

function lapEnds(clock: DriverRaceClock) {
  const ends: number[] = [];
  for (let endS; (endS = clock.lapStartS(ends.length + 2)) !== undefined; )
    ends.push(endS);
  return ends;
}

/** Manifests supplied by a host need not be in lap order. */
export function finalRecordedLap(driver: RecordedDriver) {
  return driver.laps.reduce<RecordedLap | undefined>(
    (last, lap) => (!last || lap.lapNumber > last.lapNumber ? lap : last),
    undefined,
  );
}

/** A race has a common origin, lights out. In a qualifying or time trial
 * save the laps can be minutes apart, even when both are called lap 1.
 * Play one driver's recorded laps in sequence on their own clock. */
export function indexReplay(
  session: TelemetrySession,
  manifest: LapRecordingManifest,
  tailDurations: ReadonlyMap<number, number> = new Map(),
) {
  const race = isRaceSessionType(session["session-info"]["session-type"]);
  const field = session["classification-data"] ?? [];
  const drivers: ReplayDriver[] = [];
  for (const driver of manifest.drivers) {
    const entry = field.find((d) => d.index === driver.index);
    const clock = driverRaceClock(entry);
    const laps: ReplayLap[] = [];
    const tail = finalRecordedLap(driver);
    let next = 0;
    for (const lap of [...driver.laps].sort(
      (a, b) => a.lapNumber - b.lapNumber,
    )) {
      if (lap.sampleCount < 2 || lap.lapNumber < 1) continue;
      const startS = race ? clock.lapStartS(lap.lapNumber) : next;
      if (startS === undefined) continue;
      // Only a crash or save on the final lap uses its trace duration.
      // An earlier untimed lap can still have official history.
      const duration = lap.lapTime
        ? lap.lapTime / 1000
        : race
          ? ((lap === tail ? tailDurations.get(driver.index) : undefined) ??
            clock.lapTimeS(lap.lapNumber) ??
            180)
          : 0;
      if (!(duration > 0)) continue;
      next = startS + duration;
      laps.push({ driver, lap, startS, endS: next });
    }
    if (!laps.length) continue;
    const name = entry?.["driver-name"] || driver.name || `Car ${driver.index}`;
    const duplicate = manifest.drivers.some(
      (d) => d.index !== driver.index && d.name === driver.name,
    );
    drivers.push({
      index: driver.index,
      name: duplicate ? `${name} #${driver.carNumber ?? driver.index}` : name,
      number: driver.carNumber,
      grid: entry?.["final-classification"]?.["grid-position"] || undefined,
      lapEndsS: race ? lapEnds(clock) : undefined,
      color: getTeamColor(entry?.team ?? driver.team ?? ""),
      laps,
    });
  }
  const events = race ? getRaceControlEvents(session) : [];
  const moments: ReplayMoment[] = [];
  for (const event of events) {
    const incident = raceIncident(session, event);
    if (!incident) continue;
    const involved = incident.laps.filter(({ driverIndex, lapNumber }) =>
      drivers
        .find((d) => d.index === driverIndex)
        ?.laps.some((l) => l.lap.lapNumber === lapNumber),
    );
    const first = involved[0];
    if (!first) continue;
    const fallback = drivers
      .find((d) => d.index === first.driverIndex)
      ?.laps.find((l) => l.lap.lapNumber === first.lapNumber);
    const atS =
      incident.momentS ??
      (incident.frame !== undefined ? fallback?.startS : undefined);
    if (atS !== undefined)
      moments.push({
        event,
        atS,
        // The inferred laps locate the message. Keep both identities for
        // POV switches: the other car can be across the line on a different lap.
        drivers: event["involved-drivers"].filter((id) =>
          drivers.some((d) => d.index === id),
        ),
      });
  }
  const flashbacks = events.flatMap((e) =>
    e["message-type"] === "FLASHBACK" ? (e["frame-id"] ?? []) : [],
  );
  return { race, drivers, moments, flashbacks };
}

export type ReplayIndex = ReturnType<typeof indexReplay>;

/** Fetch against each car's own lap starts, including lapped cars. A
 * little overlap keeps both sides of the line available to interpolate. */
export function lapsInView(
  drivers: ReplayDriver[],
  fromS: number,
  toS: number,
) {
  return drivers.flatMap((driver) =>
    driver.laps.filter((l) => l.endS >= fromS - 1 && l.startS <= toS + 1),
  );
}

export interface ReplayTrack {
  driver: ReplayDriver;
  timeline: CarTimeline | null;
  steeringAt?: (atS: number) => number | undefined;
  /** The whole recording of each lap it was made from. */
  traces?: ReadonlyMap<number, LapTrace>;
}

/** Ease only the drawn wheel, centred on replay time like Lap Coach. Keep
 * the original timeline for scrubbing, event analysis and input readouts. */
function replayTrack(
  driver: ReplayDriver,
  timeline: CarTimeline | null,
): ReplayTrack {
  if (!timeline) return { driver, timeline };
  const { t, steering, frames, cuts, lap } = timeline;
  // Flashbacks can put unrelated steering samples just one frame apart.
  const breaks = new Set<number>();
  if (frames && cuts) {
    for (const after of cuts.values()) breaks.add(lowerBound(frames, after));
  }
  const runs: { start: number; end: number; read: (atS: number) => number }[] =
    [];
  for (let i = 0; i < t.length; ) {
    const start = i++;
    if (!Number.isFinite(steering[start])) continue;
    while (
      i < t.length &&
      Number.isFinite(steering[i]) &&
      t[i] - t[i - 1] <= MAX_FRAME_GAP_S &&
      lap[i] - lap[i - 1] <= 1 &&
      !breaks.has(i)
    )
      i++;
    if (i - start < 3) continue;
    const time = t.subarray(start, i);
    const values = eased(steering.subarray(start, i), time, 0.06);
    runs.push({
      start: t[start],
      end: t[i - 1],
      read: curveThrough(time, values),
    });
  }
  const steeringAt = (atS: number) => {
    const run = runs.find(({ start, end }) => atS >= start && atS <= end);
    if (run) return Math.max(-100, Math.min(100, run.read(atS)));
  };
  return { driver, timeline, steeringAt };
}

type LoadedLap = ReplayLap & { trace: LapTrace };

/** Game frame lengths vary within a lap. Read a single car's clock
 * piecewise, with the same anchors for every car and every camera.
 * Keep increasing clock samples only: online clocks can repeat or correct. */
function frameClock(byCar: LoadedLap[][], nearS: number, player?: number) {
  let best: { frames: number[]; seconds: number[]; miss: number } | undefined;
  const preferred = byCar.find((group) => group[0]?.driver.index === player);
  for (const group of preferred ? [preferred, ...byCar] : byCar) {
    const frames: number[] = [],
      seconds: number[] = [];
    for (const { startS, lap, trace } of group) {
      const ids = trace.frame_id,
        ms = trace.lap_time_ms;
      if (!ids || !ms) continue;
      for (let i = 0; i < ids.length; i++) {
        const atS = startS + ms[i] / 1000;
        if (
          !(ms[i] > 0) ||
          !Number.isFinite(atS) ||
          (lap.lapTime && ms[i] > lap.lapTime) ||
          !(ids[i] > (frames.at(-1) ?? -1)) ||
          !(atS > (seconds.at(-1) ?? -1))
        )
          continue;
        frames.push(ids[i]);
        seconds.push(atS);
      }
    }
    if (frames.length < 2) continue;
    const miss = Math.max(0, seconds[0] - nearS, nearS - seconds.at(-1)!);
    if (!best || miss < best.miss) best = { frames, seconds, miss };
    if (miss === 0) break;
  }
  if (!best) return null;
  const { frames, seconds } = best;
  const i = Math.min(frames.length - 1, lowerBound(seconds, nearS));
  return { frames, seconds, eventFrame: frames[i] };
}

/** What one window worked out that the next can use again: each lap prepared,
 * each car's last three tracks with the laps they were joined from, and the
 * last windows on the game's frames with all that went into them. */
export const replayCache = () => ({
  laps: new WeakMap<object, PreparedLap | null>(),
  cars: new Map<number, { traces: object[]; track: ReplayTrack }[]>(),
  windows: [] as { from: unknown[]; cars: Map<string, ReplayTrack> }[],
});
/** The window on screen, the ones either side, and the one before those: it is
 * still in reach when playback moves on, until the next is ready. */
const WINDOWS_KEPT = 4;
/** Tells one lap's trace from another's. The query cache can hand out a copy
 * of the object that holds the arrays, but never of the arrays. */
const traceKey = (trace: LapTrace): object => trace.lap_distance ?? trace;

/** Channels a car has only when every lap joined into its track does. Without
 * frame numbers the whole field loses its common clock. */
const SHARED_CHANNELS: readonly LapChannel[] = [
  "frame_id",
  "motion.position.x",
  "motion.position.z",
  "motion.yaw",
  "ers.store_energy_j",
  "ers.store_energy",
  "ers.deploy_mode",
  "engine_rpm",
];
/** Whether a lap nobody needs can join those on screen without costing them a
 * channel it was recorded without. */
export function joins(trace: LapTrace, onScreen: readonly LapTrace[]) {
  // As much of it as a track needs to use it.
  const has = (of: LapTrace, name: LapChannel) => {
    const values = of[name];
    if (!values?.length) return false;
    let finite = 0;
    for (const value of values) if (Number.isFinite(value)) finite++;
    return finite >= values.length * RECORDED_MIN_SHARE;
  };
  return onScreen.every((own) =>
    SHARED_CHANNELS.every((name) => !has(own, name) || has(trace, name)),
  );
}

function fieldTrack(
  { formula }: LapRecordingManifest,
  driver: ReplayDriver,
  timeline: CarTimeline | null,
  laps: readonly LoadedLap[],
): ReplayTrack {
  // F2 records both ERS channels too, as zeros.
  if (timeline && !hasErs(formula))
    timeline = { ...timeline, battery: undefined, ersMode: undefined };
  return {
    ...replayTrack(driver, timeline),
    traces: new Map(laps.map((l) => [l.lap.lapNumber, l.trace])),
  };
}

/** A car's whole laps on the race clock, in a save without frame numbers. It
 * takes some ten milliseconds, so playback does the next window's ahead. */
export function joinCar(
  manifest: LapRecordingManifest,
  driver: ReplayDriver,
  laps: readonly LoadedLap[],
  cache: ReturnType<typeof replayCache>,
): ReplayTrack {
  const ordered = [...laps].sort((a, b) => a.startS - b.startS);
  const traces = ordered.map((l) => traceKey(l.trace));
  const known = cache.cars.get(driver.index) ?? [];
  const same = known.find(
    (built) =>
      built.track.driver === driver &&
      built.traces.length === traces.length &&
      traces.every((trace, k) => trace === built.traces[k]),
  );
  const others = known.filter((built) => built !== same);
  if (same) {
    cache.cars.set(driver.index, [same, ...others]);
    return same.track;
  }
  const timed: TimedLap[] = [];
  for (const { driver: recorded, lap, startS, trace } of ordered) {
    const key = traceKey(trace);
    if (!cache.laps.has(key)) {
      const prepared = prepareReplayLap(manifest, recorded, lap, trace);
      if (prepared) {
        // Use the onboard clock, steadied against late motion packets.
        prepared.t = prepared.clock;
        for (const name of ["gear", "throttle", "brake", "steering"] as const)
          if (!trace[name]?.some(Number.isFinite)) prepared[name].fill(NaN);
      }
      cache.laps.set(key, prepared);
    }
    const prepared = cache.laps.get(key);
    if (prepared)
      timed.push({ lapNumber: lap.lapNumber, startS, lap: prepared });
  }
  const timeline = buildCarTimeline(timed);
  const track = fieldTrack(manifest, driver, timeline, ordered);
  // The window on screen, the next and the one before.
  cache.cars.set(driver.index, [{ traces, track }, ...others.slice(0, 2)]);
  return track;
}

/**
 * The field around `nearS`, one car at a time: the whole of it takes longer
 * than a frame, so playback works out the next window between frames. Asked
 * again for the same laps, a car comes straight from `cache`.
 */
export function replayWindow(
  manifest: LapRecordingManifest,
  drivers: ReplayDriver[],
  laps: LoadedLap[],
  nearS: number,
  flashbacks: number[],
  cache = replayCache(),
  /** The seconds to decode, which can differ by car. */
  span?: (driver: ReplayDriver) => readonly [number, number],
): (driver: ReplayDriver) => ReplayTrack {
  const byCar = drivers.map((driver) =>
    laps
      .filter((l) => l.driver.index === driver.index)
      .sort((a, b) => a.startS - b.startS),
  );
  const anchor =
    laps.every((l) => l.trace.frame_id) &&
    frameClock(byCar, nearS, manifest.playerIndex);
  const timeline =
    anchor &&
    frameTimelines(
      byCar.map((group) =>
        group.map((l) => ({ lapNumber: l.lap.lapNumber, trace: l.trace })),
      ),
      {
        eventFrame: anchor.eventFrame,
        clock: anchor,
        span: span && ((car) => span(drivers[car])),
        flashbackFrames: flashbacks,
        trackLengthM: manifest.trackLengthM,
        ersMaxCapacityJ: manifest.ersMaxCapacityJ,
      },
    );
  if (!timeline)
    return (driver) =>
      joinCar(manifest, driver, byCar[drivers.indexOf(driver)], cache);
  // Every lap has a say in the clock the cars share, not only a car's own.
  const from = [
    manifest,
    flashbacks,
    nearS,
    ...byCar.flat().map((l) => traceKey(l.trace)),
  ];
  const known = cache.windows.find(
    (w) =>
      w.from.length === from.length && from.every((x, k) => x === w.from[k]),
  );
  const window = known ?? { from, cars: new Map<string, ReplayTrack>() };
  cache.windows = [window, ...cache.windows.filter((w) => w !== window)].slice(
    0,
    WINDOWS_KEPT,
  );
  return (driver) => {
    const key = [driver.index, ...(span?.(driver) ?? [])].join();
    let track = window.cars.get(key);
    if (track?.driver !== driver) {
      const car = drivers.indexOf(driver);
      track = fieldTrack(manifest, driver, timeline(car), byCar[car]);
      window.cars.set(key, track);
    }
    return track;
  };
}

/** The whole field at once, for the window on screen. */
export function buildReplayWindow(
  manifest: LapRecordingManifest,
  drivers: ReplayDriver[],
  laps: LoadedLap[],
  nearS: number,
  flashbacks: number[],
  cache = replayCache(),
  span?: (driver: ReplayDriver) => readonly [number, number],
) {
  const car = replayWindow(
    manifest,
    drivers,
    laps,
    nearS,
    flashbacks,
    cache,
    span,
  );
  const tracks = drivers.map(car);
  if (tracks.some((track) => track.timeline)) return tracks;
  // Frame numbers nobody can place in time leave each car its own lap clock.
  return drivers.map((driver) =>
    joinCar(
      manifest,
      driver,
      laps.filter((l) => l.driver.index === driver.index),
      cache,
    ),
  );
}

/** Refine the coarse lap-history jump once the actual cars have loaded. */
export function locateMoment(moment: ReplayMoment, tracks: ReplayTrack[]) {
  const { event, atS } = moment;
  const [a, b] = event["involved-drivers"].map(
    (index) => tracks.find((t) => t.driver.index === index)?.timeline,
  );
  const frame = event["frame-id"];
  let messageS: number | undefined;
  if (frame != null && tracks.some((t) => t.timeline?.frames)) {
    for (const line of [a, b]) {
      if (!line?.frames) continue;
      const i = lowerBound(line.frames, frame);
      if (line.frames[i] === frame) {
        messageS = line.t[i];
        break;
      }
      if (
        i === 0 ||
        i >= line.t.length ||
        line.t[i] - line.t[i - 1] > MAX_FRAME_GAP_S
      )
        continue;
      if (
        line.cuts &&
        [...line.cuts].some(
          ([before, after]) => frame > before && frame < after,
        )
      )
        continue;
      messageS = valueAt(line.frames, line.t, frame);
      break;
    }
    if (messageS === undefined) return null;
  } else {
    messageS =
      (a && event["lap-distance"] != null
        ? passageNear(a, event["lap-distance"], atS)
        : undefined) ?? atS;
  }
  const pass =
    event["message-type"] === "OVERTAKE" && a && b
      ? passOnTrack(a, b, messageS)
      : undefined;
  return {
    atS: pass ?? messageS,
    label:
      event["message-type"] === "COLLISION"
        ? "Contact"
        : pass !== undefined
          ? "Pass"
          : "Message",
  };
}

/** The chase camera looks where the car pointed this long ago, so a corner
 * shows the car turning. Read from the recording, a seek and a pause show
 * the same picture as playing through. */
const TRAIL_S = 0.16;

const pitStarts = new WeakMap<object, boolean>();
/** Read off the whole lap's recording, once: what is on screen is a few seconds
 * of it, and the lap's start is long past in the pit exit. */
function beganInPits(
  trace: LapTrace,
  geometry: TrackMapGeometry,
  trackLengthM: number,
) {
  const key = traceKey(trace);
  let known = pitStarts.get(key);
  if (known !== undefined) return known;
  const d = trace.lap_distance,
    x = trace["motion.position.x"],
    z = trace["motion.position.z"];
  const outside: number[] = [];
  let next = 0;
  for (let i = 0; d && x && z && i < d.length && d[i] <= LAP_START_M; i++) {
    if (!(d[i] >= next) || !Number.isFinite(x[i] + z[i])) continue;
    next = d[i] + 10;
    const [mx, my] = toMapFrame(geometry.data, x[i], z[i]);
    const at = acrossRoad(geometry, mx, my, d[i] / trackLengthM);
    outside.push((Math.abs(at.across - 0.5) - 0.5) * at.widthM);
  }
  pitStarts.set(key, (known = startsInPits(outside)));
  return known;
}

export function sampleField(
  tracks: ReplayTrack[],
  atS: number,
  geometry: TrackMapGeometry,
) {
  return tracks.flatMap(({ driver, timeline, steeringAt, traces }) => {
    if (!timeline) return [];
    const state = carStateAt(timeline, atS);
    if (!state) return [];
    const { index, color, name, number } = driver;
    const p = mapPoint(geometry, state, timeline.trackLengthM, 0.5);
    const before =
      state.yaw === undefined ? null : carStateAt(timeline, atS - TRAIL_S);
    const lap = driver.laps.find((l) => l.lap.lapNumber === state.lap);
    const trace = traces?.get(state.lap);
    const positioned =
      state.x !== undefined &&
      state.z !== undefined &&
      (!timeline.frames || !timeline.recordedPose || state.hasRecordedPose);
    return [
      {
        index,
        color,
        name,
        number,
        compound: lap?.lap.tyreCompound,
        pitOutLap:
          positioned &&
          (!!lap?.lap.pitOutLap ||
            (!!trace && beganInPits(trace, geometry, timeline.trackLengthM))),
        trackLengthM: timeline.trackLengthM,
        state,
        time: lap ? atS - lap.startS : undefined,
        x: p.x,
        z: p.y,
        heading: p.angle,
        trail:
          before?.yaw === undefined
            ? p.angle
            : mapPoint(geometry, before, timeline.trackLengthM, 0.5).angle,
        d: state.d,
        // Runs on over the laps, for anything that turns with the wheels.
        travelled: (state.lap - 1) * timeline.trackLengthM + state.d,
        speed: state.speed,
        gear: state.gear,
        steer: (steeringAt?.(atS) ?? state.steering) / 100,
        throttle: state.throttle / 100,
        brake: state.brake / 100,
        rpm: state.rpm,
        battery: state.battery,
        ersMode: state.ersMode,
        positioned,
      },
    ];
  });
}
export type FieldCar = ReturnType<typeof sampleField>[number];
