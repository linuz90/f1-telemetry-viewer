import * as T from "three";
import { halo, pillar } from "./bodywork";
import { cockpitSides, rearSuspension } from "./ghostBody";
import type { DriverParts } from "./car";
import {
  panels,
  box,
  carbon,
  metal,
  hollow,
  lamp,
  skin,
  closed,
  flipped,
  drawnIn,
  plate,
  fin,
  aerofoil,
  type Point,
  type Panels,
} from "./panels";

// Dallara F2 2024. The launch photos give the sections and the profile,
// the championship's dimensions the scale. The eye is the same as in F1.
export const mirror = {
  x: 0.535,
  y: 0.758,
  z: -1.155,
  width: 0.168,
  height: 0.05,
};

/** Eight exposed spokes on the outer face of the 18-inch magnesium rim. */
export function spokes(x: number, w: number) {
  const spoke = plate(
    [
      [-0.028, 0.051],
      [-0.012, 0.09],
      [-0.009, 0.187],
      [-0.024, 0.223],
      [0.024, 0.223],
      [0.009, 0.187],
      [0.012, 0.09],
      [0.028, 0.051],
    ],
    Math.sign(x) * w * 0.36,
    0.026,
  );
  return Array.from({ length: 8 }, (_, i) =>
    (i ? spoke.clone() : spoke).rotateX((i * Math.PI) / 4),
  );
}

const nose: Point[][] = [
  // Depth, top, half width, underside. A low rounded tip and broad flat deck.
  [-3.461, 0.146, 0.001, 0.145],
  [-3.455, 0.152, 0.025, 0.137],
  [-3.405, 0.206, 0.098, 0.112],
  [-3.28, 0.25, 0.135, 0.11],
  [-2.9, 0.355, 0.143, 0.152],
  [-2.48, 0.49, 0.15, 0.23],
  [-2.035, 0.605, 0.16, 0.29],
  [-1.62, 0.68, 0.175, 0.26],
  [-1.28, 0.728, 0.224, 0.16],
  [-1.04, 0.744, 0.279, 0.09],
].map(([z, y, w, b]) => [
  [0, y, z],
  [w * 0.67, y - 0.003, z],
  [w * 0.92, y - 0.02, z],
  [w, y - (y - b) * 0.38, z],
  [w * 0.96, b + (y - b) * 0.14, z],
  [w * 0.65, b, z],
  [0, b, z],
]);

/** The same front end seen over the wheel and in the mirrors. */
function front({ add, both, arm, paint }: Panels) {
  both(
    skin(
      [...nose, drawnIn(nose.at(-1)!, [0, 0.42], -1.035, 0.02)],
      [36, 18],
      (u, v) => (u > 0.91 ? hollow : v > 0.58 ? carbon : paint),
    ),
  );
  // A dipped centre, then two separated, shorter carbon flaps with adjusters.
  for (let k = 0; k < 3; k++) {
    add(
      aerofoil(
        0.93,
        (s) => {
          const out = Math.abs(s);
          const rise = Math.sin(out * Math.PI) ** 2;
          const z = -3.485 + 0.12 * out + 0.195 * k;
          const y =
            0.1 -
            0.037 * Math.exp(-out * out * 45) +
            0.012 * out +
            k * (0.045 + 0.023 * rise);
          return [
            [y, z],
            [y + 0.044 + 0.018 * k + 0.024 * rise, z + 0.235],
          ];
        },
        0.021,
        0.014,
        () => (k ? carbon : paint),
      ),
    );
  }
  both(
    fin(
      [
        [0.312, 0.296, -3.04, -2.874],
        [0.31, 0.14, -3.25, -2.96],
      ],
      0.011,
    ),
  );
  // Swept endplates turn in under the tips of the main plane.
  both(
    fin(
      [
        [0.942, 0.39, -2.907, -2.706],
        [0.942, 0.315, -3.12, -2.71],
        [0.941, 0.19, -3.27, -2.72],
        [0.93, 0.105, -3.36, -2.72],
        [0.882, 0.089, -3.34, -2.73],
      ],
      0.014,
      paint,
    ),
  );
  for (const y of [0.23, 0.46]) {
    arm([[0.084, y + 0.036, -2.31], [0.67, y, -2.035], 0.02, 0.049]);
    arm([[0.14, y + 0.049, -1.47], [0.67, y, -2.035], 0.02, 0.056]);
  }
  arm([[0.15, 0.617, -1.596], [0.655, 0.245, -2.01], 0.021, 0.027]);
  arm([[0.165, 0.413, -1.75], [0.66, 0.385, -1.949], 0.016, 0.031]);
  both(box([0.626, 0.394, -2.035], [0.064, 0.17, 0.19], 0.026), carbon);
  // One thin dog-leg support under each short mirror.
  const stalk = new T.CatmullRomCurve3([
    new T.Vector3(0.232, 0.636, -1.18),
    new T.Vector3(0.49, 0.661, -1.206),
    new T.Vector3(0.534, 0.676, -1.207),
    new T.Vector3(0.535, 0.746, -1.207),
  ]);
  both(new T.TubeGeometry(stalk, 18, 0.011, 8), paint);
}

function rearWing({ add, both, paint }: Panels) {
  // The main plane rolls down into the endplates. The single DRS flap
  // has a high, broad centre arch and short shoulders at either end.
  add(
    aerofoil(
      0.55,
      (s) => [
        [0.747 - 0.03 * s * s, 1.26],
        [0.802 - 0.032 * s * s, 1.604],
      ],
      0.048,
      0.035,
      () => carbon,
    ),
  );
  add(
    aerofoil(
      0.535,
      (s) => {
        const arch = 1 - T.MathUtils.smoothstep(Math.abs(s), 0.31, 0.88);
        return [
          [0.818 - 0.032 * s * s, 1.58],
          [0.846 + 0.207 * arch, 1.773 - 0.091 * arch],
        ];
      },
      0.022,
      0.013,
      () => paint,
      24,
    ),
  );
  both(
    fin(
      [
        [0.519, 0.86, 1.43, 1.778],
        [0.553, 0.805, 1.274, 1.783],
        [0.56, 0.731, 1.25, 1.78],
        [0.512, 0.642, 1.32, 1.76],
        [0.376, 0.503, 1.388, 1.685],
        [0.328, 0.37, 1.42, 1.642],
      ],
      0.023,
      paint,
    ),
  );
  add(box([0, 0.813, 1.5], [0.048, 0.054, 0.31], 0.018, -0.22), carbon);
  add(
    plate(
      [
        [1.525, 0.81],
        [1.657, 1.045],
        [1.696, 1.058],
        [1.61, 0.812],
      ],
      0,
      0.015,
    ),
    carbon,
  );
  both(
    fin(
      [
        [0.086, 0.764, 1.33, 1.47],
        [0.078, 0.59, 1.4, 1.516],
        [0.05, 0.403, 1.48, 1.61],
      ],
      0.018,
    ),
  );
  add(
    aerofoil(
      0.356,
      () => [
        [0.354, 1.35],
        [0.424, 1.647],
      ],
      0.026,
      0.018,
      () => carbon,
    ),
  );
}

export function dallaraDriver({
  root,
  body,
  box: block,
  ice,
  graphite,
  carbon: black,
  accent,
}: DriverParts) {
  const parts = panels(root, body, ice);
  front(parts);
  // Only silhouettes behind the cockpit contribute to its shadow.
  block(0, 0.098, -0.08, 1.53, 0.1, 2.77, black);
  block(0, 0.386, 0.088, 1.41, 0.478, 1.64, graphite, 0.174);
  block(0, 0.58, 0.54, 0.35, 0.81, 1.06, ice, 0.13);
  block(0, 0.38, 1.315, 0.17, 0.2, 0.91, black);
  rearWing(parts);
  // The fasteners either side of the halo foot on the bare deck.
  for (const s of [-1, 1]) {
    block(s * 0.095, 0.735, -1.2, 0.018, 0.009, 0.021, graphite, 0.004);
    block(s * 0.085, 0.713, -1.388, 0.014, 0.006, 0.02, graphite, 0.002);
    block(s * 0.19, 0.687, -1.31, 0.012, 0.008, 0.105, accent);
  }
}

/** Tall, nearly horizontal shoulders with the undercut carried along the floor. */
const pods: Point[][] = [
  // z, inner and outer edges, roof, underside, depth of the undercut
  [-0.765, 0.315, 0.703, 0.613, 0.414, 0.028],
  [-0.685, 0.303, 0.737, 0.64, 0.371, 0.052],
  [-0.425, 0.283, 0.752, 0.65, 0.216, 0.125],
  [-0.14, 0.236, 0.74, 0.645, 0.119, 0.117],
  [0.32, 0.178, 0.644, 0.604, 0.097, 0.097],
  [0.73, 0.124, 0.435, 0.53, 0.127, 0.073],
  [1.035, 0.096, 0.292, 0.475, 0.192, 0.032],
  [1.36, 0.06, 0.194, 0.431, 0.237, 0.015],
].map(([z, i, o, y, b, cut]) => [
  [i, y - 0.017, z],
  [(i + o) / 2, y, z],
  [o - 0.045, y - 0.015, z],
  [o, y - 0.068, z],
  [o - 0.012, y - 0.133, z],
  [o - cut, b + 0.044, z],
  [o - cut - 0.05, b, z],
  [i, b + 0.025, z],
  [i, y - 0.017, z],
]);

/** Roll hoop intake to exhaust. The fin follows the falling roof line. */
const cover: Point[][] = [
  [0.11, 0.992, 0.119, 0.738],
  [0.194, 1.005, 0.139, 0.644],
  [0.46, 0.969, 0.167, 0.54],
  [0.79, 0.878, 0.177, 0.433],
  [1.138, 0.766, 0.16, 0.393],
  [1.37, 0.647, 0.148, 0.395],
].map(([z, y, w, b]) => [
  [0, y, z],
  [w * 0.54, y - 0.019, z],
  [w, y - 0.139, z],
  [w * 1.14, b + 0.023, z],
  [0, b, z],
]);

export function dallaraShell(parts: Panels) {
  const { add, both, paint } = parts;
  front(parts);
  cockpitSides(parts);
  rearSuspension(parts, 0.63);
  add(closed(halo(undefined, true)));
  add(flipped(pillar()));
  both(
    box([0, 0, 0], [mirror.width + 0.018, mirror.height + 0.024, 0.092], 0.023)
      .rotateY(-0.31)
      .translate(mirror.x, mirror.y, mirror.z - 0.044),
    paint,
  );
  both(
    skin(
      [
        drawnIn(cover[0], [0, 0.855], 0.312, 0.01),
        drawnIn(cover[0], [0, 0.855], 0.107, 0.855),
        ...cover,
        drawnIn(cover.at(-1)!, [0, 0.516], 1.38, 0.02),
      ],
      [36, 18],
      (u) => (u < 0.21 || u > 0.9 ? hollow : paint),
    ),
  );
  add(
    plate(
      [
        [0.174, 1.002],
        [0.419, 1.004],
        [1.277, 0.746],
        [1.176, 0.65],
        [0.28, 0.887],
      ],
      0,
      0.012,
    ),
    paint,
  );
  both(
    skin(
      [
        drawnIn(pods[0], [0.506, 0.515], -0.531, 0.02),
        drawnIn(pods[0], [0.506, 0.515], -0.755, 0.88),
        ...pods,
        drawnIn(pods.at(-1)!, [0.1, 0.3], 1.385, 0.01),
      ],
      [44, 22],
      (u, v) =>
        u < 0.18 || u > 0.94 ? hollow : v > 0.637 && v < 0.87 ? carbon : paint,
    ),
  );
  // Cooling louvres along the shoulders, tapering towards the rear.
  for (let i = 0; i < 8; i++) {
    const z = -0.34 + i * 0.063;
    both(
      box(
        [0.489 - i * 0.007, 0.648 - i * 0.003, z],
        [0.158 - i * 0.004, 0.007, 0.023],
        0,
        0.095,
      ),
      carbon,
    );
  }
  // High tunnel inlets falling almost flat along the sidepods.
  const floor: Point[][] = [
    [-1.31, 0.306, 0.131],
    [-1.238, 0.548, 0.208],
    [-1.094, 0.724, 0.265],
    [-0.78, 0.775, 0.225],
    [-0.265, 0.79, 0.114],
    [0.505, 0.74, 0.091],
    [0.887, 0.533, 0.132],
    [1.327, 0.463, 0.224],
    [1.617, 0.434, 0.306],
  ].map(([z, w, y]) => [
    [0, y, z],
    [w * 0.78, y, z],
    [w, y - 0.011, z],
    [w, 0.065, z + (z < -1 ? 0.11 : 0)],
    [w - 0.025, 0.06, z + (z < -1 ? 0.11 : 0)],
    [w - 0.045, y - 0.048, z],
    [0, y - 0.029, z],
  ]);
  both(closed(skin(floor, [24, 14], carbon)));
  for (const x of [0.383, 0.53, 0.673])
    both(
      plate(
        [
          [-1.252 + 0.33 * (x - 0.383), 0.06],
          [-1.19 + 0.33 * (x - 0.383), 0.238],
          [-0.61, 0.163],
          [-0.454, 0.066],
        ],
        x,
        0.011,
      ),
      carbon,
    );
  for (const x of [0.136, 0.293])
    both(
      plate(
        [
          [1.046, 0.067],
          [1.596, 0.279],
          [1.635, 0.067],
        ],
        x,
        0.01,
      ),
      carbon,
    );
  add(box([0, 0.327, 1.295], [0.223, 0.238, 0.911], 0.054), carbon);
  add(box([0, 0.366, 1.767], [0.105, 0.15, 0.06], 0.014), carbon);
  for (let i = 0; i < 5; i++)
    add(box([0, 0.322 + 0.022 * i, 1.7985], [0.079, 0.012, 0.003]), lamp);
  add(
    new T.CylinderGeometry(0.062, 0.066, 0.247, 24, 1, true)
      .rotateX(Math.PI / 2)
      .translate(0, 0.536, 1.446),
    metal,
  );
  add(new T.CircleGeometry(0.06, 24).translate(0, 0.536, 1.559), hollow);
  rearWing(parts);
}
