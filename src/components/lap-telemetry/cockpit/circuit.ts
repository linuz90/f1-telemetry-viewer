import * as T from "three";
import { roadSection, type CoachModel } from "../../../analysis/lapCoach";
import { asphalt, landscape } from "./surface";
import type { Lighting } from "./lighting";
import {
  fenceMaterial,
  KIND,
  leafMaterial,
  lettering,
  worldMaterial,
  type Kind,
} from "./world";

type Side = "L" | "R";
type Span = [Side, number, number];
type Placement = [number, Side, number, number, number, number];
export interface Circuit {
  circuit: number;
  length: number;
  edges: number[][];
  /** The circuit's kerb paint, its trees (none leaves the land bare) and,
   * where it is unlike the others, the colour of its asphalt. */
  style?: {
    kerbs?: keyof typeof kerbPaint;
    trees?: "conifer" | "broadleaf";
    road?: string;
  };
  /** The last value paints a strip behind the kerb. */
  kerbs: [...Span, string?][];
  walls: Record<Side, [number, number, string][]>;
  runoff: [...Span, number, number, string][];
  gantries: [number, number, number, string, string?][];
  stands: [...Placement, number, number][];
  buildings: [...Placement, string][];
  screens: Placement[];
  poles: [...Span, number, number, number][];
  fences: Span[];
  terrain: {
    axis: [number, number];
    hills: [number, Side, number, number, number][];
    ridge: number[][];
  };
  forest: [...Span, number, number][];
  boards: { m: number; side: Side; distanceM: number }[];
  finish: number;
}

/** Each surface's own colour in daylight, measured against the onboards. */
const paint: Record<string, string> = {
  red: "#c4262c",
  ice: "#d5dade",
  ink: "#202328",
  berry: "#8c1d48",
  yellow: "#dba828",
  blue: "#2c66b4",
  navy: "#23407f",
  indigo: "#3d2f86",
  rail: "#949a9e",
  stone: "#8b877e",
  gravel: "#aba08e",
  wine: "#6b2540",
  paint: "#b23b40",
  green: "#1f8d55",
  steel: "#8d9398",
  pearl: "#e2e2dd",
  carbon: "#2a2d32",
  grass: "#5b6d33",
  white: "#dcdad2",
  kerb: "#bf2c35",
  gold: "#cdbd4c",
  sand: "#b98f4f",
  concrete: "#98958e",
  plaster: "#c8a67d",
  tile: "#96503a",
  glass: "#3a444e",
  glow: "#fff0cf",
  edge: "#d2cfc6",
};

/** Two paints alternate along a kerb; three run lengthwise from the road out. */
const kerbPaint = {
  red: ["kerb", "white"],
  gold: ["kerb", "gold"],
  italy: ["green", "white", "kerb"],
};
const KERB_FROM = 0.1,
  KERB_TO = 1.1;

/** The kinds of surface some paints imply. */
const texture: Record<string, Kind> = {
  grass: "grass",
  gravel: "gravel",
  glow: "glow",
};

type Gate = ReturnType<typeof roadSection>;
const sign = (side: Side) => (side === "L" ? 1 : -1);

/** Which metres of road pass within `reach` of a point. */
function roadIndex(gates: Gate[]) {
  const cell = 8,
    grid = new Map<number, number[]>();
  // Numbers, not strings: a lap asks this millions of times.
  const key = (x: number, z: number) =>
    Math.floor(x / cell) * 65536 + Math.floor(z / cell);
  gates.forEach((g, m) => {
    const k = key(g.x, g.z);
    grid.get(k)?.push(m) ?? grid.set(k, [m]);
  });
  return (
    x: number,
    z: number,
    reach: number,
    counts: (m: number) => boolean = () => true,
  ) => {
    const cells = Math.ceil((reach + 9) / cell);
    for (let i = -cells; i <= cells; i++)
      for (let j = -cells; j <= cells; j++)
        for (const m of grid.get(key(x + i * cell, z + j * cell)) ?? []) {
          if (!counts(m)) continue;
          const g = gates[m];
          const d2 = (g.x - x) ** 2 + (g.z - z) ** 2;
          if (d2 < (g.width / 2 + reach) ** 2) return true;
        }
    return false;
  };
}

/** How far grass may run out from each white line, metre by metre, before
 * it would reach another part of the track (a hairpin's other leg, a
 * parallel straight) and paint over it. */
function grassReach(
  gates: Gate[],
  nearRoad: ReturnType<typeof roadIndex>,
  side: Side,
  max: number,
) {
  const n = gates.length;
  // Tight hairpins turn back on themselves within 40 m or so.
  const onRoad = (m: number, x: number, z: number) =>
    nearRoad(x, z, 1.5, (k) => {
      const gap = Math.abs(k - m);
      return Math.min(gap, n - gap) >= 25;
    });
  const reach = gates.map((g, m) => {
    for (let d = 0; d <= max; d++) {
      const lateral = sign(side) * (g.width / 2 + d);
      if (onRoad(m, g.x + g.nx * lateral, g.z + g.nz * lateral))
        return Math.max(0, d - 1);
    }
    return max;
  });
  // The nearest limit a few metres either side, so the edge doesn't zigzag.
  return reach.map((_, m) => {
    let r = max;
    for (let k = -3; k <= 3; k++) r = Math.min(r, reach[(m + k + n) % n]);
    return r;
  });
}
function at(f: Gate, lateral: number, height = 0) {
  const bank =
    f.bank * T.MathUtils.clamp(lateral, -f.width / 2 - 2, f.width / 2 + 2);
  return new T.Vector3(
    f.x + f.nx * lateral,
    f.y + height + bank,
    f.z + f.nz * lateral,
  );
}

// Spatial batches let the frustum skip distant corners without one draw per
// kerb, window, seat or tree. The world is static once the laps are selected.
function scenery(scene: T.Scene, light: Lighting) {
  const inks = new Map<string, T.Color>();
  const shade = (ink: string) => {
    let c = inks.get(ink);
    if (!c) inks.set(ink, (c = new T.Color(paint[ink] ?? ink)));
    return c;
  };
  interface Batch {
    positions: number[];
    colors: number[];
    kinds: number[];
  }
  const batches = new Map<number, Batch>();
  const color = new T.Color();
  const cube = new T.BoxGeometry().toNonIndexed();
  function batch(p: T.Vector3) {
    const id = Math.floor(p.x / 170) * 1000 + Math.floor(p.z / 170);
    let b = batches.get(id);
    if (!b) {
      b = { positions: [], colors: [], kinds: [] };
      batches.set(id, b);
    }
    return b;
  }
  function face(
    a: T.Vector3,
    b: T.Vector3,
    c: T.Vector3,
    d: T.Vector3,
    ink: string,
  ) {
    const buf = batch(a);
    color.copy(shade(ink));
    const kind = KIND[texture[ink] ?? "plain"];
    for (const p of [a, b, c, a, c, d]) {
      buf.positions.push(p.x, p.y, p.z);
      buf.colors.push(color.r, color.g, color.b);
      buf.kinds.push(kind);
    }
  }
  const v = new T.Vector3();
  /** A box at `p`, turned by `yaw` and scaled to the given size. */
  function block(
    p: T.Vector3,
    yaw: number,
    w: number,
    h: number,
    l: number,
    ink: string,
    kind: Kind = texture[ink] ?? "plain",
  ) {
    const buf = batch(p);
    const tint = shade(ink);
    const { position } = cube.attributes;
    const cos = Math.cos(yaw),
      sin = Math.sin(yaw);
    for (let i = 0; i < position.count; i++) {
      v.fromBufferAttribute(position, i);
      const x = v.x * w,
        z = v.z * l;
      buf.positions.push(
        p.x + x * cos + z * sin,
        p.y + v.y * h,
        p.z + z * cos - x * sin,
      );
      buf.colors.push(tint.r, tint.g, tint.b);
      buf.kinds.push(KIND[kind]);
    }
  }
  const crowns = new Map<
    string,
    { shape: T.BufferGeometry; at: T.Matrix4[]; tints: T.Color[] }
  >();
  /** A treetop, one of thousands sharing a few shapes, so it is instanced. */
  function crown(
    shape: T.BufferGeometry,
    p: T.Vector3,
    yaw: number,
    w: number,
    h: number,
    tint: T.Color,
  ) {
    const id = `${shape.id},${Math.floor(p.x / 170)},${Math.floor(p.z / 170)}`;
    let c = crowns.get(id);
    if (!c) crowns.set(id, (c = { shape, at: [], tints: [] }));
    c.at.push(
      new T.Matrix4()
        .makeRotationY(yaw)
        .scale(v.set(w, h, w))
        .setPosition(p),
    );
    c.tints.push(tint);
  }
  function finish() {
    const mat = worldMaterial(light);
    for (const { positions, colors, kinds } of batches.values()) {
      const g = new T.BufferGeometry();
      g.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
      g.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
      g.setAttribute("kind", new T.Float32BufferAttribute(kinds, 1));
      const mesh = new T.Mesh(g, mat);
      mesh.castShadow = mesh.receiveShadow = true;
      scene.add(mesh);
    }
    for (const { shape, at, tints } of crowns.values()) {
      const mesh = new T.InstancedMesh(shape, mat, at.length);
      at.forEach((m, i) => {
        mesh.setMatrixAt(i, m);
        mesh.setColorAt(i, tints[i]);
      });
      mesh.castShadow = mesh.receiveShadow = true;
      scene.add(mesh);
    }
    cube.dispose();
  }
  return { face, block, crown, finish };
}

/** Flat textured panels: words on walls, chain-link on fences. */
function panels(scene: T.Scene, material: T.Material) {
  const positions: number[] = [],
    uvs: number[] = [],
    colors: number[] = [];
  return {
    /** Corners run along the bottom, then back along the top. */
    add(corners: T.Vector3[], uv: number[][], tint = new T.Color(1, 1, 1)) {
      for (const i of [0, 1, 2, 0, 2, 3]) {
        positions.push(...corners[i].toArray());
        uvs.push(...uv[i]);
        colors.push(tint.r, tint.g, tint.b);
      }
    },
    finish() {
      const g = new T.BufferGeometry();
      g.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
      g.setAttribute("uv", new T.Float32BufferAttribute(uvs, 2));
      g.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
      const mesh = new T.Mesh(g, material);
      mesh.receiveShadow = true;
      scene.add(mesh);
    },
  };
}

/** Leaf clusters around a trunk; each keeps the way out from the crown. */
function leafCards(scene: T.Scene) {
  const batches = new Map<string, number[][]>();
  const right = new T.Vector3(),
    up = new T.Vector3(),
    out = new T.Vector3();
  return {
    add(
      centre: T.Vector3,
      facing: T.Vector3,
      normal: T.Vector3,
      size: number,
      spin: number,
      tint: T.Color,
      shine: number,
    ) {
      const key = `${Math.floor(centre.x / 170)},${Math.floor(centre.z / 170)}`;
      let b = batches.get(key);
      if (!b) batches.set(key, (b = [[], [], [], []]));
      out.copy(facing).normalize();
      right.set(-out.z, 0, out.x).normalize();
      up.crossVectors(right, out);
      const c = Math.cos(spin) * size,
        d = Math.sin(spin) * size;
      for (const [u, v] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, -1],
        [1, 1],
        [-1, 1],
      ]) {
        const x = u * c - v * d,
          y = u * d + v * c;
        b[0].push(
          centre.x + right.x * x + up.x * y,
          centre.y + right.y * x + up.y * y,
          centre.z + right.z * x + up.z * y,
        );
        b[1].push(normal.x, normal.y, normal.z);
        b[2].push((u + 1) / 2, (v + 1) / 2);
        b[3].push(tint.r * shine, tint.g * shine, tint.b * shine);
      }
    },
    finish() {
      const mat = leafMaterial();
      for (const [position, normal, uv, color] of batches.values()) {
        const g = new T.BufferGeometry();
        g.setAttribute("position", new T.Float32BufferAttribute(position, 3));
        g.setAttribute("normal", new T.Float32BufferAttribute(normal, 3));
        g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
        g.setAttribute("color", new T.Float32BufferAttribute(color, 3));
        const mesh = new T.Mesh(g, mat);
        mesh.castShadow = mesh.receiveShadow = true;
        scene.add(mesh);
      }
    },
  };
}

/** Three stacked skirts of a spruce, and a lumpy broadleaf crown. */
function treeShapes(random: () => number) {
  const skirts = [
    [0.05, 0.5, 1],
    [0.3, 0.76, 0.74],
    [0.56, 1, 0.46],
  ].flatMap(([from, to, r]) => {
    const g = new T.ConeGeometry(r, to - from, 7, 1, true).toNonIndexed();
    g.rotateY(from * 9).translate(0, (from + to) / 2, 0);
    return Array.from(g.attributes.position.array);
  });
  const conifer = new T.BufferGeometry();
  conifer.setAttribute("position", new T.Float32BufferAttribute(skirts, 3));
  const crowns = [1, 1, 1, 0].map((detail) => {
    const g = new T.IcosahedronGeometry(1, detail);
    const { position } = g.attributes;
    // The same corner is stored once per face, so its push is looked up.
    const push = new Map<string, number>();
    for (let i = 0; i < position.count; i++) {
      const p = new T.Vector3().fromBufferAttribute(position, i);
      const key = p
        .toArray()
        .map((c) => c.toFixed(2))
        .join();
      if (!push.has(key)) push.set(key, 0.78 + random() * 0.4);
      p.multiplyScalar(push.get(key)!);
      position.setXYZ(i, p.x, p.y, p.z);
    }
    return g;
  });
  for (const g of [conifer, ...crowns]) {
    const n = g.attributes.position.count;
    const fill = (value: number, size: number) =>
      new T.BufferAttribute(new Float32Array(n * size).fill(value), size);
    // White, so each tree's own tint shows.
    g.setAttribute("color", fill(1, 3));
    g.setAttribute("kind", fill(KIND.foliage, 1));
  }
  return { conifer, crowns };
}

export function buildCircuit(
  scene: T.Scene,
  detail: Circuit,
  coach: CoachModel,
  light: Lighting,
  layout: string,
) {
  const gates = detail.edges.map((_, m) => roadSection(detail.edges, m));
  const gate = (m: number) =>
    gates[m % gates.length] ?? roadSection(detail.edges, m);
  const nearRoad = roadIndex(gates);
  const { face, block, crown, finish } = scenery(scene, light);
  let seed = detail.circuit;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const roadside = (m: number, side: Side, off: number, y = 0) => {
    const f = gate(m);
    return at(f, sign(side) * (f.width / 2 + off), y);
  };
  function local(m: number, side: Side | null, off: number) {
    const f = gate(m);
    const base = side ? roadside(m, side, off) : at(f, 0);
    const yaw = Math.atan2(-f.nz, f.nx);
    return (
      x: number,
      y: number,
      z: number,
      w: number,
      h: number,
      l: number,
      ink: string,
      kind?: Kind,
    ) => {
      const dx = side ? x * sign(side) : x;
      block(
        new T.Vector3(
          base.x + f.nx * dx - f.nz * z,
          base.y + y,
          base.z + f.nz * dx + f.nx * z,
        ),
        yaw,
        w,
        h,
        l,
        ink,
        kind,
      );
    };
  }
  const strip = (
    side: Side,
    a: number,
    b: number,
    u: number,
    v: number,
    y: number,
    ink: string,
  ) => {
    for (let i = a; i < b; i++) {
      const j = Math.min(i + 1, b);
      face(
        roadside(i, side, u, y),
        roadside(j, side, u, y),
        roadside(j, side, v, y),
        roadside(i, side, v, y),
        ink,
      );
    }
  };
  const { material, spans } = lettering([
    layout.replace("-", " ").toUpperCase(),
    "LAP TELEMETRY",
  ]);
  const words = panels(scene, material),
    mesh = panels(scene, fenceMaterial());
  const wordUv = ({ u, v0, v1 }: (typeof spans)[number]) => [
    [0, v0],
    [u, v0],
    [u, v1],
    [0, v1],
  ];
  const pale = new Set(["ice", "white", "pearl", "yellow"]);
  const dark = new T.Color("#22252b"),
    bright = new T.Color("#e9e8e3");
  const len = gates.length;
  scene.add(asphalt(gates, coach, light, detail.style?.road));
  const terrainHeight = landscape(
    scene,
    detail,
    gates,
    roadside,
    random,
    light,
  );
  for (const s of ["L", "R"] as const) {
    strip(s, 0, len, -0.11, 0.1, 0.016, "edge");
    const reach = grassReach(gates, nearRoad, s, 26);
    const grass = (u: number, v: number, y: number) => {
      for (let i = 0; i < len; i++) {
        const a = Math.min(v, reach[i]),
          b = Math.min(v, reach[(i + 1) % len]);
        if (Math.max(a, b) <= u) continue;
        face(
          roadside(i, s, u, y),
          roadside(i + 1, s, u, y),
          roadside(i + 1, s, Math.max(u, b), y),
          roadside(i, s, Math.max(u, a), y),
          "grass",
        );
      }
    };
    grass(0, 2, -0.01);
    grass(2, 11, -0.01);
    grass(11, 26, -0.09);
    const wall = detail.walls[s];
    for (let i = 1; i < wall.length; i++) {
      const [a, u, style] = wall[i - 1],
        [b, v] = wall[i];
      const n = Math.ceil((b - a) / 4.3);
      const pos = (t: number, y: number, dx = 0) =>
        roadside(a + (b - a) * t, s, u + (v - u) * t + dx, y);
      for (let j = 0; j < n; j++) {
        const t = j / n,
          r = (j + 1) / n,
          rail = style === "rail",
          h = rail ? 0.83 : 1.16;
        const panel = (low: number, high: number, ink: string, dx = 0) =>
          face(
            pos(t, low, dx),
            pos(r, low, dx),
            pos(r, high, dx),
            pos(t, high, dx),
            ink,
          );
        const ink = style === "tyres" ? (j % 2 ? "ice" : "indigo") : style;
        panel(-2, h, ink);
        panel(h - 0.05, h, rail ? "steel" : "concrete", -0.015);
        if (rail)
          for (const y of [0.22, 0.5]) panel(y, y + 0.065, "pearl", -0.02);
        else if (style !== "tyres" && (b - a) / n > 2.4) {
          // Words read left to right from the road, whichever side it is.
          const word = spans[(Math.floor(a) + j) % spans.length];
          const long = (b - a) / n;
          const high = Math.min(0.56, (long * 0.84) / word.aspect);
          const half = (high * word.aspect) / long / 2;
          const low = 0.56 - high / 2;
          // Along the panel's own straight face, not the curve it spans.
          const on = (k: number, y: number) =>
            pos(t, y, -0.03).lerp(pos(r, y, -0.03), 0.5 + k * half * sign(s));
          words.add(
            [on(-1, low), on(1, low), on(1, low + high), on(-1, low + high)],
            wordUv(word),
            pale.has(style) ? dark : bright,
          );
        }
        const m = a + (b - a) * t;
        if (
          detail.fences.some(
            ([side, start, end]) => side === s && m >= start && m < end,
          )
        ) {
          block(pos(t, 2.45), 0, 0.075, 3.3, 0.075, "steel");
          panel(3.98, 4.03, "steel");
          const u0 = m / 0.3,
            u1 = u0 + (b - a) / n / 0.3;
          mesh.add(
            [pos(t, h), pos(r, h), pos(r, 4), pos(t, 4)],
            [
              [u0, 0],
              [u1, 0],
              [u1, 9.5],
              [u0, 9.5],
            ],
          );
        }
      }
    }
  }
  for (const [s, a, b, u, v, ink] of detail.runoff) {
    // Continue the road crossfall for the first two metres, then level out.
    if (u < 2) strip(s, a, b, u, Math.min(v, 2), 0.006, ink);
    if (v > 2) strip(s, a, b, Math.max(u, 2), v, 0.006, ink);
  }
  const inks = kerbPaint[detail.style?.kerbs ?? "red"];
  for (const [s, a, b, behind] of detail.kerbs) {
    if (behind) strip(s, a, b, KERB_TO, KERB_TO + 0.95, 0.014, behind);
    if (inks.length === 3) {
      const wide = (KERB_TO - KERB_FROM) / 3;
      inks.forEach((ink, i) => {
        const from = KERB_FROM + i * wide;
        strip(s, a, b, from, from + wide, 0.035 + i * 0.004, ink);
      });
      continue;
    }
    const n = Math.max(1, Math.round((b - a) / 1.5));
    for (let i = 0; i < n; i++)
      strip(
        s,
        a + ((b - a) * i) / n,
        a + ((b - a) * (i + 1)) / n,
        KERB_FROM,
        KERB_TO,
        0.035,
        inks[i % 2],
      );
  }
  const line = gate(detail.finish),
    end = gate(detail.finish + 0.38);
  face(
    at(line, -line.width / 2, 0.016),
    at(line, line.width / 2, 0.016),
    at(end, end.width / 2, 0.016),
    at(end, -end.width / 2, 0.016),
    "white",
  );
  for (const [m, w, h, color, kind] of detail.gantries) {
    const put = local(m, null, 0);
    for (const side of [-1, 1])
      if (side > 0 || kind !== "arm")
        put(side * (w / 2 - 0.24), h / 2 - 1, 0, 0.4, h + 2, 0.45, "steel");
    put(0, h + 0.84, 0, w, 1.72, 1.2, color);
    put(0, h - 0.025, 0, w, 0.09, 1.24, "glow");
    // Three words across the face drivers see, left to right.
    const f = gate(m);
    const board = (x: number, y: number) =>
      new T.Vector3(
        f.x + f.nx * x + f.nz * 0.64,
        f.y + y,
        f.z + f.nz * x - f.nx * 0.64,
      );
    const count = w > 16 ? 3 : 2;
    for (let i = 0; i < count; i++) {
      const word = spans[i % 2];
      const high = Math.min(0.95, (w * 0.86) / count / word.aspect);
      const x = w * (0.5 - (i + 0.5) / count),
        half = (high * word.aspect) / 2,
        y = h + 0.84 - high / 2;
      words.add(
        [
          board(x + half, y),
          board(x - half, y),
          board(x - half, y + high),
          board(x + half, y + high),
        ],
        wordUv(word),
        pale.has(color) ? dark : bright,
      );
    }
    if (kind === "start")
      for (let j = -2; j <= 2; j++) {
        put(j * 0.7, 4.55, 0, 0.54, 1.5, 0.57, "carbon");
        for (let i = 0; i < 3; i++)
          put(j * 0.7, 4.1 + i * 0.42, -0.295, 0.28, 0.27, 0.08, "#7e3034");
      }
  }
  for (const [m, s, o, l, depth, y, rise, roof] of detail.stands) {
    const put = local(m, s, o),
      step = depth / 16;
    put(depth / 2, y / 2 - 5, 0, depth, y + 10, l, "concrete");
    for (let i = 0; i < 16; i++) {
      const top = y + (rise * (i + 1)) / 16;
      put(
        (i + 0.5) * step,
        (top + y) / 2 - 0.2,
        0,
        step + 0.03,
        top - y + 0.4,
        l,
        "concrete",
      );
      const groups = Math.round(l / 6.5);
      const span = l / groups;
      for (let j = 0; j < groups; j++)
        if (random() < 0.94)
          put(
            (i + 0.5) * step,
            top + 0.36,
            (j + 0.5) * span - l / 2,
            step * 0.6,
            0.8,
            span - 0.5,
            "white",
            "crowd",
          );
    }
    put(-0.18, y - 0.08, 0, 0.28, 0.29, l, "steel");
    for (let z = -l / 2 + 3; z < l / 2; z += 13) {
      const h = y + rise + 6;
      for (let i = 0; i < 16; i++)
        put(
          (i + 0.5) * step,
          y + (rise * (i + 1)) / 16 + 0.32,
          z,
          step,
          0.65,
          1.1,
          "steel",
        );
      if (roof) {
        put(depth - 0.9, h / 2, z, 0.49, h, 0.56, "steel");
        put(0.42 * depth, h - 0.53, z, depth * 1.22, 0.55, 0.44, "steel");
      }
    }
    if (roof) {
      const h = y + rise + 6;
      put(depth * 0.43, h, 0, depth * 1.27, 0.41, l + 1.8, "carbon");
      put(-depth * 0.2, h, 0, 0.32, 0.5, l + 2, light.lamps ? "glow" : "steel");
    }
  }
  for (const [m, s, o, l, w, h, kind] of detail.buildings) {
    const put = local(m, s, o);
    const house = kind === "house";
    put(w / 2, h / 2 - 3, 0, w, h + 6, l, house ? "plaster" : "concrete");
    if (kind === "tent" || house)
      put(w / 2, h + 0.3, 0, w + 1, 0.6, l + 1, house ? "tile" : "pearl");
    if (kind === "tent") continue;
    for (let y = h; y > 1; y -= 3.7) {
      put(-0.2, y - 1.6, 0, 0.55, house ? 1.3 : 2.2, l * 0.96, "glass");
      if (!house)
        put(
          -0.55,
          y,
          0,
          1.38,
          0.22,
          l + 1,
          kind === "pit" && y < 5 ? "glow" : "pearl",
        );
    }
    for (let z = -l / 2; z <= l / 2; z += house ? 3 : 5)
      put(
        -0.55,
        h / 2,
        z,
        0.27,
        h,
        house ? 1.4 : 0.24,
        house ? "plaster" : "steel",
      );
  }
  for (const [s, a, b, step, o, h] of detail.poles)
    for (let m = a; m <= b; m += step) {
      const put = local(m, s, o);
      put(0, h / 2 - 3, 0, 0.22, h + 6, 0.22, "steel");
      put(0, h, 0, 3.5, 0.95, 1.62, "glow");
    }
  for (const [m, s, o, w, h, y] of detail.screens) {
    const put = local(m, s, o);
    put(0, y / 2, 0, 0.52, y, 0.5, "steel");
    put(0, y + h / 2, 0, w, h, 0.45, "carbon");
    put(0, y + 0.22, -0.24, w, 0.35, 0.08, "red");
  }
  if (detail.forest.length) {
    const { conifer, crowns } = treeShapes(random);
    const spruce = detail.style?.trees === "conifer";
    const leaf = (
      spruce
        ? ["#2f4a29", "#38562d", "#2a4226", "#456034"]
        : ["#50692d", "#5e7633", "#476028", "#70803b"]
    ).map((hex) => new T.Color(hex));
    const spot = new T.Vector3(),
      way = new T.Vector3(),
      lean = new T.Vector3();
    const cards = leafCards(scene);
    for (const [s, a, b, off, h] of detail.forest) {
      for (let layer = 0; layer < 3; layer++)
        for (let m = a + random() * 5; m <= b; m += 2.6 + random() * 3.6) {
          const p = roadside(m, s, off + layer * 9 + random() * 5);
          // No crown hangs over any part of the track.
          if (nearRoad(p.x, p.z, 5)) continue;
          const height =
            h *
            (0.62 +
              random() * 0.45 +
              Math.sin(m * 0.11) * 0.082 +
              layer * 0.095);
          p.y = terrainHeight(p.x, p.z) - 0.4;
          const tint = leaf[Math.floor(random() * leaf.length)];
          const turn = random() * 6;
          // A few of the other kind keep either wood from looking planted.
          if (spruce !== random() < 0.14) {
            const wide = height * (0.17 + random() * 0.07);
            crown(conifer, p, turn, wide, height * 1.12, tint);
            if (!layer)
              for (let k = 0; k < 26; k++) {
                // Boughs in tiers, drooping, shorter towards the tip.
                const t = (k + random()) / 26,
                  around = k * 2.4 + turn,
                  r = wide * 1.02 * (1 - t) + 0.12;
                way.set(Math.cos(around), 0.55, Math.sin(around));
                lean.set(Math.cos(around), 0.35, Math.sin(around)).normalize();
                spot.set(
                  p.x + way.x * r * 0.72,
                  p.y + height * 1.12 * (0.09 + 0.88 * t),
                  p.z + way.z * r * 0.72,
                );
                const size = r * 0.5 + 0.32;
                cards.add(spot, way, lean, size, random() * 6, tint, 1.25);
              }
            continue;
          }
          const wide = 2.6 + height * 0.13 + random() * 1.3;
          if (!layer)
            block(
              spot.copy(p).setY(p.y + height * 0.2),
              turn,
              0.45,
              height * 0.45,
              0.45,
              "#54463a",
            );
          crown(
            crowns[Math.floor(random() * 3)],
            spot.copy(p).setY(p.y + height * 0.62),
            turn,
            wide * (layer ? 1 : 0.84),
            height * (layer ? 0.44 : 0.37),
            tint,
          );
          if (!layer)
            for (let k = 0; k < 34; k++) {
              // Spread evenly over the crown, a little inside and outside it.
              const y = 1 - (2 * (k + 0.5)) / 34,
                around = k * 2.4 + turn,
                r = Math.sqrt(1 - y * y);
              lean.set(Math.cos(around) * r, y, Math.sin(around) * r);
              const reach = 0.86 + random() * 0.3;
              spot.set(
                p.x + lean.x * wide * reach,
                p.y + height * (0.6 + 0.43 * y * reach),
                p.z + lean.z * wide * reach,
              );
              way.copy(lean).setY(lean.y + random() - 0.5);
              const size = wide * (0.34 + random() * 0.16);
              cards.add(spot, way, lean, size, random() * 6, tint, 1.35);
            }
          // A second, lower clump breaks up the outline.
          crown(
            crowns[3],
            spot.set(
              p.x + Math.cos(turn) * wide * 0.62,
              p.y + height * 0.45,
              p.z + Math.sin(turn) * wide * 0.62,
            ),
            turn,
            wide * 0.72,
            height * 0.3,
            tint,
          );
        }
    }
    cards.finish();
  }
  words.finish();
  mesh.finish();
  finish();
  const signs = new Map<number, T.MeshLambertMaterial>();
  for (const { m, side, distanceM } of detail.boards) {
    let mat = signs.get(distanceM);
    if (!mat) {
      const canvas = document.createElement("canvas");
      canvas.width = 512;
      canvas.height = 320;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#e6e5df";
      ctx.fillRect(0, 0, 512, 320);
      ctx.strokeStyle = ctx.fillStyle = "#15171a";
      ctx.lineWidth = 12;
      ctx.strokeRect(14, 14, 484, 292);
      ctx.font = '800 216px "Geist Variable", sans-serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(distanceM), 256, 165, 455);
      const map = new T.CanvasTexture(canvas);
      map.colorSpace = T.SRGBColorSpace;
      map.anisotropy = 8;
      mat = new T.MeshLambertMaterial({
        map,
        emissive: "#ffffff",
        emissiveMap: map,
        emissiveIntensity: 0.22,
      });
      signs.set(distanceM, mat);
    }
    const signBoard = new T.Mesh(new T.PlaneGeometry(1.38, 0.88), mat);
    const f = gate(m);
    signBoard.position.copy(roadside(m, side, 2.05, 0.59));
    signBoard.rotation.y = Math.atan2(f.nz, -f.nx);
    scene.add(signBoard);
  }
}
