import type { Local } from "./circuit";

const trim = "#505962";
const zinc = "#abb2b5";

/** Long elevations face the road. The short ends matter just as much at speed. */
export function building(
  put: Local,
  l: number,
  w: number,
  h: number,
  kind: string,
  tint?: string,
) {
  const { face, point } = put;
  const garage = kind === "garage";
  const cabin = h < 5.5 && w < 7;
  const roof = garage ? "carbon" : zinc;
  const wall = tint ?? (kind === "hall" ? "#d5d5cf" : "#aaa9a4");
  const accent = garage ? "#b6333a" : kind === "office" ? "#89969f" : "#375669";
  // A low skirt conceals the footings on sloping ground.
  put(w / 2, -2.83, 0, w + 0.12, 6, l + 0.12, "#747570");
  put(w / 2, 0.27, 0, w + 0.17, 0.2, l + 0.17, trim);
  put(
    w / 2,
    (h + 0.3) / 2,
    0,
    w,
    h - 0.3,
    l,
    wall,
    h > 12 ? "office" : "plain",
  );
  put(w / 2, h - 0.16, 0, w + 0.15, 0.25, l + 0.16, accent);
  put(w / 2, h + 0.015, 0, w + 0.34, 0.13, l + 0.36, roof);
  if (w < 1.6 || l < 2.8 || h < 2.1) return;
  if (garage) {
    put(w / 2 - 3, h + 0.35, 0, w + 7, 0.56, l + 0.6, roof);
    put(-6.48, h + 0.33, 0, 0.12, 0.27, l + 0.62, "pearl");
    put(-3.1, h + 0.04, 0, 0.22, 0.07, l, "glow");
  }
  const stories = Math.max(1, Math.round(h / 3.9));
  const pitch = (h - 0.68) / stories;
  const bays = Math.max(1, Math.round(l / (cabin ? 3.1 : 5.2)));
  const bay = l / bays;
  const entry = -l / 2 + bay / 2;
  for (const side of [-1, 1]) {
    const x = side < 0 ? 0 : w;
    const panel = (
      z: number,
      y: number,
      width: number,
      height: number,
      ink: string,
      out = 0.04,
    ) => {
      const p = (u: number, v: number) => point(x + side * out, v, u);
      face(
        p(z - width / 2, y),
        p(z + width / 2, y),
        p(z + width / 2, y + height),
        p(z - width / 2, y + height),
        ink,
      );
    };
    put(x + side * 0.1, h - 0.27, 0, 0.17, 0.13, l + 0.1, trim);
    for (const end of [-1, 1])
      put(
        x + side * 0.07,
        h / 2,
        end * (l / 2 - 0.12),
        0.14,
        h - 0.37,
        0.15,
        zinc,
      );
    for (let i = 0; i < bays; i++) {
      const z = entry + bay * i;
      if (i) panel(z - bay / 2, 0.36, 0.065, h - 0.66, "#8c9191");
      if (garage && side < 0) {
        put(-0.42, h - 0.78, z, 0.78, 1, bay - 0.04, "glass");
        put(-2.95, h - 0.12, z - bay / 2, 5.9, 0.25, 0.16, trim);
      }
      for (let j = 0; j < Math.min(3, stories); j++) {
        const bottom = 0.36 + j * pitch;
        if (!j && !i && side < 0 && !garage) {
          const tall = Math.min(2.26, pitch - 0.04);
          put(-0.06, bottom + tall / 2, z, 0.17, tall, 1.28, trim);
          panel(z, bottom + 0.04, 1.11, tall - 0.12, zinc, 0.16);
          panel(z, bottom + tall * 0.46, 0.84, tall * 0.43, "glass", 0.18);
          put(
            -0.205,
            bottom + tall * 0.43,
            z + 0.39,
            0.08,
            0.065,
            0.22,
            "carbon",
          );
          put(-0.32, -0.64, z, 0.67, 2, 1.52, "concrete");
          put(-0.79, -0.85, z, 0.34, 2, 1.52, "concrete");
          put(-0.32, bottom + tall + 0.04, z, 0.78, 0.09, 1.55, trim);
          continue;
        }
        if (!j && garage) {
          // Alternating shutter positions give the bays depth under the canopy.
          const door = bay - 0.34;
          panel(z, bottom, door, pitch - 0.16, "#202529");
          const open = i % 3 === 0 ? 0.12 : 0.56;
          panel(
            z,
            bottom + pitch * open,
            door - 0.16,
            pitch * (1 - open) - 0.18,
            "#777e83",
            0.065,
          );
          for (let k = open; k < 0.93; k += 0.1)
            panel(z, bottom + pitch * k, door - 0.13, 0.047, trim, 0.08);
          put(
            x + side * 0.12,
            bottom + pitch - 0.19,
            z,
            0.42,
            0.24,
            bay,
            accent,
          );
          continue;
        }
        const glass = bay * (cabin ? 0.61 : 0.91),
          high = pitch * (cabin ? 0.48 : 0.6),
          sill = bottom + pitch * 0.28;
        panel(z, sill - 0.09, glass + 0.18, high + 0.18, trim);
        panel(z, sill, glass, high, "glass", 0.065);
        panel(z, sill, 0.075, high, zinc, 0.08);
        panel(z, sill + high - 0.12, glass, 0.12, "#273039", 0.09);
        if (cabin)
          put(x + side * 0.12, sill - 0.07, z, 0.22, 0.1, glass + 0.24, zinc);
      }
    }
  }
  for (const end of [-1, 1]) {
    const z = (end * l) / 2;
    const width = Math.min(w * 0.61, 4.5);
    for (let i = 0; i < Math.min(3, stories); i++) {
      const y = 0.36 + (i + 0.52) * pitch;
      put(w / 2, y, z, width + 0.2, pitch * 0.5, 0.1, trim);
      put(w / 2, y, z + end * 0.06, width, pitch * 0.5 - 0.16, 0.07, "glass");
      put(w / 2, y, z + end * 0.11, 0.09, pitch * 0.5, 0.06, zinc);
    }
    for (const x of [0.15, w - 0.15])
      put(x, h / 2, z + end * 0.045, 0.13, h, 0.13, trim);
  }
  // Condenser and weather hood, clear of the screen's supports at mid-roof.
  if (l > 6) {
    const z = l / 2 - 1.6;
    const y = h + (garage ? 0.72 : 0.18);
    put(w / 2, y, z, 1.36, 0.18, 1.65, trim);
    put(w / 2, y + 0.46, z, 1.16, 0.8, 1.46, "#bbbdb9");
    put(w / 2, y + 0.88, z, 1.22, 0.09, 1.52, zinc);
    for (let k = 0; k < 4; k++)
      for (const side of [-1, 1]) {
        const x = w / 2 + side * 0.591,
          v = y + 0.21 + k * 0.14;
        face(
          point(x, v, z - 0.59),
          point(x, v, z + 0.59),
          point(x, v + 0.08, z + 0.59),
          point(x, v + 0.08, z - 0.59),
          trim,
        );
      }
  }
}

export function marquee(
  put: Local,
  l: number,
  w: number,
  eave: number,
  bays: number,
) {
  const pitch = l / bays;
  for (let i = 0; i <= bays; i++) {
    const z = i * pitch - l / 2;
    put(0, eave / 2, z, 0.13, eave, 0.14, zinc);
    put(0, 0.35, z, 0.29, 0.5, 0.3, "concrete");
    put(w, eave / 2, z, 0.17, eave, 0.14, zinc);
    if (i === bays) break;
    put(0, eave - 0.15, z + pitch / 2, 0.17, 0.33, pitch, "pearl");
    put(
      w,
      eave * 0.58,
      z + pitch / 2,
      0.12,
      eave * 0.47,
      pitch * 0.68,
      "#687479",
    );
    for (const offset of [-0.17, 0, 0.17])
      put(
        w + 0.07,
        eave * 0.58,
        z + pitch * (0.5 + offset),
        0.05,
        eave * 0.49,
        0.1,
        "pearl",
      );
    put(0.22, 0.62, z + pitch / 2, 0.16, 1.05, pitch - 0.32, "plaster");
    put(0.22, 1.16, z + pitch / 2, 0.27, 0.11, pitch - 0.23, "pearl");
    put(
      w * 0.61,
      eave * 0.58,
      z + pitch / 2,
      0.18,
      eave * 0.52,
      pitch - 0.4,
      "glass",
    );
  }
  for (const end of [-1, 1]) {
    const z = end * (l / 2 + 0.11);
    put(w / 2, eave - 0.1, z, w + 0.22, 0.21, 0.08, "#b5b6b1");
    put(w / 2, eave * 0.53, z, w * 0.63, eave * 0.52, 0.06, "#657379");
    for (let i = -1; i <= 1; i++)
      put(
        w * (0.5 + i * 0.16),
        eave * 0.53,
        z + end * 0.04,
        0.09,
        eave * 0.53,
        0.04,
        "pearl",
      );
  }
}

/** Face the sign towards approaching cars, with the service truss exposed behind it. */
export function gantry(
  put: Local,
  shift: number,
  w: number,
  h: number,
  tall: number,
  color: string,
  kind?: string,
) {
  const { point, face } = put;
  const span = kind === "truss" ? w / 2 : w;
  const bottom = h - 0.02,
    top = bottom + tall;
  for (const side of [-1, 1]) {
    if (kind === (side > 0 ? "rightArm" : "arm")) continue;
    const x = shift + side * (w / 2 - 0.24);
    put(x, -0.57, 0.14, 0.95, 2.7, 1.98, "concrete");
    put(x, 0.8, 0.14, 0.77, 0.15, 1.78, trim);
    for (const z of [-0.39, 0.74])
      put(x, h / 2 + 0.24, z, 0.26, h - 0.32, 0.28, "steel");
    for (let i = 0; i < 4; i++) {
      const lo = 0.84 + (i * (h - 0.84)) / 4,
        hi = lo + (h - 0.84) / 4;
      for (const dx of [-0.11, 0.11]) {
        const brace = (k: number, z: number) => point(x + dx, k, z);
        const a = i % 2 ? 0.74 : -0.39,
          b = 0.35 - a;
        face(
          brace(lo, a),
          brace(lo + 0.21, a),
          brace(hi, b),
          brace(hi - 0.21, b),
          zinc,
        );
      }
    }
  }
  put(shift, bottom + tall / 2, -0.48, span, tall, 0.24, color);
  for (const k of [top, bottom]) {
    put(shift, k, 0.14, w + 0.12, 0.105, 1.68, trim);
    put(shift, k, -0.7, span + 0.16, 0.065, 0.09, zinc);
    put(shift, k, 0.9, w, 0.16, 0.17, "steel");
  }
  const bays = Math.ceil(w / 2.1);
  for (let i = 0; i <= bays; i++) {
    const x = shift + w * (i / bays - 0.5);
    put(x, bottom + tall / 2, 0.84, 0.105, tall, 0.12, "steel");
    if (i === bays) break;
    const u = i % 2 ? top : bottom,
      v = i % 2 ? bottom : top;
    for (const z of kind === "truss" ? [-0.31, 0.84] : [0.84]) {
      const end = x + w / bays;
      face(
        point(x - 0.09, u, z),
        point(x + 0.09, u, z),
        point(end + 0.09, v, z),
        point(end - 0.09, v, z),
        zinc,
      );
    }
    if (i % 2 === 0) {
      put(x + 0.45, bottom - 0.09, 0.02, 0.9, 0.09, 0.43, "carbon");
      put(x + 0.45, bottom - 0.15, 0.02, 0.77, 0.04, 0.32, "glow");
    }
  }
  for (const side of [-1, 1]) {
    const x = shift + (side * span) / 2;
    put(x, bottom + tall / 2, -0.5, 0.105, tall, 0.33, trim);
    put(
      x - side * 0.29,
      bottom + tall / 2,
      -0.61,
      0.14,
      tall - 0.12,
      0.04,
      "pearl",
    );
  }
  return span;
}

export function mast(put: Local, h: number, width: number, night: boolean) {
  const { face, point } = put;
  put(0, h / 2 - 3, 0, 0.2, h + 6, 0.2, night ? "pearl" : "steel");
  put(0, -0.1, 0, 0.39, 1.8, 0.39, "concrete");
  if (width < 0.5) {
    put(0, h, 0, width, 0.19, width, trim);
    return;
  }
  // Inclined banks of reflectors, with dark dividers even under floodlights.
  const tall = Math.min(1.05, width * 0.42);
  const cells = Math.ceil(width / 0.7);
  const at = (x: number, y: number, d: number) =>
    point(x, h + y * tall, 0.55 * y * tall + d);
  put(0, h, 0.21, width, 0.12, 0.17, trim);
  for (const side of [-1, 1]) {
    const lamp = (x: number, y: number) => at(x, y, side * 0.075);
    face(
      lamp(-width / 2, -0.5),
      lamp(width / 2, -0.5),
      lamp(width / 2, 0.5),
      lamp(-width / 2, 0.5),
      trim,
    );
    for (let i = 0; i < cells; i++) {
      const left = width * (i / cells - 0.5) + 0.035,
        right = left + width / cells - 0.07;
      const lens = (x: number, y: number) => at(x, y, side * 0.09);
      face(
        lens(left, -0.42),
        lens(right, -0.42),
        lens(right, 0.42),
        lens(left, 0.42),
        "glow",
      );
    }
  }
}

export function flag(
  put: Local,
  w: number,
  h: number,
  drop: number,
  ink: string,
  phase: number,
) {
  const { point, face } = put;
  put(0, h / 2 - 3, 0, 0.075, h + 6, 0.075, "steel");
  put(0, h + 0.04, 0, 0.12, 0.13, 0.12, zinc);
  const cloth = (t: number, edge: number) =>
    point(
      w * t,
      h - drop * edge - 0.16 * t + 0.06 * Math.sin(t * 7 + phase),
      w * 0.1 * Math.sin(t * 8 + edge * 0.5 + phase) * t,
    );
  for (let i = 0; i < 7; i++) {
    const a = i / 7,
      b = (i + 1) / 7;
    face(cloth(a, 0), cloth(b, 0), cloth(b, 1), cloth(a, 1), ink);
  }
}

export function crane(
  put: Local,
  w: number,
  l: number,
  h: number,
  paint = "yellow",
) {
  const { point, face } = put;
  const x = w - 1.6;
  put(x, 0.86, 0, 3.2, 0.72, l, trim);
  for (const sign of [-1, 1]) {
    const z = sign * l * 0.33;
    const r = Math.min(l * 0.15, 0.54);
    for (const side of [-1, 1]) {
      const axle = x + side * 1.35;
      const wheel = (i: number, offset: number, radius: number) =>
        point(
          axle + side * offset,
          r * 0.92 + radius * Math.cos((i * Math.PI) / 6),
          z + radius * Math.sin((i * Math.PI) / 6),
        );
      for (let i = 0; i < 12; i++) {
        face(
          wheel(i, -0.31, r),
          wheel(i, 0.31, r),
          wheel(i + 1, 0.31, r),
          wheel(i + 1, -0.31, r),
          "carbon",
        );
        face(
          wheel(i, 0.31, r),
          wheel(i, 0.31, r * 0.48),
          wheel(i + 1, 0.31, r * 0.48),
          wheel(i + 1, 0.31, r),
          "ink",
        );
        face(
          wheel(i, 0.31, r * 0.48),
          wheel(i + 1, 0.31, r * 0.48),
          wheel(0, 0.31, 0),
          wheel(0, 0.31, 0),
          "steel",
        );
      }
    }
    put(x, 1.25, sign * l * 0.43, 3.24, 0.22, l * 0.12, "yellow");
  }
  put(x, 1.66, 0, 2.9, 0.94, 0.86 * l, paint);
  put(x + 0.68, 2.27, 0, 1.44, 0.34, 0.72 * l, trim);
  const cab = Math.min(l * 0.32, 1.35);
  put(x - 0.78, 2.6, -l * 0.23, 1.25, 1.34, cab, "glass");
  put(x - 0.78, 3.34, -l * 0.23, 1.38, 0.14, cab + 0.15, paint);
  const joint = (t: number, y: number) =>
    [x + (1 - x) * t, 1.9 + (h - 2.9) * y] as const;
  const elbow = joint(0.62, 0.78);
  const beam = (
    a: readonly number[],
    b: readonly number[],
    width: number,
    ink: string,
  ) => {
    const corner = ([u, v]: readonly number[], dx: number, dz: number) =>
      point(u + width * dx, v + width * dx * 0.4, width * dz);
    for (const s of [-1, 1]) {
      face(
        corner(a, s, 1),
        corner(a, s, -1),
        corner(b, s, -1),
        corner(b, s, 1),
        ink,
      );
      face(
        corner(a, -1, s),
        corner(a, 1, s),
        corner(b, 1, s),
        corner(b, -1, s),
        ink,
      );
    }
  };
  beam(joint(0, 0), elbow, 0.31, paint);
  beam(joint(0.47, 0.59), joint(0.66, 0.8), 0.37, trim);
  beam(elbow, joint(1, 1), 0.2, paint);
  beam([x - 1, 1.8], joint(0.36, 0.45), 0.12, "steel");
  beam([x + 0.5, 2], joint(0.53, 0.69), 0.065, trim);
  put(1, h - 0.98, 0, 1.75, 0.28, 1.68, paint);
  put(1, h - 0.43, 0, 1.45, 0.84, 1.32, "glass");
  put(1, h, 0, 1.58, 0.12, 1.5, trim);
  put(0.23, h - 0.45, 0, 0.44, 0.36, 0.38, "carbon");
}

/** Spielberg's two bronze domes and wheel mark one sculpture. Sections run
 * along the body, then down each leg, and out to the tips of the horns. */
export function monument(
  point: Local["point"],
  face: Local["face"],
  radius: number,
) {
  const ring = (i: number, r: number, z: number) => {
    const a = (i * Math.PI) / 32;
    return point(Math.cos(a) * r, Math.sin(a) * r, z);
  };
  for (let i = 0; i < 64; i++) {
    for (const s of [-1, 1]) {
      const z = s * 0.49,
        r = radius + s * 0.57;
      face(
        ring(i, radius - 0.57, z),
        ring(i, radius + 0.57, z),
        ring(i + 1, radius + 0.57, z),
        ring(i + 1, radius - 0.57, z),
        zinc,
      );
      face(
        ring(i, r, -0.49),
        ring(i, r, 0.49),
        ring(i + 1, r, 0.49),
        ring(i + 1, r, -0.49),
        "steel",
      );
    }
  }
  type Section = [number, number, number, number, number];
  const loft = (axis: "x" | "y" | "z", rows: Section[], ink = "#72462f") => {
    const vertex = ([x, y, z, a, b]: Section, i: number) => {
      const u = a * Math.cos((i * Math.PI) / 4),
        v = b * Math.sin((i * Math.PI) / 4);
      if (axis === "x") return point(x, y + u, z + v);
      if (axis === "y") return point(x + u, y, z + v);
      return point(x + u, y + v, z);
    };
    for (let i = 0; i < 8; i++)
      for (let j = 1; j < rows.length; j++) {
        const a = rows[j - 1],
          b = rows[j];
        face(
          vertex(a, i),
          vertex(a, i + 1),
          vertex(b, i + 1),
          vertex(b, i),
          ink,
        );
      }
  };
  loft("z", [
    [0, 1, -9, 0, 0],
    [0, 1, -7, 3.8, 4],
    [0, 0.8, -3, 3.4, 4],
    [0, 1, 1, 4.2, 5],
    [0, 1.3, 4, 4.5, 5.7],
    [0, 0.4, 6, 3.1, 3.9],
    [0, -0.3, 8, 2.9, 3.2],
    [0, -2, 10, 1.91, 1.58],
    [0, -2.3, 10.6, 1.85, 1.32],
    [0, -2.3, 10.7, 0, 0],
  ]);
  for (const s of [-1, 1]) {
    loft(
      "x",
      [
        [1.6 * s, 1.5, 7, 1.1, 1],
        [4.3 * s, 2.7, 6, 0, 0],
      ],
      "#583726",
    );
    loft(
      "x",
      [
        [2 * s, 0.4, 7, 1.1, 1],
        [4 * s, 0, 7.5, 0.9, 0.82],
        [6 * s, 0.7, 8.5, 0.61, 0.58],
        [7 * s, 3.6, 10, 0, 0],
      ],
      "#9f7150",
    );
    for (const leg of [-1, 1]) {
      const z = leg * 5,
        step = s * leg;
      loft(
        "y",
        [
          [2 * s, 1, z, 0, 0],
          [2.5 * s, -1, z, 1.7, 2.3],
          [2.4 * s, -5, z - leg, 1.35, 1.7],
          [2.5 * s, -7, z - 1 + step, 0.94, 1.04],
          [3 * s, -10, z + step * 2, 0.72, 0.82],
          [3 * s, -11.8, z + step * 2, 0.98, 1.22],
          [3 * s, -15, z + step * 2, 0.98, 1.22],
        ],
        "#613f30",
      );
    }
  }
}

export function ferrisWheel(
  point: Local["point"],
  face: Local["face"],
  radius: number,
  cabins: number,
  accent: string,
  spokes: string,
) {
  const size = Math.min(2.9, (Math.PI * radius * 1.1) / cabins);
  const rim = (i: number, r: number, z = 0) => {
    const a = (2 * Math.PI * i) / cabins;
    return point(r * Math.cos(a), r * Math.sin(a), z);
  };
  // The axle caps and the suspended cabins share a bevelled cross section.
  const drum = (
    x: number,
    y: number,
    r: number,
    depth: number,
    hub: boolean,
  ) => {
    const edge = (i: number, scale: number, z: number) => {
      const a = ((i + 0.5) * Math.PI) / 4;
      return point(x + Math.cos(a) * r * scale, y + Math.sin(a) * r * scale, z);
    };
    for (let i = 0; i < 8; i++) {
      const paint = hub || i % 4 === 1 ? accent : "glass";
      face(
        edge(i, 1, depth),
        edge(i + 1, 1, depth),
        edge(i + 1, 1, -depth),
        edge(i, 1, -depth),
        paint,
      );
      for (const side of [-1, 1]) {
        const a = side * depth,
          b = a * 1.12;
        face(
          edge(i, 1, a),
          edge(i + 1, 1, a),
          edge(i + 1, 0.78, b),
          edge(i, 0.78, b),
          accent,
        );
        const middle = edge(0, 0, b);
        face(
          edge(i, 0.78, b),
          edge(i + 1, 0.78, b),
          middle,
          middle,
          hub ? "steel" : "glass",
        );
      }
    }
  };
  drum(0, 0, size * 1.1, size * 1.16, true);
  for (let i = 0; i < cabins; i++) {
    const a = (2 * Math.PI * i) / cabins;
    drum(
      radius * Math.cos(a),
      radius * Math.sin(a) - size * 0.39,
      size * 0.65,
      size * 0.52,
      false,
    );
    for (const end of [-1, 1]) {
      const z = end * size * 0.61;
      face(
        rim(i, radius, z),
        rim(i + 1, radius, z),
        rim(i + 1, radius - 0.38, z),
        rim(i, radius - 0.38, z),
        "steel",
      );
      face(
        point(0, 0, z),
        rim(i - 0.025, radius, z),
        rim(i + 0.025, radius, z),
        point(0, 0, z),
        spokes,
      );
    }
  }
  for (const end of [-1, 1]) {
    const z = end * size;
    for (const side of [-1, 1]) {
      const foot = side * radius * 0.42;
      face(
        point(-0.56, 0, z),
        point(0.56, 0, z),
        point(foot + 0.72, -radius - 6, z * 1.8),
        point(foot - 0.72, -radius - 6, z * 1.8),
        accent,
      );
      face(
        point(0, 0, z - 0.46),
        point(0, 0, z + 0.46),
        point(foot, -radius - 6, z * 1.8 + 0.55),
        point(foot, -radius - 6, z * 1.8 - 0.55),
        "steel",
      );
    }
  }
}
