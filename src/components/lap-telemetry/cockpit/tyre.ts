import * as T from "three";

/** Where the compound's colour is painted on the sidewall, by radius. */
const BAND: [from: number, to: number] = [0.262, 0.289];
/** Moulded ribs round the shoulder, by radius. */
const RIBS = [0.313, 0.32, 0.327, 0.334];
const TEXELS = 1024;

/**
 * Half a slick's section from the middle of the tread to the rim: radius in
 * metres, then how far out it is as a share of half the tyre's width.
 */
const SECTION = [
  [0.361, 0],
  [0.3606, 0.3],
  [0.3582, 0.55],
  [0.3515, 0.74],
  [0.339, 0.88],
  [0.322, 0.965],
  [0.302, 1],
  [0.276, 0.985],
  [0.254, 0.93],
  [0.24, 0.87],
];

/** The section from rim to rim, evenly spaced so `uv.y` runs along it. */
function section(width: number) {
  const half = SECTION.map(([r, a]) => new T.Vector2(r, (a * width) / 2));
  const mirrored = half
    .slice(1)
    .reverse()
    .map((p) => new T.Vector2(p.x, -p.y));
  return new T.SplineCurve([...mirrored, ...half]);
}

/** Smooth noise from -1 to 1, the same on every load. */
function drift(x: number) {
  const at = (n: number) => {
    const s = Math.sin(n * 127.1) * 43758.5453;
    return (s - Math.floor(s)) * 2 - 1;
  };
  const cell = Math.floor(x);
  return T.MathUtils.lerp(
    at(cell),
    at(cell + 1),
    T.MathUtils.smoothstep(x - cell, 0, 1),
  );
}

export function tyreGeometry(width: number, across = 44, around = 80) {
  return new T.LatheGeometry(section(width).getSpacedPoints(across), around);
}

/**
 * What a tyre of this width stands on, outside in: the rim's lip, its barrel
 * and the brake drum, then the hub. Turned like the tyre, outwards along y.
 */
export function rimRings(width: number) {
  const ring = (points: [r: number, out: number][]) =>
    points.map(([r, out]) => new T.Vector2(r, (out * width) / 2)).reverse();
  return [
    [
      "lip",
      ring([
        [0.226, 0.84],
        [0.231, 0.9],
        [0.237, 0.92],
        [0.243, 0.9],
        [0.245, 0.86],
      ]),
    ],
    [
      "barrel",
      ring([
        [0, 0.56],
        [0.07, 0.56],
        [0.19, 0.5],
        [0.2, 0.46],
        [0.204, 0.3],
        [0.219, 0.3],
        [0.222, 0.6],
        [0.226, 0.84],
      ]),
    ],
    [
      "hub",
      ring([
        [0, 0.72],
        [0.05, 0.72],
        [0.062, 0.68],
        [0.066, 0.56],
      ]),
    ],
  ] as const;
}

/**
 * The rubber of a tyre with `band` as its compound's colour. Everything on it
 * runs round the tyre, as it looks at speed, so the wheel never has to spin.
 * Rubber is nearly black: what shows its shape is the sky and sun on a tread
 * the road has polished, against duller shoulders.
 */
export function tyreMaterial(width: number, band: string) {
  const curve = section(width);
  const paint = new Uint8Array(TEXELS * 4),
    rough = new Uint8Array(TEXELS * 4);
  const rubber = new T.Color("#262629"),
    worn = new T.Color("#302f2e"),
    // Dust and scuffs take the brightness out of the paint.
    stripe = new T.Color(band).lerp(rubber, 0.36),
    ink = new T.Color();
  const { smoothstep } = T.MathUtils;
  const p = new T.Vector2();
  for (let i = 0; i < TEXELS; i++) {
    curve.getPointAt((i + 0.5) / TEXELS, p);
    const across = Math.abs(p.y) / (width / 2);
    const tread = 1 - smoothstep(across, 0.6, 0.72);
    const side = smoothstep(across, 0.8, 0.95);
    // Uneven on purpose: an even pattern reads as brushed metal.
    const streaks = 0.6 * drift(i / 47) + 0.4 * drift(i / 11 + 300);
    const rib = Math.max(
      ...RIBS.map((r) => 1 - smoothstep(Math.abs(p.x - r), 0.0006, 0.0018)),
    );
    const painted =
      side *
      smoothstep(p.x, BAND[0] - 0.0008, BAND[0] + 0.0008) *
      (1 - smoothstep(p.x, BAND[1] - 0.0008, BAND[1] + 0.0008));
    ink
      .copy(rubber)
      .lerp(worn, tread)
      .multiplyScalar((1 + 0.09 * streaks * tread) * (1 - 0.5 * rib))
      .lerp(stripe, painted);
    const hex = ink.getHex();
    paint.set([hex >> 16, (hex >> 8) & 255, hex & 255, 255], i * 4);
    const roughness =
      T.MathUtils.lerp(0.64, 0.54, tread) + 0.02 * streaks * tread + 0.2 * rib;
    rough[i * 4 + 1] = roughness * 255;
  }
  const texture = (data: Uint8Array<ArrayBuffer>, colorSpace: T.ColorSpace) => {
    const map = new T.DataTexture(data, 1, TEXELS);
    map.colorSpace = colorSpace;
    map.magFilter = T.LinearFilter;
    map.minFilter = T.LinearMipmapLinearFilter;
    map.generateMipmaps = true;
    map.anisotropy = 8;
    map.needsUpdate = true;
    return map;
  };
  const roughnessMap = texture(rough, T.NoColorSpace);
  const material = new T.MeshStandardMaterial({
    map: texture(paint, T.SRGBColorSpace),
    roughnessMap,
  });
  material.userData.spins = true;
  // The renderer disposes of `map` alone.
  material.addEventListener("dispose", () => roughnessMap.dispose());
  return material;
}
