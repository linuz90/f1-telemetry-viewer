import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { painted, type Finish } from "./finish";
import { strut, type Strut } from "./bodywork";

export type Point = [x: number, y: number, z: number];
export type Paint = [ink: string, finish: Finish];

/**
 * What the car is made of. Weave marks the parts `ghost.ts` keeps from
 * glowing, and a roughness over 1 a lamp, which shines instead of being lit.
 */
export const carbon: Paint = ["#1d1d21", [0.44, 1]],
  hollow: Paint = ["#050506", [0.95, 1]],
  metal: Paint = ["#85858c", [0.3, 0]],
  rubber: Paint = ["#1f1f22", [0.66, 0]],
  lamp: Paint = ["#ff0e08", [2, 0]];

/**
 * A smooth skin through a net of points. Rows run from nose to tail and each
 * row from the top outwards and down, which is what turns the outside out. A
 * point given twice makes a crease.
 */
export function skin(
  rows: Point[][],
  [along, across]: [number, number],
  paint: Paint | ((u: number, v: number) => Paint),
) {
  const thread = (points: T.Vector3[], n: number) => {
    const curve = new T.CatmullRomCurve3(points);
    return Array.from({ length: n + 1 }, (_, i) => curve.getPoint(i / n));
  };
  const columns = rows[0].map((_, j) =>
    thread(
      rows.map((row) => new T.Vector3(...row[j])),
      along,
    ),
  );
  const position: number[] = [],
    color: number[] = [],
    index: number[] = [],
    finishes: Finish[] = [];
  const c = new T.Color();
  for (let i = 0; i <= along; i++) {
    const row = columns.map((column) => column[i]);
    thread(row, across).forEach((p, j) => {
      const [ink, finish] =
        typeof paint === "function" ? paint(i / along, j / across) : paint;
      p.toArray(position, position.length);
      c.set(ink).toArray(color, color.length);
      finishes.push(finish);
      if (!i || !j) return;
      const k = i * (across + 1) + j,
        before = k - across - 1;
      index.push(before - 1, k - 1, before, before, k - 1, k);
    });
  }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(position, 3));
  g.setAttribute("color", new T.Float32BufferAttribute(color, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  g.userData.grid = [along, across];
  return painted(g, finishes);
}

/** Closes the two ends of a skin, or of one of the driver's own parts. */
export function closed(g: T.BufferGeometry) {
  // The first triangle reaches from the first row to the second.
  const across = g.index!.getX(1);
  const { position } = g.attributes;
  const from: number[] = [],
    index: number[] = [];
  for (const row of [0, position.count - across]) {
    const ring = Array.from({ length: across }, (_, j) =>
      new T.Vector3().fromBufferAttribute(position, row + j),
    );
    // An outline that ends where it began says that point twice.
    if (ring[0].distanceTo(ring[across - 1]) < 1e-6) ring.pop();
    // Seen flat, from the side it runs round anticlockwise.
    const n = new T.Vector3();
    ring.forEach((p, k) => n.add(p.clone().cross(ring[(k + 1) % ring.length])));
    n.normalize();
    const x = ring[1].clone().sub(ring[0]).normalize(),
      y = n.clone().cross(x);
    const flat = ring.map((p) => new T.Vector2(p.dot(x), p.dot(y)));
    const start = from.length;
    from.push(...ring.map((_, k) => row + k));
    for (const face of T.ShapeUtils.triangulateShape(flat, [])) {
      const anticlockwise = T.ShapeUtils.area(face.map((k) => flat[k])) > 0;
      // The first end faces that side and the last one away from it.
      if (anticlockwise !== !row) face.reverse();
      index.push(...face.map((k) => start + k));
    }
  }
  const cap = new T.BufferGeometry();
  for (const name of ["position", "color", "finish"]) {
    const source = g.attributes[name];
    const values = from.flatMap((i) =>
      Array.from({ length: source.itemSize }, (_, k) =>
        source.getComponent(i, k),
      ),
    );
    cap.setAttribute(
      name,
      new T.Float32BufferAttribute(values, source.itemSize),
    );
  }
  cap.setIndex(index);
  cap.computeVertexNormals();
  const result = mergeGeometries([g, cap]);
  result.userData.grid = g.userData.grid;
  return result;
}

/** Turns a part inside out: some of the driver's own face inwards, which only
 * shows from outside. */
export function flipped(g: T.BufferGeometry) {
  const { array } = g.index!;
  for (let i = 0; i < array.length; i += 3)
    [array[i], array[i + 1]] = [array[i + 1], array[i]];
  g.computeVertexNormals();
  return g;
}

/** An outline moved along the car and drawn in towards a point. */
export function drawnIn(
  outline: Point[],
  [x, y]: [x: number, y: number],
  z: number,
  scale: number,
): Point[] {
  return outline.map((p) => [
    x + (p[0] - x) * scale,
    y + (p[1] - y) * scale,
    z,
  ]);
}

/** A plate standing along the car, from its outline as z and y. */
export function plate(
  outline: [z: number, y: number][],
  x: number,
  thick: number,
) {
  const shape = new T.Shape(outline.map(([z, y]) => new T.Vector2(-z, y)));
  return new T.ExtrudeGeometry(shape, { depth: thick, bevelEnabled: false })
    .rotateY(Math.PI / 2)
    .translate(x - thick / 2, 0, 0);
}

/**
 * An upright blade that leans or narrows on its way down: at each step, where
 * it stands and how far it reaches from front to back.
 */
export function fin(
  steps: [x: number, y: number, front: number, back: number][],
  thick: number,
  paint = carbon,
) {
  const sides = skin(
    steps.map(([x, y, front, back]) => {
      const at = (side: number, k: number): Point => [
        x + (side * thick) / 2,
        y,
        T.MathUtils.lerp(back, front, k),
      ];
      return [
        at(0, 0),
        at(1, 0.06),
        at(1, 0.5),
        at(1, 0.9),
        at(0, 1),
        at(-1, 0.9),
        at(-1, 0.5),
        at(-1, 0.06),
        at(0, 0),
      ];
    }),
    [steps.length * 3, 16],
    paint,
  );
  return closed(sides);
}

/** An edge of a wing: its height and depth. */
export type Edge = [y: number, z: number];

/**
 * One element of a wing. `edges` gives its leading and trailing edge at a
 * place across the span, from -1 to 1, and it hangs `belly` below the straight
 * line between them, as a wing that pushes a car down does.
 */
export function aerofoil(
  half: number,
  edges: (s: number) => [lead: Edge, trail: Edge],
  thick: number,
  belly: number,
  paint: (chord: number, s: number) => Paint,
  spans = 12,
) {
  const steps = 5;
  const rows = Array.from({ length: spans + 1 }, (_, i) => {
    const s = (i / spans) * 2 - 1;
    const [[y0, z0], [y1, z1]] = edges(s);
    const long = Math.hypot(y1 - y0, z1 - z0);
    const upY = (z1 - z0) / long,
      upZ = (y0 - y1) / long;
    const on = (k: number, side: number): Point => {
      const c = k / steps;
      const off =
        side * thick * 1.3 * Math.sqrt(c) * (1 - c) - belly * 4 * c * (1 - c);
      return [
        s * half,
        y0 + (y1 - y0) * c + upY * off,
        z0 + (z1 - z0) * c + upZ * off,
      ];
    };
    // From the trailing edge over the top and back underneath.
    return [
      ...Array.from({ length: steps + 1 }, (_, k) => on(steps - k, 1)),
      ...Array.from({ length: steps }, (_, k) => on(k + 1, -1)),
    ];
  });
  return closed(
    skin(rows, [spans, steps * 4], (u, v) =>
      paint(Math.abs(v * 2 - 1), u * 2 - 1),
    ),
  );
}

export const box = (
  [x, y, z]: Point,
  [w, h, l]: Point,
  r = 0,
  turn = 0,
): T.BufferGeometry =>
  (r ? new RoundedBoxGeometry(w, h, l, 1, r) : new T.BoxGeometry(w, h, l))
    .rotateX(turn)
    .translate(x, y, z);

export function panels(root: T.Group, material: T.Material, accent: string) {
  const paint: Paint = [accent, [0.24, 0]];
  const add = (g: T.BufferGeometry, ink?: Paint, parent = root) => {
    const mesh = new T.Mesh(ink ? painted(g, ink[1], ink[0]) : g, material);
    parent.add(mesh);
    return mesh;
  };
  /** Both sides of the car, from the right one. */
  const both = (g: T.BufferGeometry, ink?: Paint) => {
    add(g, ink);
    add(g).scale.x = -1;
  };
  /** An arm of the suspension. */
  const arm = (parts: Strut) => both(strut(parts, 1), carbon);

  return { add, both, arm, paint };
}
export type Panels = ReturnType<typeof panels>;
