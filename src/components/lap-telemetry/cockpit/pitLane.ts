import * as T from "three";
import type { Local, Side } from "./circuit";
import { connectTunnel, tunnelLining, type Passage } from "./pitTunnel";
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
  /** A covered road to the start of the next piece. The two ramps start
   * and finish in lap metres. Between mouths the bends use map coordinates
   * because one lap metre can cross the same lane several times. */
  tunnel?: {
    down: number;
    up: number;
    depth: number;
    clear: number;
    via: [x: number, z: number][];
  };
  /** Between its painted edges, 4 m unless said. */
  width?: number;
  paint?: string;
  /** The paint of its edge lines, white unless said. */
  lines?: string;
  /** Where the speed limit starts and ends, 80 km/h unless said. The
   * board at its start stands on the track side unless said. */
  limit?: [from: number, to: number, kmh?: number | null, board?: Edge];
  /** The teams' garages: how far out their doors stand, how many teams, and
   * the colours round the doors and of a lettered band above them. Doors nearer
   * the track than the lane face away from it, as in Monaco. */
  boxes?: [
    from: number,
    to: number,
    front: number,
    teams?: number,
    surround?: string | null,
    band?: string,
  ];
  /** The lap metre each team's cars stop at, where that is known from a
   * recording. The garages stand there, and not evenly from end to end. */
  bays?: number[];
  /** How far out cars stop, right beside the lane unless said. */
  stop?: number;
  /** The teams' stands on the pit wall, this far out. */
  perches?: number;
  /** Barriers of the lane's own, off its edge towards the track (`in`) or away
   * from it (`out`). Gap and height may change on the way. Painted ones
   * carry lettering, `fenced` ones a catch fence. `rail` and `whiteRail` are
   * ribbed steel. */
  rails?: [
    from: number,
    to: number,
    edge: Edge | "both",
    paint?: string | null,
    gap?: Span | null,
    height?: Span | null,
    fenced?: boolean,
  ][];
  /** Asphalt beside the lane, this wide from its edge. Several paints alternate
   * along it every `band` metres, as on the strip in front of the boxes. */
  paved?: [
    from: number,
    to: number,
    edge: Edge,
    width: Span,
    paint?: string | string[],
    band?: number,
  ][];
  /** The raised walkway between pit wall and lane, with its railing. The paint
   * is for its side, and carries lettering. */
  walkway?: [
    from: number,
    to: number,
    width: number,
    height?: number | null,
    paint?: string,
  ][];
  /** Boards on posts over the lane. */
  signs?: [metre: number, paint: string, clear?: number][];
}

export type Edge = "in" | "out";
/** One figure, or one that changes evenly from the start to the end. */
type Span = number | [start: number, end: number];
const spanAt = (value: Span, from: number, to: number, m: number) =>
  typeof value === "number"
    ? value
    : T.MathUtils.mapLinear(
        T.MathUtils.clamp(m, from, to),
        from,
        to,
        value[0],
        value[1],
      );
/** How far off the lane's edge a barrier stands there. */
export const railGap = (
  [from, to, , , gap]: NonNullable<PitLane["rails"]>[number],
  m: number,
) => spanAt(gap ?? RAIL_GAP_M, from, to, m);
/** How far asphalt reaches past one edge of the lane there. */
function pavedAt({ paved }: PitLane, edge: Edge, m: number) {
  let wide = 0;
  for (const [from, to, on, width] of paved ?? [])
    if (on === edge && m >= from && m <= to)
      wide = Math.max(wide, spanAt(width, from, to, m));
  return wide;
}

/** Lettering read from one end to the other, following intermediate
 * panel edges when the wall bends. */
export type Print = (
  from: T.Vector3,
  to: T.Vector3,
  high: number,
  ink: string,
  turn: number,
  via?: T.Vector3[],
) => void;

export type Face = (
  a: T.Vector3,
  b: T.Vector3,
  c: T.Vector3,
  d: T.Vector3,
  ink: string,
  kind?: number,
  kindEnd?: number,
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
/** The painted strip by the boxes changes colour this often. */
const BAND_M = 16;
const RAIL_GAP_M = 0.7,
  THICK_M = 0.32,
  FENCE_M = 3.6;
/** One panel of a barrier, in metres of lane. Even, for its middle. */
const PANEL_M = 4;
/** The steepest a lane climbs, per metre. */
const STEEP = 0.2;
/** How much lane either way a change of slope is spread over. */
const ROUND_M = 6;

/** The middle of each team's garage, and how much of the lane it takes up. */
export function garages({ boxes, bays }: Pick<PitLane, "boxes" | "bays">) {
  if (!boxes) return [];
  const [from, to, , teams = TEAMS.length] = boxes;
  if (!bays || bays.length < 2) {
    const pitch = (to - from) / teams;
    return Array.from({ length: teams }, (_, k) => ({
      middle: from + (k + 0.5) * pitch,
      pitch,
    }));
  }
  return bays.map((middle, k) => ({
    middle,
    // Where teams stand in groups, what lies between them is nobody's.
    pitch: Math.min(
      middle - (bays[k - 1] ?? -Infinity),
      (bays[k + 1] ?? Infinity) - middle,
    ),
  }));
}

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
    const [inside, outside] = (["in", "out"] as const).map(
      (edge) => half + pavedAt(lane, edge, (a.m + b.m) / 2),
    );
    const near = (out: number) =>
      Math.max(0, boxed ? Math.min(out - inside, front) : out - inside);
    const far = (out: number) => Math.max(out + outside, boxed ? front : 0);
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
export interface LanePoint {
  passage?: Passage;
  normal?: T.Vector3;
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

export interface LaneRun extends PitLane {
  half: number;
  points: LanePoint[];
  covered?: boolean;
}

/** One drive, including any road between the pieces laid out from the track. */
export function laneRuns(
  lanes: PitLane[],
  length: number,
  place: Place,
): LaneRun[] {
  const runs = lanes.map((lane) => ({
    ...lane,
    half: (lane.width ?? 4) / 2,
    points: laneGround(lane, length, place),
  }));
  return runs.flatMap((run, i) =>
    run.tunnel && runs[i + 1]
      ? [run, connectTunnel(run.tunnel, run, runs[i + 1])]
      : [run],
  );
}

/** Closest point on a lane in plan view, for both car and trailing camera. */
export function projectLane(path: T.Vector3[], x: number, z: number) {
  let distance = Infinity,
    index = 0,
    fraction = 0;
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i],
      b = path[i + 1];
    const dx = b.x - a.x,
      dz = b.z - a.z;
    const t = T.MathUtils.clamp(
      ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz),
      0,
      1,
    );
    const away = Math.hypot(x - a.x - t * dx, z - a.z - t * dz);
    if (away < distance) {
      distance = away;
      index = i;
      fraction = t;
    }
  }
  const p = path[index].clone().lerp(path[index + 1], fraction);
  return { distance, index, fraction, p };
}

/** A car fades onto a lane over this much ground beside it, metres. */
const EDGE_M = 1.5;
/** How far a straight chord between sparse samples can cut a bend. */
const CUT_M = 4;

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
  // Most cars are nowhere near the pits. Reject an entire run before
  // projecting the car onto each metre of it.
  const runs = lanes.map((lane) => {
    const path = lane.points.map((p) => p.p);
    const bounds = new T.Box3()
      .setFromPoints(path)
      .expandByScalar(lane.half + CUT_M);
    return { lane, path, bounds };
  });
  return <
    Car extends Record<"x" | "y" | "z" | "heading" | "pitch" | "bank", number>,
  >(
    car: Car,
    pitOutLap = false,
  ): Car & { passage?: Passage } => {
    let near = Infinity,
      hit:
        | { lane: (typeof lanes)[number]; at: ReturnType<typeof projectLane> }
        | undefined;
    for (const {
      lane,
      path,
      bounds: { min, max },
    } of runs) {
      if (car.x < min.x || car.x > max.x || car.z < min.z || car.z > max.z)
        continue;
      const at = projectLane(path, car.x, car.z);
      const away = at.distance - lane.half;
      const margin =
        pitOutLap && lane.points[at.index].passage ? CUT_M : EDGE_M;
      if (away > margin || away >= near) continue;
      near = away;
      hit = { lane, at };
    }
    if (!hit) return car;
    const {
      lane,
      at: { index: i, fraction: t, p, distance },
    } = hit;
    const a = lane.points[i],
      b = lane.points[i + 1];
    // A lap metre can jump at the crossing. Only a recorded pit exit
    // belongs on the lower road where the two coincide.
    const passage =
      a.passage && b.passage
        ? {
            ...a.passage,
            depth: T.MathUtils.lerp(a.passage.depth, b.passage.depth, t),
            inside: T.MathUtils.lerp(a.passage.inside, b.passage.inside, t),
          }
        : undefined;
    if (passage && !pitOutLap) return car;
    const dx = b.p.x - a.p.x,
      dz = b.p.z - a.p.z;
    const grade = (b.p.y - a.p.y) / Math.hypot(dx, dz);
    const turned = car.heading - Math.atan2(dz, dx);
    const pitch = Math.atan(grade * Math.cos(turned)),
      bank = grade * Math.sin(turned);
    const y = T.MathUtils.lerp(a.p.y, b.p.y, t);
    if (passage) {
      // A sparse recording can cut the bend through a wall. Keep the
      // measured line up to the last half metre of asphalt.
      const back =
        distance > lane.half - 0.5
          ? (1 - (lane.half - 0.5) / distance) *
            T.MathUtils.smoothstep(passage.depth, 0, 1)
          : 0;
      return {
        ...car,
        x: T.MathUtils.lerp(car.x, p.x, back),
        z: T.MathUtils.lerp(car.z, p.z, back),
        y,
        pitch,
        bank,
        passage,
      };
    }
    const m = lap(T.MathUtils.lerp(a.m, b.m, t));
    const line = place(m, lane.side, 0),
      way = place(m, lane.side, 1).sub(line);
    const out = (car.x - line.x) * way.x + (car.z - line.z) * way.z;
    const on =
      T.MathUtils.smoothstep(out, 0, EDGE_M) *
      (1 - T.MathUtils.smoothstep(near, 0, EDGE_M));
    return {
      ...car,
      y: T.MathUtils.lerp(car.y, y, on),
      pitch: T.MathUtils.lerp(car.pitch, pitch, on),
      bank: T.MathUtils.lerp(car.bank, bank, on),
    };
  };
}

/** Points all over the lane, for ground that has to stay under it. */
export function laneSurface(lane: PitLane, length: number, place: Place) {
  const half = (lane.width ?? 4) / 2 + 0.8;
  const turn = lane.side === "L" ? 1 : -1;
  const points = laneGround(lane, length, place);
  return points.slice(1).flatMap(({ p, m }, i) => {
    const back = points[i].p;
    const way = new T.Vector3(p.z - back.z, 0, back.x - p.x)
      .normalize()
      .multiplyScalar(turn);
    const from = -half - pavedAt(lane, "in", m),
      to = half + pavedAt(lane, "out", m);
    const n = Math.ceil((to - from) / 0.9);
    return Array.from({ length: n + 1 }, (_, k) => {
      const q = p.clone().addScaledVector(way, from + ((to - from) * k) / n);
      q.y -= 0.1;
      return q;
    });
  });
}

export function buildPitLane(
  lane: LaneRun,
  {
    length,
    face,
    place,
    local,
    print,
    net,
    speedSign,
  }: {
    length: number;
    face: Face;
    place: Place;
    local: (m: number, side: Side, out: number) => Local;
    print: Print;
    /** Chain-link between two places, up to `top` over them. */
    net: (from: T.Vector3, to: T.Vector3, top: number) => void;
    /** A limit, or its end where none is given. */
    speedSign: (m: number, side: Side, out: number, kmh?: number) => void;
  },
) {
  const {
    side,
    width = 4,
    paint = ASPHALT,
    lines = "edge",
    limit,
    boxes,
    stop,
    perches,
  } = lane;
  const lap = (m: number) => ((m % length) + length) % length;
  const half = width / 2;
  const { points } = lane;
  // Square to the lane itself: on its way behind a corner it runs at an angle
  // to the track.
  const turn = side === "L" ? 1 : -1;
  const across = points.map((_, i) => {
    const a = points[Math.max(0, i - 1)].p,
      b = points[Math.min(points.length - 1, i + 1)].p;
    return (points[i].normal?.clone() ?? new T.Vector3(b.z - a.z, 0, a.x - b.x))
      .normalize()
      .multiplyScalar(turn);
  });
  /** `d` metres out from the lane's middle, never over the track. */
  const beside = (i: number, d: number, y: number) => {
    const { m, out, p } = points[i];
    if (!lane.covered && out + d < 0.14) return place(lap(m), side, 0.14, y);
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
  if (lane.covered) {
    tunnelLining(lane, beside, face, print);
    return;
  }
  // The bank is level out to whatever stands on it.
  const room: Record<Edge, number[]> = { in: [], out: [] };
  for (const [i, { m }] of points.entries())
    for (const edge of ["in", "out"] as const) {
      room[edge][i] = pavedAt(lane, edge, m);
      for (const [from, to, on, , gap] of lane.rails ?? [])
        if ((on === edge || on === "both") && m >= from && m <= to)
          room[edge][i] = Math.max(
            room[edge][i],
            spanAt(gap ?? RAIL_GAP_M, from, to, m) + 1.2,
          );
    }
  // It widens towards that over a few metres, or its edge leaves a notch.
  for (const wide of [room.in, room.out]) {
    for (let i = 1; i < wide.length; i++)
      wide[i] = Math.max(wide[i], wide[i - 1] - 0.5);
    for (let i = wide.length - 2; i >= 0; i--)
      wide[i] = Math.max(wide[i], wide[i + 1] - 0.5);
  }
  for (let i = 0; i + 1 < points.length; i++) {
    const { m, out, own } = points[i];
    if (out + half < 0.2) continue;
    strip(i, -half, half, 0.024, paint);
    const boxed = !!boxes && m >= boxes[0] && m < boxes[1];
    for (const row of lane.paved ?? []) {
      const [from, to, edge, wide, ink = "#74716b", band = BAND_M] = row;
      if (m < from || m >= to) continue;
      const way = edge === "in" ? -1 : 1;
      const bands = Array.isArray(ink);
      const tone = bands
        ? ink[Math.floor((m - from) / band) % ink.length]
        : ink;
      const y = bands ? 0.029 : 0.021;
      const far = (k: 0 | 1, y: number) =>
        beside(
          i + k,
          way * (half + spanAt(wide, from, to, points[i + k].m)),
          y,
        );
      face(
        beside(i, way * half, y),
        beside(i + 1, way * half, y),
        far(1, y),
        far(0, y),
        tone,
        KIND.paint,
      );
      face(
        far(0, 0.021),
        far(1, 0.021),
        far(1, -0.25),
        far(0, -0.25),
        bands ? ASPHALT : tone,
      );
    }
    for (const edge of [-1, 1])
      if (out + edge * half > 0.4) {
        strip(i, edge * half - 0.06, edge * half + 0.06, 0.034, lines);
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
      // How far out it is level at either end, so neighbours meet.
      const level = ([0, 1] as const).map((k) =>
        Math.max(2.5, room[edge < 0 ? "in" : "out"][i + k] ?? 0),
      );
      const at = (k: 0 | 1, d: number, drop: number) =>
        bank(k, edge * (half + (d && level[k] + d - 1)), drop);
      for (const [u, v, drop] of [
        [0, 1, 0],
        [1, 6.5, 4],
      ])
        face(
          at(0, u, 0),
          at(1, u, 0),
          at(1, v, drop),
          at(0, v, drop),
          "grass",
          KIND.grass,
        );
    }
  }
  const nearest = (m: number) => {
    const i = points.findIndex((point) => point.m >= m);
    return i < 0 ? points.length - 2 : Math.min(i, points.length - 2);
  };
  /** A square post on the ground, `d` metres out from the lane's middle. */
  const post = (
    i: number,
    d: number,
    low: number,
    high: number,
    wide: number,
    ink: string,
  ) => {
    const p = beside(i, d, 0),
      a = across[i].clone().multiplyScalar(wide / 2),
      b = new T.Vector3(a.z, 0, -a.x);
    const corners = [
      a.clone().add(b),
      a.clone().sub(b),
      a.clone().negate().sub(b),
      b.clone().sub(a),
    ].map((corner) => corner.add(p));
    corners.forEach((c, k) => {
      const next = corners[(k + 1) % 4];
      const at = (q: T.Vector3, y: number) => q.clone().setY(q.y + y);
      face(at(c, low), at(next, low), at(next, high), at(c, high), ink);
    });
  };
  for (const [from, to, edge, paintOf, gap, tall, fenced] of lane.rails ?? [])
    for (const way of [-1, 1]) {
      if (edge !== "both" && (edge === "out") !== way > 0) continue;
      const ink = paintOf ?? "concrete";
      const ribbed = ink === "rail" || ink === "whiteRail";
      // A retaining wall reaches above the surrounding ground. Guardrails
      // stand on the lower road itself.
      const depth = (i: number) =>
        ribbed ? 0 : (points[i].passage?.depth ?? 0);
      const height = (i: number) =>
        depth(i) +
        spanAt(tall ?? (ribbed ? 0.83 : 1.12), from, to, points[i].m);
      const first = nearest(from),
        last =
          lane.tunnel && to >= points.at(-1)!.m
            ? points.length - 1
            : nearest(to);
      const at = (i: number) =>
        way * (half + spanAt(gap ?? RAIL_GAP_M, from, to, points[i].m));
      const stands = (i: number) => points[i].out + at(i) >= 0.8;
      for (let i = first; i < last; i++) {
        if (!stands(i) || !stands(i + 1)) continue;
        const [a, b] = [at(i), at(i + 1)];
        const high = height(i),
          endHigh = height(i + 1);
        const wall = (thick: number, low: number, tone: string) =>
          face(
            beside(i, a + way * thick, low),
            beside(i + 1, b + way * thick, low),
            beside(i + 1, b + way * thick, endHigh),
            beside(i, a + way * thick, high),
            tone,
          );
        wall(0, -0.2, ink);
        wall(THICK_M, -2, ink);
        face(
          beside(i, a, high),
          beside(i + 1, b, endHigh),
          beside(i + 1, b + way * THICK_M, endHigh),
          beside(i, a + way * THICK_M, high),
          ribbed ? "steel" : "concrete",
        );
        if (lane.tunnel && depth(i) > 2.65 && !fenced && i % 2 === 0) {
          const lamp = (t: number, y: number) =>
            beside(i, a - way * 0.04, high + y).lerp(
              beside(i + 1, b - way * 0.04, endHigh + y),
              t,
            );
          face(
            lamp(0.25, -0.89),
            lamp(0.75, -0.89),
            lamp(0.75, -0.65),
            lamp(0.25, -0.65),
            "#fff6df",
            KIND.fixture,
          );
        }
        // Ribs catch the light above and lie dark below.
        if (ribbed)
          for (let y = 0.16; y < high - 0.1; y += 0.24) {
            const rib = (
              back: number,
              low: number,
              front: number,
              top: number,
              tone: string,
            ) =>
              face(
                beside(i, a - way * back, low),
                beside(i + 1, b - way * back, low),
                beside(i + 1, b - way * front, top),
                beside(i, a - way * front, top),
                tone,
              );
            rib(0.01, y, 0.06, y + 0.05, "stone");
            rib(0.06, y + 0.05, 0.06, y + 0.1, ink);
            rib(0.06, y + 0.1, 0.01, y + 0.15, "pearl");
          }
        for (const [end, k] of [
          [i === first || !stands(i - 1), i],
          [i === last - 1 || !stands(i + 2), i + 1],
        ] as const)
          if (end)
            face(
              beside(k, at(k), -0.4),
              beside(k, at(k) + way * THICK_M, -0.4),
              beside(k, at(k) + way * THICK_M, height(k)),
              beside(k, at(k), height(k)),
              ink,
            );
        if ((i - first) % PANEL_M || i + PANEL_M > last || !stands(i + PANEL_M))
          continue;
        // One panel's length: its words, on a wall that may bulge, and fence.
        const n = i + PANEL_M;
        const towards = -way;
        const line = (thick: number, y: number) =>
          [i, n].map((k) => beside(k, at(k) + way * thick, y));
        if (paintOf && !ribbed && !points[i].passage) {
          const bulge = (thick: number, sign: number) => {
            const [p, q] = line(thick, 0);
            return (
              Math.max(
                0,
                beside(i + PANEL_M / 2, at(i + PANEL_M / 2) + way * thick, 0)
                  .sub(p.lerp(q, 0.5))
                  .dot(across[i + PANEL_M / 2]) *
                  towards *
                  sign,
              ) + 0.03
            );
          };
          const letters = Math.min(0.62, high * 0.55);
          // Read from the lane, and from the track behind a wall beside it.
          for (const [thick, sign] of way < 0
            ? [
                [0, 1],
                [THICK_M, -1],
              ]
            : [[0, 1]]) {
            const [p, q] = line(thick - sign * bulge(thick, sign), high / 2);
            // On the driver's right, words run back towards them.
            if (way * turn * sign > 0) print(p, q, letters, ink, i / PANEL_M);
            else print(q, p, letters, ink, i / PANEL_M);
          }
        }
        if (fenced) {
          const [p, q] = [i, n].map((k) =>
            beside(k, at(k) + (way * THICK_M) / 2, height(k)),
          );
          net(p, q, FENCE_M + depth(i) - high);
          post(
            i,
            at(i) + way * THICK_M,
            depth(i),
            depth(i) + FENCE_M + 0.1,
            0.09,
            "steel",
          );
        }
      }
    }
  for (const [from, to, wide, tall, ink] of lane.walkway ?? []) {
    const high = tall ?? 0.5;
    const lip = -half - 0.2;
    for (let i = nearest(from); i < nearest(to); i++) {
      const [near, far] = [lip, lip - wide];
      strip(i, near, far, high, "concrete", KIND.plain);
      face(
        beside(i, near, -0.1),
        beside(i + 1, near, -0.1),
        beside(i + 1, near, high),
        beside(i, near, high),
        ink ?? "concrete",
      );
      if (
        ink &&
        (i - nearest(from)) % PANEL_M === 0 &&
        i + PANEL_M <= nearest(to)
      ) {
        const ends = [i, i + PANEL_M].map((k) =>
          beside(k, near + 0.03, high / 2),
        );
        if (turn > 0) ends.reverse();
        print(ends[0], ends[1], high * 0.62, ink, i / PANEL_M);
      }
      const rail = near - 0.12;
      for (const y of [high + 0.5, high + 1])
        face(
          beside(i, rail, y),
          beside(i + 1, rail, y),
          beside(i + 1, rail, y + 0.05),
          beside(i, rail, y + 0.05),
          "steel",
        );
      const step = i - nearest(from);
      if (step % 2 === 0) post(i, rail, high, high + 1.05, 0.05, "steel");
      // Flight cases, tool chests and the odd generator, never twice alike.
      if (step % 7 === 3 && wide > 0.9) {
        const k = Math.floor(step / 7);
        const put = local(lap(points[i].m), side, points[i].out + near - 0.62);
        const tall = 0.8 + ((k * 37) % 10) / 14;
        put(
          0,
          high + tall / 2,
          0,
          0.7,
          tall,
          1.2 + ((k * 53) % 10) / 8,
          ["#3d4146", "#54585c", "#c98a1e", "#2f3338", "#8a8f93"][k % 5],
        );
      }
    }
  }
  for (const [m, ink, clear = 4.6] of lane.signs ?? []) {
    const i = nearest(m),
      reach = half + 0.9;
    for (const way of [-1, 1])
      post(i, way * reach, 0, clear + 1.9, 0.16, "steel");
    const at = (d: number, y: number, back = 0) =>
      beside(i, d, y).lerp(beside(i + 1, d, y), back);
    for (const back of [0, 0.25])
      face(
        at(-reach - 0.3, clear, back),
        at(reach + 0.3, clear, back),
        at(reach + 0.3, clear + 1.9, back),
        at(-reach - 0.3, clear + 1.9, back),
        ink,
      );
    // Read by whoever drives towards it.
    const y = clear + 0.95;
    print(
      at(-turn * -reach, y, -0.03),
      at(-turn * reach, y, -0.03),
      1.1,
      ink,
      0,
    );
  }
  const [start, end, kmh, board] = limit ?? [];
  [start, end].forEach((m, ends) => {
    if (m === undefined) return;
    const i = nearest(m);
    const long = (d: number) =>
      beside(i, d, 0.036).lerp(beside(i + 1, d, 0.036), 0.35);
    face(
      beside(i, -half, 0.036),
      long(-half),
      long(half),
      beside(i, half, 0.036),
      "edge",
      KIND.paint,
    );
    const { out } = points[i];
    const beyond = !ends && board === "out";
    const near = beyond ? out + half + 0.35 : out - half - 0.35;
    if (near > 0.5)
      speedSign(lap(m), side, near, ends ? undefined : (kmh ?? 80));
    // The lights that hold the cars on the way out.
    if (!ends) return;
    const put = local(lap(m), side, Math.max(0.6, near - 0.25));
    put(0, 1.5, 0, 0.09, 3, 0.09, "steel");
    put(0, 2.7, 0, 0.42, 0.95, 0.24, "carbon");
    put(0, 2.94, -0.1, 0.24, 0.24, 0.12, "#5c1512");
    put(0, 2.52, -0.1, 0.24, 0.24, 0.12, "#25d366", "fixture");
  });
  if (!boxes) return;
  const [, , front, , round, band] = boxes;
  const surround = round ?? "pearl";
  for (const [k, { middle, pitch }] of garages(lane).entries()) {
    const team = TEAMS[k % TEAMS.length];
    const { out } = points[nearest(middle)];
    // Everything here is laid out from the doors, the lane on their minus side.
    const way = front < out ? -1 : 1;
    const depth = way * (front - out) - half;
    const spot = local(lap(middle), side, front);
    const put = (...[x, ...rest]: Parameters<Local>) => spot(way * x, ...rest);
    if (band) {
      put(-0.34, 4.75, 0, 0.3, 1.1, pitch, band);
      for (const z of [-pitch / 4, pitch / 4]) {
        const ends = [-3, 3].map((k) =>
          place(lap(middle + z + k), side, front - way * 0.52, 4.75),
        );
        if (way * turn > 0) ends.reverse();
        print(ends[1], ends[0], 0.62, band, k + (z > 0 ? 1 : 0));
      }
    }
    // Two doors to a team, open onto a lit garage, under its colour.
    put(-0.1, 3.72, 0, 0.24, 0.8, pitch, surround);
    put(-0.24, 3.72, 0, 0.08, 0.5, pitch - 1.2, team);
    const banner = `#${new T.Color(team).multiplyScalar(0.3).getHexString()}`;
    for (const end of [-1, 1]) {
      const z = (end * pitch) / 4;
      put(-0.03, 1.66, z, 0.1, 3.32, pitch / 2 - 0.5, DOOR);
      put(-0.1, 3.16, z, 0.06, 0.12, pitch / 2 - 1.2, "glow", "fixture");
      const wide = pitch / 2 - 1.6;
      put(-0.09, 1.75, z, 0.04, 2.5, wide, "#3c4144", "fixture");
      put(-0.12, 2.42, z, 0.05, 0.3, wide - 1, banner, "fixture");
      // Cabinets along the back wall, and the screens over them.
      for (let i = 0; i < 4; i++) {
        const tall = 0.75 + ((k * 5 + i * 7 + end) % 4) * 0.16;
        const at = z + ((i + 0.5) / 4 - 0.5) * wide;
        const ink = (k + i) % 3 ? "#24282c" : "#5d6266";
        put(-0.13, 0.5 + tall / 2, at, 0.06, tall, wide / 4.6, ink, "fixture");
        if ((k + i + end) % 2)
          put(-0.13, 1.95, at, 0.05, 0.42, 0.8, "#40617c", "fixture");
      }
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
