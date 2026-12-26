import type { TelemetrySession } from "../types/telemetry";
import type { RecordedLap } from "../utils/lapRecording/types";
import type { CarTimeline } from "./incidentReplay";
import { valueAt } from "./lapTelemetryAnalysis";
import { buildPositionTrace } from "./raceStory";
import type {
  FieldCar,
  ReplayDriver,
  ReplayIndex,
  ReplayMoment,
} from "./sessionReplay";

/** One line of the running order. */
export interface BoardRow {
  driver: ReplayDriver;
  position: number;
  /** The lap being driven; undefined once a car has stopped for good. */
  lap?: RecordedLap;
  /** Seconds behind the car ahead: when both last started the same lap, or
   * by the road between them if they have swapped places since. */
  intervalS?: number;
  /** Whole laps behind the car ahead. */
  lapsDown?: number;
  status: "running" | "finished" | "out";
}

/**
 * The running order at a moment: by distance driven for the cars on the
 * road, and by the laps they completed for those that are done.
 */
export function raceBoard(
  { drivers }: Pick<ReplayIndex, "drivers">,
  cars: readonly FieldCar[],
  atS: number,
): BoardRow[] {
  const raceLaps = Math.max(
    ...drivers.map((d) => d.laps.at(-1)!.lap.lapNumber),
  );
  const leaderEndS = Math.min(
    ...drivers
      .map((d) => d.laps.at(-1)!)
      .filter((l) => l.lap.lapNumber === raceLaps && l.lap.lapTime)
      .map((l) => l.endS),
  );
  const rows = drivers.map((driver) => {
    const car = cars.find((c) => c.index === driver.index);
    const last = driver.laps.at(-1)!;
    const current =
      driver.laps.find((l) => l.startS <= atS && l.endS > atS) ??
      (atS < driver.laps[0].startS ? driver.laps[0] : undefined);
    if (car && current) {
      return {
        driver,
        current,
        // Lap distance alone would put a car just over the line a lap back.
        laps: car.state.lap - 1 + car.state.d / car.trackLengthM,
        status: "running" as const,
      };
    }
    if (current) {
      const share = (atS - current.startS) / (current.endS - current.startS);
      return {
        driver,
        current,
        laps: current.lap.lapNumber - 1 + Math.max(0, share),
        status: "running" as const,
      };
    }
    // Lapped cars take the flag a lap or more short of the winner.
    const finished = !!last.lap.lapTime && last.endS >= leaderEndS - 0.001;
    return {
      driver,
      current: undefined,
      laps: last.lap.lapNumber - (last.lap.lapTime ? 0 : 1),
      status: finished ? ("finished" as const) : ("out" as const),
    };
  });
  rows.sort(
    (a, b) =>
      b.laps - a.laps ||
      a.driver.laps.at(-1)!.endS - b.driver.laps.at(-1)!.endS,
  );
  return rows.map(({ driver, current, status }, i) => {
    const ahead = rows[i - 1];
    const row: BoardRow = {
      driver,
      position: i + 1,
      lap: current?.lap,
      status,
    };
    if (!ahead || status === "out" || ahead.status === "out") return row;
    // At the flag the last lap's end is what counts, on the road its start.
    const own = current ?? driver.laps.at(-1)!;
    const same = ahead.driver.laps.find(
      (l) => l.lap.lapNumber === own.lap.lapNumber,
    );
    const lapsDown = Math.floor(ahead.laps - rows[i].laps);
    if (lapsDown >= 1) row.lapsDown = lapsDown;
    else if (same) {
      const gap = current ? own.startS - same.startS : own.endS - same.endS;
      const car = cars.find((c) => c.index === driver.index),
        leader = cars.find((c) => c.index === ahead.driver.index);
      if (gap > 0) row.intervalS = gap;
      else if (car && leader && car.speed > 0)
        row.intervalS =
          (leader.travelled - car.travelled) / Math.max(15, car.speed / 3.6);
    }
    return row;
  });
}

/** A driver's lap as the lap menu lists it. */
export interface LapRow {
  lap: RecordedLap;
  /** Seconds into the replay it starts. */
  startS: number;
  /** Place at the end of it. */
  position?: number;
  best?: "race" | "own";
  /** What made it unlike the others, in the order it matters. */
  notes: ("Pit in" | "Pit out" | "SC" | "VSC" | "Invalid")[];
  contacts: number;
  /** The tyres' run this lap belongs to, counting from 1. */
  stint: number;
}

/** Every recorded lap of a driver, told apart by tyres, pace and incidents. */
export function lapRows(
  session: TelemetrySession,
  index: Pick<ReplayIndex, "race" | "drivers" | "moments">,
  driver: ReplayDriver,
): LapRow[] {
  const entry = session["classification-data"]?.find(
    (d) => d.index === driver.index,
  );
  const positions =
    index.race && entry ? buildPositionTrace(session, entry) : [];
  const slowed = new Map(
    (entry?.["per-lap-info"] ?? []).map((info) => [
      info["lap-number"],
      info["max-safety-car-status"],
    ]),
  );
  const quickest = (laps: ReplayDriver["laps"]) =>
    Math.min(
      ...laps.flatMap(({ lap }) =>
        lap.lapTime && lap.valid ? lap.lapTime : [],
      ),
    );
  const own = quickest(driver.laps),
    overall = quickest(index.drivers.flatMap((d) => d.laps));
  const contacts = (from: number, to: number) =>
    index.moments.filter(
      (m: ReplayMoment) =>
        m.event["message-type"] === "COLLISION" &&
        m.drivers.includes(driver.index) &&
        m.atS >= from &&
        m.atS < to,
    ).length;
  /** Races don't always flag the laps into and out of a stop: fresh tyres do. */
  const changed = (i: number) => {
    const before = driver.laps[i - 1]?.lap,
      after = driver.laps[i]?.lap;
    return (
      !!before &&
      !!after &&
      (before.tyreCompound !== after.tyreCompound ||
        (after.tyreLaps ?? 0) < (before.tyreLaps ?? 0))
    );
  };
  let stint = 1;
  return driver.laps.map(({ lap, startS, endS }, i) => {
    if (changed(i)) stint++;
    const sc = slowed.get(lap.lapNumber);
    const notes: LapRow["notes"] = [];
    if (lap.pitInLap || changed(i + 1)) notes.push("Pit in");
    if (lap.pitOutLap || changed(i)) notes.push("Pit out");
    if (sc === "VIRTUAL_SAFETY_CAR") notes.push("VSC");
    else if (sc && sc !== "NO_SAFETY_CAR") notes.push("SC");
    if (!lap.valid) notes.push("Invalid");
    return {
      lap,
      startS,
      position: positions[lap.lapNumber],
      best:
        lap.valid && lap.lapTime === own
          ? own === overall
            ? "race"
            : "own"
          : undefined,
      notes,
      contacts: contacts(startS, endS),
      stint,
    };
  });
}

/** Metres between two points of a pedal trace. */
const STEP_M = 2;

/** The followed car's inputs along the road, and another's at the same places. */
export interface ReplaySeries {
  /** Metres since the first lap began. */
  grid: Float64Array;
  laps: {
    channels: Record<"throttle" | "brake" | "gear", Float32Array>;
    /** Replay time at each grid point. */
    t: Float32Array;
  }[];
}

function alongRoad(timeline: CarTimeline, grid: Float64Array, shiftM: number) {
  const { t, lap, d, trackLengthM } = timeline;
  // Only what takes the car further: one that spins or backs up holds its place.
  const keep: number[] = [],
    at: number[] = [];
  let furthest = -Infinity;
  for (let i = 0; i < t.length; i++) {
    const place = (lap[i] - 1) * trackLengthM + d[i] + shiftM;
    if (!(place > furthest)) continue;
    furthest = place;
    keep.push(i);
    at.push(place);
  }
  const read = (values: ArrayLike<number>, step = false) => {
    const picked = keep.map((i) => values[i] || 0);
    return Float32Array.from(grid, (m) =>
      at.length < 2 || m < at[0] || m > at[at.length - 1]
        ? Number.NaN
        : step
          ? picked[Math.max(0, nearest(at, m))]
          : valueAt(at, picked, m),
    );
  };
  const drawn = (values: ArrayLike<number>, step?: boolean) =>
    read(values, step).map((v) => (Number.isFinite(v) ? v : 0));
  return {
    channels: {
      throttle: drawn(timeline.throttle),
      brake: drawn(timeline.brake),
      gear: drawn(timeline.gear, true),
    },
    t: read(t),
  };
}

function nearest(sorted: readonly number[], x: number) {
  let lo = 0,
    hi = sorted.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (sorted[mid] <= x) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** What the HUD's pedal trace draws: one car, or two compared by place. */
export function replaySeries(
  own: CarTimeline,
  other?: CarTimeline | null,
): ReplaySeries | null {
  const { lap, d, trackLengthM } = own;
  const place = (i: number) => (lap[i] - 1) * trackLengthM + d[i];
  let from = Infinity,
    to = -Infinity;
  for (let i = 0; i < lap.length; i++) {
    from = Math.min(from, place(i));
    to = Math.max(to, place(i));
  }
  if (!(to - from > STEP_M)) return null;
  const start = Math.floor(from / STEP_M) * STEP_M;
  const grid = Float64Array.from(
    { length: Math.ceil((to - start) / STEP_M) + 1 },
    (_, i) => start + i * STEP_M,
  );
  const laps = [alongRoad(own, grid, 0)];
  if (other) {
    // A lapped car is compared where the two are on the road, not in the race.
    const middle = Math.floor(other.lap.length / 2);
    const theirs = (other.lap[middle] - 1) * trackLengthM + other.d[middle];
    const shift = Math.round(((from + to) / 2 - theirs) / trackLengthM);
    laps.push(alongRoad(other, grid, shift * trackLengthM));
  }
  return { grid, laps };
}

/** Seconds behind the other car at this place; negative while ahead of it. */
export function gapTo(series: ReplaySeries, atM: number, atS: number) {
  const other = series.laps[1];
  if (!other) return null;
  const there = valueAt(series.grid, other.t, atM);
  return Number.isFinite(there) ? atS - there : null;
}
