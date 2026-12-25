import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import {
  halo,
  haloFairing,
  pillar,
  strut,
  winglet,
  type Strut,
} from "./bodywork";
import { FRONT_ARMS, FRONT_TYRE_M, REAR_TYRE_M } from "./car";
import { painted, type Finish } from "./finish";
import { rimRings, tyreGeometry } from "./tyre";
import { TYRES } from "../../../analysis/lapCoach";

type Point = [x: number, y: number, z: number];
type Paint = [ink: string, finish: Finish];

/**
 * What the car is made of. Weave marks the parts `ghost.ts` keeps from
 * glowing, and a roughness over 1 a lamp, which shines instead of being lit.
 */
const carbon: Paint = ["#1d1d21", [0.44, 1]],
  hollow: Paint = ["#050506", [0.95, 1]],
  metal: Paint = ["#85858c", [0.3, 0]],
  rubber: Paint = ["#1f1f22", [0.66, 0]],
  lamp: Paint = ["#ff0e08", [2, 0]];

/**
 * A smooth skin through a net of points. Rows run from nose to tail and each
 * row from the top outwards and down, which is what turns the outside out. A
 * point given twice makes a crease.
 */
function skin(
  rows: Point[][],
  [along, across]: [number, number],
  paint: Paint | ((u: number, v: number) => Paint),
) {
  const thread = (points: T.Vector3[], n: number) => {
    const curve = new T.CatmullRomCurve3(points);
    return Array.from({ length: n + 1 }, (_, i) => curve.getPoint(i / n));
  };
  const columns = rows[0].map((_, j) =>
    thread(
      rows.map((row) => new T.Vector3(...row[j])),
      along,
    ),
  );
  const position: number[] = [],
    color: number[] = [],
    index: number[] = [],
    finishes: Finish[] = [];
  const c = new T.Color();
  for (let i = 0; i <= along; i++) {
    const row = columns.map((column) => column[i]);
    thread(row, across).forEach((p, j) => {
      const [ink, finish] =
        typeof paint === "function" ? paint(i / along, j / across) : paint;
      p.toArray(position, position.length);
      c.set(ink).toArray(color, color.length);
      finishes.push(finish);
      if (!i || !j) return;
      const k = i * (across + 1) + j,
        before = k - across - 1;
      index.push(before - 1, k - 1, before, before, k - 1, k);
    });
  }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(position, 3));
  g.setAttribute("color", new T.Float32BufferAttribute(color, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return painted(g, finishes);
}

/** Closes the two ends of a skin, or of one of the driver's own parts. */
function closed(g: T.BufferGeometry) {
  // The first triangle reaches from the first row to the second.
  const across = g.index!.getX(1);
  const { position } = g.attributes;
  const from: number[] = [],
    index: number[] = [];
  for (const row of [0, position.count - across]) {
    const ring = Array.from({ length: across }, (_, j) =>
      new T.Vector3().fromBufferAttribute(position, row + j),
    );
    // An outline that ends where it began says that point twice.
    if (ring[0].distanceTo(ring[across - 1]) < 1e-6) ring.pop();
    // Seen flat, from the side it runs round anticlockwise.
    const n = new T.Vector3();
    ring.forEach((p, k) => n.add(p.clone().cross(ring[(k + 1) % ring.length])));
    n.normalize();
    const x = ring[1].clone().sub(ring[0]).normalize(),
      y = n.clone().cross(x);
    const flat = ring.map((p) => new T.Vector2(p.dot(x), p.dot(y)));
    const start = from.length;
    from.push(...ring.map((_, k) => row + k));
    for (const face of T.ShapeUtils.triangulateShape(flat, [])) {
      const anticlockwise = T.ShapeUtils.area(face.map((k) => flat[k])) > 0;
      // The first end faces that side and the last one away from it.
      if (anticlockwise !== !row) face.reverse();
      index.push(...face.map((k) => start + k));
    }
  }
  const cap = new T.BufferGeometry();
  for (const name of ["position", "color", "finish"]) {
    const source = g.attributes[name];
    const values = from.flatMap((i) =>
      Array.from({ length: source.itemSize }, (_, k) =>
        source.getComponent(i, k),
      ),
    );
    cap.setAttribute(
      name,
      new T.Float32BufferAttribute(values, source.itemSize),
    );
  }
  cap.setIndex(index);
  cap.computeVertexNormals();
  return mergeGeometries([g, cap]);
}

/** Turns a part inside out: some of the driver's own face inwards, which only
 * shows from outside. */
function flipped(g: T.BufferGeometry) {
  const { array } = g.index!;
  for (let i = 0; i < array.length; i += 3)
    [array[i], array[i + 1]] = [array[i + 1], array[i]];
  g.computeVertexNormals();
  return g;
}

/** An outline moved along the car and drawn in towards a point. */
function drawnIn(
  outline: Point[],
  [x, y]: [x: number, y: number],
  z: number,
  scale: number,
): Point[] {
  return outline.map((p) => [
    x + (p[0] - x) * scale,
    y + (p[1] - y) * scale,
    z,
  ]);
}

/** A plate standing along the car, from its outline as z and y. */
function plate(outline: [z: number, y: number][], x: number, thick: number) {
  const shape = new T.Shape(outline.map(([z, y]) => new T.Vector2(-z, y)));
  return new T.ExtrudeGeometry(shape, { depth: thick, bevelEnabled: false })
    .rotateY(Math.PI / 2)
    .translate(x - thick / 2, 0, 0);
}

/**
 * An upright blade that leans or narrows on its way down: at each step, where
 * it stands and how far it reaches from front to back.
 */
function fin(
  steps: [x: number, y: number, front: number, back: number][],
  thick: number,
  paint = carbon,
) {
  const sides = skin(
    steps.map(([x, y, front, back]) => {
      const at = (side: number, k: number): Point => [
        x + (side * thick) / 2,
        y,
        T.MathUtils.lerp(back, front, k),
      ];
      return [
        at(0, 0),
        at(1, 0.06),
        at(1, 0.5),
        at(1, 0.9),
        at(0, 1),
        at(-1, 0.9),
        at(-1, 0.5),
        at(-1, 0.06),
        at(0, 0),
      ];
    }),
    [steps.length * 3, 16],
    paint,
  );
  return closed(sides);
}

/** An edge of a wing: its height and depth. */
type Edge = [y: number, z: number];

/**
 * One element of a wing. `edges` gives its leading and trailing edge at a
 * place across the span, from -1 to 1, and it hangs `belly` below the straight
 * line between them, as a wing that pushes a car down does.
 */
function aerofoil(
  half: number,
  edges: (s: number) => [lead: Edge, trail: Edge],
  thick: number,
  belly: number,
  paint: (chord: number, s: number) => Paint,
) {
  const steps = 5,
    spans = 12;
  const rows = Array.from({ length: spans + 1 }, (_, i) => {
    const s = (i / spans) * 2 - 1;
    const [[y0, z0], [y1, z1]] = edges(s);
    const long = Math.hypot(y1 - y0, z1 - z0);
    const upY = (z1 - z0) / long,
      upZ = (y0 - y1) / long;
    const on = (k: number, side: number): Point => {
      const c = k / steps;
      const off =
        side * thick * 1.3 * Math.sqrt(c) * (1 - c) - belly * 4 * c * (1 - c);
      return [
        s * half,
        y0 + (y1 - y0) * c + upY * off,
        z0 + (z1 - z0) * c + upZ * off,
      ];
    };
    // From the trailing edge over the top and back underneath.
    return [
      ...Array.from({ length: steps + 1 }, (_, k) => on(steps - k, 1)),
      ...Array.from({ length: steps }, (_, k) => on(k + 1, -1)),
    ];
  });
  return closed(
    skin(rows, [spans, steps * 4], (u, v) =>
      paint(Math.abs(v * 2 - 1), u * 2 - 1),
    ),
  );
}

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
    [w * 0.5, top - tall * 0.012, z],
    [w * 0.86, top - tall * 0.07, z],
    [w, top - tall * 0.24, z],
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
const POD: Point[][] = (
  [
    [
      -0.66,
      [0.33, 0.632],
      [0.51, 0.645],
      [0.66, 0.628],
      [0.712, 0.575],
      [0.66, 0.485],
      [0.5, 0.435],
      [0.34, 0.425],
    ],
    [
      -0.5,
      [0.33, 0.645],
      [0.52, 0.66],
      [0.685, 0.636],
      [0.738, 0.56],
      [0.69, 0.44],
      [0.51, 0.37],
      [0.34, 0.36],
    ],
    [
      -0.2,
      [0.33, 0.648],
      [0.53, 0.652],
      [0.698, 0.618],
      [0.75, 0.52],
      [0.708, 0.36],
      [0.55, 0.23],
      [0.34, 0.2],
    ],
    [
      0.15,
      [0.32, 0.632],
      [0.52, 0.612],
      [0.682, 0.56],
      [0.736, 0.45],
      [0.71, 0.28],
      [0.61, 0.13],
      [0.34, 0.09],
    ],
    [
      0.5,
      [0.29, 0.585],
      [0.46, 0.53],
      [0.6, 0.455],
      [0.655, 0.35],
      [0.65, 0.22],
      [0.59, 0.11],
      [0.32, 0.08],
    ],
    [
      0.82,
      [0.24, 0.52],
      [0.36, 0.445],
      [0.455, 0.365],
      [0.495, 0.28],
      [0.495, 0.19],
      [0.46, 0.11],
      [0.26, 0.08],
    ],
    [
      1.12,
      [0.17, 0.46],
      [0.24, 0.385],
      [0.3, 0.315],
      [0.33, 0.26],
      [0.335, 0.21],
      [0.32, 0.17],
      [0.18, 0.15],
    ],
    [
      1.36,
      [0.09, 0.4],
      [0.15, 0.35],
      [0.19, 0.3],
      [0.2, 0.26],
      [0.2, 0.22],
      [0.19, 0.19],
      [0.09, 0.18],
    ],
  ] as [number, ...Edge[]][]
).map(([z, ...outline]) =>
  [...outline, outline[0]].map(([x, y]): Point => [x, y, z]),
);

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

/**
 * The car of the lap you are compared with, whole, where the driver's own in
 * `car.ts` ends at what its driver sees. A 2026 car, its rear end drawn from
 * photographs of the grid: that is the side you follow. Everything is measured
 * in metres from the eye, as in `car.ts`.
 */
export function ghostBody(accent: string, material: T.Material) {
  const root = new T.Group();
  const paint: Paint = [accent, [0.24, 0]];
  const add = (g: T.BufferGeometry, ink?: Paint, parent = root) => {
    const mesh = new T.Mesh(ink ? painted(g, ink[1], ink[0]) : g, material);
    parent.add(mesh);
    return mesh;
  };
  /** Both sides of the car, from the right one. */
  const both = (g: T.BufferGeometry, ink?: Paint) => {
    add(g, ink);
    add(g).scale.x = -1;
  };
  const box = (
    [x, y, z]: Point,
    [w, h, l]: Point,
    r = 0,
    turn = 0,
  ): T.BufferGeometry =>
    (r ? new RoundedBoxGeometry(w, h, l, 1, r) : new T.BoxGeometry(w, h, l))
      .rotateX(turn)
      .translate(x, y, z);
  /** An arm of the suspension. */
  const arm = (parts: Strut) => both(strut(parts, 1), carbon);

  // Nose, cockpit and engine cover: the lap's colour over a carbon belly.
  both(
    skin(
      // Closed at the back, where it shows through the cockpit's opening.
      [...NOSE, drawnIn(NOSE.at(-1)!, [0, 0.42], -1.035, 0.02)],
      [40, 24],
      (u, v) => (u > 0.91 ? hollow : v > 0.62 ? carbon : paint),
    ),
  );
  both(
    skin(COCKPIT, [28, 28], (_, v) =>
      v < 0.24 ? hollow : v > 0.85 ? carbon : paint,
    ),
  );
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
        [0.5, 0.94],
        [0.86, 0.965],
        [1.27, 0.915],
        [1.345, 0.88],
        [1.36, 0.64],
        [0.9, 0.82],
      ],
      0,
      0.012,
    ),
    paint,
  );

  both(
    skin(
      [
        drawnIn(POD[0], [0.52, 0.55], -0.3, 0.02),
        drawnIn(POD[0], [0.52, 0.55], -0.56, 0.84),
        drawnIn(POD[0], [0.52, 0.55], -0.672, 0.93),
        ...POD,
        drawnIn(POD.at(-1)!, [0.09, 0.28], 1.4, 0.02),
      ],
      [55, 32],
      (u, v) =>
        u < 0.17 || u > 0.92 ? hollow : v > 0.55 || u > 0.82 ? carbon : paint,
    ),
  );
  both(closed(skin(FLOOR, [21, 14], carbon)));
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

  // Gearbox and crash structure, with a ring of rain light on its end.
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
  add(
    new T.TorusGeometry(0.031, 0.0095, 8, 28)
      .scale(1, 1.5, 0.6)
      .translate(0, 0.362, 1.803),
    lamp,
  );
  add(box([0, 0.405, 1.56], [0.72, 0.014, 0.1]), carbon);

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
        WING_HALF_M,
        (s) => [
          [lead[0] + bowed(s), lead[1]],
          [trail[0] + bowed(s) * 0.8, trail[1]],
        ],
        thick,
        belly,
        (chord) => (chord > 0.95 ? carbon : ink),
      ),
    );
  wing([0.795, 1.25], [0.822, 1.53], 0.045, 0.028, carbon);
  wing([0.828, 1.51], [0.888, 1.655], 0.026, 0.012, paint);
  wing([0.888, 1.635], [0.962, 1.745], 0.02, 0.008, paint);
  // The endplates stand upright beside it, then lean in to meet the tail.
  both(
    fin(
      [
        [WING_HALF_M, 0.972, 1.24, 1.78],
        [WING_HALF_M, 0.9, 1.22, 1.785],
        [WING_HALF_M - 0.004, 0.81, 1.25, 1.78],
        [0.5, 0.71, 1.34, 1.75],
        [0.425, 0.58, 1.42, 1.7],
        [0.375, 0.48, 1.46, 1.66],
        [0.362, 0.4, 1.48, 1.64],
      ],
      0.016,
      paint,
    ),
  );
  both(box([WING_HALF_M + 0.002, 0.878, 1.786], [0.014, 0.17, 0.012]), lamp);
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

  // Rear suspension, driveshafts and the vanes on the brake ducts.
  const arms: Strut[] = [
    [[0.12, 0.47, 0.82], [0.57, 0.52, 1.08], 0.02, 0.06],
    [[0.11, 0.46, 1.34], [0.57, 0.52, 1.13], 0.02, 0.06],
    [[0.2, 0.24, 0.8], [0.57, 0.22, 1.08], 0.02, 0.07],
    [[0.12, 0.25, 1.38], [0.57, 0.22, 1.14], 0.02, 0.07],
    [[0.1, 0.36, 1.1], [0.57, 0.35, 1.1], 0.036, 0.036],
    [[0.1, 0.5, 1.1], [0.55, 0.26, 1.12], 0.016, 0.03],
  ];
  arms.forEach(arm);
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

  // Front wing: four elements that climb and sweep back towards the tips, clear
  // of the tyres at full lock.
  for (let k = 0; k < 4; k++)
    add(
      aerofoil(
        0.89,
        (s) => {
          const out = Math.abs(s);
          const z = -3.45 + k * 0.1 + 0.13 * out ** 1.6;
          const y = 0.115 + k * 0.034 + 0.03 * Math.sin(out * Math.PI);
          return [
            [y, z],
            [y + 0.022 + k * 0.014, z + 0.13],
          ];
        },
        0.018,
        0.01,
        (_, s) => (k && Math.abs(s) > 0.2 ? paint : carbon),
      ),
    );
  both(
    plate(
      [
        [-3.34, 0.06],
        [-3.32, 0.23],
        [-3.2, 0.29],
        [-2.93, 0.305],
        [-2.88, 0.26],
        [-2.89, 0.06],
      ],
      0.895,
      0.014,
    ),
    paint,
  );
  FRONT_ARMS.forEach(arm);

  // Halo, mirrors and the driver. No pinstripes: from another car they are
  // thinner than a pixel and break up into dots.
  add(closed(halo()));
  add(haloFairing());
  add(flipped(pillar()));
  both(flipped(winglet()));
  both(
    new RoundedBoxGeometry(0.27, 0.07, 0.1, 3, 0.022)
      .rotateY(-0.31)
      .translate(0.609, 0.693, -1.245),
    paint,
  );
  arm([[0.354, 0.62, -0.8], [0.67, 0.665, -1.262], 0.014, 0.024]);
  add(box([0, 0.42, -0.45], [0.46, 0.1, 1.2], 0.04), hollow);
  add(box([0, 0.63, 0.06], [0.44, 0.24, 0.2], 0.07), carbon);
  add(box([0, 0.56, -0.28], [0.42, 0.18, 0.28], 0.08), carbon);
  const helmet = new T.SphereGeometry(0.136, 40, 28).scale(0.95, 1.02, 1.14);
  const { position } = helmet.attributes;
  painted(helmet, [0.16, 0], "#ffffff");
  for (let i = 0; i < position.count; i++) {
    const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
    const visor = z < -0.035 && y > -0.03 && y < 0.05;
    const c = new T.Color(
      visor ? "#08080a" : Math.abs(x) < 0.03 ? accent : "#d9d9de",
    );
    helmet.attributes.color.setXYZ(i, c.r, c.g, c.b);
  }
  add(helmet.translate(0, 0.77, -0.2));
  // The camera pod over the airbox.
  add(box([0, 1.065, 0.27], [0.23, 0.032, 0.09], 0.014), carbon);
  add(box([0, 1.025, 0.28], [0.028, 0.07, 0.08], 0.012), carbon);

  const steered: T.Group[] = [];
  for (const [x, ahead] of TYRES) {
    const front = ahead > 0,
      w = front ? FRONT_TYRE_M : REAR_TYRE_M;
    const hub = new T.Group();
    hub.scale.set(1, 0.97, 0.97);
    hub.position.set(x, 0.35, -ahead);
    hub.userData.moves = front;
    if (front) steered.push(hub);
    root.add(hub);
    add(tyreGeometry(w, 22, 48), rubber, hub).rotation.z = Math.PI / 2;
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
