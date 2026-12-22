import * as T from "three";

type Section = [offset: number, height: number, paint: string][];

// Sweep a painted cross-section along a curve. Extra samples across the
// section give the pinstripes a crisp edge without overlapping paint meshes.
function panel(
  spans: number,
  profile: Section,
  sectionAt: (i: number) => (offset: number, height: number) => T.Vector3,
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
  return geometry;
}

const silver = "#95a3af",
  white = "#c2cbd2",
  carbon = "#10151d",
  graphite = "#333e4b";

// Broad painted crown, recessed carbon underside and the small raised lip on
// its leading edge. Keep the cross-section vertical as the legs fall away.
export function halo(accent: string) {
  const side = [
    new T.Vector3(0.141, 0.873, -1.09),
    new T.Vector3(0.248, 0.833, -1.02),
    new T.Vector3(0.319, 0.784, -0.91),
    new T.Vector3(0.351, 0.721, -0.723),
    new T.Vector3(0.355, 0.677, -0.42),
    new T.Vector3(0.363, 0.665, -0.18),
  ];
  const path = new T.CatmullRomCurve3([
    ...side.map(({ x, y, z }) => new T.Vector3(-x, y, z)).reverse(),
    new T.Vector3(0, 0.885, -1.118),
    ...side,
  ]);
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
      [-0.035, 0.002, silver],
      [-0.032, 0.012, white],
      [-0.024, 0.023, white],
      [-0.01, 0.031, silver],
      [0.003, 0.034, silver],
      [0.008, 0.034, graphite],
      [0.013, 0.034, graphite],
      [0.016, 0.034, accent],
      [0.032, 0.036, accent],
      [0.038, 0.035, accent],
      [0.044, 0.028, graphite],
      [0.043, 0.014, carbon],
      [0.026, -0.032, carbon],
    ],
    (i) => {
      const t = i / spans;
      const center = path.getPoint(t),
        tangent = path.getTangent(t);
      const out = new T.Vector3(tangent.z, 0, -tangent.x).normalize();
      return (offset, h) => {
        const p = center.clone().addScaledVector(out, offset * 0.84);
        p.y += h * 0.81;
        return p;
      };
    },
  );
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
  mesh.material = new T.MeshPhongMaterial({
    map,
    vertexColors: !!geo.attributes.color,
    specular: 0x535f68,
    shininess: 54,
  });
}

// One continuous skin from the nose tip to the driver's shoulder. Each
// station specifies depth, top, half width and half the cockpit opening.
export function monocoque(accent: string) {
  const stations = [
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
  return panel(
    stations.length - 1,
    [
      [0, -0.38, carbon],
      [0, -0.026, carbon],
      [0.006, -0.012, graphite],
      [0.015, -0.006, carbon],
      [0.028, -0.002, carbon],
      [0.032, -0.002, accent],
      [0.079, 0, accent],
      [0.084, 0, graphite],
      [0.133, 0, graphite],
      [0.145, 0, silver],
      [0.34, -0.002, white],
      [0.495, -0.004, white],
      [0.51, -0.004, silver],
      [0.66, -0.01, silver],
      [0.68, -0.011, graphite],
      [0.725, -0.012, graphite],
      [0.79, -0.018, graphite],
      [0.795, -0.018, graphite],
      [0.813, -0.02, graphite],
      [0.819, -0.02, accent],
      [0.89, -0.028, accent],
      [0.895, -0.029, carbon],
      [0.96, -0.05, carbon],
      [1, -0.09, graphite],
      [1, -0.36, carbon],
    ],
    (i) => {
      const [z, y, width, opening] = stations[i];
      return (f, h) => new T.Vector3(opening + f * (width - opening), y + h, z);
    },
  );
}
