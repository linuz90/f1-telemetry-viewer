import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import type { CoachFrame } from "../../../analysis/lapCoach";

// Local +x points right, -z down the nose. The eye is over the origin.
// Tyre centres and halo height are calibrated in the 38.5° onboard view.
export function makeCar(ghost: boolean, accent: string) {
  const root = new T.Group();
  const carbon = "#101621",
    graphite = "#293345",
    ice = "#bbcfe3",
    rubber = "#151a22";
  const materials = new Map<string, T.MeshPhongMaterial>();
  function part(
    g: T.BufferGeometry,
    ink: string,
    x = 0,
    y = 0,
    z = 0,
    parent = root,
  ) {
    let mat = materials.get(ink);
    if (!mat) {
      const color = new T.Color(ink);
      if (ghost)
        color
          .set(accent)
          .multiplyScalar(ink === rubber || ink === carbon ? 0.44 : 1.55);
      mat = new T.MeshPhongMaterial({
        color,
        specular: ink === rubber ? 0x343b49 : 0x505664,
        shininess: ink === rubber ? 10 : 48,
        transparent: ghost,
        emissive: ghost ? color.clone().multiplyScalar(0.38) : 0,
      });
      materials.set(ink, mat);
    }
    const mesh = new T.Mesh(g, mat);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }
  function box(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    l: number,
    ink: string,
    r = 0,
  ) {
    return part(
      r ? new RoundedBoxGeometry(w, h, l, 2, r) : new T.BoxGeometry(w, h, l),
      ink,
      x,
      y,
      z,
    );
  }
  type Point = [number, number, number];
  function tube(points: Point[], r: number, ink: string) {
    const curve = new T.CatmullRomCurve3(
      points.map((p) => new T.Vector3(...p)),
    );
    part(new T.TubeGeometry(curve, points.length * 6, r, 10, false), ink);
  }
  const wheels: T.Group[] = [];
  function wheel(x: number, z: number, w: number, front: boolean) {
    const hub = new T.Group();
    hub.scale.set(1, 0.97, 0.97);
    root.add(hub);
    hub.position.set(x, 0.35, z);
    if (front) wheels.push(hub);
    // A rounded slick shoulder, flat tread, recessed rim and sidewall rings.
    const profile = [
      [0, -0.5],
      [0.29, -0.5],
      [0.332, -0.49],
      [0.355, -0.4],
      [0.36, -0.28],
      [0.36, 0.28],
      [0.355, 0.4],
      [0.332, 0.49],
      [0.29, 0.5],
      [0, 0.5],
    ];
    part(
      new T.LatheGeometry(
        profile.map(([r, a]) => new T.Vector2(r, a * w)),
        60,
      ),
      rubber,
      0,
      0,
      0,
      hub,
    ).rotation.z = Math.PI / 2;
    for (const s of [-1, 1]) {
      for (const [r, t, ink] of [
        [0.303, 0.009, accent],
        [0.248, 0.008, graphite],
        [0.32, 0.002, ice],
      ] as const)
        part(
          new T.TorusGeometry(r, t, 6, 56),
          ink,
          s * w * 0.5,
          0,
          0,
          hub,
        ).rotation.y = Math.PI / 2;
      part(
        new T.CylinderGeometry(0.235, 0.235, 0.013, 48),
        carbon,
        s * w * 0.5,
        0,
        0,
        hub,
      ).rotation.z = Math.PI / 2;
      part(
        new T.CylinderGeometry(0.09, 0.09, 0.024, 24),
        graphite,
        s * w * 0.5,
        0,
        0,
        hub,
      ).rotation.z = Math.PI / 2;
    }
  }
  // Taper the nose towards the main plane, with two narrow paint stripes.
  function nose(x: number, y: number, w: number, h: number, ink: string) {
    const shape = new RoundedBoxGeometry(w, h, 2.28, 5, 0.07);
    const attr = shape.attributes.position;
    for (let i = 0; i < attr.count; i++) {
      const t = (attr.getZ(i) + 1.14) / 2.28;
      attr.setXY(
        i,
        (x + attr.getX(i)) * (0.36 + 0.64 * t),
        attr.getY(i) * (0.41 + 0.59 * t) + y + 0.48 * t - 0.14 * t * t,
      );
    }
    shape.computeVertexNormals();
    part(shape, ink, 0, 0, -2.13);
  }
  nose(0, 0.255, 0.61, 0.38, ice);
  nose(0, 0.344, 0.13, 0.224, carbon);
  nose(0, 0.358, 0.052, 0.203, accent);
  box(0, 0.13, -3.04, 1.88, 0.065, 0.51, carbon, 0.025);
  for (let i = 0; i < 3; i++)
    box(
      0,
      0.17 + i * 0.055,
      -3.09 + i * 0.105,
      1.84,
      0.034,
      0.18,
      i === 2 ? accent : graphite,
      0.014,
    ).rotation.x = -0.14;
  for (const s of [-1, 1]) {
    wheel(0.795 * s, -2.45, 0.332, true);
    wheel(0.76 * s, 1.1, 0.39, false);
    box(0.935 * s, 0.195, -3.04, 0.032, 0.245, 0.57, ice, 0.015);
    for (const h of [0.26, 0.47]) {
      for (const z of [-1.47, -2.61])
        tube(
          [
            [0.19 * s, h + 0.065, z],
            [0.43 * s, h + 0.032, (z - 2.45) / 2],
            [0.71 * s, h, -2.45],
          ],
          0.024,
          carbon,
        );
    }
    tube(
      [
        [0.2 * s, 0.62, -1.7],
        [0.46 * s, 0.46, -2.055],
        [0.71 * s, 0.31, -2.43],
      ],
      0.027,
      graphite,
    );
    tube(
      [
        [0.2 * s, 0.62, -1.69],
        [0.46 * s, 0.48, -2.055],
        [0.71 * s, 0.33, -2.43],
      ],
      0.007,
      ice,
    );
    box(0.48 * s, 0.355, 0.38, 0.54, 0.52, 1.58, graphite, 0.17);
    box(0.52 * s, 0.58, 0.34, 0.45, 0.116, 1.41, ice, 0.057);
    box(0.51 * s, 0.57, -0.41, 0.4, 0.11, 0.08, carbon, 0.04);
    tube(
      [
        [0.33 * s, 0.65, -0.61],
        [0.51 * s, 0.704, -0.77],
        [0.61 * s, 0.756, -1.02],
      ],
      0.018,
      graphite,
    );
    box(0.611 * s, 0.76, -1.079, 0.229, 0.084, 0.144, ice, 0.03);
    box(0.611 * s, 0.76, -1.003, 0.197, 0.059, 0.013, graphite, 0.006);
    box(0.611 * s, 0.757, -0.994, 0.182, 0.047, 0.006, "#384e62", 0.003);
  }
  const mirror = (points: Point[]): Point[] => [
    ...points
      .slice(1)
      .reverse()
      .map(([x, y, z]): Point => [-x, y, z]),
    ...points,
  ];
  const rim = mirror([
    [0, 0.735, -1.001],
    [0.182, 0.724, -0.958],
    [0.287, 0.704, -0.779],
    [0.35, 0.711, -0.429],
    [0.365, 0.708, 0.24],
  ]);
  tube(rim, 0.078, ice);
  tube(
    rim.map(([x, y, z]) => [x * 0.9, y + 0.012, z * 0.952]),
    0.055,
    carbon,
  );
  tube(
    rim.map(([x, y, z]) => [x, y + 0.074, z]),
    0.009,
    accent,
  );
  const arch = mirror([
    [0, 0.842, -1.144],
    [0.183, 0.827, -1.065],
    [0.341, 0.777, -0.864],
    [0.416, 0.723, -0.45],
    [0.42, 0.695, 0.05],
  ]);
  tube(arch, 0.034, graphite);
  tube(
    arch.map(([x, y, z]) => [x, y + 0.022, z - 0.002]),
    0.029,
    ice,
  );
  tube(
    arch.map(([x, y, z]) => [x * 0.985, y + 0.044, z + 0.013]),
    0.008,
    accent,
  );
  tube(
    [
      [0, 0.84, -1.15],
      [0, 0.8, -1.045],
      [0, 0.741, -0.95],
    ],
    0.018,
    carbon,
  );
  box(0, 0.703, -0.95, 0.49, 0.141, 0.095, carbon, 0.042);
  box(0, 0.693, -0.895, 0.322, 0.104, 0.015, graphite, 0.007);
  for (let i = -6; i <= 6; i++)
    box(i * 0.021, 0.747, -0.884, 0.013, 0.009, 0.009, accent);
  // Engine cover, diffuser, rear light and slotted wing visible on the ghost.
  box(0, 0.12, 0.15, 1.55, 0.105, 2.9, carbon, 0.044);
  box(0, 0.525, 0.59, 0.48, 0.84, 1.4, ice, 0.19);
  box(0, 0.891, 0.61, 0.227, 0.268, 0.99, graphite, 0.11);
  box(0, 0.43, 1.55, 0.41, 0.38, 0.57, carbon);
  box(0, 0.389, 1.85, 0.109, 0.164, 0.03, accent);
  box(0, 0.68, 1.683, 0.068, 0.51, 0.077, carbon);
  for (const s of [-1, 1])
    box(s * 0.57, 0.803, 1.724, 0.037, 0.36, 0.44, ice, 0.018);
  for (const y of [0.72, 0.91])
    box(0, y, 1.732, 1.14, 0.097, 0.38, graphite, 0.036).rotation.x = -0.23;
  return {
    root,
    update(p: CoachFrame["car"], opacity = 1) {
      root.visible = opacity > 0;
      if (!root.visible) return;
      root.position.set(p.x, p.y, p.z);
      root.rotation.set(
        p.pitch,
        -Math.PI / 2 - p.heading,
        -Math.atan(p.bank),
        "YXZ",
      );
      for (const wheel of wheels) wheel.rotation.y = -p.steer * 0.33;
      if (ghost) for (const m of materials.values()) m.opacity = opacity * 0.64;
    },
  };
}
