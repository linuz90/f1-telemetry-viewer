import * as T from "three";
import { roadSection } from "../../../analysis/lapCoach";
import type { PitDrive } from "../../../analysis/pitStops";
import { median } from "../../../utils/stats/core";
import type { Circuit, Side } from "./circuit";
import {
  garages,
  laneGround,
  type LanePoint,
  type PitLane,
  type Place,
} from "./pitLane";

/**
 * Lines a circuit's pit lane up with the cars that drove it.
 *
 * Most pit lanes were measured off video, which tells how far along the lap
 * something is far better than how far to the side. A recording knows both, and
 * it is the same recording whose cars would otherwise run through the walls.
 * So the lane moves onto their line, and all that stands beside it moves along:
 * whatever was between track and lane stays between them, whatever was beyond
 * the lane stays beyond it.
 */

/** Further from the lane than this a car wasn't in it. */
const REACH_M = 15;
/** Nor do boxes lie further beyond it than this. */
const BOX_REACH_M = 22;
/** Lane either side of its box where a car is on its way in or out of it. */
const SWERVE_M = 36;
/** A car standing this long within a metre has stopped. */
const STAND_S = 1.4;
/** How much sooner or later than drawn a lane may leave the track. */
const SPARE_M = 60;
/** Between two points of a path that is moved. */
const POINT_M = 10;
/** Recorded places closer together than this add nothing. */
const SAMPLE_M = 0.8;
/** The lane's middle where it lies on the track. */
const ON_TRACK_M = -1.8;
/** How quickly the lane goes back to what the file says past the last car. */
const FADE_M = 40;
/** Lane either way that its place is averaged over. */
const EASE_M = 7;
/** Less than this isn't worth moving anything for. */
const SLIGHT_M = 0.15;
/** What stands beside the lane keeps this far off its edge, or as near as it
 * is drawn. */
const CLEAR_M = 0.4;
/** Things this far beyond the lane stay where they are. */
const FAR_M = [25, 45] as const;

const { clamp, lerp, smoothstep } = T.MathUtils;
const way = (side: Side) => (side === "L" ? 1 : -1);

/** Reads `ys` at `x` from places in rising order `xs`. */
function between(xs: readonly number[], ys: ArrayLike<number>, x: number) {
  let lo = 0,
    hi = xs.length - 1;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[hi]) return ys[hi];
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] <= x) lo = mid;
    else hi = mid;
  }
  return lerp(ys[lo], ys[hi], (x - xs[lo]) / (xs[hi] - xs[lo] || 1));
}

function averaged(values: ArrayLike<number>, reach: number) {
  const n = values.length;
  const sums = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) sums[i + 1] = sums[i] + values[i];
  return Float64Array.from({ length: n }, (_, i) => {
    const r = Math.min(reach, i, n - 1 - i);
    return (sums[i + r + 1] - sums[i - r]) / (2 * r + 1);
  });
}

interface Stand {
  /** Lap metre, and how far out from the white line. */
  m: number;
  out: number;
  p: { x: number; z: number };
}
interface Run {
  drive: PitDrive;
  /** What to take off the drive's metres for the finish line to be 0. */
  zero: number;
  stand: Stand;
}

export function fitPitLane(
  circuit: Circuit,
  drives: readonly PitDrive[],
): Circuit {
  const { edges, pitLanes } = circuit;
  const length = edges.length;
  const boxed = pitLanes?.find((lane) => lane.boxes);
  if (!pitLanes || !boxed || !drives.length) return circuit;
  const place: Place = (m, side, out) => {
    const road = roadSection(edges, m);
    const across = way(side) * (road.width / 2 + out);
    return new T.Vector3(
      road.x + road.nx * across,
      road.y,
      road.z + road.nz * across,
    );
  };
  const lay = (lane: PitLane) => laneGround(lane, length, place);

  /** The lap metre of a place beside the road, and how far out it is. */
  const besideRoad = (x: number, z: number, near: number, side: Side) => {
    let m = near;
    for (let k = 0; k < 4; k++) {
      const road = roadSection(edges, m);
      m += (z - road.z) * road.nx - (x - road.x) * road.nz;
    }
    const road = roadSection(edges, m);
    const off = (x - road.x) * road.nx + (z - road.z) * road.nz;
    return { m, out: way(side) * off - road.width / 2 };
  };

  const places = pitLanes.map((lane) => ({
    side: lane.side,
    half: (lane.width ?? 4) / 2,
    points: lay(lane),
  }));
  const drawn = places[pitLanes.indexOf(boxed)].points;
  const [from, to, front, ...rest] = boxed.boxes!;
  const half = (boxed.width ?? 4) / 2;
  const middle = (from + to) / 2;
  const laneOut = outAt(drawn)(middle);
  const stood = boxed.stop ?? laneOut + half + 1.9;
  /** Which way out of the lane the boxes are. */
  const aside = Math.sign(stood - laneOut);

  // Where each car stood at its box: well aside of its own way in and out,
  // wherever the lane was drawn. A car held at the exit or on the grid isn't.
  const runs = drives.flatMap<Run>((drive) => {
    const { m, x, z, t } = drive;
    let best: { stand: Stand; zero: number; seconds: number } | undefined;
    for (let i = 0; i < m.length; ) {
      let j = i;
      while (
        j + 1 < m.length &&
        t[j + 1] >= t[i] &&
        Math.abs(m[j + 1] - m[i]) < 1
      )
        j++;
      const seconds = t[j] - t[i];
      if (seconds > Math.max(STAND_S, best?.seconds ?? 0)) {
        const zero = Math.round(m[i] / length) * length;
        let k = i;
        while (t[k] < (t[i] + t[j]) / 2) k++;
        const p = { x: x[k], z: z[k] };
        const stand = { ...besideRoad(p.x, p.z, m[k] - zero, boxed.side), p };
        const off = (at: number) => {
          const near = nearestOn(drawn, boxed.side, x[at], z[at]);
          return near.away < Infinity ? [near.off] : [];
        };
        let before = i,
          after = j;
        while (before >= 0 && m[before] > m[k] - SWERVE_M) before--;
        while (after < m.length && m[after] < m[k] + SWERVE_M) after++;
        const passing = [before, after].flatMap((at) =>
          at >= 0 && at < m.length ? off(at) : [],
        );
        const [box] = off(k);
        const beyond = passing.length
          ? aside * (box - passing.reduce((a, b) => a + b) / passing.length)
          : 0;
        const alongside =
          stand.m > boxed.path[0][0] && stand.m < boxed.path.at(-1)![0];
        if (alongside && stand.out > 3 && beyond > 2 && beyond < BOX_REACH_M)
          best = { stand, zero, seconds };
      }
      i = j + 1;
    }
    return best ? [{ drive, zero: best.zero, stand: best.stand }] : [];
  });
  if (!runs.length) return circuit;

  const fitted = pitLanes.map((lane, k) => {
    // Pieces meet off the track, where neither may leave the other.
    const before = pitLanes[k - 1],
      after = pitLanes[k + 1];
    return moveLane(lane, runs, lay, place, {
      start: !before ? "track" : before.tunnel ? "tunnel" : "lane",
      end: !after ? "track" : lane.tunnel ? "tunnel" : "lane",
    });
  });
  for (let k = 1; k < fitted.length; k++) {
    if (pitLanes[k - 1].tunnel) continue;
    const [m, out] = fitted[k - 1].path.at(-1)!;
    const step = out - fitted[k].path[0][1];
    fitted[k].path = fitted[k].path.map(([at, u]) => [
      at,
      u + step * (1 - smoothstep(at - m, 0, FADE_M)),
    ]);
  }
  const moves: Move[] = places.map(({ side, half, points }, k) => {
    const now = lay(fitted[k]);
    return {
      side,
      half,
      from: Math.min(points[0].m, now[0].m),
      to: Math.max(points.at(-1)!.m, now.at(-1)!.m),
      was: outAt(points),
      is: outAt(now),
    };
  });

  const at = pitLanes.indexOf(boxed);
  const lane = fitted[at];
  const stands = median(runs.map(({ stand }) => stand.out))!;
  lane.stop = stands;
  lane.bays = mergeBays(
    boxed,
    runs.map(({ stand }) => stand.m),
  );
  const [first, last] = [lane.bays[0], lane.bays.at(-1)!].map(
    (bay) => garages(lane).find((garage) => garage.middle === bay)!,
  );
  const ends = [
    Math.min(from, first.middle - first.pitch / 2),
    Math.max(to, last.middle + last.pitch / 2),
  ] as const;
  lane.boxes = [...ends, front + stands - stood, ...rest];
  moves[at].garage = { from: ends[0], to: ends[1], stood, stands };
  // Its far edge moves as the pit wall does, its near one with the lane.
  const { was, is } = moves[at];
  const shift = shifter(moves, length);
  lane.walkway = boxed.walkway?.map(([a, b, wide, ...more]) => {
    const m = (a + b) / 2;
    const near = was(m) - half - 0.2;
    const far = near - wide;
    const moved = is(m) - was(m);
    return [
      a,
      b,
      Math.max(0.3, near + moved - (far + shift(boxed.side, m, m, far))),
      ...more,
    ];
  });
  // The teams' stands keep their place on the pit wall, and off the lane.
  if (boxed.perches !== undefined)
    lane.perches = Math.min(
      (boxed.perches * is(middle)) / was(middle),
      is(middle) - half - 0.5,
    );
  // A team past the end of the drawn row has its doors where that has a wall,
  // whose thin cladding would hide them.
  const added = garages(lane).filter(
    ({ middle }) => middle < from || middle > to,
  );
  const hides = ([m, side, out, , depth]: Circuit["buildings"][number]) =>
    side === boxed.side &&
    depth < 1.5 &&
    out > stood + 1 &&
    out < front &&
    added.some(({ middle, pitch }) => {
      const off = m - middle;
      return Math.abs(off - Math.round(off / length) * length) < pitch / 2;
    });
  const cleared = {
    ...circuit,
    buildings: circuit.buildings.filter((building) => !hides(building)),
  };
  return { ...moveScenery(cleared, shift), pitLanes: fitted };
}

/** How far out the lane runs at a lap metre. */
function outAt(points: readonly LanePoint[]) {
  const ms: number[] = [],
    outs: number[] = [];
  for (const { m, out } of points) {
    // Behind a corner several places on the lane can share a lap metre.
    if (ms.length && m <= ms.at(-1)!) continue;
    ms.push(m);
    outs.push(out);
  }
  return (m: number) => between(ms, outs, m);
}

/** The nearest bit of a lane to a place, among its points from one to another,
 * and how far outwards of it the place is. */
function nearestOn(
  points: readonly LanePoint[],
  side: Side,
  x: number,
  z: number,
  from = 0,
  to = Infinity,
) {
  const n = points.length;
  let best = { away: Infinity, along: 0, off: 0 };
  for (let i = Math.max(0, from); i < Math.min(n - 1, to); i++) {
    const a = points[i].p,
      b = points[i + 1].p;
    const dx = b.x - a.x,
      dz = b.z - a.z,
      size = Math.hypot(dx, dz) || 1;
    const u = ((x - a.x) * dx + (z - a.z) * dz) / (size * size);
    const t = clamp(u, 0, 1);
    const away = Math.hypot(x - a.x - t * dx, z - a.z - t * dz);
    if (away >= best.away) continue;
    const off = (way(side) * ((x - a.x) * dz - (z - a.z) * dx)) / size;
    const past = (i === 0 && u < 0) || (i === n - 2 && u > 1);
    best = { away: past ? Infinity : away, along: i + t, off };
  }
  return best;
}

/** How far out from each point of the lane the cars drove, a median of them. */
function drivenBeside(
  points: readonly LanePoint[],
  side: Side,
  runs: readonly Run[],
) {
  const n = points.length;
  const found: number[][] = points.map(() => []);
  const window = [points[0].m - 20, points[n - 1].m + 20];
  const nearest = (x: number, z: number, from?: number, to?: number) =>
    nearestOn(points, side, x, z, from, to);
  for (const { drive, zero, stand } of runs) {
    const box = nearest(stand.p.x, stand.p.z).along;
    let last: { along: number; off: number } | undefined,
      read = -Infinity;
    for (let i = 0; i < drive.m.length; i++) {
      const m = drive.m[i] - zero;
      if (m < window[0] || m > window[1] || Math.abs(m - read) < SAMPLE_M)
        continue;
      read = m;
      const x = drive.x[i],
        z = drive.z[i];
      let at = last
        ? nearest(x, z, Math.floor(last.along) - 4, Math.ceil(last.along) + 24)
        : { away: Infinity, along: 0, off: 0 };
      if (at.away > REACH_M) at = nearest(x, z);
      const swerving = Math.abs(at.along - box) < SWERVE_M;
      if (at.away > REACH_M || swerving) {
        last = undefined;
        continue;
      }
      if (last && at.along > last.along && at.along - last.along < 15)
        for (let k = Math.ceil(last.along); k <= at.along; k++)
          found[k].push(
            lerp(last.off, at.off, (k - last.along) / (at.along - last.along)),
          );
      if (!last || at.along > last.along) last = at;
    }
  }
  return found.map((offs) => median(offs));
}

type Joint = "track" | "lane" | "tunnel";

/** Moves a lane onto the line of the cars that drove it. */
function moveLane(
  lane: PitLane,
  runs: readonly Run[],
  lay: (lane: PitLane) => LanePoint[],
  place: Place,
  joints: { start: Joint; end: Joint },
): PitLane {
  const { side } = lane;
  const first = lane.path[0],
    last = lane.path.at(-1)!;
  // Room to leave the track sooner, or rejoin it later, than drawn.
  const spare = [SPARE_M, SPARE_M / 2];
  const path: PitLane["path"] = [
    ...(joints.start === "track"
      ? spare.map((m): [number, number] => [first[0] - m, first[1]])
      : []),
    ...lane.path,
    ...(joints.end === "track"
      ? [...spare]
          .reverse()
          .map((m): [number, number] => [last[0] + m, last[1]])
      : []),
  ];
  // The path has points only where it bends: more, for it to bend elsewhere.
  const rough = lay({ ...lane, path });
  const on = outAt(rough);
  const dense = path.flatMap((point, i): [number, number][] => {
    const next = path[i + 1];
    if (!next || Math.max(point[1], next[1]) > 12) return [point];
    const parts = Math.max(1, Math.round((next[0] - point[0]) / POINT_M));
    return Array.from({ length: parts }, (_, k): [number, number] => {
      const m = lerp(point[0], next[0], k / parts);
      return k ? [m, on(m)] : point;
    });
  });
  /** Where the lane lies when the cars were still, or again, on the track. */
  const onTrack = dense.map(([, out]) => Math.min(out, ON_TRACK_M));
  let moved: PitLane = { ...lane, path: dense };
  let seen = false;
  for (let round = 0; round < 3; round++) {
    const points = lay(moved);
    const n = points.length;
    const offs = drivenBeside(points, side, runs);
    const known = offs.flatMap((off, i) => (off === undefined ? [] : [i]));
    if (known.length < 2) break;
    seen = true;
    const values = known.map((i) => offs[i]!);
    const from = known[0],
      to = known.at(-1)!;
    const move = averaged(
      Float64Array.from({ length: n }, (_, i) => {
        const past = Math.max(from - i, i - to, 0);
        const joint = Math.min(
          joints.start === "tunnel" ? i : Infinity,
          joints.end === "tunnel" ? n - 1 - i : Infinity,
        );
        return (
          between(known, values, i) *
          Math.max(0, 1 - past / FADE_M) *
          smoothstep(joint, 0, FADE_M)
        );
      }),
      EASE_M,
    );
    let k = 0;
    moved = {
      ...moved,
      path: moved.path.map(([m, out], j) => {
        const p = place(m, side, out);
        const away = (i: number) =>
          (points[i].p.x - p.x) ** 2 + (points[i].p.z - p.z) ** 2;
        // Points and path run the same way, so the search never turns back.
        let near = k;
        for (let i = k; i < n; i++) if (away(i) < away(near)) near = i;
        k = near;
        const a = points[Math.max(0, near - 1)].p,
          b = points[Math.min(n - 1, near + 1)].p;
        const road = place(m, side, out + 1).sub(p);
        const square =
          (way(side) * (road.x * (b.z - a.z) - road.z * (b.x - a.x))) /
          (Math.hypot(b.x - a.x, b.z - a.z) || 1);
        const to = out + move[near] / Math.max(0.35, square);
        // On the track cars keep to their own lines, and the lane to its edge.
        const ends =
          j === 0
            ? joints.start
            : j === moved.path.length - 1
              ? joints.end
              : "";
        return ends === "track" ? [m, out] : [m, Math.max(to, onTrack[j])];
      }),
    };
  }
  if (!seen) return { ...lane };
  // From the boxes outwards, it ends where the cars came off the track. Before
  // that they may have hugged its edge, which is no pit lane yet.
  const kept = moved.path;
  const top = kept.reduce((k, [, out], i) => (out > kept[k][1] ? i : k), 0);
  const off = (i: number) => kept[i][1] > -0.5;
  const settle = (i: number) => (kept[i] = [kept[i][0], onTrack[i]]);
  let from = top,
    to = top;
  if (joints.start === "track") {
    while (from > 0 && off(from - 1)) from--;
    for (let i = 0; i < from; i++) settle(i);
  }
  if (joints.end === "track") {
    while (to < kept.length - 1 && off(to + 1)) to++;
    for (let i = to + 1; i < kept.length; i++) settle(i);
  }
  // The length nobody needed goes again.
  const spared = ([m]: [number, number], i: number) =>
    (m >= first[0] || i >= from - 1) && (m <= last[0] || i <= to + 1);
  moved.path = kept.filter(spared);
  return moved;
}

/** Where the teams stop: as recorded, and as drawn for those nobody saw. */
function mergeBays(lane: PitLane, stands: readonly number[]) {
  const seen: number[] = [];
  for (const m of [...stands].sort((a, b) => a - b))
    if (!seen.length || m - seen.at(-1)! > 5) seen.push(m);
  const drawn = garages(lane);
  const gaps = seen.slice(1).map((m, i) => m - seen[i]);
  const pitch = Math.min(median(drawn.map((g) => g.pitch))!, ...gaps);
  const apart = (m: number) => Math.min(...seen.map((s) => Math.abs(s - m)));
  const others = drawn
    .map(({ middle }) => middle)
    .filter((m) => apart(m) > pitch * 0.75)
    .sort((a, b) => apart(a) - apart(b))
    // A row of garages drawn by eye runs on past the real one. One measured
    // from stops only lacks the box of a twelfth team, a player's own.
    .slice(0, lane.bays ? Infinity : Math.max(0, drawn.length - seen.length));
  return [...seen, ...others].sort((a, b) => a - b);
}

/** How much further out something beside a lane now stands. */
type Shift = (
  side: Side,
  from: number,
  to: number,
  out: number,
  depth?: number,
) => number;

/** A lane that moved: how far out it ran and runs now, by lap metre. */
interface Move {
  side: Side;
  half: number;
  from: number;
  to: number;
  was: (m: number) => number;
  is: (m: number) => number;
  /** The boxes, and how far out cars stopped as drawn and as recorded. */
  garage?: { from: number; to: number; stood: number; stands: number };
}

function shifter(moves: readonly Move[], length: number): Shift {
  const lanes = moves.map(({ garage, ...lane }) => {
    const { from, to, was, is } = lane;
    const n = Math.ceil(to - from) + 1;
    const by = Float64Array.from({ length: n }, (_, i) => {
      const m = from + i;
      return garage && m > garage.from && m < garage.to
        ? garage.stands - garage.stood
        : is(m) - was(m);
    });
    // Buildings are put together from parts. Moved by nearly the same as their
    // neighbours, and by the most the lane needs, they stay in one piece.
    const most = by.map((_, i) =>
      Math.max(...by.subarray(Math.max(0, i - 12), i + 13)),
    );
    const beyond = averaged(most, 12);
    return { ...lane, beyond };
  });
  return (side, a, b, out, depth = 0) => {
    let shift = 0;
    for (const lane of lanes) {
      if (lane.side !== side) continue;
      // The lane can start before the finish line, where the lap's last metres
      // are.
      for (const lap of [-length, 0, length]) {
        const from = Math.max(a + lap, lane.from),
          to = Math.min(b + lap, lane.to);
        if (from > to) continue;
        // Beside a bend one end of a long thing needs more room than the other.
        let within = Infinity,
          beyond = -Infinity;
        const steps = Math.ceil((to - from) / 4) || 1;
        for (let k = 0; k <= steps; k++) {
          const m = lerp(from, to, k / steps);
          const was = lane.was(m);
          // What spans the lane, like a gantry, goes along in one piece.
          if (out + depth / 2 >= was) {
            const i = clamp(
              Math.round(m - lane.from),
              0,
              lane.beyond.length - 1,
            );
            const near = 1 - smoothstep(out - was, ...FAR_M);
            beyond = Math.max(beyond, lane.beyond[i] * near);
          } else if (was > 0.5 && out > 0) {
            // Between track and lane, both of which it keeps clear of.
            const is = Math.max(0, lane.is(m));
            const room = Math.min(was - out, lane.half + CLEAR_M + depth);
            within = Math.min(within, (out * is) / was - out, is - room - out);
          }
        }
        if (Number.isFinite(beyond)) shift = beyond;
        else if (Number.isFinite(within)) shift = within;
      }
    }
    return Math.abs(shift) < SLIGHT_M ? 0 : shift;
  };
}

/** Everything that stands beside the lane, moved along with it. */
function moveScenery(circuit: Circuit, shift: Shift): Circuit {
  type Placed = [
    metre: number,
    side: Side,
    setback: number,
    long: number,
    depth: number,
    ...unknown[],
  ];
  const set = <Row extends unknown[]>(row: Row, at: number, value: number) =>
    row.map((old, i) => (i === at ? value : old)) as Row;
  const placed = <Row extends Placed>(rows: Row[]) =>
    rows.map((row) => {
      const [m, side, out, long, depth] = row;
      const by = shift(side, m - long / 2, m + long / 2, out, depth);
      return by ? set(row, 2, out + by) : row;
    });
  /** Rows of a side, a stretch of lap, and a distance out somewhere after. */
  const along = <Row extends [Side, number, number, ...unknown[]]>(
    rows: Row[] | undefined,
    setback: number,
  ) =>
    rows?.map((row) => {
      const out = row[setback] as number;
      const by = shift(row[0], row[1], row[2], out);
      return by ? set(row, setback, out + by) : row;
    });
  const wall = (side: Side) =>
    circuit.walls[side].flatMap((row, i, rows) => {
      const [a, u, ...style] = row;
      const next = rows[i + 1];
      const moved: typeof row = [a, u + shift(side, a, a, u), ...style];
      if (!next || next[0] - a < 2) return [moved];
      // It runs straight from row to row, so where the lane beside it bends
      // otherwise than drawn it needs rows in between.
      const [b, v] = next;
      const parts = Math.ceil((b - a) / POINT_M);
      const inner = Array.from({ length: parts - 1 }, (_, k) => {
        const t = (k + 1) / parts;
        const m = lerp(a, b, t),
          out = lerp(u, v, t);
        return { t, m, out: out + shift(side, m, m, out) };
      });
      const end = v + shift(side, b, b, v);
      return inner.some(
        ({ t, out }) => Math.abs(out - lerp(moved[1], end, t)) > SLIGHT_M,
      )
        ? [moved, ...inner.map(({ m, out }): typeof row => [m, out, ...style])]
        : [moved];
    });
  /** Legs as `gantry()` and its callers in `circuit.ts` place them: an arm's
   * by a setback of its own, others in pairs about the middle of the road. */
  const gantry = (row: Circuit["gantries"][number]): typeof row => {
    const [m, span, , , kind, pier] = row;
    if (kind === "wing" || kind === "arch" || kind === "bow") return row;
    const { width } = roadSection(circuit.edges, m);
    const legs = (side: Side, out: number, wide = 1) =>
      shift(side, m - 1, m + 1, out - 0.5, wide);
    const paired = (span - width) / 2 - 0.24;
    if (kind === "arm" || kind === "rightArm") {
      const [side, other]: Side[] = kind === "arm" ? ["L", "R"] : ["R", "L"];
      const out =
        typeof pier === "number" ? pier : kind === "arm" ? paired : 1.36;
      // Further back than the road is wide, it stands on the other side of it.
      const by = out < -width ? -legs(other, -out - width) : legs(side, out);
      return by ? set(row, 5, out + by) : row;
    }
    const wide = kind === "bridge" ? 4 : 1;
    const by =
      legs("L", paired, wide) || (kind !== "lights" && legs("R", paired, wide));
    // The far leg goes along, and must not come onto the road.
    return by ? set(row, 1, Math.max(span + 2 * by, width + 1.4)) : row;
  };
  return {
    ...circuit,
    gantries: circuit.gantries.map(gantry),
    walls: { L: wall("L"), R: wall("R") },
    buildings: placed(circuit.buildings),
    stands: placed(circuit.stands),
    screens: placed(circuit.screens),
    // Boards have a height where the others have a depth.
    panels: circuit.panels?.map((row) => {
      const [m, side, out, wide] = row;
      const by = shift(side, m - wide / 2, m + wide / 2, out);
      return by ? set(row, 2, out + by) : row;
    }),
    poles: along(circuit.poles, 4)!,
    palms: along(circuit.palms, 4),
    flags: along(circuit.flags, 4),
    people: along(circuit.people, 3),
    banks: along(circuit.banks, 3),
    forest: along(circuit.forest, 3)!,
    cableways: along(circuit.cableways, 3),
  };
}
