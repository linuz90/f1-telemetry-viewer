import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { halo, monocoque, stripes } from "./bodywork";
import { bodyMaterial, painted, type Finish } from "./finish";
import { TYRES, type CoachFrame } from "../../../analysis/lapCoach";

/** A slick, with wear bands around it that stay legible as it spins. */
function treadMaterial() {
  const data = new Uint8Array(256 * 4);
  for (let i = 0; i < 256; i++) {
    const v =
      205 +
      9 * Math.cos(i * 0.38) +
      8 * Math.sin(i * 1.77) +
      10 * Math.sin(i * 12.23);
    data.set([v, v, v, 255], i * 4);
  }
  const wear = new T.DataTexture(data, 1, 256);
  wear.magFilter = T.LinearFilter;
  wear.minFilter = T.LinearMipmapLinearFilter;
  wear.generateMipmaps = true;
  wear.anisotropy = 8;
  wear.needsUpdate = true;
  return new T.MeshStandardMaterial({
    color: "#454547",
    map: wear,
    roughness: 0.66,
  });
}

// Local +x points right, -z down the nose. The eye is over the origin.
// Tyre centres and halo height are calibrated in the 38.5° onboard view.
/** `band` colours the tyres' sidewalls, as each compound's are. */
export function makeCar(ghost: boolean, accent: string, band = "#929298") {
  const root = new T.Group();
  const carbon = "#141417",
    graphite = "#35353b",
    ice = "#e4e4e7",
    rubber = "#191b20";
  const materials = new Map<string, T.MeshPhongMaterial>();
  const solid = ghost ? null : { body: bodyMaterial(), tread: treadMaterial() };
  const finishes: Record<string, Finish> = {
    [carbon]: [0.42, 1],
    [graphite]: [0.36, 0.8],
    [ice]: [0.2, 0],
  };
  function part(
    g: T.BufferGeometry,
    ink: string,
    x = 0,
    y = 0,
    z = 0,
    parent = root,
  ) {
    if (solid) {
      if (ink !== rubber && !g.attributes.finish)
        painted(g, finishes[ink] ?? [0.5, 0], ink);
      const mesh = new T.Mesh(g, ink === rubber ? solid.tread : solid.body);
      mesh.position.set(x, y, z);
      parent.add(mesh);
      return mesh;
    }
    let mat = materials.get(ink);
    if (!mat) {
      const color = new T.Color(accent).multiplyScalar(
        ink === rubber || ink === carbon ? 0.44 : 1.55,
      );
      mat = new T.MeshPhongMaterial({
        color,
        specular: 0x565e68,
        shininess: 58,
        transparent: true,
        emissive: color.clone().multiplyScalar(0.38),
        // The ghost keeps pace with you, so the lens must not smear it as it
        // does the road: it clears the alpha that marks what moves.
        blending: T.CustomBlending,
        blendSrc: T.SrcAlphaFactor,
        blendDst: T.OneMinusSrcAlphaFactor,
        blendSrcAlpha: T.ZeroFactor,
        blendDstAlpha: T.ZeroFactor,
      });
      // Running level, parts of the ghost cross your eyes: those dissolve,
      // so the rest can stay in view without blocking the road.
      mat.onBeforeCompile = (shader) => {
        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <opaque_fragment>",
          `diffuseColor.a *= smoothstep(0.8, 3.0, vViewPosition.z);
 if (diffuseColor.a < 0.01) discard;
 #include <opaque_fragment>`,
        );
      };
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
    return part(
      new T.TubeGeometry(curve, points.length * 6, r, 12, false),
      ink,
    );
  }
  const wheels: T.Group[] = [];
  function wheel(x: number, z: number, w: number, front: boolean) {
    const hub = new T.Group();
    hub.scale.set(1, 0.97, 0.97);
    root.add(hub);
    hub.position.set(x, 0.35, z);
    hub.userData.moves = front;
    if (front) wheels.push(hub);
    // A rounded slick shoulder, flat tread, recessed rim and sidewall rings.
    const profile = [
      [0, -0.5],
      [0.265, -0.491],
      [0.29, -0.505],
      [0.32, -0.5],
      [0.339, -0.477],
      [0.351, -0.44],
      [0.355, -0.4],
      [0.36, -0.28],
      [0.361, 0],
      [0.36, 0.28],
      [0.355, 0.4],
      [0.351, 0.44],
      [0.339, 0.477],
      [0.32, 0.5],
      [0.29, 0.505],
      [0.265, 0.491],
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
        [0.306, 0.0065, band],
        [0.244, 0.006, graphite],
        [0.232, 0.002, ice],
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
  part(halo(accent), ice);
  const skin = monocoque(accent);
  part(skin, ice);
  part(skin, ice).scale.x = -1;
  // The halo's central foot and the nose aerial on the centre line.
  tube(
    [
      [0, 0.884, -1.118],
      [0, 0.816, -1.101],
      [0, 0.741, -1.085],
    ],
    0.012,
    carbon,
  );
  box(0, 0.747, -1.113, 0.061, 0.025, 0.128, graphite, 0.012);
  for (const s of [-1, 1]) {
    part(
      new T.CylinderGeometry(0.005, 0.006, 0.003, 12),
      ice,
      s * 0.017,
      0.76,
      -1.074,
    );
    part(
      new T.CylinderGeometry(0.002, 0.002, 0.004, 6),
      carbon,
      s * 0.017,
      0.76,
      -1.074,
    );
  }
  tube(
    [
      [0, 0.65, -1.59],
      [0, 0.71, -1.59],
      [0, 0.937, -1.59],
    ],
    0.0012,
    carbon,
  );
  box(0, 0.672, -1.59, 0.019, 0.026, 0.05, carbon, 0.008);
  // A flattened wishbone or mirror stay between two mounting points.
  function blade(
    a: Point,
    b: Point,
    thickness: number,
    chord: number,
    ink: string,
  ) {
    const start = new T.Vector3(...a),
      end = new T.Vector3(...b);
    const mid = start.clone().lerp(end, 0.5);
    const beam = box(
      mid.x,
      mid.y,
      mid.z,
      start.distanceTo(end),
      thickness,
      chord,
      ink,
      thickness * 0.46,
    );
    const { x, y, z } = end.sub(start);
    beam.rotation.set(
      0,
      -Math.atan2(z, x),
      Math.atan2(y, Math.hypot(x, z)),
      "YXZ",
    );
  }
  box(0, 0.13, -3.04, 1.88, 0.065, 0.51, carbon, 0.025);
  for (let i = 0; i < 3; i++)
    box(
      0,
      0.17 + i * 0.055,
      -3.09 + i * 0.105,
      1.84,
      0.034,
      0.18,
      i === 2 ? graphite : carbon,
      0.014,
    ).rotation.x = -0.14;
  for (const [x, ahead] of TYRES)
    wheel(x, -ahead, ahead > 0 ? 0.332 : 0.39, ahead > 0);
  for (const s of [-1, 1]) {
    box(0.935 * s, 0.195, -3.04, 0.032, 0.245, 0.57, ice, 0.015);
    for (const h of [0.255, 0.48]) {
      blade(
        [s * 0.117, h - 0.056, -2.61],
        [s * 0.665, h, -2.45],
        0.023,
        0.083,
        carbon,
      );
      blade(
        [s * 0.155, h + 0.05, -1.52],
        [s * 0.658, h, -2.45],
        0.029,
        0.085,
        carbon,
      );
    }
    blade(
      [s * 0.14, 0.598, -1.645],
      [s * 0.649, 0.274, -2.4],
      0.023,
      0.041,
      graphite,
    );
    box(s * 0.602, 0.454, -2.454, 0.066, 0.21, 0.223, carbon, 0.032);
    box(s * 0.599, 0.533, -2.46, 0.088, 0.014, 0.234, graphite, 0.006);
    box(0.48 * s, 0.355, 0.38, 0.54, 0.52, 1.58, graphite, 0.17);
    box(0.505 * s, 0.575, 0.1, 0.47, 0.126, 1.93, graphite, 0.061);
    box(0.51 * s, 0.545, -0.84, 0.4, 0.11, 0.08, carbon, 0.04);
    // A horizontal wing and a swept lower pylon carry the pod underneath.
    blade(
      [s * 0.215, 0.675, -1.137],
      [s * 0.529, 0.667, -1.326],
      0.014,
      0.062,
      graphite,
    );
    blade(
      [s * 0.354, 0.62, -0.8],
      [s * 0.67, 0.665, -1.262],
      0.014,
      0.024,
      carbon,
    );
    if (ghost)
      box(s * 0.609, 0.693, -1.228, 0.27, 0.065, 0.097, ice, 0.015).rotation.y =
        -s * 0.31;
  }
  if (!ghost) {
    // Keep reflected sunlight off the footwell behind the driver's arms.
    const lining = box(0, 0.456, -0.579, 0.515, 0.316, 1.02, "#101014", 0.072);
    painted(lining.geometry, [0.95, 0], "#101014");
    box(0, 0.65, -1.027, 0.39, 0.14, 0.045, carbon, 0.02);
    // The top of the helmet enters the frame with a taller field of view.
    const helmet = part(
      new T.SphereGeometry(0.157, 56, 36),
      graphite,
      0,
      0.796,
      -0.256,
    );
    stripes(
      helmet,
      carbon,
      [
        [0.42, 0.018, accent],
        [0.465, 0.09, ice],
      ],
      (x, _, z) => (Math.abs(x) + z * 0.13) / 0.157,
    );
    helmet.scale.set(0.98, 1, 1.15);
  }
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
