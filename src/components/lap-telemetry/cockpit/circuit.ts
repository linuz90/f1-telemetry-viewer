import * as T from "three";
import { roadSection, type CoachModel } from "../../../analysis/lapCoach";
import { asphalt, landscape } from "./surface";
import type { Lighting } from "./lighting";

type Side = "L" | "R";
type Span = [Side, number, number];
type Placement = [number, Side, number, number, number, number];
export interface Circuit {
  circuit: number;
  length: number;
  edges: number[][];
  kerbs: Span[];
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

const paint: Record<string, string> = {
  red: "#963847",
  ice: "#8997ae",
  ink: "#2e3745",
  berry: "#733e61",
  yellow: "#bf8644",
  blue: "#465892",
  navy: "#233d64",
  indigo: "#48426e",
  rail: "#425368",
  stone: "#364151",
  gravel: "#444853",
  wine: "#533c52",
  paint: "#803644",
  green: "#136258",
  steel: "#506077",
  pearl: "#8090a1",
  carbon: "#1b273b",
  grass: "#142b2e",
  white: "#c9ced6",
  kerb: "#b43749",
  glow: "#ffebc5",
  edge: "#c7dafa",
};

type Gate = ReturnType<typeof roadSection>;
const sign = (side: Side) => (side === "L" ? 1 : -1);

/** How far grass may run out from each white line, metre by metre, before
 * it would reach another part of the track (a hairpin's other leg, a
 * parallel straight) and paint over it. */
function grassReach(gates: Gate[], side: Side, max: number) {
  const n = gates.length,
    cell = 8,
    grid = new Map<string, number[]>();
  const key = (x: number, z: number) =>
    `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
  gates.forEach((g, m) => {
    const k = key(g.x, g.z);
    grid.get(k)?.push(m) ?? grid.set(k, [m]);
  });
  const onRoad = (m: number, x: number, z: number) => {
    const cx = Math.floor(x / cell),
      cz = Math.floor(z / cell);
    for (let i = cx - 2; i <= cx + 2; i++)
      for (let j = cz - 2; j <= cz + 2; j++)
        for (const k of grid.get(`${i},${j}`) ?? []) {
          const gap = Math.abs(k - m);
          if (Math.min(gap, n - gap) < 80) continue;
          const g = gates[k];
          if (Math.hypot(g.x - x, g.z - z) < g.width / 2 + 1.5) return true;
        }
    return false;
  };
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
  const graded = new Map<string, T.Color>();
  const shade = (ink: string) => {
    const hex = paint[ink] ?? ink;
    let c = graded.get(hex);
    if (!c) graded.set(hex, (c = light.grade(hex)));
    return c;
  };
  const batches = new Map<number, { positions: number[]; colors: number[] }>();
  const color = new T.Color();
  const cube = new T.BoxGeometry().toNonIndexed(),
    crown = new T.IcosahedronGeometry();
  function batch(p: T.Vector3) {
    const id = Math.floor(p.x / 170) * 1000 + Math.floor(p.z / 170);
    let b = batches.get(id);
    if (!b) {
      b = { positions: [], colors: [] };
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
    if (ink === "glow") color.multiplyScalar(1 + 0.6 * light.lamps);
    for (const p of [a, b, c, a, c, d]) {
      buf.positions.push(p.x, p.y, p.z);
      buf.colors.push(color.r, color.g, color.b);
    }
  }
  const v = new T.Vector3();
  function block(
    p: T.Vector3,
    yaw: number,
    w: number,
    h: number,
    l: number,
    ink: string,
    tree = false,
    tilt = 0,
  ) {
    const buf = batch(p);
    const { position, normal } = (tree ? crown : cube).attributes;
    const cos = Math.cos(yaw),
      sin = Math.sin(yaw);
    color.copy(shade(ink));
    for (let i = 0; i < position.count; i++) {
      v.fromBufferAttribute(position, i);
      const x = v.x * w - v.y * h * tilt,
        z = v.z * l;
      buf.positions.push(
        p.x + x * cos + z * sin,
        p.y + v.y * h,
        p.z + z * cos - x * sin,
      );
      v.fromBufferAttribute(normal, i);
      const shine =
        ink === "glow"
          ? 0.9 + 1.5 * light.lamps
          : 0.74 + 0.25 * v.y + 0.15 * (v.x * cos + v.z * sin);
      buf.colors.push(color.r * shine, color.g * shine, color.b * shine);
    }
  }
  function finish() {
    const mat = new T.MeshBasicMaterial({
      vertexColors: true,
      side: T.DoubleSide,
    });
    for (const { positions, colors } of batches.values()) {
      const g = new T.BufferGeometry();
      g.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
      g.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
      scene.add(new T.Mesh(g, mat));
    }
    cube.dispose();
    crown.dispose();
  }
  return { face, block, finish };
}

export function buildCircuit(
  scene: T.Scene,
  detail: Circuit,
  coach: CoachModel,
  light: Lighting,
) {
  const gates = detail.edges.map((_, m) => roadSection(detail.edges, m));
  const gate = (m: number) =>
    gates[m % gates.length] ?? roadSection(detail.edges, m);
  const { face, block, finish } = scenery(scene, light);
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
      tilt = 0,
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
        false,
        tilt,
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
  const len = gates.length;
  scene.add(asphalt(gates, coach, light));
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
    const reach = grassReach(gates, s, 26);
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
        panel(-2, h, style === "blue" && j % 2 ? "ice" : style);
        panel(h - 0.05, h, rail ? "steel" : "pearl", -0.015);
        if (rail)
          for (const y of [0.22, 0.5]) panel(y, y + 0.065, "pearl", -0.02);
        else if (j % 2 === 0) {
          const put = local(
            a + ((b - a) * (j + 0.5)) / n,
            s,
            u + ((v - u) * (j + 0.5)) / n - 0.08,
          );
          for (let k = 0; k < 3; k++)
            put(0, 0.54, k * 0.24 - 0.58, 0.068, 0.64, 0.12, "pearl");
          put(0, 0.54, 0.73, 0.05, 0.13, 1.35, "pearl");
        }
        if (
          detail.fences.some(
            ([side, start, end]) =>
              side === s && a + (b - a) * t >= start && a + (b - a) * t < end,
          )
        ) {
          block(pos(t, 2.2), 0, 0.072, 2.85, 0.072, "steel");
          for (const y of [2.28, 3.54]) panel(y, y + 0.043, "steel");
        }
      }
    }
  }
  for (const [s, a, b, u, v, ink] of detail.runoff) {
    // Continue the road crossfall for the first two metres, then level out.
    if (u < 2) strip(s, a, b, u, Math.min(v, 2), 0.006, ink);
    if (v > 2) strip(s, a, b, Math.max(u, 2), v, 0.006, ink);
  }
  for (const [s, a, b] of detail.kerbs) {
    strip(s, a, b, 1.28, 2.05, 0.021, "green");
    const n = Math.round((b - a) / 1.8);
    for (let i = 0; i < n; i++)
      strip(
        s,
        a + ((b - a) * i) / n,
        a + ((b - a) * (i + 1)) / n,
        0.09,
        1.34,
        0.04,
        i % 2 ? "white" : "kerb",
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
    const stripe = color === "ice" || color === "yellow" ? "carbon" : "pearl";
    for (let x = -w * 0.4; x <= w * 0.41; x += w * 0.28) {
      for (const dx of [-0.42, 0, 0.42])
        put(x + dx, h + 0.87, -0.627, 0.22, 0.85, 0.042, stripe, -0.42);
      put(x + 1.6, h + 0.87, -0.627, 1.63, 0.18, 0.04, stripe);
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
    put(depth / 2, y / 2 - 5, 0, depth, y + 10, l, "carbon");
    for (let i = 0; i < 16; i++) {
      const top = y + (rise * (i + 1)) / 16;
      put(
        (i + 0.5) * step,
        (top + y) / 2 - 0.2,
        0,
        step + 0.03,
        top - y + 0.4,
        l,
        i % 3 ? "steel" : "pearl",
      );
      const groups = Math.round(l / 5);
      const span = l / groups;
      for (let j = 0; j < groups; j++)
        put(
          (i + 0.5) * step,
          top + 0.29,
          (j + 0.5) * span - l / 2,
          step * 0.83,
          0.63,
          span - 0.39,
          ["carbon", "#263348", "#303b51", "#364458"][Math.floor(random() * 4)],
        );
    }
    put(-0.18, y - 0.08, 0, 0.28, 0.29, l, "glow");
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
      put(-depth * 0.2, h, 0, 0.32, 0.5, l + 2, "glow");
    }
  }
  for (const [m, s, o, l, w, h, kind] of detail.buildings) {
    const put = local(m, s, o);
    put(w / 2, h / 2 - 3, 0, w, h + 6, l, "ink");
    for (let y = h; y > 0; y -= 3.7) {
      put(-0.2, y - 1.6, 0, 0.55, 2.4, l, "carbon");
      put(-0.55, y, 0, 1.38, 0.22, l + 1, kind === "pit" ? "glow" : "pearl");
    }
    for (let z = -l / 2; z < l / 2; z += 5)
      put(-0.55, h / 2, z, 0.27, h, 0.24, "steel");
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
  for (const [s, a, b, off, h] of detail.forest) {
    for (let layer = 0; layer < 3; layer++)
      for (let m = a + random() * 5; m <= b; m += 2.6 + random() * 3.6) {
        const p = roadside(m, s, off + layer * 9 + random() * 5);
        const height =
          h *
          (0.6 + random() * 0.41 + Math.sin(m * 0.11) * 0.082 + layer * 0.095);
        p.y = terrainHeight(p.x, p.z) + 0.32 * height;
        block(
          p,
          random() * 4,
          4 + random() * 3,
          height * 0.84,
          4.6 + random() * 3,
          ["#172a37", "#192c3d", "#213747", "#263b49"][
            Math.floor(random() * 4)
          ],
          true,
        );
      }
  }
  finish();
  const signs = new Map<number, T.MeshBasicMaterial>();
  for (const { m, side, distanceM } of detail.boards) {
    let mat = signs.get(distanceM);
    if (!mat) {
      const canvas = document.createElement("canvas");
      canvas.width = 512;
      canvas.height = 320;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#05070a";
      ctx.fillRect(0, 0, 512, 320);
      ctx.strokeStyle = ctx.fillStyle = "#ffffff";
      ctx.lineWidth = 12;
      ctx.strokeRect(14, 14, 484, 292);
      ctx.font = '800 216px "Geist Variable", sans-serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(distanceM), 256, 165, 455);
      const map = new T.CanvasTexture(canvas);
      map.colorSpace = T.SRGBColorSpace;
      map.anisotropy = 8;
      mat = new T.MeshBasicMaterial({ map });
      signs.set(distanceM, mat);
    }
    const signBoard = new T.Mesh(new T.PlaneGeometry(1.38, 0.88), mat);
    const f = gate(m);
    signBoard.position.copy(roadside(m, side, 2.05, 0.59));
    signBoard.rotation.y = Math.atan2(f.nz, -f.nx);
    scene.add(signBoard);
  }
}
