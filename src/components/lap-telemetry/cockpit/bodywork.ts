import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { painted, type Finish } from "./finish";

type Section = [offset: number, height: number, paint: string][];

// Sweep a painted cross-section along a curve. Extra samples across the
// section give the pinstripes a crisp edge without overlapping paint meshes.
// `lacquer` is how the bare carbon is finished.
function panel(
  spans: number,
  profile: Section,
  sectionAt: (i: number) => (offset: number, height: number) => T.Vector3,
  lacquer: Finish = [0.34, 1],
) {
  const pos: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  const paints = profile.map(([, , ink]) => new T.Color(ink));
  for (let i = 0; i <= spans; i++) {
    const point = sectionAt(i);
    profile.forEach(([offset, height], j) => {
      const k = pos.length / 3;
      point(offset, height).toArray(pos, pos.length);
      paints[j].toArray(colors, colors.length);
      if (i && j) {
        const prev = k - profile.length;
        indices.push(prev - 1, k - 1, k, prev - 1, k, prev);
      }
    });
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
  geometry.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.userData.grid = [spans, profile.length - 1];
  // Lacquered carbon shows its weave; paint is smooth and glossier.
  const finishes = profile.map(
    ([, , ink]): Finish =>
      ink === carbon || ink === graphite ? lacquer : [0.2, 0],
  );
  return painted(
    geometry,
    Array.from({ length: spans + 1 }, () => finishes).flat(),
  );
}

const silver = "#a1a1aa",
  white = "#c7c7cc",
  carbon = "#101013",
  graphite = "#34343a";

/** Deep gloss, with the weave only just showing through. */
const GLOSS: Finish = [0.17, 0.3];

/** The centre line of the halo as the driver sees it, from leg to leg over the
 * nose. Its legs stop at the edge of their view: `hoopPath()` has the rest. */
function haloPath() {
  const side = [
    new T.Vector3(0.141, 0.873, -1.09),
    new T.Vector3(0.248, 0.833, -1.02),
    new T.Vector3(0.319, 0.784, -0.91),
    new T.Vector3(0.351, 0.721, -0.723),
    new T.Vector3(0.355, 0.677, -0.42),
    new T.Vector3(0.363, 0.665, -0.18),
  ];
  return new T.CatmullRomCurve3([
    ...side.map(({ x, y, z }) => new T.Vector3(-x, y, z)).reverse(),
    new T.Vector3(0, 0.885, -1.118),
    ...side,
  ]);
}

/** Places a section on the halo at `t`, upright as the legs fall away. */
function acrossHalo(path: T.CatmullRomCurve3, t: number) {
  const center = path.getPoint(t),
    tangent = path.getTangent(t);
  const out = new T.Vector3(tangent.z, 0, -tangent.x).normalize();
  return (offset: number, h: number) => {
    const p = center.clone().addScaledVector(out, offset * 0.84);
    p.y += h * 0.81;
    return p;
  };
}

/** The whole halo, for a car seen from outside: a hoop level with the top of
 * the helmet, whose legs come down behind the driver into the chassis. */
function hoopPath() {
  const side = [
    new T.Vector3(0.11, 0.901, -1.097),
    new T.Vector3(0.204, 0.904, -1.035),
    new T.Vector3(0.271, 0.908, -0.925),
    new T.Vector3(0.307, 0.911, -0.77),
    new T.Vector3(0.321, 0.911, -0.57),
    new T.Vector3(0.325, 0.904, -0.36),
    new T.Vector3(0.322, 0.883, -0.17),
    new T.Vector3(0.315, 0.843, -0.02),
    new T.Vector3(0.305, 0.778, 0.085),
    new T.Vector3(0.296, 0.704, 0.14),
    new T.Vector3(0.289, 0.62, 0.17),
  ];
  return new T.CatmullRomCurve3([
    ...side.map(({ x, y, z }) => new T.Vector3(-x, y, z)).reverse(),
    new T.Vector3(0, 0.898, -1.113),
    ...side,
  ]);
}

/** Places a section square to the hoop at `t`, thicker where it is bolted on. */
function acrossHoop(path: T.CatmullRomCurve3, t: number) {
  const center = path.getPoint(t),
    along = path.getTangent(t);
  const out = new T.Vector3(along.z, 0, -along.x).normalize(),
    up = along.clone().cross(out);
  const foot = 1 + 0.42 * T.MathUtils.smoothstep(Math.abs(t - 0.5), 0.4, 0.49);
  return (offset: number, h: number) =>
    center
      .clone()
      .addScaledVector(out, offset * 0.84 * foot)
      .addScaledVector(up, h * 0.81 * foot);
}

/** Either view of the halo: where a section goes, from 0 to 1 round it. */
function round(outside: boolean) {
  const path = outside ? hoopPath() : haloPath();
  const place = outside ? acrossHoop : acrossHalo;
  return (t: number) => place(path, t);
}

// Broad painted crown, recessed carbon underside and the small raised lip on
// its leading edge.
export function halo(accent = carbon, outside = false) {
  const place = round(outside);
  const spans = 112;
  return panel(
    spans,
    [
      [0.026, -0.032, carbon],
      [-0.01, -0.038, carbon],
      [-0.026, -0.032, carbon],
      [-0.035, -0.019, carbon],
      [-0.037, -0.007, graphite],
      [-0.036, 0.001, carbon],
      [-0.035, 0.002, graphite],
      [-0.032, 0.012, graphite],
      [-0.024, 0.023, graphite],
      [-0.014, 0.03, graphite],
      [-0.013, 0.03, accent],
      [-0.009, 0.031, accent],
      [-0.008, 0.031, carbon],
      [0.016, 0.034, graphite],
      [0.032, 0.036, graphite],
      [0.038, 0.035, carbon],
      [0.044, 0.028, graphite],
      [0.043, 0.014, carbon],
      [0.026, -0.032, carbon],
    ],
    (i) => place(i / spans),
    GLOSS,
  );
}

/**
 * The fairing along the halo's outer edge: a thin wing standing clear of it,
 * cut off square just before the mirrors.
 */
export function haloFairing(accent = carbon, outside = false) {
  const at = round(outside);
  const spans = 72,
    from = outside ? 0.3 : 0.262;
  const ring: Section = [
    [0.046, 0.033, carbon],
    [0.036, 0.043, carbon],
    [0.037, 0.05, graphite],
    [0.043, 0.053, accent],
    [0.05, 0.053, accent],
    [0.052, 0.053, carbon],
    [0.066, 0.046, graphite],
    [0.074, 0.036, carbon],
    [0.071, 0.031, carbon],
    [0.046, 0.033, carbon],
  ];
  return panel(
    spans,
    ring,
    (i) => {
      // The first and last sections close to a point where the one next to
      // them stands, which leaves a flat cut end.
      const k = T.MathUtils.clamp(i, 1, spans - 1);
      const place = at(T.MathUtils.lerp(from, 1 - from, (k - 1) / (spans - 2)));
      return i === k ? place : () => place(0.054, 0.042);
    },
    GLOSS,
  );
}

/** A teardrop, blunt towards the driver, in half widths and half lengths. */
const TEARDROP: Section = Array.from({ length: 21 }, (_, i) => {
  const a = (i / 20) * 2 * Math.PI;
  const z = Math.cos(a);
  return [
    -Math.sin(a) * (z > 0 ? 1 : 1 + 0.55 * z),
    z,
    Math.abs(a - Math.PI) > 2.5 ? graphite : carbon,
  ];
});

/** The halo's central foot: a thin blade that flares onto the chassis. */
export function pillar() {
  // Height, then how far ahead its middle is, half its width and length.
  const stations = [
    [0.888, -1.121, 0.018, 0.034],
    [0.866, -1.118, 0.0125, 0.034],
    [0.83, -1.114, 0.0105, 0.037],
    [0.795, -1.112, 0.0115, 0.044],
    [0.77, -1.112, 0.0145, 0.053],
    [0.753, -1.113, 0.0195, 0.062],
    [0.744, -1.114, 0.025, 0.069],
    [0.736, -1.114, 0.028, 0.072],
  ];
  const curve = stations.map(([y, z, w, l]) => new T.Vector4(w, y, l, z));
  const spans = 28;
  return panel(
    spans,
    TEARDROP,
    (i) => {
      const at = (i / spans) * (curve.length - 1);
      const k = Math.min(Math.floor(at), curve.length - 2);
      const {
        x: w,
        y,
        z: l,
        w: z,
      } = curve[k].clone().lerp(curve[k + 1], at - k);
      return (offset, along) => new T.Vector3(offset * w, y, z + along * l);
    },
    GLOSS,
  );
}

/**
 * The right-hand winglet beside the cockpit: it leaves the chassis upright,
 * bends over and runs out to carry the mirror.
 */
export function winglet(accent = carbon) {
  const path = new T.CatmullRomCurve3([
    new T.Vector3(0.249, 0.6, -1.19),
    new T.Vector3(0.254, 0.65, -1.194),
    new T.Vector3(0.276, 0.679, -1.206),
    new T.Vector3(0.33, 0.688, -1.226),
    new T.Vector3(0.43, 0.683, -1.27),
    new T.Vector3(0.54, 0.667, -1.32),
  ]);
  const spans = 36;
  const back = new T.Vector3(0.2, 0, 1).normalize();
  // Chord towards the driver, then thickness.
  return panel(
    spans,
    [
      [-1, 0, carbon],
      [-0.7, 0.8, graphite],
      [0.2, 1, carbon],
      [0.84, 0.55, carbon],
      [0.85, 0.54, accent],
      [0.97, 0.3, accent],
      [1, 0, carbon],
      [0.2, -0.7, carbon],
      [-0.7, -0.6, carbon],
      [-1, 0, carbon],
    ],
    (i) => {
      const t = i / spans;
      const centre = path.getPointAt(t);
      const up = new T.Vector3().crossVectors(back, path.getTangentAt(t));
      const chord = T.MathUtils.lerp(
        0.066,
        0.034,
        T.MathUtils.smoothstep(t, 0.55, 1),
      );
      return (offset, h) =>
        centre
          .clone()
          .addScaledVector(back, offset * chord)
          .addScaledVector(up, h * 0.0065);
    },
    // Satin, or a blade this flat shows nothing but sky.
    [0.42, 0.9],
  );
}

/** Two mounting points, then how thick and how deep the arm between them is. */
export type Strut = [
  from: [number, number, number],
  to: [number, number, number],
  thickness: number,
  chord: number,
];

/** A flattened wishbone or mirror stay. */
export function strut([from, to, thickness, chord]: Strut, rounding = 2) {
  const start = new T.Vector3(...from),
    along = new T.Vector3(...to).sub(start);
  const { x, y, z } = along;
  return new RoundedBoxGeometry(
    along.length(),
    thickness,
    chord,
    rounding,
    thickness * 0.46,
  )
    .rotateZ(Math.atan2(y, Math.hypot(x, z)))
    .rotateY(-Math.atan2(z, x))
    .translate(start.x + x / 2, start.y + y / 2, start.z + z / 2);
}

// Project paint onto the curved surface in local coordinates so the stripe
// edges stay smooth even when they cross a coarse row of vertices.
export function stripes(
  mesh: T.Mesh,
  base: string,
  bands: [start: number, width: number, ink: string][],
  across: (x: number, y: number, z: number) => number,
) {
  const geo = mesh.geometry;
  const { position } = geo.attributes;
  const uv = new T.BufferAttribute(new Float32Array(position.count * 2), 2);
  for (let i = 0; i < position.count; i++) {
    uv.setXY(
      i,
      across(position.getX(i), position.getY(i), position.getZ(i)),
      0.5,
    );
  }
  geo.setAttribute("uv", uv);
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 1;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, c.width, 1);
  for (const [x, w, ink] of bands) {
    ctx.fillStyle = ink;
    ctx.fillRect(x * c.width, 0, w * c.width, 1);
  }
  const map = new T.CanvasTexture(c);
  map.colorSpace = T.SRGBColorSpace;
  mesh.material = new T.MeshStandardMaterial({ map, roughness: 0.22 });
}

/** Along the chassis: depth, top, half width and half the cockpit opening. */
const STATIONS = [
  [-3.29, 0.235, 0.092, 0],
  [-3.23, 0.293, 0.1, 0],
  [-2.75, 0.416, 0.125, 0],
  [-2.08, 0.548, 0.158, 0],
  [-1.57, 0.666, 0.202, 0],
  [-1.28, 0.717, 0.241, 0],
  [-1.1, 0.742, 0.266, 0],
  [-1.04, 0.748, 0.277, 0],
  [-1.034, 0.747, 0.279, 0.063],
  [-1.019, 0.744, 0.284, 0.101],
  [-0.995, 0.74, 0.291, 0.13],
  [-0.962, 0.734, 0.3, 0.155],
  [-0.925, 0.728, 0.307, 0.175],
  [-0.871, 0.72, 0.318, 0.196],
  [-0.72, 0.713, 0.338, 0.216],
  [-0.43, 0.702, 0.365, 0.235],
  [0.18, 0.648, 0.39, 0.261],
];
/** The section at a depth in metres, or `at` steps along the stations. */
function chassisAt(at: number) {
  const k = Math.min(Math.floor(at), STATIONS.length - 2);
  const [z, y, width, opening] = STATIONS[k].map((v, j) =>
    T.MathUtils.lerp(v, STATIONS[k + 1][j], at - k),
  );
  return (f: number, h: number) =>
    new T.Vector3(opening + f * (width - opening), y + h, z);
}

/** One continuous skin from the nose tip to the driver's shoulder. */
export function monocoque(accent: string, cockpitOnly: boolean) {
  // The Dallara has a separate nose up to the lip of the cockpit.
  const start = cockpitOnly ? STATIONS.findIndex(([z]) => z === -1.04) : 0;
  // Finer than the stations, so light and shadow have vertices to fall on.
  const steps = 5;
  return panel(
    (STATIONS.length - 1 - start) * steps,
    [
      [0, -0.38, carbon],
      [0, -0.026, carbon],
      [0.006, -0.012, graphite],
      [0.015, -0.006, carbon],
      [0.028, -0.002, carbon],
      [0.08, 0, graphite],
      [0.087, 0, silver],
      [0.19, 0, white],
      [0.5, -0.004, white],
      [0.59, -0.006, silver],
      [0.598, -0.006, accent],
      [0.622, -0.007, accent],
      [0.63, -0.007, carbon],
      [0.79, -0.018, graphite],
      [0.89, -0.028, graphite],
      [0.895, -0.029, carbon],
      [0.96, -0.05, carbon],
      [1, -0.09, graphite],
      [1, -0.36, carbon],
    ],
    (i) => chassisAt(start + i / steps),
  );
}

/**
 * Panel lines of the hatch behind the front suspension and their fasteners:
 * dark threads half sunk into the painted skin.
 */
export function panelLines() {
  /** On the skin, `f` of the way from the centre to its edge. */
  const on = (z: number, f: number) => {
    const next = STATIONS.findIndex((s) => s[0] > z);
    const [from, to] = [STATIONS[next - 1][0], STATIONS[next][0]];
    const p = chassisAt(next - 1 + (z - from) / (to - from))(
      Math.abs(f),
      -0.004 * T.MathUtils.smoothstep(Math.abs(f), 0.19, 0.5),
    );
    p.x *= Math.sign(f) || 1;
    return p;
  };
  const line = (points: T.Vector3[], width: number) =>
    new T.TubeGeometry(
      new T.CatmullRomCurve3(points, false, "centripetal"),
      points.length * 4,
      width,
      5,
    );
  const parts: T.BufferGeometry[] = [];
  const front = -2.02,
    rear = -1.19,
    f = 0.43;
  for (const s of [-1, 1]) {
    parts.push(
      line(
        Array.from({ length: 15 }, (_, i) =>
          on(T.MathUtils.lerp(rear, front, i / 14), s * f),
        ),
        0.0011,
      ),
    );
    for (let i = 0; i < 6; i++) {
      const p = on(T.MathUtils.lerp(rear - 0.03, front + 0.03, i / 5), s * 0.5);
      parts.push(
        new T.CylinderGeometry(0.0042, 0.0042, 0.002, 12).translate(
          p.x,
          p.y + 0.0004,
          p.z,
        ),
      );
    }
  }
  for (const z of [front, rear])
    parts.push(
      line(
        Array.from({ length: 9 }, (_, i) => on(z, f * (i / 4 - 1))),
        0.0011,
      ),
    );
  return parts;
}
