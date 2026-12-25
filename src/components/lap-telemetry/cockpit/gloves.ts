import * as T from "three";

type Point = [x: number, y: number, z: number];
type Bone = [from: Point, to: Point, r0: number, r1: number];

/**
 * The right hand on its grip, in wheel space (mm): x to the right, y up the
 * grip, z towards the driver. Each finger leaves its knuckle on the outside,
 * passes behind the rim and comes back round the inside.
 */
const finger = (y: number, out: number, back: number, r: number): Bone[] => {
  const knuckle: Point = [out, y, back],
    middle: Point = [out - 8, y + 1, -25],
    end: Point = [139, y, -28],
    tip: Point = [124, y - 1, -12];
  return [
    [knuckle, middle, r + 1, r],
    [middle, end, r, r - 0.8],
    [end, tip, r - 0.8, r - 1.8],
  ];
};
const FINGERS = [
  finger(31, 177, 9, 10.4),
  finger(10.5, 181, 6, 10.8),
  finger(-10, 179, 8, 10.4),
  finger(-29, 173, 13, 9.4),
];
const THUMB: Bone[] = [
  [[142, -1, 42], [130, 19, 36], 13.5, 11.2],
  [[130, 19, 36], [119, 38, 29], 11.6, 8.8],
];
const PALM: Bone[] = [
  ...FINGERS.map(
    ([[knuckle]], i): Bone => [[160, -19 - 4 * i, 72], knuckle, 14, 11.5],
  ),
  [[157, -14, 52], [163, -4, 26], 21, 15],
  [[153, -25, 72], [142, -1, 42], 16, 13.5],
  [[159, -28, 74], [158, -40, 100], 24, 25],
];
/** The gauntlet flares over the end of the sleeve and stops there. */
const GAUNTLET: Bone = [[157, -34, 92], [157, -47, 122], 31.5, 42];
const CUFF_MM = 116;

const smooth = T.MathUtils.smoothstep;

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
const joined = (x: number, y: number, z: number, bones: Bone[], k: number) =>
  bones.reduce((d, bone) => join(d, toBone(x, y, z, bone), k), 1e3);

/** Distance to the glove's surface, negative inside. `folds` is how deep the
 * cloth creases at the wrist. */
function hand(x: number, y: number, z: number, folds = 1.1) {
  let fingers = 1e3;
  // Fingers press together but stay apart: a tight crease between them.
  for (const bones of FINGERS)
    fingers = join(fingers, joined(x, y, z, bones, 5), 2.2);
  let d = join(joined(x, y, z, PALM, 13), fingers, 8);
  d = join(d, joined(x, y, z, THUMB, 5), 9);
  // Cloth gathers where the wrist bends.
  const gather = smooth(z, 62, 74) * (1 - smooth(z, 88, 98));
  d +=
    gather * folds * Math.sin(z * 0.72 + Math.sin(x * 0.09 + y * 0.05) * 1.6);
  return Math.max(join(d, toBone(x, y, z, GAUNTLET), 4), z - CUFF_MM);
}

const CELL = 3;
const FROM: Point = [98, -98, -46],
  TO: Point = [204, 58, 122];

/** A smooth mesh of `hand()`: one vertex per cell its surface crosses. */
function gloveShape() {
  const [nx, ny, nz] = FROM.map((a, k) => Math.ceil((TO[k] - a) / CELL) + 1);
  const at = (i: number, j: number, k: number) => i + nx * (j + ny * k);
  const field = new Float32Array(nx * ny * nz);
  // Most of the box is well clear of the surface: one look at the middle of
  // each block settles it.
  const block = 6,
    clear = (block * CELL * Math.sqrt(3)) / 2 + 2;
  for (let k = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        if (i % block || j % block || k % block) continue;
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
    normal: number[] = [],
    uv: number[] = [],
    color: number[] = [],
    indices: number[] = [];
  const n = new T.Vector3(),
    broad = new T.Vector3();
  const slope = (out: T.Vector3, [x, y, z]: Point, e: number, folds?: number) =>
    out
      .set(
        hand(x + e, y, z, folds) - hand(x - e, y, z, folds),
        hand(x, y + e, z, folds) - hand(x, y - e, z, folds),
        hand(x, y, z + e, folds) - hand(x, y, z - e, folds),
      )
      .normalize();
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
        x = FROM[0] + (i + x / crossings) * CELL;
        y = FROM[1] + (j + y / crossings) * CELL;
        z = FROM[2] + (k + z / crossings) * CELL;
        slope(n, [x, y, z], 0.9);
        // The seam follows the hand's form, not each fold in the cloth.
        slope(broad, [x, y, z], 4, 0);
        position.push(x / 1000, y / 1000, z / 1000);
        normal.push(n.x, n.y, n.z);
        // Pale across the back of the hand and thumb, dark suede where they
        // grip. In mm from the seam, so the shader can cut a sharp edge.
        const thumb = smooth(
          joined(x, y, z, PALM, 8) - joined(x, y, z, THUMB, 5),
          -3,
          5,
        );
        const back =
          thumb * (0.15 * broad.x + 0.35 * broad.y + 0.93 * broad.z - 0.45) +
          (1 - thumb) *
            (0.86 * broad.x + 0.42 * broad.y + 0.28 * broad.z - 0.3);
        uv.push(back * 12, z);
        // How far the creases between the fingers close over.
        const room =
          (hand(x + n.x * 5, y + n.y * 5, z + n.z * 5) / 5) * 0.55 +
          (hand(x + n.x * 11, y + n.y * 11, z + n.z * 11) / 11) * 0.45;
        const shade = 0.22 + 0.78 * smooth(room, 0.25, 0.97);
        color.push(shade, shade, shade);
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
  geo.setAttribute("normal", new T.Float32BufferAttribute(normal, 3));
  geo.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  geo.setAttribute("color", new T.Float32BufferAttribute(color, 3));
  geo.setIndex(indices);
  return geo;
}

/** Shaped once and kept: every circuit has the same driver. */
let glove: T.BufferGeometry | undefined;

/** An arm in race overalls, a metre long to be stretched, with soft folds. */
function sleeveShape() {
  const geo = new T.CylinderGeometry(0.029, 0.054, 1, 40, 64, true);
  const { position, uv } = geo.attributes;
  const shade: number[] = [];
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i),
      y = position.getY(i),
      z = position.getZ(i);
    const around = Math.atan2(z, x);
    // Folds wind round the arm and never quite close.
    const fold =
      Math.sin(y * 34 + Math.sin(around + 0.6) * 1.9) * 0.6 +
      Math.sin(y * 57 - around * 2 + 1.3) * 0.4;
    const depth =
      fold *
      (0.6 + 0.4 * Math.sin(around * 1 + y * 9)) *
      smooth(0.5 - y, 0, 0.2);
    const r = 1 + 0.13 * depth;
    position.setXYZ(i, x * r, y, z * r);
    shade.push(...Array(3).fill(0.72 + 0.28 * depth));
    // Below any glove's seams, which the shader takes as overalls.
    uv.setXY(i, -60, -1000);
  }
  geo.setAttribute("color", new T.Float32BufferAttribute(shade, 3));
  geo.computeVertexNormals();
  // The normals break where the tube closes, so that side faces away.
  return geo.rotateY(Math.PI);
}

export function addGloves(car: T.Group, rim: T.Group, red: string) {
  const cloth = new T.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.9,
  });
  cloth.userData.cloth = new T.Color(red);
  const shape = (glove ??= gloveShape());
  const arm = sleeveShape();
  const sleeves = [-1, 1].map((side) => {
    const skin = shape.clone();
    const hand = new T.Mesh(skin, cloth);
    hand.userData.moves = true;
    hand.scale.x = side;
    rim.add(hand);
    const sleeve = new T.Mesh(arm, cloth);
    sleeve.userData.moves = true;
    car.add(sleeve);
    return {
      side,
      sleeve,
      skin,
      elbow: new T.Vector3(side * 0.145, 0.44, -0.457),
    };
  });
  const down = new T.Vector3(0, -1, 0),
    wrist = new T.Vector3();
  const pivot = new T.Vector3(0.157, -0.015, 0.05);
  const rest = new T.Vector3(0, -0.45, 1).normalize();
  const axis = new T.Vector3(),
    point = new T.Vector3(),
    normal = new T.Vector3();
  const still = new T.Quaternion(),
    bend = new T.Quaternion(),
    inverse = new T.Quaternion(),
    rotation = new T.Quaternion();
  // Only the wrist and gauntlet follow the arm: fingers and thumb keep hold.
  const { position, normal: normals } = shape.attributes;
  const follows = Array.from({ length: position.count }, (_, i) => ({
    i,
    t: smooth(position.getZ(i), 0.054, 0.096),
  })).filter(({ t }) => t > 0);
  let lastSteer: number | undefined;
  return (steer: number) => {
    if (steer === lastSteer) return;
    lastSteer = steer;
    // At full lock the outside arm comes up as the hands cross.
    const lift = 0.14 * smooth(Math.abs(steer), 0.68, 1);
    inverse.copy(rim.quaternion).invert();
    for (const { side, sleeve, skin, elbow } of sleeves) {
      elbow.y = 0.44 - side * Math.sign(steer) * lift;
      wrist.copy(pivot);
      wrist.x *= side;
      wrist.applyQuaternion(rim.quaternion).add(rim.position);
      axis.subVectors(elbow, wrist).normalize();
      wrist.addScaledVector(axis, 0.045);
      sleeve.position.lerpVectors(elbow, wrist, 0.5);
      sleeve.scale.y = wrist.distanceTo(elbow);
      sleeve.quaternion.setFromUnitVectors(down, axis);

      // Bend the wrist towards the elbow in the mirrored wheel coordinates.
      axis.applyQuaternion(inverse);
      axis.x *= side;
      bend.setFromUnitVectors(rest, axis);
      const dst = skin.attributes;
      for (const { i, t } of follows) {
        // Turning each slice as a unit keeps the wrist's width at full lock.
        rotation.slerpQuaternions(still, bend, t);
        point
          .fromBufferAttribute(position, i)
          .sub(pivot)
          .applyQuaternion(rotation)
          .add(pivot);
        dst.position.setXYZ(i, point.x, point.y, point.z);
        normal.fromBufferAttribute(normals, i).applyQuaternion(rotation);
        dst.normal.setXYZ(i, normal.x, normal.y, normal.z);
      }
      dst.position.needsUpdate = dst.normal.needsUpdate = true;
    }
  };
}
