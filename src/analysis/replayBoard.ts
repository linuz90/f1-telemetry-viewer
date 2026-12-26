import type { DriverData, TelemetrySession } from "../types/telemetry";
import type { RecordedLap } from "../utils/lapRecording/types";
import { getDriverStints } from "../utils/stats/tyres";
import { withStintFallback } from "../utils/stats/drivers";
import { carStateAt, type CarTimeline } from "./incidentReplay";
import { lowerBound, valueAt } from "./lapTelemetryAnalysis";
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
  /** The lap being driven, in a race. Undefined on one nobody recorded and
   * once a car is done. */
  lap?: RecordedLap;
  /** Seconds behind the car ahead: when both last started the same lap, or
   * by the road between them if they have swapped places since. */
  intervalS?: number;
  /** Whole laps behind the car ahead. */
  lapsDown?: number;
  status: "running" | "finished" | "out";
}

/** A car is recorded only once it crosses the line, so for this long into a
 * race one without samples is still on the grid. */
const GRID_S = 10;

/**
 * The running order at a moment: by distance driven for the cars on the
 * road, and by the laps they completed for those that are done. Outside
 * races every driver's laps have a clock of their own, so there is none.
 */
export function raceBoard(
  { race, drivers }: Pick<ReplayIndex, "race" | "drivers">,
  cars: readonly FieldCar[],
  atS: number,
): BoardRow[] {
  if (!race)
    return drivers.map((driver, i) => ({
      driver,
      position: i + 1,
      status: "running",
    }));
  /** Where each driver's race ended, whoever recorded it. */
  const ends = new Map(
    drivers.map((driver) => {
      const { lap, endS } = driver.laps.at(-1)!;
      const { finish } = driver;
      return [
        driver,
        finish && finish.laps > lap.lapNumber
          ? { ...finish, whole: true }
          : {
              laps: lap.lapNumber - (lap.lapTime ? 0 : 1),
              atS: endS,
              whole: !!lap.lapTime,
            },
      ] as const;
    }),
  );
  const all = [...ends.values()];
  const raceLaps = Math.max(...all.map((e) => e.laps + (e.whole ? 0 : 1)));
  const leaderEndS = Math.min(
    ...all.filter((e) => e.whole && e.laps === raceLaps).map((e) => e.atS),
  );
  const rows = drivers.map((driver) => {
    const end = ends.get(driver)!;
    const car = cars.find((c) => c.index === driver.index);
    const current = driver.laps.find((l) => l.startS <= atS && l.endS > atS);
    const running = { driver, end, current, status: "running" as const };
    // Lap distance alone would put a car just over the line a lap back.
    if (car && current)
      return {
        ...running,
        laps: car.state.lap - 1 + car.state.d / car.trackLengthM,
      };
    const onGrid = -(driver.grid ?? 99) / 1000;
    if (atS < GRID_S) return { ...running, laps: onGrid, waiting: true };
    if (current) {
      const share = (atS - current.startS) / (current.endS - current.startS);
      return { ...running, laps: current.lap.lapNumber - 1 + share };
    }
    // On a lap nobody recorded: between two that were, or before the first or
    // after the last of them.
    const before = driver.laps.filter((l) => l.endS <= atS).at(-1),
      after = driver.laps.find((l) => l.startS > atS);
    if (after && !before) {
      const lapS = after.endS - after.startS;
      const laps = after.lap.lapNumber - 1 - (after.startS - atS) / lapS;
      return { ...running, laps: Math.max(onGrid, laps) };
    }
    if (before && atS < end.atS) {
      const from = before.lap.lapNumber;
      const [to, toS] = after
        ? [after.lap.lapNumber - 1, after.startS]
        : [end.laps, end.atS];
      const share = (atS - before.endS) / (toS - before.endS);
      return { ...running, laps: from + share * (to - from) };
    }
    // Lapped cars take the flag a lap or more short of the winner.
    const finished = end.whole && end.atS >= leaderEndS - 0.001;
    return {
      driver,
      end,
      current: undefined,
      laps: end.laps,
      status: finished ? ("finished" as const) : ("out" as const),
    };
  });
  rows.sort((a, b) => b.laps - a.laps || a.end.atS - b.end.atS);
  return rows.map((entry, i) => {
    const { driver, current, status } = entry;
    const ahead = rows[i - 1];
    const row: BoardRow = {
      driver,
      position: i + 1,
      lap: current?.lap,
      status,
    };
    if (!ahead || status === "out" || ahead.status === "out") return row;
    // Nothing recorded places it: no gap is better than a made-up one.
    if ("waiting" in entry || (status === "running" && !current)) return row;
    const lapsDown = Math.floor(ahead.laps - entry.laps);
    if (lapsDown >= 1) return { ...row, lapsDown };
    // On the road the start of the lap both are on is what counts, and at the
    // flag the end of the last.
    const same = ahead.driver.laps.find(
      (l) => l.lap.lapNumber === current?.lap.lapNumber,
    );
    const gap = !current
      ? ahead.end.laps === entry.end.laps
        ? entry.end.atS - ahead.end.atS
        : 0
      : same
        ? current.startS - same.startS
        : 0;
    const car = cars.find((c) => c.index === driver.index),
      leader = cars.find((c) => c.index === ahead.driver.index);
    if (gap > 0) row.intervalS = gap;
    else if (car && leader && car.speed > 0)
      row.intervalS =
        (leader.travelled - car.travelled) / Math.max(15, car.speed / 3.6);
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

/** The laps a driver started on another set of tyres, after the first. */
function tyreChanges(
  session: TelemetrySession,
  entry: DriverData | undefined,
  laps: ReplayDriver["laps"],
) {
  const last = laps.at(-1)!.lap;
  // A car that crashed out can get a set of its own for its last, unfinished
  // lap, with its age back at 0. Nobody stopped for that.
  const crashedOn = last.lapTime ? undefined : last.lapNumber;
  const saved = entry ? getDriverStints(withStintFallback(session, entry)) : [];
  const starts = saved.length
    ? saved.slice(1).map((stint) => stint["start-lap"])
    : laps.flatMap(({ lap }, i) => {
        const before = laps[i - 1]?.lap;
        // Over a lap nobody recorded, the stop could be on any.
        if (!before || before.lapNumber !== lap.lapNumber - 1) return [];
        const younger =
          lap.tyreLaps !== undefined &&
          before.tyreLaps !== undefined &&
          lap.tyreLaps < before.tyreLaps;
        return younger || before.tyreCompound !== lap.tyreCompound
          ? [lap.lapNumber]
          : [];
      });
  return new Set(starts.filter((lap) => lap !== crashedOn));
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
  const changes = tyreChanges(session, entry, driver.laps);
  // Races don't always flag the laps into and out of a stop: new tyres do.
  // In qualifying they are fitted in the garage.
  const stopped = (lap: number) => index.race && changes.has(lap);
  return driver.laps.map(({ lap, startS, endS }) => {
    const sc = slowed.get(lap.lapNumber);
    const notes: LapRow["notes"] = [];
    if (lap.pitInLap || stopped(lap.lapNumber + 1)) notes.push("Pit in");
    if (lap.pitOutLap || stopped(lap.lapNumber)) notes.push("Pit out");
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
      stint:
        1 + [...changes].filter((change) => change <= lap.lapNumber).length,
    };
  });
}

/** Metres between two points of a pedal trace. */
const STEP_M = 2;
/** How far from the moment asked for two cars may still be compared, seconds. */
const SEARCH_S = 40;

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
  const { t, lap, d, trackLengthM, maxGapS = Infinity } = timeline;
  // Only what takes the car further: one that spins or backs up holds its place.
  const keep: number[] = [],
    at: number[] = [],
    /** Nobody recorded the road between this point and the one before. */
    unknown: boolean[] = [];
  let furthest = -Infinity,
    gap = false;
  for (let i = 0; i < t.length; i++) {
    gap ||= i > 0 && (t[i] - t[i - 1] > maxGapS || lap[i] - lap[i - 1] > 1);
    const place = (lap[i] - 1) * trackLengthM + d[i] + shiftM;
    if (!(place > furthest)) continue;
    furthest = place;
    keep.push(i);
    at.push(place);
    unknown.push(gap);
    gap = false;
  }
  const read = (values: ArrayLike<number>, step = false) => {
    const picked = keep.map((i) => values[i] || 0);
    return Float32Array.from(grid, (m) => {
      if (at.length < 2 || m < at[0] || m > at[at.length - 1])
        return Number.NaN;
      const k = nearest(at, m);
      if (m > at[k] && unknown[k + 1]) return Number.NaN;
      return step ? picked[k] : valueAt(at, picked, m);
    });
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

/**
 * What the HUD's pedal trace draws: one car, or two compared by place around
 * the moment `nearS`. A car that stands still has a graph too, an empty one.
 */
export function replaySeries(
  own: CarTimeline,
  other?: CarTimeline | null,
  nearS = 0,
): ReplaySeries {
  const { lap, d, trackLengthM } = own;
  let from = Infinity,
    to = -Infinity;
  for (let i = 0; i < lap.length; i++) {
    const place = (lap[i] - 1) * trackLengthM + d[i];
    from = Math.min(from, place);
    to = Math.max(to, place);
  }
  const start = Math.floor(from / STEP_M) * STEP_M;
  const grid = Float64Array.from(
    { length: Math.ceil((to - start) / STEP_M) + 2 },
    (_, i) => start + i * STEP_M,
  );
  const laps = [alongRoad(own, grid, 0)];
  if (other) {
    // Compared where the two are on the road, whatever lap each is on: read
    // off one moment, since how many laps each timeline holds says nothing.
    const place = (timeline: CarTimeline, atS: number) => {
      const state = carStateAt(timeline, atS);
      return state ? (state.lap - 1) * trackLengthM + state.d : undefined;
    };
    // Then at the other car's nearest sample while both were recorded.
    let after = lowerBound(other.t, nearS),
      before = after - 1;
    for (let atS = nearS; Math.abs(atS - nearS) <= SEARCH_S; ) {
      const mine = place(own, atS),
        theirs = place(other, atS);
      if (mine !== undefined && theirs !== undefined) {
        const shift = Math.round((mine - theirs) / trackLengthM);
        laps.push(alongRoad(other, grid, shift * trackLengthM));
        break;
      }
      const next = other.t[after] ?? Infinity,
        last = other.t[before] ?? -Infinity;
      atS = next - nearS < nearS - last ? next : last;
      if (atS === next) after++;
      else before--;
    }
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
