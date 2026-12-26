import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { halo, haloFairing, pillar, winglet, type Strut } from "./bodywork";
import { FRONT_ARMS } from "./car";
import { driver } from "./driver";
import { rimRings, tyreGeometry } from "./tyre";
import type { CarSpec } from "../../../analysis/lapCoach";
import type { CarDesign } from "./design";
import {
  panels,
  box,
  carbon,
  metal,
  hollow,
  rubber,
  lamp,
  skin,
  closed,
  flipped,
  drawnIn,
  plate,
  fin,
  aerofoil,
  type Edge,
  type Paint,
  type Point,
  type Panels,
} from "./panels";

// Every net below is the right half of the car, and is mirrored.

/** Nose and chassis down to where the cockpit opens. */
const NOSE: Point[][] = (
  [
    // Depth, top, half width, belly.
    [-3.4, 0.2, 0.012, 0.19],
    [-3.385, 0.225, 0.06, 0.165],
    [-3.33, 0.25, 0.086, 0.152],
    [-3.18, 0.292, 0.102, 0.152],
    [-2.85, 0.382, 0.12, 0.19],
    [-2.45, 0.478, 0.142, 0.235],
    [-2.0, 0.572, 0.17, 0.26],
    [-1.57, 0.662, 0.205, 0.25],
    [-1.28, 0.714, 0.242, 0.17],
    [-1.04, 0.744, 0.279, 0.09],
  ] as const
).map(([z, top, w, low]) => {
  const tall = top - low;
  return [
    [0, top, z],
    [w * 0.69, top - tall * 0.008, z],
    [w * 0.92, top - tall * 0.048, z],
    [w, top - tall * 0.18, z],
    [w * 0.98, top - tall * 0.55, z],
    [w * 0.86, low + tall * 0.1, z],
    [w * 0.6, low, z],
    [0, low, z],
  ];
});

/** The cockpit's sides, from the padding inside over the rim to the floor. */
const COCKPIT: Point[][] = (
  [
    // Depth, rim, half opening, half width, how far the inside is hollow.
    [-1.04, 0.744, 0.02, 0.279, 0.02],
    [-1.0, 0.741, 0.115, 0.29, 0.1],
    [-0.93, 0.729, 0.172, 0.306, 0.2],
    [-0.72, 0.713, 0.216, 0.338, 0.24],
    [-0.43, 0.702, 0.235, 0.365, 0.24],
    [-0.1, 0.692, 0.245, 0.378, 0.2],
    [0.2, 0.67, 0.22, 0.378, 0.1],
    [0.48, 0.585, 0.12, 0.3, 0.05],
  ] as const
).map(([z, top, open, w, deep]) => [
  [open * 0.85, top - deep, z],
  [open * 0.97, top - 0.02, z],
  [open + 0.012, top + 0.004, z],
  [(open + w) / 2, top - 0.004, z],
  [w * 0.96, top - 0.045, z],
  [w, top - 0.15, z],
  [w * 0.97, 0.32, z],
  [w * 0.94, 0.09, z],
]);

/** The airbox and engine cover, down to where the sidepods take over. */
const COVER: Point[][] = (
  [
    // Depth, top, its half width, shoulder, waist and foot.
    [0.13, 0.985, 0.07, [0.102, 0.925], [0.128, 0.83], [0.24, 0.64]],
    [0.2, 0.998, 0.074, [0.108, 0.93], [0.136, 0.825], [0.262, 0.64]],
    [0.42, 0.985, 0.062, [0.1, 0.905], [0.142, 0.785], [0.312, 0.635]],
    [0.72, 0.918, 0.046, [0.084, 0.835], [0.142, 0.71], [0.272, 0.565]],
    [1.0, 0.82, 0.038, [0.074, 0.745], [0.128, 0.63], [0.212, 0.495]],
  ] as [number, number, number, Edge, Edge, Edge][]
).map(([z, top, w, shoulder, waist, foot]) => [
  [0, top, z],
  [w, top - 0.012, z],
  [...shoulder, z],
  [...waist, z],
  [(waist[0] + foot[0]) / 2 + 0.012, (waist[1] + foot[1]) / 2 - 0.012, z],
  [...foot, z],
  [foot[0] * 1.02, foot[1] - 0.12, z],
  [foot[0] * 0.9, 0.24, z],
]);

/**
 * Where the hot air leaves, round the exhaust: the cover flares into a wide,
 * low mouth between the rear wheels.
 */
const MOUTH: Point[][] = (
  [
    [
      1.2,
      [0, 0.735],
      [0.045, 0.722],
      [0.105, 0.672],
      [0.2, 0.59],
      [0.265, 0.535],
      [0.285, 0.47],
      [0.25, 0.375],
      [0.12, 0.31],
    ],
    [
      1.38,
      [0, 0.655],
      [0.07, 0.648],
      [0.155, 0.615],
      [0.245, 0.57],
      [0.298, 0.515],
      [0.29, 0.46],
      [0.2, 0.425],
      [0, 0.415],
    ],
  ] as [number, ...Edge[]][]
).map(([z, ...outline]) => outline.map(([x, y]): Point => [x, y, z]));

/**
 * The right sidepod, a tube round from its top beside the engine cover: wide
 * and undercut at the mouth, then falling to the floor and in between the
 * rear wheels.
 */
const POD: Point[][] = [
  // Depth, inboard and outboard edges, roof, shoulder, undercut, foot.
  [-0.757, 0.317, 0.688, 0.633, 0.504, 0.039, 0.478],
  [-0.662, 0.308, 0.726, 0.657, 0.456, 0.082, 0.417],
  [-0.39, 0.295, 0.748, 0.66, 0.387, 0.203, 0.237],
  [-0.05, 0.267, 0.75, 0.623, 0.314, 0.218, 0.117],
  [0.22, 0.238, 0.705, 0.566, 0.262, 0.125, 0.095],
  [0.53, 0.19, 0.624, 0.475, 0.216, 0.075, 0.088],
  [0.82, 0.151, 0.465, 0.376, 0.194, 0.045, 0.099],
  [1.12, 0.117, 0.328, 0.333, 0.212, 0.031, 0.159],
  [1.36, 0.083, 0.194, 0.304, 0.235, 0.025, 0.18],
].map(([z, i, o, roof, shoulder, cut, foot]) => [
  [i, roof - 0.008, z],
  [i + (o - i) * 0.37, roof - 0.011, z],
  [i + (o - i) * 0.78, roof, z],
  [o - 0.018, roof - 0.017, z],
  [o, roof - 0.044, z],
  [o - 0.005, shoulder + 0.016, z],
  [o - 0.025, shoulder, z],
  [o - cut, shoulder * 0.35 + foot * 0.65, z],
  [o - cut - 0.04, foot, z],
  [i, foot + 0.013, z],
  [i, roof - 0.008, z],
]);

/**
 * The diffuser: a shallow bowl, far narrower than the floor before it. The
 * 2026 rules (RV-FLOOR-BODY) stop it 365 mm either side of the middle, 250 mm
 * up and 300 mm behind the axle.
 */
const DIFFUSER: Point[][] = (
  [
    [0.62, 0.095],
    [0.85, 0.15],
    [1.12, 0.225],
    [1.4, 0.288],
  ] as Edge[]
).map(([z, y]) => {
  const fall = y - 0.07;
  return [
    [0, y, z],
    [0.2, y, z],
    [0.325, y - fall * 0.04, z],
    [0.362, y - fall * 0.24, z],
    [0.352, y - fall * 0.62, z],
    [0.31, y - fall, z],
  ];
});

/** The floor, by depth and half width, curled up along its edge. */
const FLOOR: Point[][] = (
  [
    [-1.6, 0.3],
    [-1.45, 0.56],
    [-1.15, 0.7],
    [-0.5, 0.745],
    [0.3, 0.745],
    [0.62, 0.7],
    [0.82, 0.55],
    [1.0, 0.525],
  ] as [z: number, half: number][]
).map(([z, half]) => [
  [0, 0.098, z],
  [half * 0.5, 0.098, z],
  [half - 0.05, 0.096, z],
  [half, 0.115, z],
  [half + 0.004, 0.105, z],
  [half - 0.03, 0.062, z],
  [half * 0.5, 0.055, z],
  [0, 0.055, z],
]);

/** Half the rear wing's span. */
const WING_HALF_M = 0.55;
/** The rear wing's bowed underside: lower in the middle than at the tips. */
const bowed = (s: number) => -0.04 * (1 - Math.abs(s) ** 2.2);

export function cockpitSides({ both, paint }: Panels) {
  both(
    skin(COCKPIT, [28, 28], (_, v) =>
      v < 0.24 ? hollow : v > 0.85 ? carbon : paint,
    ),
  );
}

export function rearSuspension({ arm }: Panels, hub: number) {
  // Rear wishbones and driveshafts.
  const arms: Strut[] = [
    [[0.12, 0.47, 0.82], [hub, 0.52, 1.08], 0.02, 0.06],
    [[0.11, 0.46, 1.34], [hub, 0.52, 1.13], 0.02, 0.06],
    [[0.2, 0.24, 0.8], [hub, 0.22, 1.08], 0.02, 0.07],
    [[0.12, 0.25, 1.38], [hub, 0.22, 1.14], 0.02, 0.07],
    [[0.1, 0.36, 1.1], [hub, 0.35, 1.1], 0.036, 0.036],
    [[0.1, 0.5, 1.1], [hub - 0.02, 0.26, 1.12], 0.016, 0.03],
  ];
  arms.forEach(arm);
}

/** The 2026 car, its rear end drawn from photographs of the grid. */
export function f1Shell(parts: Panels) {
  const { add, both, paint, arm } = parts;
  // Nose, cockpit and engine cover: the lap's colour over a carbon belly.
  both(
    skin(
      // Closed at the back, where it shows through the cockpit's opening.
      [...NOSE, drawnIn(NOSE.at(-1)!, [0, 0.42], -1.035, 0.02)],
      [40, 24],
      (u, v) => (u > 0.91 ? hollow : v > 0.62 ? carbon : paint),
    ),
  );
  cockpitSides(parts);
  both(
    skin(
      [
        // The intake: its lip, then the dark inside.
        drawnIn(COVER[0], [0, 0.8], 0.3, 0.02),
        drawnIn(COVER[0], [0, 0.8], 0.18, 0.82),
        drawnIn(COVER[0], [0, 0.8], 0.115, 0.93),
        ...COVER,
        ...MOUTH,
        drawnIn(MOUTH[1], [0, 0.52], 1.384, 0.95),
        drawnIn(MOUTH[1], [0, 0.52], 1.34, 0.88),
        drawnIn(MOUTH[1], [0, 0.52], 1.2, 0.02),
      ],
      [60, 26],
      (u, v) => (u < 0.17 || u > 0.8 ? hollow : v > 0.88 ? carbon : paint),
    ),
  );
  add(
    new T.LatheGeometry(
      [
        [0.06, 0],
        [0.057, 0.2],
        [0.05, 0.2],
        [0.046, 0.02],
        [0.001, 0.02],
      ].map(([r, y]) => new T.Vector2(r, y)),
      28,
    )
      .rotateX(Math.PI / 2)
      .translate(0, 0.525, 1.42),
    metal,
  );
  // The fin along the spine.
  add(
    plate(
      [
        [0.4, 0.978],
        [0.68, 0.978],
        [1.25, 0.944],
        [1.324, 0.92],
        [1.3, 0.672],
        [0.9, 0.792],
      ],
      0,
      0.012,
    ),
    paint,
  );

  both(
    skin(
      [
        drawnIn(POD[0], [0.52, 0.55], -0.43, 0.02),
        drawnIn(POD[0], [0.52, 0.55], -0.65, 0.8),
        drawnIn(POD[0], [0.52, 0.55], -0.758, 0.85),
        ...POD,
        drawnIn(POD.at(-1)!, [0.09, 0.28], 1.4, 0.02),
      ],
      [48, 30],
      (u, v) =>
        u < 0.21 || u > 0.92 ? hollow : v > 0.63 || u > 0.82 ? carbon : paint,
    ),
  );
  // The intake projects over the channel into the undercut.
  both(
    box([0.502, 0.473, -0.761], [0.346, 0.013, 0.114], 0.005, -0.05),
    carbon,
  );
  both(box([0.507, 0.552, -0.708], [0.009, 0.153, 0.1], 0.004, 0.14), carbon);
  both(closed(skin(FLOOR, [21, 14], carbon)));
  // Boot-shaped wheel wake boards, ahead of the sidepod inlets.
  both(
    plate(
      [
        [-1.57, 0.097],
        [-1.53, 0.357],
        [-1.465, 0.387],
        [-1.19, 0.379],
        [-1.056, 0.335],
        [-1.026, 0.155],
        [-0.823, 0.113],
        [-0.8, 0.098],
      ],
      0.739,
      0.012,
    ),
    carbon,
  );
  both(
    plate(
      [
        [-1.506, 0.337],
        [-1.464, 0.365],
        [-1.221, 0.362],
        [-1.083, 0.326],
        [-1.194, 0.331],
      ],
      0.746,
      0.004,
    ),
    paint,
  );
  both(box([0.69, 0.122, -1.288], [0.115, 0.012, 0.442], 0, -0.038), carbon);
  both(
    fin(
      [
        [0.771, 0.141, -0.99, 0.485],
        [0.736, 0.082, -1.12, 0.564],
      ],
      0.011,
    ),
  );
  for (let k = 0; k < 4; k++)
    both(box([0.757, 0.138, -0.779 + k * 0.339], [0.039, 0.014, 0.026]), metal);

  for (const [x, z] of [
    [0.36, -1.52],
    [0.46, -1.44],
    [0.56, -1.36],
  ])
    both(
      plate(
        [
          [z, 0.09],
          [z + 0.02, 0.24],
          [z + 0.16, 0.25],
          [z + 0.42, 0.09],
        ],
        x,
        0.008,
      ),
      carbon,
    );

  // The diffuser: over its shell, round the rim and back through the dark
  // inside, then the lip across the top.
  both(
    skin(
      [
        ...DIFFUSER,
        ...DIFFUSER.map((row) =>
          drawnIn(row, [0, 0.07], row[0][2], 0.965),
        ).reverse(),
      ],
      [18, 15],
      (u) => (u < 0.6 ? carbon : hollow),
    ),
  );
  add(new T.PlaneGeometry(0.66, 0.15), hollow).position.set(0, 0.105, 0.95);
  add(box([0, 0.294, 1.4], [0.74, 0.01, 0.07]), carbon);
  both(
    fin(
      [
        [0.17, 0.28, 1.2, 1.39],
        [0.17, 0.15, 1.1, 1.36],
      ],
      0.007,
    ),
  );
  // Winglets fill the gap between it and the tyres.
  both(box([0.44, 0.352, 1.45], [0.1, 0.075, 0.012], 0, -0.2), carbon);
  both(
    fin(
      [
        [0.4, 0.31, 1.32, 1.47],
        [0.43, 0.09, 1.2, 1.44],
      ],
      0.008,
    ),
  );
  for (let k = 0; k < 3; k++)
    both(
      box([0.462, 0.15 + k * 0.055, 1.4], [0.075, 0.008, 0.12], 0, -0.35),
      carbon,
    );

  // Gearbox and crash structure, with a recessed matrix of rain LEDs.
  both(
    skin(
      (
        [
          [1.3, 0.12, 0.44, 0.2],
          [1.5, 0.085, 0.45, 0.255],
          [1.7, 0.06, 0.452, 0.27],
          [1.79, 0.055, 0.45, 0.268],
          [1.8, 0.045, 0.44, 0.28],
          [1.801, 0.001, 0.37, 0.35],
        ] as const
      ).map(([z, w, top, low]) => [
        [0, top, z],
        [w * 0.75, top, z],
        [w, top - 0.02, z],
        [w * 0.94, low + 0.03, z],
        [w * 0.6, low, z],
        [0, low, z],
      ]),
      [15, 10],
      carbon,
    ),
  );
  add(box([0, 0.36, 1.799], [0.104, 0.151, 0.025], 0.009), carbon);
  add(box([0, 0.36, 1.812], [0.091, 0.134, 0.004]), ["#640b0b", [0.22, 0]]);
  add(box([0, 0.36, 1.816], [0.085, 0.126, 0.005]), lamp);
  // Heat-tinted exhaust lip and a dark bore.
  add(new T.CircleGeometry(0.049, 32).translate(0, 0.525, 1.598), hollow);
  add(new T.TorusGeometry(0.056, 0.003, 6, 36).translate(0, 0.525, 1.617), [
    "#ad936f",
    [0.31, 0],
  ]);
  both(box([0.228, 0.405, 1.56], [0.28, 0.014, 0.1]), carbon);

  // Rear wing: a main plane, two flaps and their endplates.
  const wing = (
    lead: Edge,
    trail: Edge,
    thick: number,
    belly: number,
    ink: Paint,
  ) =>
    add(
      aerofoil(
        WING_HALF_M - 0.004,
        (s) => [
          [lead[0] + bowed(s), lead[1]],
          [trail[0] + bowed(s) * 0.8, trail[1]],
        ],
        thick,
        belly,
        (chord) => (chord > 0.95 ? carbon : ink),
      ),
    );
  wing([0.778, 1.25], [0.809, 1.53], 0.037, 0.026, carbon);
  wing([0.818, 1.505], [0.858, 1.607], 0.02, 0.014, paint);
  wing([0.865, 1.594], [0.976, 1.695], 0.016, 0.008, paint);
  // The endplates stand upright beside it, then lean in to meet the tail.
  both(
    fin(
      [
        [WING_HALF_M, 0.972, 1.24, 1.78],
        [WING_HALF_M, 0.9, 1.22, 1.785],
        [WING_HALF_M, 0.77, 1.23, 1.78],
        [0.532, 0.71, 1.34, 1.75],
        [0.425, 0.58, 1.42, 1.7],
        [0.375, 0.48, 1.46, 1.66],
        [0.362, 0.4, 1.48, 1.64],
      ],
      0.016,
      paint,
    ),
  );
  both(box([WING_HALF_M, 0.879, 1.787], [0.023, 0.18, 0.018], 0.006), carbon);
  both(box([WING_HALF_M, 0.879, 1.797], [0.014, 0.166, 0.004]), lamp);
  for (const [z, y] of [
    [1.382, 0.79],
    [1.545, 0.837],
    [1.664, 0.94],
  ]) {
    both(
      new T.CylinderGeometry(0.013, 0.013, 0.025, 12)
        .rotateZ(Math.PI / 2)
        .translate(0.551, y, z),
      metal,
    );
  }
  add(
    plate(
      [
        [1.479, 0.783],
        [1.493, 0.863],
        [1.643, 0.92],
        [1.684, 0.924],
        [1.625, 0.828],
      ],
      0,
      0.015,
    ),
    carbon,
  );
  // Two blades carry it from the crash structure, one each side of the exhaust.
  both(
    fin(
      [
        [0.1, 0.815, 1.26, 1.4],
        [0.092, 0.68, 1.3, 1.44],
        [0.075, 0.55, 1.4, 1.54],
        [0.05, 0.44, 1.48, 1.64],
      ],
      0.013,
    ),
  );
  add(box([0, 0.85, 1.49], [0.045, 0.045, 0.22], 0.02, -0.22), carbon);

  rearSuspension(parts, 0.57);
  // Vanes on the rear brake ducts.
  for (let k = 0; k < 5; k++)
    both(
      box(
        [0.508, 0.17 + k * 0.078, 1.3 - Math.abs(k - 2) * 0.02],
        [0.105, 0.008, 0.2],
        0,
        -0.3,
      ),
      carbon,
    );

  // A low main plane and two active flaps. Their high point is inboard
  // of the tyre, with a shallow return at the endplate.
  for (let k = 0; k < 3; k++)
    add(
      aerofoil(
        0.89,
        (s) => {
          const out = Math.abs(s);
          const z = -3.45 + k * 0.135 + 0.119 * out ** 1.6;
          const rise = Math.sin(out * Math.PI) ** 2;
          const y = 0.111 + k * (0.039 + 0.029 * rise) + 0.027 * rise;
          return [
            [y, z],
            [y + 0.022 + k * 0.014 + 0.019 * rise, z + 0.156],
          ];
        },
        0.018,
        0.01,
        (_, s) => (k === 2 || (k === 1 && Math.abs(s) > 0.71) ? paint : carbon),
        24,
      ),
    );
  both(
    plate(
      [
        [-3.344, 0.071],
        [-3.34, 0.154],
        [-3.267, 0.234],
        [-3.144, 0.29],
        [-2.975, 0.31],
        [-2.895, 0.276],
        [-2.886, 0.145],
        [-2.939, 0.077],
      ],
      0.895,
      0.014,
    ),
    paint,
  );
  both(box([0.899, 0.073, -3.142], [0.091, 0.012, 0.418], 0.005), carbon);
  // A small lip and adjuster at the outboard end of the movable flap.
  both(
    plate(
      [
        [-3.195, 0.089],
        [-3.083, 0.112],
        [-2.95, 0.148],
        [-2.945, 0.08],
      ],
      0.937,
      0.006,
    ),
    carbon,
  );
  both(
    new T.CylinderGeometry(0.009, 0.009, 0.021, 10)
      .rotateZ(Math.PI / 2)
      .translate(0.896, 0.231, -2.962),
    metal,
  );
  for (const x of [0.195, 0.638, 0.855])
    both(
      plate(
        [
          [-3.263, 0.113],
          [-3.233, 0.217],
          [-3.088, 0.281],
          [-3.051, 0.193],
          [-3.118, 0.122],
        ],
        x,
        0.009,
      ),
      carbon,
    );
  // The lower front pivot sits on a boss below the narrow nose.
  both(box([0.109, 0.239, -2.61], [0.076, 0.103, 0.124], 0.021), carbon);
  FRONT_ARMS.forEach(arm);
  arm([[0.146, 0.402, -2.16], [0.668, 0.392, -2.365], 0.019, 0.043]);
  // Uprights, cooling scoops and the rear faces of the brake drums.
  for (const [x, z] of [
    [0.618, -2.45],
    [0.555, 1.1],
  ]) {
    both(
      new T.CylinderGeometry(0.194, 0.2, 0.043, 28)
        .rotateZ(Math.PI / 2)
        .translate(x, 0.35, z),
      carbon,
    );
    both(
      box([x - 0.039, 0.395, z - 0.114], [0.094, 0.181, 0.159], 0.023),
      carbon,
    );
    both(box([x - 0.045, 0.4, z - 0.193], [0.061, 0.132, 0.007]), hollow);
  }
  for (const [x, h, z] of [
    [0, 0.151, -1.433],
    [0.059, 0.081, -1.596],
  ]) {
    const deck = z < -1.5 ? 0.66 : 0.69;
    add(
      new T.CylinderGeometry(0.003, 0.005, h, 8).translate(x, deck + h / 2, z),
      carbon,
    );
    add(
      new T.CylinderGeometry(0.012, 0.017, 0.024, 12).translate(x, deck, z),
      metal,
    );
  }

  add(closed(halo(undefined, true)));
  add(haloFairing(undefined, true));
  add(flipped(pillar()));
  both(flipped(winglet()));
  both(
    new RoundedBoxGeometry(0.27, 0.063, 0.1, 3, 0.028)
      .rotateY(-0.31)
      .translate(0.609, 0.693, -1.245),
    paint,
  );
  both(
    box([0, 0, 0], [0.243, 0.046, 0.006], 0.003)
      .rotateY(-0.31)
      .translate(0.594, 0.695, -1.196),
    metal,
  );
  both(
    box([0, 0, 0], [0.269, 0.013, 0.104], 0.006)
      .rotateY(-0.31)
      .translate(0.609, 0.663, -1.245),
    carbon,
  );
  arm([[0.252, 0.626, -1.161], [0.523, 0.66, -1.253], 0.012, 0.041]);
  arm([[0.354, 0.62, -0.8], [0.67, 0.665, -1.262], 0.014, 0.024]);
}

/** The whole car of the comparison lap, in metres from the eye. */
export function ghostBody(
  accent: string,
  material: T.Material,
  spec: CarSpec,
  design: CarDesign,
  replay = false,
) {
  const root = new T.Group();
  const parts = panels(root, material, accent);
  const { add } = parts;
  design.shell(parts);
  add(box([0, 0.42, -0.45], [0.46, 0.1, 1.2], 0.04), hollow);
  driver(parts, design.wheel);
  // The camera pod over the airbox.
  add(box([0, 1.065, 0.27], [0.23, 0.032, 0.09], 0.014), carbon);
  add(box([0, 1.025, 0.28], [0.028, 0.07, 0.08], 0.012), carbon);

  add(box([0, 1.065, 0.271], [0.069, 0.043, 0.115], 0.015), carbon);
  for (const s of [-1, 1]) {
    add(
      new T.CylinderGeometry(0.016, 0.016, 0.018, 16)
        .rotateX(Math.PI / 2)
        .translate(0, 1.065, 0.271 + 0.058 * s),
      metal,
    );
    add(
      new T.CircleGeometry(0.012, 16)
        .rotateY(s > 0 ? 0 : Math.PI)
        .translate(0, 1.065, 0.271 + 0.068 * s),
      hollow,
    );
    add(
      box([0.093 * s, 1.066, 0.27], [0.018, 0.034, 0.091], 0.008),
      parts.paint,
    );
  }

  const steered: T.Group[] = [];
  for (const [x, ahead] of spec.tyres) {
    const front = ahead > 0,
      w = front ? spec.frontWidth : spec.rearWidth;
    const hub = new T.Group();
    hub.scale.set(1, 0.97, 0.97);
    hub.position.set(x, 0.35, -ahead);
    hub.userData.moves = front;
    if (front) steered.push(hub);
    root.add(hub);
    const tyre = tyreGeometry(w, 24, 48).rotateZ(Math.PI / 2);
    add(tyre, rubber, hub);
    if (replay) {
      const side = Math.sign(x);
      // Save the axle coordinates before welding. A negative weave marks
      // rubber (with its distance across the tread) or the wheel face.
      const spinning = (g: T.BufferGeometry, face: boolean) => {
        const { position, uv, finish } = g.attributes;
        for (let i = 0; i < position.count; i++) {
          uv.setXY(i, position.getY(i), position.getZ(i));
          finish.setY(i, face ? -1 : -2 - (Math.abs(position.getX(i)) * 2) / w);
        }
      };
      spinning(tyre, false);
      const rim = new T.RingGeometry(0.055, 0.223, 48)
        .rotateY((side * Math.PI) / 2)
        .translate(side * w * 0.38, 0, 0);
      add(rim, metal, hub);
      spinning(rim, true);
      // Recessed centre lock and retaining collar.
      for (const [radius, depth, ink, count] of [
        [0.06, 0.39, carbon, 32],
        [0.046, 0.403, metal, 24],
        [0.036, 0.414, ["#bd914b", [0.32, 0]], 12],
        [0.024, 0.421, hollow, 24],
      ] as const) {
        add(
          new T.CylinderGeometry(radius, radius, 0.022, count)
            .rotateZ(Math.PI / 2)
            .translate(side * w * depth, 0, 0),
          ink as Paint,
          hub,
        );
      }
    } else for (const g of design.spokes(x, w)) add(g, metal, hub);
    for (const s of [-1, 1])
      for (const [part, points] of rimRings(w))
        add(
          new T.LatheGeometry(points, 36),
          part === "barrel" ? carbon : metal,
          hub,
        ).rotation.z = (-s * Math.PI) / 2;
  }
  return { root, steered };
}
