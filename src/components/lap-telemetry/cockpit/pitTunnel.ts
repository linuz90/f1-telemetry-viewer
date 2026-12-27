import * as T from "three";
import type { Face, LanePoint, LaneRun, PitLane, Print } from "./pitLane";
import { KIND } from "./world";

type Tunnel = NonNullable<PitLane["tunnel"]>;

export interface Passage {
  depth: number;
  clear: number;
  covered: boolean;
  /** Metres into cover, negative out along either ramp. */
  inside: number;
  /** The centre line continues past both mouths for a camera trailing the car. */
  guide: T.Vector3[];
  half: number;
}

/** Distance to the lining, including the painted shoulder. */
const SHOULDER = 1.08;
const LAMP = "#fff6df";

/** Ease into a constant grade and back out over the first and last 12 m. */
function sink(
  points: LanePoint[],
  { depth, clear }: Tunnel,
  guide: T.Vector3[],
  half: number,
) {
  const end = points.length - 1;
  const round = Math.min(12, end / 2);
  const ramp = (d: number) =>
    d < round ? (d * d) / (2 * round) : d - round / 2;
  for (const [i, point] of points.entries()) {
    const drop =
      depth *
      (i < end / 2
        ? ramp(i) / (end - round)
        : 1 - ramp(end - i) / (end - round));
    point.p.y -= drop;
    point.passage = {
      depth: drop,
      clear,
      covered: false,
      inside: i - end,
      guide,
      half,
    };
    point.own = 0;
  }
}

/** Interpolate in map space under the crossing. The last metre of each ramp
 * gives the tangent so the mouths meet the same edge on both sides. */
export function connectTunnel(
  tunnel: Tunnel,
  down: LaneRun,
  up: LaneRun,
): LaneRun {
  const start = down.points.findIndex((p) => p.m >= tunnel.down);
  const end = up.points.findIndex((p) => p.m >= tunnel.up);
  const guide: T.Vector3[] = [];
  const half = down.half;
  const entry = down.points.slice(start),
    exit = up.points.slice(0, end + 1);
  sink(entry, tunnel, guide, half);
  sink([...exit].reverse(), tunnel, guide, half);
  const a = down.points.at(-1)!,
    b = up.points[0];
  const { depth, clear, via } = tunnel;
  const curve = new T.CatmullRomCurve3([
    down.points.at(-2)!.p,
    a.p,
    ...via.map(
      ([x, z], i) =>
        new T.Vector3(
          x,
          T.MathUtils.lerp(a.p.y, b.p.y, (i + 1) / (via.length + 1)),
          z,
        ),
    ),
    b.p,
    up.points[1].p,
  ]);
  const spans = curve.points.length - 1;
  curve.arcLengthDivisions = spans * 32;
  const distances = curve.getLengths();
  const first = distances[32],
    length = distances[(spans - 1) * 32] - first;
  const n = Math.round(length);
  const points: LanePoint[] = Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n;
    const p = curve.getPoint(curve.getUtoTmapping(0, first + t * length));
    p.y = T.MathUtils.lerp(a.p.y, b.p.y, t);
    return {
      p,
      m: T.MathUtils.lerp(a.m, b.m, t),
      out: 0,
      own: 0,
      above: null,
      passage: {
        depth,
        clear,
        covered: true,
        inside: Math.min(i, n - i),
        guide,
        half,
      },
    };
  });
  guide.push(
    ...[...entry, ...points.slice(1, -1), ...exit].map((point) => point.p),
  );
  // A separate tangent on either side would leave a triangular gap.
  for (const [i, towards] of [
    [0, down.points.at(-2)!],
    [n, up.points[1]],
  ] as const) {
    const p = points[i].p,
      sign = i ? 1 : -1;
    points[i].normal = new T.Vector3(towards.p.z - p.z, 0, p.x - towards.p.x)
      .normalize()
      .multiplyScalar(sign);
  }
  return {
    side: down.side,
    width: down.width,
    half: down.half,
    path: [],
    points,
    covered: true,
  };
}

type Beside = (i: number, d: number, y: number) => T.Vector3;

/** Roof, impact blocks and guide lights, all following the same bend. */
export function tunnelLining(
  { points, half, side: entrance }: LaneRun,
  beside: Beside,
  face: Face,
  print: Print,
) {
  const { clear, depth } = points[0].passage!;
  const end = points.length - 1;
  const wall = half + SHOULDER;
  const right = entrance === "R" ? 1 : -1;
  for (let i = 0; i < end; i++) {
    const strip = (a: number, b: number, y: number, ink: string, kind = 0) =>
      face(
        beside(i, a, y),
        beside(i + 1, a, y),
        beside(i + 1, b, y),
        beside(i, b, y),
        ink,
        kind,
      );
    strip(-half, half, 0.024, "#53545b", KIND.paint + 0.4);
    strip(-wall - 0.2, wall + 0.2, clear, "#726d61", KIND.fixture);
    for (const side of [-1, 1]) {
      const rail = side * wall;
      strip(
        side * half,
        rail,
        0.029,
        Math.floor(i / 2) % 2 ? "#b72439" : "white",
        KIND.paint + 0.4,
      );
      strip(
        side * half - 0.06,
        side * half + 0.06,
        0.034,
        "edge",
        KIND.paint + 0.4,
      );
      const panel = (
        d: number,
        base: number,
        high: number,
        ink: string,
        kind = 0,
        from = 0,
        to = 1,
      ) => {
        const at = (f: number, h: number) =>
          beside(i, side * d, h).lerp(beside(i + 1, side * d, h), f);
        face(
          at(from, base),
          at(to, base),
          at(to, high),
          at(from, high),
          ink,
          kind,
        );
      };
      const lastPanel = side < 0 ? (end * 2) / 3 : end - 2;
      const black = i < lastPanel && (side < 0 || i >= end / 4);
      panel(wall, -0.3, clear + 0.02, "#90897e", KIND.fixture);
      if (black) {
        const ink = "#17191e";
        panel(wall - 0.03, 0.96, clear - 0.54, ink);
        if (i % 5 === 0 && i + 5 <= lastPanel) {
          const edge = Array.from({ length: 6 }, (_, k) =>
            beside(i + k, side * (wall - 0.038), 2.1),
          );
          if (side === right) edge.reverse();
          print(edge[0], edge[5], 1.05, ink, i / 5, edge.slice(1, -1));
        }
      }
      if (i === 0 || i === end - 1) {
        const k = i === 0 ? 0 : end;
        face(
          beside(k, rail, 0),
          beside(k, rail - side * 0.14, 0),
          beside(k, rail - side * 0.14, 1.02),
          beside(k, rail, 1.02),
          "pearl",
        );
      }
      panel(wall - 0.14, 0, 1.02, "#757a86", KIND.fixture);
      strip(rail - side * 0.14, rail, 1.02, "pearl");
      panel(wall - 0.15, 0, 1.02, "#686d78", KIND.fixture, 0, 0.07);
      for (const y of [0.23, 0.48, 0.73])
        panel(wall - 0.15, y, y + 0.025, "#505460", KIND.fixture, 0.08, 0.92);
      panel(
        wall - 0.08,
        clear - 0.43,
        clear - 0.2,
        LAMP,
        KIND.fixture,
        0.24,
        0.76,
      );
      if (i % 2 === 0)
        strip(side * 1.35, side * 1.66, clear - 0.04, LAMP, KIND.fixture);
    }
  }
  for (const k of [0, end]) {
    const front = (y: number, h: number, ink: string) =>
      face(
        beside(k, -wall - 0.32, y),
        beside(k, wall + 0.32, y),
        beside(k, wall + 0.32, h),
        beside(k, -wall - 0.32, h),
        ink,
      );
    front(clear, depth + 0.44, "#fcf1d8");
    if (!k) {
      const at = (d: number, y: number, offset = -0.04) =>
        beside(k, d, y).lerp(beside(1, d, y), offset);
      face(
        at(-wall, clear + 0.06),
        at(wall, clear + 0.06),
        at(wall, depth + 0.38),
        at(-wall, depth + 0.38),
        "#15161c",
      );
      print(
        at(-right * wall, clear + 0.5, -0.09),
        at(right * wall, clear + 0.5, -0.09),
        0.72,
        "#15161c",
        0,
      );
    }
  }
}

/** Ground and paint cross the lane at different angles, even on a single
 * bend. Cut both at the same line inside the retaining wall. Build time only. */
export function cutRamps(lanes: LaneRun[], face: Face): Face {
  const cuts = lanes.flatMap(({ points, half, covered }) => {
    if (covered) return [];
    const ramp = points.filter((p) => p.passage);
    const edges = ramp.map(({ p }, i) => {
      const a = ramp[Math.max(i - 1, 0)].p,
        b = ramp[Math.min(ramp.length - 1, i + 1)].p;
      const n = new T.Vector3(a.z - b.z, 0, b.x - a.x)
        .normalize()
        .multiplyScalar(half + SHOULDER + 0.16);
      return [p.clone().add(n), p.clone().sub(n)];
    });
    return edges.slice(1).map(([a, b], i) => {
      const corners = [edges[i][0], a, b, edges[i][1]];
      const box = new T.Box3().setFromPoints(corners);
      const sides = corners.map((u, k) => {
        const v = corners[(k + 1) % 4];
        return (p: T.Vector3) =>
          (p.x - u.x) * (v.z - u.z) - (p.z - u.z) * (v.x - u.x);
      });
      return { box, sides };
    });
  });
  if (!cuts.length) return face;
  const bounds = new T.Box3();
  const triangle = new T.Triangle();
  for (const cut of cuts) bounds.union(cut.box);
  return (a, b, c, d, ink, kind, kindEnd) => {
    const x0 = Math.min(a.x, b.x, c.x, d.x),
      x1 = Math.max(a.x, b.x, c.x, d.x);
    const z0 = Math.min(a.z, b.z, c.z, d.z),
      z1 = Math.max(a.z, b.z, c.z, d.z);
    const overlaps = ({ min, max }: T.Box3) =>
      x0 < max.x && x1 > min.x && z0 < max.z && z1 > min.z;
    if (!overlaps(bounds)) return face(a, b, c, d, ink, kind, kindEnd);
    const near = cuts.filter(({ box }) => overlaps(box));
    if (!near.length) return face(a, b, c, d, ink, kind, kindEnd);
    let pieces =
      a === d
        ? [[a, b, c]]
        : [
            [a, b, c],
            [a, c, d],
          ];
    for (const { sides } of near) {
      // Save the outside of each half-plane. Only the part inside all four
      // lies in the opening, and can be dropped.
      pieces = pieces.flatMap((polygon) => {
        if (sides.some((test) => polygon.every((p) => test(p) <= 1e-8)))
          return [polygon];
        const kept: T.Vector3[][] = [];
        for (const test of sides) {
          const left: T.Vector3[] = [],
            right: T.Vector3[] = [];
          polygon.forEach((p, i) => {
            const q = polygon[(i + 1) % polygon.length];
            const u = test(p),
              v = test(q);
            (u > 0 ? left : right).push(p);
            if (u > 0 !== v > 0) {
              const at = p.clone().lerp(q, u / (u - v));
              left.push(at);
              right.push(at);
            }
          });
          if (right.length >= 3) kept.push(right);
          polygon = left;
        }
        return kept;
      });
    }
    // Adjacent cuts can put two corners at the same intersection.
    for (const poly of pieces)
      for (let i = 2; i < poly.length; i++)
        if (triangle.set(poly[0], poly[i - 1], poly[i]).getArea() > 1e-8)
          face(poly[0], poly[i - 1], poly[i], poly[0], ink, kind);
  };
}
