import * as T from "three";
import type { Local, Side } from "./circuit";
import { KIND } from "./world";

/**
 * A pit lane, or one stretch of it: most circuits need one. Metres are lap
 * metres and run on past the lap's end, or start below 0. Distances out are
 * from the white line on the lane's side, as everywhere in a circuit's file.
 */
export interface PitLane {
  side: Side;
  /** The middle of the lane as it is driven, from where cars leave the track
   * to where they are back on it. */
  path: [metre: number, out: number][];
  /** Between its painted edges, 4 m unless said. */
  width?: number;
  paint?: string;
  /** Where the speed limit starts and ends. */
  limit?: [from: number, to: number];
  /** The teams' garages: how far out their doors stand, how many teams, and
   * the colour round the doors. Doors nearer the track than the lane face away
   * from it, as in Monaco. */
  boxes?: [
    from: number,
    to: number,
    front: number,
    teams?: number,
    surround?: string,
  ];
  /** How far out cars stop, right beside the lane unless said. */
  stop?: number;
  /** The teams' stands on the pit wall, this far out. */
  perches?: number;
  /** Barriers of the lane's own, off its edge towards the track (`in`) or away
   * from it (`out`). */
  rails?: [
    from: number,
    to: number,
    edge: "in" | "out" | "both",
    paint?: string,
    gap?: number,
  ][];
}

type Face = (
  a: T.Vector3,
  b: T.Vector3,
  c: T.Vector3,
  d: T.Vector3,
  ink: string,
  kind?: number,
) => void;

const ASPHALT = "#6d6b67",
  APRON = "#85837c",
  DOOR = "#15181b";
/** One for each team, in no order that means anything. */
const TEAMS = [
  "#2bb8a5",
  "#c8202f",
  "#e8781e",
  "#2f5fb3",
  "#1f7a5c",
  "#d25a9b",
  "#5b7fd6",
  "#b9bdc2",
  "#3aa655",
  "#8f1d2c",
  "#c9a23a",
];
const STEP_M = 2;
/** The steepest a lane climbs, per metre. */
const STEEP = 0.2;
/** How much lane either way a change of slope is spread over. */
const ROUND_M = 6;

/** The lane's middle every 2 m, eased so a corner in its data doesn't show. */
export function lanePath({ path }: PitLane) {
  const from = path[0][0],
    to = path[path.length - 1][0];
  const out = (wanted: number) => {
    const m = T.MathUtils.clamp(wanted, from, to);
    const i = Math.max(
      1,
      path.findIndex(([at]) => at >= m),
    );
    const [a, u] = path[i - 1],
      [b, v] = path[i];
    return T.MathUtils.lerp(u, v, (m - a) / (b - a));
  };
  const n = Math.max(1, Math.round((to - from) / STEP_M));
  return Array.from({ length: n + 1 }, (_, i) => {
    const m = from + ((to - from) * i) / n;
    let sum = 0;
    for (let k = -4; k <= 4; k++) sum += out(m + k * 2);
    return { m, out: sum / 9 };
  });
}

/** How far the verge dips where a lane lies on it: on a slope the two would
 * cross, as each is level straight out from its own bit of road. */
export const LANE_DIP_M = 0.1;

/** What the lane covers, as run-off rows, for blades of grass to keep off. */
export function lanePaved(lane: PitLane, length: number) {
  const half = (lane.width ?? 4) / 2;
  const [from, to, front] = lane.boxes ?? [0, 0, 0];
  const points = lanePath(lane);
  return points.slice(1).flatMap((b, i) => {
    const a = points[i];
    const m = ((a.m % length) + length) % length;
    const boxed = a.m >= from && b.m <= to;
    const near = (out: number) =>
      Math.max(0, boxed ? Math.min(out - half, front) : out - half);
    const far = (out: number) => Math.max(out + half, boxed ? front : 0);
    if (a.out + half < 0) return [];
    return [
      [
        lane.side,
        m,
        m + b.m - a.m,
        near(a.out),
        far(a.out),
        ASPHALT,
        near(b.out),
        far(b.out),
      ] as const,
    ];
  });
}

/** One spot along a lane's middle. `own` is how far it has left the verge for a
 * bank of its own, 0 to 1, and `above` how far a ramp lifts it over the verge
 * there, null once it lies beyond that. */
interface LanePoint {
  m: number;
  out: number;
  own: number;
  above: number | null;
  p: T.Vector3;
}

export type Place = (
  m: number,
  side: Side,
  out: number,
  y?: number,
) => T.Vector3;

/** Each value averaged with its neighbours, the nearest counting most. */
function rounded(values: number[]) {
  return values.map((_, i) => {
    const reach = Math.min(ROUND_M, i, values.length - 1 - i);
    let sum = 0,
      total = 0;
    for (let k = -reach; k <= reach; k++) {
      const weight = reach + 1 - Math.abs(k);
      sum += weight * values[i + k];
      total += weight;
    }
    return sum / total;
  });
}

/**
 * The lane's middle on the ground, in even steps of a metre: a smooth curve through the
 * places in its path. Following lap metres between them would leave a kink
 * inside every corner, where a metre of lap is only centimetres of lane.
 */
export function laneGround(
  lane: PitLane,
  length: number,
  place: Place,
): LanePoint[] {
  const { path, side, boxes = [0, 0] } = lane;
  const lap = (m: number) => ((m % length) + length) % length;
  const curve = new T.CatmullRomCurve3(
    path.map(([m, out]) => place(lap(m), side, out)),
    false,
    "centripetal",
  );
  curve.arcLengthDivisions = path.length * 24;
  const n = Math.max(2, Math.round(curve.getLength()));
  const points = Array.from({ length: n + 1 }, (_, i) => {
    const t = curve.getUtoTmapping(i / n, 0) * (path.length - 1);
    const k = Math.min(Math.floor(t), path.length - 2);
    const p = curve.getPoint(t / (path.length - 1));
    // The curve cuts across lap metres: look up the ones it is really at.
    let m = T.MathUtils.lerp(path[k][0], path[k + 1][0], t - k),
      out = 0;
    for (let tries = 0; tries < 5; tries++) {
      const line = place(lap(m), side, 0);
      const { x, z } = place(lap(m), side, 1).sub(line);
      const dx = p.x - line.x,
        dz = p.z - line.z;
      out = dx * x + dz * z;
      // Far inside a tight corner lap metres run together: stay between the
      // two places the path gives.
      if (tries < 4)
        m = T.MathUtils.clamp(
          m + (side === "L" ? 1 : -1) * (dz * x - dx * z),
          path[k][0],
          path[k + 1][0],
        );
    }
    // On the verge it lies as the road beside it does. Further out, where lap
    // metres can skip a whole corner, it climbs evenly from point to point.
    const boxed = m > boxes[0] - 8 && m < boxes[1] + 8;
    const own = boxed ? 0 : T.MathUtils.smoothstep(out, 12, 16);
    p.y = T.MathUtils.lerp(place(lap(m), side, out).y, p.y, own);
    const above: number | null = own > 0 ? null : 0;
    return { m, out, own, above, p };
  });
  // A few metres of lane can pass the climb of the whole corner they cut. The
  // lane starts up it sooner then, on a ramp.
  const levels = points.map(({ p }) => p.y);
  const ramp = [...levels];
  for (let i = 1; i <= n; i++) ramp[i] = Math.max(ramp[i], ramp[i - 1] - STEEP);
  for (let i = n - 1; i >= 0; i--)
    ramp[i] = Math.max(ramp[i], ramp[i + 1] - STEEP);
  // Its foot and its top are rounded off, and it is lifted wherever that would
  // sink it deeper than the verge dips under a lane.
  const round = rounded(ramp);
  const sunk = levels.map((y, i) => Math.max(0, y - round[i] - 0.08));
  const lift = rounded(
    sunk.map((_, i) =>
      Math.max(...sunk.slice(Math.max(0, i - ROUND_M), i + ROUND_M + 1)),
    ),
  );
  points.forEach((point, i) => {
    const above = round[i] + lift[i] - levels[i];
    point.p.y += above;
    if (point.above !== null) point.above = above;
    point.own = Math.max(point.own, T.MathUtils.smoothstep(above, 0.03, 0.1));
  });
  return points;
}

/** A car fades onto a lane over this much ground beside it, metres. */
const EDGE_M = 1.5;

/**
 * Puts a car on a pit lane as that is drawn: level across, with a slope of its
 * own. It fades in from the white line, so nothing moves a car on the track.
 */
export function laneFloor(
  lanes: { side: Side; points: LanePoint[]; half: number }[],
  length: number,
  place: Place,
) {
  const lap = (m: number) => ((m % length) + length) % length;
  return <
    Car extends Record<"x" | "y" | "z" | "heading" | "pitch" | "bank", number>,
  >(
    car: Car,
  ): Car => {
    let near = Infinity,
      hit: { lane: (typeof lanes)[number]; i: number; t: number } | undefined;
    for (const lane of lanes)
      for (let i = 0; i + 1 < lane.points.length; i++) {
        const a = lane.points[i].p,
          b = lane.points[i + 1].p;
        const dx = b.x - a.x,
          dz = b.z - a.z;
        const t = T.MathUtils.clamp(
          ((car.x - a.x) * dx + (car.z - a.z) * dz) / (dx * dx + dz * dz),
          0,
          1,
        );
        const away =
          Math.hypot(car.x - a.x - t * dx, car.z - a.z - t * dz) - lane.half;
        if (away > EDGE_M || away >= near) continue;
        near = away;
        hit = { lane, i, t };
      }
    if (!hit) return car;
    const { lane, i, t } = hit;
    const a = lane.points[i],
      b = lane.points[i + 1];
    const m = lap(T.MathUtils.lerp(a.m, b.m, t));
    const line = place(m, lane.side, 0),
      way = place(m, lane.side, 1).sub(line);
    const out = (car.x - line.x) * way.x + (car.z - line.z) * way.z;
    const on =
      T.MathUtils.smoothstep(out, 0, EDGE_M) *
      (1 - T.MathUtils.smoothstep(near, 0, EDGE_M));
    const dx = b.p.x - a.p.x,
      dz = b.p.z - a.p.z;
    const grade = (b.p.y - a.p.y) / Math.hypot(dx, dz);
    const turned = car.heading - Math.atan2(dz, dx);
    return {
      ...car,
      y: T.MathUtils.lerp(car.y, T.MathUtils.lerp(a.p.y, b.p.y, t), on),
      pitch: T.MathUtils.lerp(
        car.pitch,
        Math.atan(grade * Math.cos(turned)),
        on,
      ),
      bank: T.MathUtils.lerp(car.bank, grade * Math.sin(turned), on),
    };
  };
}

/** Points all over the lane, for ground that has to stay under it. */
export function laneSurface(lane: PitLane, length: number, place: Place) {
  const half = (lane.width ?? 4) / 2 + 0.8;
  const points = laneGround(lane, length, place);
  return points.slice(1).flatMap(({ p }, i) => {
    const back = points[i].p;
    const way = new T.Vector3(p.z - back.z, 0, back.x - p.x).normalize();
    return [-1, -0.75, -0.4, 0, 0.4, 0.75, 1].map((k) => {
      const q = p.clone().addScaledVector(way, k * half);
      q.y -= 0.1;
      return q;
    });
  });
}

export function buildPitLane(
  lane: PitLane,
  {
    length,
    face,
    place,
    local,
  }: {
    length: number;
    face: Face;
    place: Place;
    local: (m: number, side: Side, out: number) => Local;
  },
) {
  const {
    side,
    width = 4,
    paint = ASPHALT,
    limit,
    boxes,
    stop,
    perches,
  } = lane;
  const lap = (m: number) => ((m % length) + length) % length;
  const half = width / 2;
  const points = laneGround(lane, length, place);
  // Square to the lane itself: on its way behind a corner it runs at an angle
  // to the track.
  const turn = side === "L" ? 1 : -1;
  const across = points.map((_, i) => {
    const a = points[Math.max(0, i - 1)].p,
      b = points[Math.min(points.length - 1, i + 1)].p;
    return new T.Vector3(b.z - a.z, 0, a.x - b.x)
      .normalize()
      .multiplyScalar(turn);
  });
  /** `d` metres out from the lane's middle, never over the track. */
  const beside = (i: number, d: number, y: number) => {
    const { m, out, p } = points[i];
    if (out + d < 0.14) return place(lap(m), side, 0.14, y);
    const q = p.clone().addScaledVector(across[i], d);
    q.y += y;
    return q;
  };
  const strip = (
    i: number,
    u: number,
    v: number,
    y: number,
    ink: string,
    kind: number = KIND.paint,
  ) =>
    face(
      beside(i, u, y),
      beside(i + 1, u, y),
      beside(i + 1, v, y),
      beside(i, v, y),
      ink,
      kind,
    );
  for (let i = 0; i + 1 < points.length; i++) {
    const { m, out, own } = points[i];
    if (out + half < 0.2) continue;
    strip(i, -half, half, 0.024, paint);
    const boxed = !!boxes && m >= boxes[0] && m < boxes[1];
    for (const edge of [-1, 1])
      if (out + edge * half > 0.4) {
        strip(i, edge * half - 0.06, edge * half + 0.06, 0.034, "edge");
        // The verge dips under the lane, whose own edge closes the gap.
        face(
          beside(i, edge * half, 0.024),
          beside(i + 1, edge * half, 0.024),
          beside(i + 1, edge * half, -0.2),
          beside(i, edge * half, -0.2),
          paint,
        );
      }
    if (boxed) {
      const door = boxes[2] - out;
      strip(i, Math.min(door, half), Math.max(door, -half), 0.02, APRON);
    }
    // Off the verge it needs ground under it, sloping away either side. The
    // slope comes up out of the verge as the lane leaves it.
    const rise = [own, points[i + 1].own];
    if (!rise[0] && !rise[1]) continue;
    const bank = (k: 0 | 1, d: number, drop: number) => {
      const { above } = points[i + k];
      // Beside a verge it runs out into that, which is level with the road.
      const low = above === null ? drop : drop && above + 0.05 * drop;
      return beside(i + k, d, T.MathUtils.lerp(-0.4, 0.005, rise[k]) - low);
    };
    for (const edge of [-1, 1]) {
      const near = edge * half,
        far = edge * (half + 2.5),
        foot = edge * (half + 8);
      for (const [u, v, drop] of [
        [near, far, 0],
        [far, foot, 4],
      ])
        face(
          bank(0, u, 0),
          bank(1, u, 0),
          bank(1, v, drop),
          bank(0, v, drop),
          "grass",
          KIND.grass,
        );
    }
  }
  const nearest = (m: number) => {
    const i = points.findIndex((point) => point.m >= m);
    return i < 0 ? points.length - 2 : Math.min(i, points.length - 2);
  };
  for (const [from, to, edge, ink = "concrete", gap = 0.7] of lane.rails ?? [])
    for (let i = nearest(from); i < nearest(to); i++)
      for (const way of [-1, 1]) {
        if (edge !== "both" && (edge === "out") !== way > 0) continue;
        const at = way * (half + gap);
        if (points[i].out + at < 0.8) continue;
        const [a, b] = [at, at + way * 0.32];
        const wall = (d: number, low: number, high: number, tone: string) =>
          face(
            beside(i, d, low),
            beside(i + 1, d, low),
            beside(i + 1, d, high),
            beside(i, d, high),
            tone,
          );
        wall(a, -0.2, 1.05, ink);
        wall(b, -2, 1.05, ink);
        strip(i, a, b, 1.05, "concrete", KIND.plain);
        const last = nearest(to) - 1;
        for (const [end, at] of [
          [i === nearest(from), i],
          [i === last || points[i + 1].out + way * (half + gap) < 0.8, i + 1],
        ] as const)
          if (end)
            face(
              beside(at, a, -0.4),
              beside(at, b, -0.4),
              beside(at, b, 1.05),
              beside(at, a, 1.05),
              ink,
            );
      }
  for (const m of limit ?? []) {
    const i = nearest(m);
    const long = (d: number) =>
      beside(i, d, 0.036).lerp(beside(i + 1, d, 0.036), 0.2);
    face(
      beside(i, -half, 0.036),
      long(-half),
      long(half),
      beside(i, half, 0.036),
      "edge",
      KIND.paint,
    );
    // A board on the way in, the lights that hold the cars on the way out.
    const put = local(lap(m), side, points[i].out + half + 0.45);
    put(0, 1.5, 0, 0.09, 3, 0.09, "steel");
    if (m === limit![0]) {
      put(0, 2.75, 0, 0.9, 0.9, 0.06, "red");
      put(0, 2.75, -0.02, 0.66, 0.66, 0.06, "white");
    } else {
      put(0, 2.7, 0, 0.42, 0.95, 0.24, "carbon");
      put(0, 2.94, -0.1, 0.24, 0.24, 0.12, "#5c1512");
      put(0, 2.52, -0.1, 0.24, 0.24, 0.12, "#25d366", "fixture");
    }
  }
  if (!boxes) return;
  const [from, to, front, teams = TEAMS.length, surround = "pearl"] = boxes;
  const pitch = (to - from) / teams;
  for (let k = 0; k < teams; k++) {
    const middle = from + (k + 0.5) * pitch,
      team = TEAMS[k % TEAMS.length];
    const { out } = points[nearest(middle)];
    // Everything here is laid out from the doors, the lane on their minus side.
    const way = front < out ? -1 : 1;
    const depth = way * (front - out) - half;
    const spot = local(lap(middle), side, front);
    const put = (...[x, ...rest]: Parameters<Local>) => spot(way * x, ...rest);
    // Two doors to a team, open onto a lit garage, under its colour.
    put(-0.1, 3.72, 0, 0.24, 0.8, pitch, surround);
    put(-0.24, 3.72, 0, 0.08, 0.5, pitch - 1.2, team);
    for (const end of [-1, 1]) {
      const z = (end * pitch) / 4;
      put(-0.03, 1.66, z, 0.1, 3.32, pitch / 2 - 0.5, DOOR);
      put(-0.1, 3.16, z, 0.06, 0.12, pitch / 2 - 1.2, "glow", "fixture");
      put(-0.09, 1.75, z, 0.04, 2.5, pitch / 2 - 1.6, "#30353a", "fixture");
      put(-0.12, 2.1, z, 0.05, 0.18, pitch / 2 - 2.6, team);
    }
    for (const z of [-pitch / 2, 0, pitch / 2])
      put(-0.16, 1.66, z, 0.4, 3.32, 0.5, surround);
    if (depth < 3) continue;
    // Where the car stops, and the arm over it that carries the air lines.
    const line = (x: number, z: number, w: number, l: number, ink = "edge") => {
      const at = (u: number, v: number) =>
        place(lap(middle + z + v * l), side, front + way * (x + u * w), 0.033);
      face(
        at(-0.5, -0.5),
        at(-0.5, 0.5),
        at(0.5, 0.5),
        at(0.5, -0.5),
        ink,
        KIND.paint,
      );
    };
    const near = Math.max(
        0.25 - depth,
        stop === undefined ? -Infinity : way * (stop - front) - 1.65,
      ),
      far = near + 3.3;
    const box = Math.min(6.4, pitch * 0.42);
    line(near, 0, 0.1, box);
    line(far, 0, 0.1, box);
    for (const end of [-1, 1])
      line((near + far) / 2, end * box * 0.5, far - near, 0.1);
    line((near + far) / 2, box * 0.5 + 0.5, far - near, 0.22, team);
    line(-depth / 2, pitch / 2, depth, 0.1, "gold");
    const arm = Math.min(depth - 0.4, 6);
    put(-arm / 2, 2.95, -box * 0.12, arm, 0.12, 0.16, "carbon");
    put(-arm + 0.3, 2.84, -box * 0.12, 0.5, 0.2, 1.7, team);
    // Tyres waiting by the door, in their blankets.
    for (const [x, z] of [
      [-1, pitch * 0.31],
      [-1, pitch * 0.31 + 0.85],
      [-1.05, -pitch * 0.33],
    ]) {
      put(x, 0.6, z, 0.7, 1.2, 0.7, "#1d1f22");
      put(x, 1.22, z, 0.72, 0.08, 0.72, team);
    }
    if (perches === undefined) continue;
    const stand = local(lap(middle), side, perches);
    const long = Math.min(5.2, pitch * 0.36);
    stand(0, 0.55, 0, 0.9, 1.1, long, "carbon");
    stand(0, 2.42, 0, 1.5, 0.1, long + 0.5, team);
    stand(-0.62, 1.75, 0, 0.06, 1.3, long, "carbon");
    stand(-0.57, 1.8, 0, 0.05, 0.62, long - 0.5, "#2c5f8a", "fixture");
    for (const end of [-1, 1])
      stand(0.6, 1.75, (end * long) / 2, 0.08, 1.35, 0.08, "steel");
  }
}
