import * as T from "three";
import type { Circuit, Local } from "./circuit";
import type { Lighting } from "./lighting";
import { VEIL, veilOver, veilUniforms, withoutNormals } from "./world";

// One still for every screen. Keep the timing column usable on narrow pylons.
export function broadcast(title: string, track: Circuit, light: Lighting) {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 576;
  const ctx = canvas.getContext("2d")!;
  const sky = ctx.createLinearGradient(360, 0, 950, 520);
  sky.addColorStop(0, "#172751");
  sky.addColorStop(0.65, "#176598");
  sky.addColorStop(1, "#23b8c2");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 1024, 576);
  ctx.transform(1, 0, -0.5, 1, 0, 0);
  for (let x = 360; x < 1400; x += 60) {
    ctx.fillStyle = "#ffffff0c";
    ctx.fillRect(x, 0, 12, 576);
  }
  ctx.resetTransform();
  const label = (
    text: string,
    x: number,
    y: number,
    size: number,
    width: number,
    color = "#ffffff",
  ) => {
    ctx.font = `800 ${size}px "Geist Variable", sans-serif`;
    ctx.fillStyle = color;
    ctx.fillText(text, x, y, width);
  };
  ctx.fillStyle = "#111725";
  ctx.fillRect(0, 0, 304, 576);
  ctx.fillStyle = "#ec3146";
  ctx.fillRect(0, 0, 304, 85);
  label("INTERVAL", 26, 60, 48, 255);
  const colors = [
    "#48ead3",
    "#ff9941",
    "#ff4356",
    "#ac93ff",
    "#ff9941",
    "#48ead3",
    "#f3df44",
  ];
  colors.forEach((color, i) => {
    const y = 94 + 68 * i;
    ctx.fillStyle = i % 2 ? "#1a2539" : "#243149";
    ctx.fillRect(8, y, 288, 62);
    ctx.fillStyle = color;
    ctx.fillRect(67, y + 5, 9, 52);
    label(String(i + 1), 22, y + 45, 41, 38);
    label(["28", "51", "17", "36", "09", "86", "42"][i], 88, y + 45, 40, 58);
    label(
      ["LEAD", "+0.482", "+1.093", "+2.640", "+3.871", "+4.522", "+5.180"][i],
      158,
      y + 44,
      32,
      126,
      "#c9e2f5",
    );
  });
  label(title, 341, 88, 78, 643);
  label("CIRCUIT", 344, 540, 36, 250, "#a1faff");
  label((track.length / 1000).toFixed(3) + " KM", 759, 540, 41, 238);
  const path = track.edges.filter((_, i) => i % 6 === 0);
  const xs = path.map((p) => p[0]),
    zs = path.map((p) => p[2]);
  const x = Math.min(...xs),
    z = Math.min(...zs);
  const width = Math.max(...xs) - x,
    height = Math.max(...zs) - z;
  const scale = Math.min(582 / width, 304 / height);
  const points = path.map(
    ([px, , pz]) =>
      [
        661 + (px - x - width / 2) * scale,
        294 + (pz - z - height / 2) * scale,
      ] as const,
  );
  ctx.beginPath();
  points.forEach(([u, v]) => ctx.lineTo(u, v));
  ctx.closePath();
  ctx.lineJoin = "round";
  ctx.lineWidth = 28;
  ctx.strokeStyle = "#10213d";
  ctx.stroke();
  ctx.lineWidth = 13;
  ctx.strokeStyle = "#fff";
  ctx.stroke();
  colors.forEach((color, i) => {
    const [u, v] = points[Math.floor(points.length * (0.78 - i * 0.045))];
    ctx.beginPath();
    ctx.arc(u, v, 16, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = "#121727";
    ctx.stroke();
  });
  // Bake cabinet seams into the mip chain so they disappear with distance.
  ctx.fillStyle = "#05091442";
  for (let x = 0; x < 1024; x += 64) ctx.fillRect(x, 0, 2, 576);
  for (let y = 0; y < 576; y += 64) ctx.fillRect(0, y, 1024, 2);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 8;
  const mat = new T.MeshLambertMaterial({
    map,
    color: 0x626262,
    emissive: 0xffffff,
    emissiveMap: map,
    emissiveIntensity: light.lamps ? 1.15 : 1.55,
    flatShading: true,
    // At the far end of a straight the cabinet can share the LEDs' depth.
    polygonOffset: true,
    polygonOffsetUnits: -2,
  });
  mat.onBeforeCompile = (shader) => {
    withoutNormals(shader);
    Object.assign(shader.uniforms, veilUniforms(light));
    shader.vertexShader =
      "varying vec3 vWorld;\n" +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvWorld=position;",
      );
    shader.fragmentShader =
      VEIL +
      "varying vec3 vWorld;\n" +
      shader.fragmentShader.replace("#include <fog_fragment>", veilOver);
  };
  return mat;
}

export function screen(
  put: Local,
  w: number,
  h: number,
  y: number,
  side: number,
) {
  const { point, face } = put;
  const top = y + h,
    mid = y + h / 2;
  const leg = Math.min(w * 0.28, 3.8);
  const edge = Math.min(0.14, w * 0.04, h * 0.04);
  const steel = "#596169";
  for (const x of [-leg, leg]) {
    put(x, -2.6, 0.25, Math.min(w * 0.45, 1.35), 6, 1.85, "concrete");
    put(x, 0.45, 0.25, 0.58, 0.14, 1.38, steel);
    for (const z of [-0.14, 0.65]) put(x, y / 2, z, 0.2, y, 0.18, steel);
    for (let i = 0; i < y - 1; i += 1.35) {
      const a = i + 0.45,
        b = Math.min(y, a + 1.35);
      const brace = (z: number, k: number) => point(x, k, z);
      for (const z of [-0.14, 0.65])
        face(
          brace(z, a),
          brace(z, a + 0.16),
          brace(0.51 - z, b),
          brace(0.51 - z, b - 0.16),
          "steel",
        );
    }
    put(x, mid, 0.54, 0.24, h, 0.28, steel);
  }
  put(0, mid, 0, w, h, 0.48, "carbon");
  for (const k of [y, top]) put(0, k, 0.04, w + 0.08, 0.1, 0.66, steel);
  for (const x of [-1, 1]) put((x * w) / 2, mid, 0.04, 0.09, h, 0.65, steel);
  put(0, y - 0.09, 0, w, 0.12, 0.58, "red");
  // Louvered cooling banks above the access deck.
  const bays = Math.ceil(w / 1.6);
  for (let i = 0; i < bays; i++) {
    const x = w * ((i + 0.5) / bays - 0.5);
    put(x, mid, 0.31, w / bays - 0.08, h - 0.24, 0.16, "#3d444b");
    for (let j = 0; j < 4; j++) {
      const k = top - 0.35 - j * 0.13,
        half = (w / bays) * 0.39;
      face(
        point(x - half, k, 0.4),
        point(x + half, k, 0.4),
        point(x + half, k + 0.07, 0.4),
        point(x - half, k + 0.07, 0.4),
        "ink",
      );
    }
  }
  put(0, y, 0.93, w, 0.15, 1.19, steel);
  for (const k of [0.52, 1.04]) put(0, y + k, 1.5, w, 0.065, 0.065, "steel");
  for (let i = 0; i <= bays; i++)
    put(w * (i / bays - 0.5), y + 0.51, 1.5, 0.07, 1.08, 0.07, "steel");
  const x = (w / 2 - edge) * side;
  const corners = [
    point(x, y + edge, -0.255),
    point(-x, y + edge, -0.255),
    point(-x, top - edge, -0.255),
    point(x, top - edge, -0.255),
  ];

  // Portrait pylons show timing only, square displays the map, wide ones both.
  const split = 304 / 1024;
  const end = w / h < 0.85 ? split : 1;
  const start = w / h >= 0.85 && w / h < 1.35 ? split : 0;
  return {
    corners,
    uv: [
      [start, 0],
      [end, 0],
      [end, 1],
      [start, 1],
    ],
  };
}
