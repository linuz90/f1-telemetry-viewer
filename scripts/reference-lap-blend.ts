/**
 * Blends several drivers' laps of one circuit into its reference lap, for
 * `build-reference-laps.ts`.
 *
 * Donated laps differ in pace, and a driver who is slow over the lap can still
 * be the quickest through one corner. So the lap is cut into sections, on the
 * straights where everyone is flat out, and each section is the average of the
 * laps that were quickest through it:
 *
 * 1. A section runs from just before one braking point to just before the
 *    next, so a corner is judged with the straight its exit pays for.
 * 2. Within a section the laps are lined up on the places where each one
 *    brakes, lifts and returns to full throttle before they are averaged.
 *    Averaging by distance alone smears a brake point over the metres between
 *    the earliest and the latest driver.
 * 3. The line is averaged where it was driven, never lined up: a sample's lap
 *    distance already says which point of the road the car was passing.
 * 4. Neighbouring sections fade into each other along the straight, and a
 *    section takes as long as its laps took on average.
 */
import {
  GRID_STEP_M,
  valueAt,
  type PreparedLap,
} from "../src/analysis/lapTelemetryAnalysis.ts";
import type { ReferenceLapData } from "../src/utils/lapRecording/referenceLap.ts";

/**
 * Laps averaged in each section: the quickest through it. Four or five leave
 * the lap about 0.1 s slower for the same line (docs/lap-telemetry.md); two
 * would let one driver's habits show.
 */
export const LAPS_PER_SECTION = 3;
/** Neighbouring sections fade into each other over this much straight. */
const FADE_M = 100;
/** Sections part only on a straight this long, so linked corners stay together. */
const MIN_STRAIGHT_M = 150;
/** A straight is where at least this share of the laps is flat out. */
const FLAT_OUT_SHARE = 0.8;
/** Two laps' pedal moments this far apart belong to different corners. */
const SAME_MOMENT_M = 45;
/** Pedal moments of one lap closer than this are one moment. */
const MOMENT_GAP_M = 25;
/** A lap's end is eased onto its own start over this distance each side of the line. */
const CLOSE_M = 100;

const PEDAL_CHANNELS = ["speed", "throttle", "brake", "steering"] as const;
const LINE_CHANNELS = ["x", "z"] as const;
type Channel = (typeof PEDAL_CHANNELS)[number] | (typeof LINE_CHANNELS)[number];
/** One value every `stepM` metres from the line, the lap taken as a loop. */
type Rows = Record<Channel | "gear", Float64Array>;

export interface ReferenceSection {
  /** Where it starts and ends (m); the one across the line ends past the track length. */
  fromM: number;
  toM: number;
  /** Indices of the laps averaged in it, quickest first. */
  laps: number[];
  timeS: number;
}

export interface ReferenceBlend {
  data: ReferenceLapData;
  sections: ReferenceSection[];
}

const mean = (values: readonly number[]) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;
const wrap = (value: number, length: number) =>
  ((value % length) + length) % length;

/** The value at a fractional row of a loop. */
function rowAt(values: Float64Array, at: number): number {
  const low = Math.floor(at);
  const from = values[wrap(low, values.length)];
  return from + (values[wrap(low + 1, values.length)] - from) * (at - low);
}

function sampleLap(lap: PreparedLap, count: number): Rows {
  if (!lap.position) throw new Error("A donated lap has no position");
  const { d, trackLengthM } = lap;
  // A lap ends a little quicker or wider than it started. Sharing the
  // difference out over the straight keeps the loop free of a kink there.
  const sample = (values: Float64Array) => {
    const miss = valueAt(d, values, 0) - valueAt(d, values, trackLengthM);
    return Float64Array.from({ length: count }, (_, i) => {
      const m = (i / count) * trackLengthM;
      const ease =
        Math.max(0, 1 - (trackLengthM - m) / CLOSE_M) -
        Math.max(0, 1 - m / CLOSE_M);
      return valueAt(d, values, m) + (miss / 2) * ease;
    });
  };
  const gear = sample(lap.gear);
  return {
    speed: sample(lap.speed),
    throttle: sample(lap.throttle),
    brake: sample(lap.brake),
    steering: sample(lap.steering),
    gear: gear.map(Math.round),
    x: sample(lap.position.x),
    z: sample(lap.position.z),
  };
}

const flatOut = (lap: Rows, i: number) =>
  lap.throttle[i] >= 95 && lap.brake[i] < 5;

/**
 * Rows where the lap parts into sections, each the middle of a fade near the
 * end of a shared straight. The fade is over before the first of the drivers
 * lifts or brakes: one who brakes early would otherwise leave a touch of brake
 * on the end of the section before.
 */
function sectionStarts(laps: readonly Rows[], stepM: number): number[] {
  const count = laps[0].speed.length;
  const fade = Math.round(FADE_M / stepM);
  const shared = Array.from(
    { length: count },
    (_, i) =>
      laps.filter((lap) => flatOut(lap, i)).length >=
      laps.length * FLAT_OUT_SHARE,
  );
  const starts: number[] = [];
  for (let end = 0; end < count; end += 1) {
    if (!shared[end] || shared[(end + 1) % count]) continue;
    let run = 1;
    while (run < count && shared[wrap(end - run, count)]) run += 1;
    if (run * stepM < MIN_STRAIGHT_M) continue;
    const middle = end - (run >> 1);
    let flat = end - middle;
    for (const lap of laps) {
      if (!flatOut(lap, wrap(middle, count))) continue;
      let own = 0;
      while (own < flat && flatOut(lap, wrap(middle + own + 1, count)))
        own += 1;
      flat = own;
    }
    const over = middle + flat;
    if (over - fade > end - run) starts.push(wrap(over - (fade >> 1), count));
  }
  return starts.sort((a, b) => a - b);
}

type MomentKind = "brake" | "release" | "flat" | "lift";

/** Where a lap brakes, releases, returns to full throttle and lifts, in rows from `from`. */
function pedalMoments(lap: Rows, from: number, length: number, stepM: number) {
  const find = (values: Float64Array, level: number, up: boolean) => {
    const found: number[] = [];
    let last = Number.NEGATIVE_INFINITY;
    for (let i = 1; i < length; i += 1) {
      const before = rowAt(values, from + i - 1);
      const now = rowAt(values, from + i);
      const crossed = up
        ? before < level && now >= level
        : before >= level && now < level;
      if (!crossed) continue;
      const at = i - 1 + (level - before) / (now - before);
      if ((at - last) * stepM > MOMENT_GAP_M) found.push(at);
      last = at;
    }
    return found;
  };
  return {
    brake: find(lap.brake, 20, true),
    release: find(lap.brake, 20, false),
    flat: find(lap.throttle, 90, true),
    lift: find(lap.throttle, 50, false),
  } satisfies Record<MomentKind, number[]>;
}

/**
 * For each lap, the row of its own that belongs at each row of the section,
 * so that a pedal moment most of them share falls on its average place.
 *
 * Braking is lined up first, and a later moment that falls out of order with
 * it in any lap is left out. A driver hovering at half throttle has no real
 * lift there, and lining that up first would drag the brake point along.
 */
function lineUp(
  laps: readonly Rows[],
  from: number,
  length: number,
  stepM: number,
): ((i: number) => number)[] {
  const moments = laps.map((lap) => pedalMoments(lap, from, length, stepM));
  // Per lap, pairs of a shared place and the lap's own, in order.
  const anchors = laps.map((): [at: number, own: number][] => [
    [0, 0],
    [length, length],
  ]);
  for (const kind of ["brake", "release", "flat", "lift"] as const) {
    const used = laps.map(() => new Set<number>());
    for (const seed of moments.flatMap((lap) => lap[kind])) {
      const own = moments.map((lap) => {
        const [nearest] = [...lap[kind]].sort(
          (a, b) => Math.abs(a - seed) - Math.abs(b - seed),
        );
        return Math.abs(nearest - seed) * stepM < SAME_MOMENT_M
          ? nearest
          : undefined;
      });
      const having = own.filter((value) => value !== undefined);
      if (own.some((value, k) => value !== undefined && used[k].has(value)))
        continue;
      own.forEach((value, k) => value !== undefined && used[k].add(value));
      if (having.length <= laps.length / 2) continue;
      const at = mean(having);
      const next = anchors.map((lap, k): typeof lap => {
        const value = own[k];
        return value === undefined
          ? lap
          : [...lap, [at, value] as [number, number]].sort(
              (a, b) => a[0] - b[0],
            );
      });
      const inOrder = next.every((lap) =>
        lap.every(
          ([to, value], i) =>
            i === 0 || (to - lap[i - 1][0] >= 1 && value - lap[i - 1][1] >= 1),
        ),
      );
      if (inOrder) next.forEach((lap, k) => (anchors[k] = lap));
    }
  }
  return anchors.map((lap) => {
    const to = lap.map(([at]) => at);
    const own = lap.map(([, value]) => value);
    return (i) => valueAt(to, own, i);
  });
}

/** The laps averaged over `length` rows from `from`, lined up on their pedals. */
function averageSection(
  laps: readonly Rows[],
  from: number,
  length: number,
  stepM: number,
): Rows {
  const places = lineUp(laps, from, length, stepM);
  const row = (value: (i: number) => number) =>
    Float64Array.from({ length }, (_, i) => value(i));
  const pedals = (channel: Channel) =>
    row((i) =>
      mean(laps.map((lap, k) => rowAt(lap[channel], from + places[k](i)))),
    );
  const line = (channel: Channel) =>
    row((i) => mean(laps.map((lap) => rowAt(lap[channel], from + i))));
  return {
    speed: pedals("speed"),
    throttle: pedals("throttle"),
    brake: pedals("brake"),
    steering: pedals("steering"),
    gear: row((i) => {
      const gears = laps
        .map(
          (lap, k) =>
            lap.gear[wrap(Math.round(from + places[k](i)), lap.gear.length)],
        )
        .sort((a, b) => a - b);
      return gears[Math.floor((gears.length - 1) / 2)];
    }),
    x: line("x"),
    z: line("z"),
  };
}

/** The lap time at a share of the lap, which may lie past the line. */
function timeAt(lap: PreparedLap, share: number): number {
  const laps = Math.floor(share);
  return (
    laps * lap.t[lap.t.length - 1] +
    valueAt(lap.d, lap.t, (share - laps) * lap.trackLengthM)
  );
}

/** Blend laps of one layout, one per driver, all with pedals, steering and position. */
export function blendReferenceLap(
  laps: readonly PreparedLap[],
): ReferenceBlend {
  const { trackLengthM } = laps[0];
  const count = Math.round(trackLengthM / GRID_STEP_M);
  const stepM = trackLengthM / count;
  const rows = laps.map((lap) => sampleLap(lap, count));
  const starts = sectionStarts(rows, stepM);
  if (starts.length === 0) starts.push(0);

  const fade = Math.round(FADE_M / 2 / stepM);
  const out = Object.fromEntries(
    [...PEDAL_CHANNELS, ...LINE_CHANNELS, "gear"].map((channel) => [
      channel,
      new Float64Array(count),
    ]),
  ) as Rows;
  const sections = starts.map((from, s): ReferenceSection => {
    const to = starts[s + 1] ?? starts[0] + count;
    const quickest = laps
      .map((lap, index) => ({
        index,
        timeS: timeAt(lap, to / count) - timeAt(lap, from / count),
      }))
      .sort((a, b) => a.timeS - b.timeS)
      .slice(0, LAPS_PER_SECTION);
    const length = to - from + 2 * fade;
    const average = averageSection(
      quickest.map(({ index }) => rows[index]),
      from - fade,
      length,
      stepM,
    );
    for (let i = 0; i < length; i += 1) {
      const at = wrap(from - fade + i, count);
      const share =
        starts.length === 1
          ? i >= fade && i < length - fade
            ? 1
            : 0
          : Math.min(
              1,
              (i + 0.5) / (2 * fade),
              (length - i - 0.5) / (2 * fade),
            );
      for (const channel of [...PEDAL_CHANNELS, ...LINE_CHANNELS])
        out[channel][at] += share * average[channel][i];
      if (share > 0.5) out.gear[at] = average.gear[i];
    }
    return {
      fromM: from * stepM,
      toM: to * stepM,
      laps: quickest.map(({ index }) => index),
      timeS: mean(quickest.map(({ timeS }) => timeS)),
    };
  });

  // Each row takes its own length of line at its own speed, stretched over the
  // section to the time its laps took: hills make the road longer than the
  // flat line, and the clock is the recorded fact.
  const stepS = Float64Array.from({ length: count }, (_, i) => {
    const next = (i + 1) % count;
    return (
      (Math.hypot(out.x[next] - out.x[i], out.z[next] - out.z[i]) * 7.2) /
      (out.speed[i] + out.speed[next])
    );
  });
  sections.forEach(({ timeS }, s) => {
    const from = starts[s];
    const to = starts[s + 1] ?? starts[0] + count;
    let sum = 0;
    for (let i = from; i < to; i += 1) sum += stepS[i % count];
    for (let i = from; i < to; i += 1) stepS[i % count] *= timeS / sum;
  });
  const timeMs: number[] = [];
  let t = 0;
  for (const step of stepS) {
    timeMs.push(Math.round(t * 1000));
    t += step;
  }

  const rounded = (values: Float64Array, scale = 1) =>
    Array.from(values, (value) => Math.round(value * scale));
  const percent = (values: Float64Array) =>
    rounded(values.map((value) => Math.min(100, Math.max(0, value))));
  return {
    data: {
      lapTimeMs: Math.round(t * 1000),
      trackLengthM,
      x: rounded(out.x, 100),
      z: rounded(out.z, 100),
      timeMs,
      speed: rounded(out.speed, 10),
      throttle: percent(out.throttle),
      // Averaging leaves a trace of brake where one lap was still releasing.
      brake: percent(out.brake).map((value) => (value < 2 ? 0 : value)),
      steering: rounded(out.steering),
      gear: rounded(out.gear),
    },
    sections,
  };
}
