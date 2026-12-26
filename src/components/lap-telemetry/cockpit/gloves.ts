import * as T from "three";

type Point = [x: number, y: number, z: number];
type Bone = [from: Point, to: Point, r0: number, r1: number];

const smooth = T.MathUtils.smoothstep;

/** The right-hand grip, from the wheel's shoulder to its lower end: where its
 * middle runs, in wheel space (mm: x to the right, y up the grip, z towards the
 * driver), and how thick it is there. */
const GRIP: [...at: Point, r: number][] = [
  [118, 62, -2, 14],
  [140, 50, -1, 14],
  [148, 27, 0, 14.5],
  [149, 8, 0, 15],
  [148.5, -16, 0, 16.5],
  [147, -42, 0, 16.5],
  [142, -64, 1, 15],
  [134, -88, 3, 15.5],
];
const MIDDLE = new T.CatmullRomCurve3(
  GRIP.map(([x, y, z]) => new T.Vector3(x, y, z)),
);
const girthAt = (t: number) => {
  const at = Math.min(t * (GRIP.length - 1), GRIP.length - 1.001),
    i = Math.floor(at);
  return T.MathUtils.lerp(GRIP[i][3], GRIP[i + 1][3], smooth(at - i, 0, 1));
};
/** The grip the hand below is shaped round, moulded in one piece. */
export function gripShape(along = 48, round = 20) {
  const geo = new T.TubeGeometry(MIDDLE, along, 1, round);
  const { position, normal } = geo.attributes;
  for (let i = 0; i < position.count; i++) {
    const t = Math.floor(i / (round + 1)) / along;
    // The end closes over in a dome.
    const end = T.MathUtils.clamp((t - 0.94) / 0.06, 0, 1);
    const more =
      girthAt(MIDDLE.getUtoTmapping(t, 0)) * Math.sqrt(1 - end * end * 0.999) -
      1;
    position.setXYZ(
      i,
      position.getX(i) + normal.getX(i) * more,
      position.getY(i) + normal.getY(i) * more,
      position.getZ(i) + normal.getZ(i) * more,
    );
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * The right hand on its grip. The palm lies on the grip's outer front, the
 * fingers pass behind it, and the thumb crosses in front to the inside. Only
 * the first finger can come back round the inside: the wheel's plate fills
 * that side lower down, so the next two rest against the back of it.
 */
const FINGERS: Point[][] = [
  [
    [181, 10, -1],
    [153, 11, -36],
    [131, 10.5, -20.5],
    [123.5, 9.5, -5],
  ],
  [
    [183.5, -9.5, -2],
    [153, -9, -39],
    [127, -9, -33.5],
    [110, -9.5, -32],
  ],
  [
    [181.5, -29, -1],
    [152, -28, -38.5],
    [127, -27.5, -33],
    [112, -28, -31.5],
  ],
  [
    [177, -47, 3],
    [156, -47, -28],
    [138, -47, -31.5],
    [125, -47.5, -31],
  ],
];
/** Each finger's girth at the knuckle, the two joints and the tip. */
const GIRTH = [
  [12, 10.6, 9.6, 8.7],
  [12.2, 10.8, 9.8, 8.8],
  [11.8, 10.3, 9.4, 8.5],
  [10.8, 9.4, 8.6, 7.8],
];
const chain = (points: Point[], r: number[]): Bone[] =>
  points.slice(1).map((to, i) => [points[i], to, r[i], r[i + 1]]);
/** The hand's bones, for the simpler driver seen from outside (`driver.ts`). */
export const HAND = {
  fingers: FINGERS,
  girth: GIRTH,
  thumb: [
    [143.5, 0, 34.5],
    [120.5, 13, 28.8],
    [106.5, 18.5, 25.6],
  ] as Point[],
  wrist: [142, -43, 75] as Point,
};
const DIGITS = FINGERS.map((points, i) => chain(points, GIRTH[i]));

const WRIST = HAND.wrist;
/** The way the forearm leaves as the hand is modelled, before it bends. */
const ARM = new T.Vector3(0.05, -0.55, 0.834).normalize();
/** Across the wrist, from the little finger's side to the thumb's. */
const ACROSS = new T.Vector3(-0.5, 0.71, 0.5).normalize();
const from = (s: number, a: number): Point => [
  WRIST[0] + ARM.x * s + ACROSS.x * a,
  WRIST[1] + ARM.y * s + ACROSS.y * a,
  WRIST[2] + ARM.z * s + ACROSS.z * a,
];

const THUMB = chain([[134, -24, 61], ...HAND.thumb], [17, 13.2, 10.8, 9.2]);
const PALM: Bone[] = [
  [from(-8, 13), FINGERS[0][0], 15, 12.6],
  [from(-6, 5), FINGERS[1][0], 16, 12.8],
  [from(-5, -5), FINGERS[2][0], 16, 12.4],
  [from(-4, -13), FINGERS[3][0], 15.5, 11.6],
  // The heel of the hand.
  [from(-10, -14), [166, -46, 22], 15, 13],
];
const CUFF: Bone[] = [
  [from(-14, 9), from(26, 7), 20, 23],
  [from(-14, -9), from(26, -7), 20, 23],
];
/** The gauntlet flares over the end of the sleeve and stops there. */
const GAUNTLET: Bone = [from(18, 0), from(80, 0), 29.5, 40];
const CUFF_MM = 68;
/** The strap that closes the wrist, by distance from it. */
const STRAP = [3, 25];

/** Distance to a bone thicker at one end, as a limb is. */
function toBone(x: number, y: number, z: number, [a, b, r0, r1]: Bone) {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    dz = b[2] - a[2];
  const px = x - a[0],
    py = y - a[1],
    pz = z - a[2];
  const t = Math.min(
    1,
    Math.max(0, (px * dx + py * dy + pz * dz) / (dx * dx + dy * dy + dz * dz)),
  );
  const ex = px - dx * t,
    ey = py - dy * t,
    ez = pz - dz * t;
  return Math.sqrt(ex * ex + ey * ey + ez * ez) - (r0 + (r1 - r0) * t);
}

/** Joins two shapes, filling the crease between them over `k` mm. */
function join(a: number, b: number, k: number) {
  const h = Math.max(0, k - Math.abs(a - b)) / k;
  return Math.min(a, b) - (h * h * k) / 4;
}
function joined(x: number, y: number, z: number, bones: Bone[], k: number) {
  let d = 1e3;
  for (const bone of bones) d = join(d, toBone(x, y, z, bone), k);
  return d;
}

/** The part of the grip a hand can reach. */
const HANDLE = Array.from({ length: 9 }, (_, i): Bone => {
  const [a, b] = [i, i + 1].map((k) => 0.22 + k * 0.078);
  return [
    MIDDLE.getPoint(a).toArray(),
    MIDDLE.getPoint(b).toArray(),
    girthAt(a),
    girthAt(b),
  ];
});

const alongArm = (x: number, y: number, z: number) =>
  (x - WRIST[0]) * ARM.x + (y - WRIST[1]) * ARM.y + (z - WRIST[2]) * ARM.z;

/** Distance to the glove's surface, negative inside. */
function hand(x: number, y: number, z: number) {
  let fingers = 1e3;
  // Fingers press together but stay apart: a tight crease between them.
  for (const bones of DIGITS)
    fingers = join(fingers, joined(x, y, z, bones, 4), 1.6);
  let d = join(joined(x, y, z, PALM, 9), fingers, 7);
  d = join(d, joined(x, y, z, THUMB, 6), 11);
  const s = alongArm(x, y, z);
  if (s > -40) {
    d = join(d, joined(x, y, z, CUFF, 14), 10);
    // Elastic gathers the cloth either side of the strap.
    const gather = smooth(s, -16, -6) * (1 - smooth(s, 30, 44));
    const round =
      Math.sin(x * 0.11 + y * 0.07) * 1.3 + Math.sin(z * 0.13 - y * 0.1);
    d += gather * 0.75 * Math.sin(s * 0.8 + round);
    d = join(d, toBone(x, y, z, GAUNTLET), 5);
    d -=
      1.5 *
      smooth(s, STRAP[0] - 1, STRAP[0] + 1) *
      (1 - smooth(s, STRAP[1] - 1, STRAP[1] + 1));
  }
  // What presses on the grip flattens against it.
  if (d < 4) d = -join(-d, joined(x, y, z, HANDLE, 0.5) - 0.1, 3);
  return Math.max(d, s - CUFF_MM);
}

/** Out of the back of the hand, and of the thumb's nail. */
const BACK = new T.Vector3(0.86, 0.1, 0.5).normalize();
const NAIL = new T.Vector3(0.05, 0.4, 0.92).normalize();
const REACH = new T.Vector3(0.42, 0.37, -0.83).normalize();

/**
 * Where a point lies on the glove, which is how the shader knows what to sew
 * there: mm behind (+) or inside (-) the seam round each finger, mm past the
 * knuckle, mm across the finger, and whether it is the thumb.
 */
function layOn(p: T.Vector3) {
  const { x, y, z } = p;
  const out = [0, 0, 0, 0];
  let all = 0;
  const add = (
    d: number,
    back: number,
    along: number,
    across: number,
    thumb: number,
  ) => {
    const w = Math.exp(-Math.max(-4, d) / 2.2);
    all += w;
    [back, along, across, thumb].forEach((v, i) => (out[i] += v * w));
  };
  const bone = new T.Vector3(),
    off = new T.Vector3(),
    side = new T.Vector3();
  const alongChain = (
    bones: Bone[],
    start: number,
    back: T.Vector3 | null,
    thumb: number,
  ) => {
    let gone = start;
    const near = bones.map(([a, b, r0, r1]) => {
      bone.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      const long = bone.length();
      bone.divideScalar(long);
      off.set(x - a[0], y - a[1], z - a[2]);
      const t = T.MathUtils.clamp(off.dot(bone), 0, long);
      off.addScaledVector(bone, -t);
      const d = off.length() - (r0 + ((r1 - r0) * t) / long);
      // Fingers bend about the grip, so their backs face away from it.
      if (back) side.crossVectors(back, bone).normalize();
      else side.set(0, 1, 0);
      const up = back ?? bone.clone().cross(side);
      gone += long;
      return { d, lies: [off.dot(up), gone - long + t, off.dot(side)] };
    });
    const best = Math.min(...near.map(({ d }) => d));
    // Shared out between the bones either side of a joint.
    const share = near.map(({ d }) => Math.exp((best - d) / 1.5));
    const total = share.reduce((sum, w) => sum + w);
    const [up, along, across] = [0, 1, 2].map(
      (k) => near.reduce((v, { lies }, i) => v + lies[k] * share[i], 0) / total,
    );
    add(best, up, along, across, thumb);
  };
  for (const digit of DIGITS) alongChain(digit, 0, null, 0);
  // Counted from as far back as the hand is there, so that both agree.
  alongChain(THUMB.slice(1), -44, NAIL, 1);
  off.copy(p).sub(new T.Vector3(...FINGERS[1][0]));
  add(
    joined(x, y, z, PALM, 9),
    off.dot(BACK) + 2,
    off.dot(REACH),
    off.dot(ACROSS),
    0,
  );
  return out.map((v) => v / all);
}

const CELL = 2.5;
const FROM: Point = [92, -122, -58],
  TO: Point = [204, 40, 162];

/** A smooth mesh of `hand()`: one vertex per cell its surface crosses. */
function gloveShape() {
  const [nx, ny, nz] = FROM.map((a, k) => Math.ceil((TO[k] - a) / CELL) + 1);
  const at = (i: number, j: number, k: number) => i + nx * (j + ny * k);
  const field = new Float32Array(nx * ny * nz);
  // Most of the box is well clear of the surface: one look at the middle of
  // each block settles it.
  const block = 5,
    clear = (block * CELL * Math.sqrt(3)) / 2 + 3;
  for (let k = 0; k < nz; k += block)
    for (let j = 0; j < ny; j += block)
      for (let i = 0; i < nx; i += block) {
        const middle = [i, j, k].map(
          (c, axis) => FROM[axis] + (c + (block - 1) / 2) * CELL,
        ) as Point;
        const far = hand(...middle);
        for (let c = k; c < Math.min(nz, k + block); c++)
          for (let b = j; b < Math.min(ny, j + block); b++)
            for (let a = i; a < Math.min(nx, i + block); a++)
              field[at(a, b, c)] =
                Math.abs(far) > clear
                  ? far
                  : hand(
                      FROM[0] + a * CELL,
                      FROM[1] + b * CELL,
                      FROM[2] + c * CELL,
                    );
      }
  const vertex = new Int32Array(field.length).fill(-1);
  const position: number[] = [],
    indices: number[] = [];
  for (let k = 0; k < nz - 1; k++)
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        let crossings = 0,
          x = 0,
          y = 0,
          z = 0;
        for (let edge = 0; edge < 12; edge++) {
          // Edges run along x, y, then z, four of each.
          const axis = edge >> 2,
            u = edge & 1,
            v = (edge >> 1) & 1;
          const c = axis === 0 ? [0, u, v] : axis === 1 ? [u, 0, v] : [u, v, 0];
          const a = field[at(i + c[0], j + c[1], k + c[2])];
          const e = [...c];
          e[axis] = 1;
          const b = field[at(i + e[0], j + e[1], k + e[2])];
          if (a < 0 === b < 0) continue;
          c[axis] = a / (a - b);
          x += c[0];
          y += c[1];
          z += c[2];
          crossings++;
        }
        if (!crossings) continue;
        vertex[at(i, j, k)] = position.length / 3;
        position.push(
          FROM[0] + (i + x / crossings) * CELL,
          FROM[1] + (j + y / crossings) * CELL,
          FROM[2] + (k + z / crossings) * CELL,
        );
      }
  for (let k = 1; k < nz - 1; k++)
    for (let j = 1; j < ny - 1; j++)
      for (let i = 1; i < nx - 1; i++) {
        const inside = field[at(i, j, k)] < 0;
        for (const [step, p, q] of [
          [at(1, 0, 0), at(0, 1, 0), at(0, 0, 1)],
          [at(0, 1, 0), at(0, 0, 1), at(1, 0, 0)],
          [at(0, 0, 1), at(1, 0, 0), at(0, 1, 0)],
        ]) {
          const o = at(i, j, k);
          if (inside === field[o + step] < 0) continue;
          const [a, b, c, d] = [o - p - q, o - q, o, o - p].map(
            (cell) => vertex[cell],
          );
          if (inside) indices.push(a, b, c, a, c, d);
          else indices.push(a, c, b, a, d, c);
        }
      }
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(position, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const { normal } = geo.attributes;
  const n = new T.Vector3(),
    p = new T.Vector3();
  const rest: number[] = [],
    lay: number[] = [],
    sewn: number[] = [];
  for (let i = 0; i < normal.count; i++) {
    p.fromArray(position, i * 3);
    n.fromBufferAttribute(normal, i);
    // How far the creases between the fingers close over.
    const room = (mm: number) =>
      hand(p.x + n.x * mm, p.y + n.y * mm, p.z + n.z * mm) / mm;
    const shade =
      0.25 + 0.75 * smooth(room(4) * 0.5 + room(10) * 0.5, 0.2, 0.95);
    const [back, along, across, thumb] = layOn(p);
    rest.push(p.x, p.y, p.z, shade);
    lay.push(back, along, across, alongArm(p.x, p.y, p.z));
    sewn.push(thumb);
  }
  geo.setAttribute("rest", new T.Float32BufferAttribute(rest, 4));
  geo.setAttribute("lay", new T.Float32BufferAttribute(lay, 4));
  geo.setAttribute("part", new T.Float32BufferAttribute(sewn, 1));
  return geo.scale(0.001, 0.001, 0.001);
}

/** Shaped once and kept: every circuit has the same driver. */
let glove: T.BufferGeometry | undefined;

/** Rings along a sleeve, points round each, and its whole length in mm. */
const RINGS = 76,
  ROUND = 40,
  SLEEVE_MM = 520;

/**
 * A sleeve of race overalls, laid out straight: for each point how far it
 * stands from the arm's middle, and its normal, both seen from the ring it is
 * on. Every frame bends the rings along the arm.
 */
function sleeveShape() {
  const girth = (a: number, v: number) => {
    const mm = a * SLEEVE_MM,
      t = v * 2 * Math.PI;
    const thick =
      T.MathUtils.lerp(27, 46, smooth(mm, 0, 130)) + 10 * smooth(mm, 150, 330);
    // Cloth bulges between sharp creases, which wind round the arm, run into
    // each other and never quite close.
    const bulge = (phase: number) => Math.sqrt(Math.sin(phase) ** 2 + 0.05);
    const wide =
      bulge(
        mm * 0.052 +
          1.3 * Math.sin(t + 0.7) +
          0.5 * Math.sin(2 * t + mm * 0.021),
      ) *
      (0.55 + 0.45 * Math.sin(t * 1 - mm * 0.017 + 2.1));
    const narrow =
      bulge(
        mm * 0.094 -
          1.7 * Math.sin(t - 0.9) +
          0.7 * Math.sin(3 * t - mm * 0.03),
      ) *
      (0.5 + 0.5 * Math.sin(2 * t + mm * 0.026));
    const deep = smooth(mm, 8, 70);
    return thick + deep * (7.5 * (wide - 0.5) + 4 * (narrow - 0.5));
  };
  const flat: number[] = [],
    lean: number[] = [],
    rest: number[] = [],
    lay: number[] = [],
    index: number[] = [];
  const n = new T.Vector3();
  for (let i = 0; i <= RINGS; i++)
    for (let j = 0; j <= ROUND; j++) {
      // Rings crowd towards the wrist, where the sleeve is seen.
      const a = (i / RINGS) ** 1.25,
        v = j / ROUND;
      const r = girth(a, v),
        e = 0.004;
      const [c, s] = [Math.cos(v * 2 * Math.PI), Math.sin(v * 2 * Math.PI)];
      flat.push(r * c, r * s, a);
      const turn =
          (girth(a, v + e) - girth(a, v - e)) / (2 * e * 2 * Math.PI * r),
        climb = (girth(a + e, v) - girth(a - e, v)) / (2 * e * SLEEVE_MM);
      n.set(c + turn * s, s - turn * c, -climb).normalize();
      lean.push(n.x, n.y, n.z);
      const swell =
        girth(a, v + 0.03) +
        girth(a, v - 0.03) +
        girth(a + 0.02, v) +
        girth(a - 0.02, v);
      rest.push(
        r * c,
        r * s,
        a * SLEEVE_MM,
        T.MathUtils.clamp(0.88 + (r - swell / 4) * 0.2, 0.55, 1),
      );
      lay.push(0, 0, 0, a * SLEEVE_MM);
      if (!i || !j) continue;
      const k = i * (ROUND + 1) + j,
        b = k - ROUND - 1;
      index.push(b - 1, b, k, b - 1, k, k - 1);
    }
  const geo = new T.BufferGeometry();
  const count = flat.length / 3;
  geo.setAttribute(
    "position",
    new T.Float32BufferAttribute(new Float32Array(count * 3), 3),
  );
  geo.setAttribute(
    "normal",
    new T.Float32BufferAttribute(new Float32Array(count * 3), 3),
  );
  geo.setAttribute("rest", new T.Float32BufferAttribute(rest, 4));
  geo.setAttribute("lay", new T.Float32BufferAttribute(lay, 4));
  geo.setAttribute(
    "part",
    new T.Float32BufferAttribute(new Float32Array(count).fill(-1), 1),
  );
  geo.setIndex(index);
  return { geo, flat, lean };
}

/** The bend is spread over this much of the wrist, in mm from its middle. */
const BEND = [-16, 46];
const STEPS = 24;
/** Past this a wrist gives no more, and the elbow comes up instead. */
const MOST = T.MathUtils.degToRad(70);

export function addGloves(car: T.Group, rim: T.Group, red: string) {
  const cloth = new T.MeshStandardMaterial();
  cloth.userData.cloth = new T.Color(red);
  const shape = (glove ??= gloveShape());
  const { geo: tube, flat, lean } = sleeveShape();
  const arms = [-1, 1].map((side) => {
    const mesh = (g: T.BufferGeometry, parent: T.Group) => {
      const part = new T.Mesh(g, cloth);
      part.userData.moves = true;
      // It bends out of the bounds it was first drawn in.
      part.frustumCulled = false;
      // Both arms are worked out as the right one.
      part.scale.x = side;
      parent.add(part);
      return g.attributes;
    };
    return {
      side,
      skin: mesh(shape.clone(), rim),
      sleeve: mesh(tube.clone(), car),
    };
  });
  const wrist = new T.Vector3(...WRIST).divideScalar(1000);
  const step = (BEND[1] - BEND[0]) / STEPS / 1000;
  /** The arm's middle at each step before it bends, and once it has. */
  const straight = Array.from({ length: STEPS + 1 }, (_, i) =>
      wrist.clone().addScaledVector(ARM, BEND[0] / 1000 + i * step),
    ),
    bent = straight.map((at) => at.clone()),
    turns = straight.map(() => new T.Matrix4());
  const { position, normal, lay } = shape.attributes;
  // Only the wrist and gauntlet follow the arm: fingers and thumb keep hold.
  // Each point goes with the two steps it lies between; past the bend they
  // all go with the last.
  const follows = Array.from({ length: position.count }, (_, i) => i)
    .filter((i) => lay.getW(i) > BEND[0])
    .map((i) => {
      const at = Math.min(
        ((lay.getW(i) - BEND[0]) / (BEND[1] - BEND[0])) * STEPS,
        STEPS,
      );
      const k = Math.min(Math.floor(at), STEPS - 1);
      return { i: i * 3, k, share: at - k };
    });
  /** Moves the points that follow, or only turns them: `places` or normals. */
  const follow = (from: T.TypedArray, to: T.TypedArray, places: boolean) => {
    for (const { i, k, share } of follows) {
      let x = 0,
        y = 0,
        z = 0;
      for (let side = 0; side < 2; side++) {
        const w = side ? share : 1 - share;
        const m = turns[k + side].elements,
          a = straight[k + side],
          b = bent[k + side];
        const px = from[i] - (places ? a.x : 0),
          py = from[i + 1] - (places ? a.y : 0),
          pz = from[i + 2] - (places ? a.z : 0);
        x += w * (m[0] * px + m[4] * py + m[8] * pz + (places ? b.x : 0));
        y += w * (m[1] * px + m[5] * py + m[9] * pz + (places ? b.y : 0));
        z += w * (m[2] * px + m[6] * py + m[10] * pz + (places ? b.z : 0));
      }
      to[i] = x;
      to[i + 1] = y;
      to[i + 2] = z;
    }
  };

  const still = new T.Quaternion(),
    bend = new T.Quaternion(),
    turned = new T.Quaternion(),
    back = new T.Quaternion(),
    q = new T.Quaternion();
  const elbow = new T.Vector3(),
    hold = new T.Vector3(),
    axis = new T.Vector3();
  const path = Array.from({ length: RINGS + 1 }, () => new T.Vector3());
  const shoulder = new T.Vector3(0.2, 0.52, -0.16);
  const [a, b, c, tangent, across, up] = Array.from(
    { length: 6 },
    () => new T.Vector3(),
  );

  let lastSteer: number | undefined;
  return (steer: number) => {
    if (steer === lastSteer) return;
    lastSteer = steer;
    for (const { side, skin, sleeve: arm } of arms) {
      turned.setFromEuler(
        new T.Euler(rim.rotation.x, 0, rim.rotation.z * side),
      );
      back.copy(turned).invert();
      hold.copy(wrist).applyQuaternion(turned).add(rim.position);
      // The elbow hangs beside the seat and goes some way with the hand. As
      // the arms cross, the one that went over the top rides above the other.
      const cross = smooth(Math.abs(steer), 0.4, 1);
      const over = -Math.sign(steer) * side * cross;
      elbow.set(
        0.166 + 0.35 * (hold.x - 0.142),
        0.52 + 0.75 * (hold.y - 0.738) + 0.08 * over + 0.04 * cross,
        -0.47,
      );
      axis.subVectors(elbow, hold).normalize().applyQuaternion(back);
      bend.setFromUnitVectors(ARM, axis);
      const angle = still.angleTo(bend);
      if (angle > MOST)
        bend.slerpQuaternions(still, bend.clone(), MOST / angle);
      turns.forEach((turn, i) => {
        q.slerpQuaternions(still, bend, smooth(i / STEPS, 0, 1));
        turn.makeRotationFromQuaternion(q);
        if (i)
          bent[i]
            .copy(ARM)
            .applyQuaternion(q)
            .multiplyScalar(step)
            .add(bent[i - 1]);
      });
      follow(position.array, skin.position.array, true);
      follow(normal.array, skin.normal.array, false);
      skin.position.needsUpdate = skin.normal.needsUpdate = true;

      // The sleeve starts inside the gauntlet, runs straight down the forearm
      // and rounds the elbow towards the shoulder.
      a.copy(bent[STEPS - 5])
        .applyQuaternion(turned)
        .add(rim.position);
      tangent.copy(ARM).applyQuaternion(bend).applyQuaternion(turned);
      across.copy(ACROSS).applyQuaternion(bend).applyQuaternion(turned);
      b.copy(a).addScaledVector(tangent, 0.25);
      c.copy(shoulder).sub(b).normalize();
      const fore = 0.18,
        round = 0.14;
      path.forEach((at, i) => {
        const mm = (i / RINGS) ** 1.25 * (SLEEVE_MM / 1000);
        if (mm < fore) at.copy(a).addScaledVector(tangent, mm);
        else if (mm < fore + round) {
          const t = (mm - fore) / round;
          at.copy(b)
            .addScaledVector(tangent, -0.07 * (1 - t) ** 2)
            .addScaledVector(c, 0.07 * t * t);
        } else at.copy(b).addScaledVector(c, mm - fore - round + 0.07);
        // Clear of the other arm.
        at.y += 0.07 * over * smooth(mm, 0.02, 0.24);
      });
      const places = arm.position.array,
        faces = arm.normal.array;
      for (let i = 0; i <= RINGS; i++) {
        tangent
          .subVectors(path[Math.min(i + 1, RINGS)], path[Math.max(i - 1, 0)])
          .normalize();
        across.addScaledVector(tangent, -across.dot(tangent)).normalize();
        up.crossVectors(tangent, across);
        const { x, y, z } = path[i];
        for (let k = i * (ROUND + 1) * 3, j = 0; j <= ROUND; j++, k += 3) {
          const [u, v] = [flat[k] / 1000, flat[k + 1] / 1000];
          places[k] = x + across.x * u + up.x * v;
          places[k + 1] = y + across.y * u + up.y * v;
          places[k + 2] = z + across.z * u + up.z * v;
          const [n, m, l] = [lean[k], lean[k + 1], lean[k + 2]];
          faces[k] = across.x * n + up.x * m + tangent.x * l;
          faces[k + 1] = across.y * n + up.y * m + tangent.y * l;
          faces[k + 2] = across.z * n + up.z * m + tangent.z * l;
        }
      }
      arm.position.needsUpdate = arm.normal.needsUpdate = true;
    }
  };
}
