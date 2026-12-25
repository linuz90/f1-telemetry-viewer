import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import {
  halo,
  haloFairing,
  monocoque,
  panelLines,
  pillar,
  stripes,
  strut,
  winglet,
  type Strut,
} from "./bodywork";
import { bodyMaterial, painted, type Finish } from "./finish";
import { rimRings, tyreGeometry, tyreMaterial } from "./tyre";
import type { CarSpec, CoachFrame } from "../../../analysis/lapCoach";
import type { CarDesign } from "./design";

/** The right-hand front suspension, from the chassis out to the wheel. */
export const FRONT_ARMS: Strut[] = [
  ...[0.255, 0.48].flatMap((h): Strut[] => [
    [[0.117, h - 0.056, -2.61], [0.665, h, -2.45], 0.023, 0.083],
    [[0.155, h + 0.05, -1.52], [0.658, h, -2.45], 0.029, 0.085],
  ]),
  // The pushrod.
  [[0.14, 0.598, -1.645], [0.649, 0.274, -2.4], 0.023, 0.041],
];

/** Stands a car where a frame has it, its front wheels turned. */
export function stand(root: T.Group, steered: T.Group[], p: CoachFrame["car"]) {
  root.position.set(p.x, p.y, p.z);
  root.rotation.set(
    p.pitch,
    -Math.PI / 2 - p.heading,
    -Math.atan(p.bank),
    "YXZ",
  );
  for (const wheel of steered) wheel.rotation.y = -p.steer * 0.33;
}

// Local +x points right, -z down the nose. The eye is over the origin.
// Tyre centres and halo height are calibrated in the 38.5° onboard view.
/**
 * The driver's own car, as far as its driver sees it; the lap it is compared
 * with drives the whole one in `ghostBody.ts`. `band` colours the tyres'
 * sidewalls, as each compound's are.
 */
export function makeCar(
  spec: CarSpec,
  design: CarDesign,
  accent: string,
  band = "#929298",
) {
  const root = new T.Group();
  const palette = driverParts(root, spec.frontWidth, band);
  const { part, box, carbon, graphite, ice, rubber } = palette;
  const wheels: T.Group[] = [];
  function wheel(x: number, z: number, w: number, front: boolean) {
    const hub = new T.Group();
    hub.scale.set(1, 0.97, 0.97);
    root.add(hub);
    hub.position.set(x, 0.35, z);
    hub.userData.moves = front;
    if (front) wheels.push(hub);
    part(tyreGeometry(w), rubber, 0, 0, 0, hub).rotation.z = Math.PI / 2;
    for (const g of design.spokes(x, w)) part(g, ice, 0, 0, 0, hub);
    for (const s of [-1, 1]) {
      for (const [name, points] of rimRings(w))
        part(
          new T.LatheGeometry(points, 72),
          name === "barrel" ? carbon : graphite,
          0,
          0,
          0,
          hub,
        ).rotation.set(0, 0, (-s * Math.PI) / 2);
    }
  }
  part(halo(accent), ice);
  const skin = monocoque(accent, design.cockpitOnly);
  part(skin, ice);
  part(skin, ice).scale.x = -1;
  part(pillar(), carbon);
  design.driver({ ...palette, accent });
  for (const [x, ahead] of spec.tyres)
    wheel(x, -ahead, ahead > 0 ? spec.frontWidth : spec.rearWidth, ahead > 0);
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
  return {
    root,
    update: (p: CoachFrame["car"]) => stand(root, wheels, p),
  };
}

function driverParts(root: T.Group, width: number, band: string) {
  const carbon = "#141417",
    graphite = "#35353b",
    ice = "#e4e4e7",
    rubber = "#191b20";
  const body = bodyMaterial(),
    tread = tyreMaterial(width, band);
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
    if (ink !== rubber && !g.attributes.finish)
      painted(g, finishes[ink] ?? [0.5, 0], ink);
    const mesh = new T.Mesh(g, ink === rubber ? tread : body);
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

  return { root, body, carbon, graphite, ice, rubber, part, box, tube };
}
export type DriverParts = ReturnType<typeof driverParts> & { accent: string };

export function f1Driver({
  accent,
  part,
  box,
  tube,
  carbon,
  graphite,
  ice,
}: DriverParts) {
  type Point = [number, number, number];
  part(haloFairing(accent), ice);
  const wing = winglet(accent);
  part(wing, carbon);
  part(wing, carbon).scale.x = -1;
  for (const line of panelLines()) part(line, "#3c3c42");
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
  // The nose aerial on the centre line.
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
  const mirrored = ([x, y, z]: Point, s: number): Point => [x * s, y, z];
  for (const s of [-1, 1]) {
    box(0.935 * s, 0.195, -3.04, 0.032, 0.245, 0.57, ice, 0.015);
    for (const arm of FRONT_ARMS) {
      const [from, to, thickness, chord] = arm;
      part(
        strut([mirrored(from, s), mirrored(to, s), thickness, chord]),
        arm === FRONT_ARMS.at(-1) ? graphite : carbon,
      );
    }
    box(s * 0.602, 0.454, -2.454, 0.066, 0.21, 0.223, carbon, 0.032);
    box(s * 0.599, 0.533, -2.46, 0.088, 0.014, 0.234, graphite, 0.006);
    box(0.48 * s, 0.355, 0.38, 0.54, 0.52, 1.58, graphite, 0.17);
    box(0.505 * s, 0.575, 0.1, 0.47, 0.126, 1.93, graphite, 0.061);
    box(0.51 * s, 0.545, -0.84, 0.4, 0.11, 0.08, carbon, 0.04);
    // A swept lower pylon carries the mirror with the winglet.
    part(
      strut([[s * 0.354, 0.62, -0.8], [s * 0.67, 0.665, -1.262], 0.014, 0.024]),
      carbon,
    );
  }
  // Behind the driver only the shadow shows: engine cover, floor and wing.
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
}
