import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { addGloves } from "./gloves";
import { addScreen, type ScreenLap } from "./wheelScreen";
import type { CoachFrame } from "../../../analysis/lapCoach";

// Everything here is in wheel millimetres: x to the right, y up the wheel, z
// towards the driver. The grips and paddles fit the same hands on both cars.
type Point = [x: number, y: number];

const DARK = "#14161a",
  WHITE = "#f3f4f4",
  YELLOW = "#e9c62f",
  BLUE = "#1c3fc0",
  CAP = "#191a1d",
  POD = "#232528";

/** Push buttons: place, radius, paint, label and its ink. */
const BUTTONS: [
  x: number,
  y: number,
  r: number,
  paint: string,
  label: string,
  ink: string,
][] = [
  [-124, 54, 6.8, YELLOW, "SLM", DARK],
  [-102, 49, 6.6, BLUE, "+10", WHITE],
  [-84, 36, 6.6, "#a2e0b8", "NR", DARK],
  [-77, -14, 6.4, BLUE, "M", WHITE],
  [-78, -38, 6.4, "#dc3227", "×", WHITE],
  [-82, -61, 7, CAP, "BB-", WHITE],
  [124, 54, 6.8, "#ee8526", "PC", DARK],
  [102, 49, 6.6, BLUE, "+1", WHITE],
  [84, 36, 6.6, YELLOW, "PL", DARK],
  [77, -14, 6.4, CAP, "MARK", WHITE],
  [78, -38, 6.4, "#35b84a", "RAD", WHITE],
  [82, -61, 7, CAP, "BB+", WHITE],
];
/** Knurled wheels set into the plate: place, tilt, width, radius, paint. */
const THUMBWHEELS: [
  x: number,
  y: number,
  tilt: number,
  width: number,
  r: number,
  paint: string,
  digits: string,
][] = [
  [-134, 34, Math.PI / 2 - 0.42, 13, 11, "#b3161c", "345"],
  [134, 34, Math.PI / 2 + 0.42, 13, 11, "#1d5cb4", "212"],
  [-85, 11, 0, 10, 10, "#e08a1c", ""],
  [85, 11, 0, 10, 10, "#e08a1c", ""],
  [-97, -24, 0, 8, 9.5, "#c9cbc8", ""],
  [97, -24, 0, 8, 9.5, "#1f8f3d", ""],
];
/** Teeth round a thumbwheel, one facing the driver. */
const TEETH = 16;
/** The three rotaries: place, knob, where it points, and its ring's paints. */
const ROTARIES: [x: number, paint: string, turn: number, ring: string[]][] = [
  [-43, YELLOW, 1.75, ["#d9812b", BLUE, "#2f7fc4", YELLOW, "#8fd3a8"]],
  [0, BLUE, 0.5, [CAP, CAP, CAP, CAP, CAP]],
  [
    43,
    "#7fd8d0",
    0.65,
    ["#7fd8d0", "#7fd8d0", "#7fd8d0", "#7fd8d0", "#d5342c"],
  ],
];
const ROTARY_Y = -54;
/** What the middle rotary picks, down its left side, then its right. */
const MENU = [
  ["SYS", "DISP", "BITE", "VOL"],
  ["DIFF", "EXIT", "TRQ", "CTRL"],
];

/** The right half of an outline that is the same on both sides. */
const mirrored = (half: Point[]) => [
  ...half,
  ...half
    .slice(1, -1)
    .reverse()
    .map(([x, y]): Point => [-x, y]),
];
const PLATE = mirrored([
  [0, 74],
  [64, 74.5],
  [84, 78],
  [106, 80],
  [124, 75],
  [138, 64],
  [147, 50],
  [147, 29],
  [139, 21],
  [122, 25],
  [112, 31],
  [101, 27],
  [94, 19],
  [93, -3],
  [104, -8],
  [130, -7],
  [133, -36],
  [107, -42],
  [100, -48],
  [97, -63],
  [89, -73],
  [72, -78],
  [0, -78],
]);
const BEZEL = mirrored([
  [0, 66],
  [57, 66],
  [65, 58],
  [65, -17],
  [55, -28],
  [0, -28],
]);
/** Raised panels the right-hand buttons sit on, above and below the grip. */
const PODS: Point[][] = [
  [
    [73, 26],
    [73, 48],
    [82, 57],
    [104, 61],
    [118, 65],
    [130, 63],
    [134, 55],
    [128, 45],
    [112, 39],
    [100, 33],
    [93, 26],
  ],
  [
    [68, -5],
    [86, -5],
    [88, -40],
    [92, -54],
    [92, -66],
    [84, -71],
    [74, -69],
    [71, -58],
    [68, -44],
  ],
];
interface Wheel {
  plate: Point[];
  pods: Point[][];
  buttons: typeof BUTTONS;
  thumbwheels: typeof THUMBWHEELS;
  rotaries: typeof ROTARIES;
  screen: "xap" | "game";
}
export const gameWheel: Wheel = {
  plate: PLATE,
  pods: PODS,
  buttons: BUTTONS,
  thumbwheels: THUMBWHEELS,
  rotaries: ROTARIES,
  screen: "game",
};

/** XAP's double hand openings, six buttons below the display and two red selectors. */
export const xapWheel: Wheel = {
  plate: mirrored([
    [0, 69],
    [62, 69],
    [87, 78],
    [127, 78],
    [141, 67],
    [141, 54],
    [101, 55],
    [86, 42],
    [79, 12],
    [88, 1],
    [142, 1],
    [141, -22],
    [96, -23],
    [87, -34],
    [86, -54],
    [101, -68],
    [134, -70],
    [133, -83],
    [0, -82],
  ]),
  pods: [],
  thumbwheels: [],
  screen: "xap",
  buttons: [
    [-89, -10, 8, BLUE, "DRS", WHITE],
    [-71, -34, 7, WHITE, "N", DARK],
    [-64, -58, 7, YELLOW, "PL", DARK],
    [89, -10, 8, BLUE, "RAD", WHITE],
    [71, -34, 7, "#da2b20", "+", WHITE],
    [64, -58, 7, "#30bc54", "-", WHITE],
  ],
  rotaries: [
    [-26, "#e32c23", 0.52, [CAP]],
    [26, "#e32c23", -0.84, [CAP]],
  ],
};
const flip = (points: Point[]) =>
  points.map(([x, y]): Point => [-x, y]).reverse();
const outline = (points: Point[]) =>
  new T.Shape(points.map((p) => new T.Vector2(...p)));

/** The print covers this much of the wheel, at `PX` pixels a millimetre. */
const PRINT = { left: -152, bottom: -86, width: 304, height: 172 };
const PX = 5;

/**
 * The whole face as one picture: carbon, panels, caps, labels. Every part is
 * wrapped in it straight from the front (`onto`), so a button's sides take the
 * colour of its edge and the face is a single draw.
 */
function print(wheel: Wheel) {
  const canvas = document.createElement("canvas");
  canvas.width = PRINT.width * PX;
  canvas.height = PRINT.height * PX;
  const ctx = canvas.getContext("2d")!;
  const X = (x: number) => (x - PRINT.left) * PX,
    Y = (y: number) => canvas.height - (y - PRINT.bottom) * PX;
  const trace = (points: Point[]) => {
    ctx.beginPath();
    for (const [x, y] of points) ctx.lineTo(X(x), Y(y));
    ctx.closePath();
  };
  const dot = (x: number, y: number, r: number, paint: string) => {
    ctx.fillStyle = paint;
    ctx.beginPath();
    ctx.arc(X(x), Y(y), r * PX, 0, 2 * Math.PI);
    ctx.fill();
  };
  const words = (
    text: string,
    x: number,
    y: number,
    size: number,
    ink: string,
    turn = 0,
    room = Infinity,
  ) => {
    ctx.save();
    ctx.translate(X(x), Y(y));
    ctx.rotate(turn);
    ctx.fillStyle = ink;
    ctx.font = `700 ${size * PX}px "Helvetica Neue", Arial, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, 0, size * PX * 0.06, room * PX);
    ctx.restore();
  };
  const tape = (
    text: string,
    x: number,
    y: number,
    w: number,
    h: number,
    paint: string,
    ink: string,
    turn = 0,
  ) => {
    ctx.save();
    ctx.translate(X(x), Y(y));
    ctx.rotate(turn);
    ctx.fillStyle = paint;
    ctx.fillRect((-w / 2) * PX, (-h / 2) * PX, w * PX, h * PX);
    ctx.restore();
    words(text, x, y, h * 0.84, ink, turn, w * 0.86);
  };

  // A 2×2 twill, as on the plate the game shows.
  const tow = 9;
  ctx.fillStyle = "#1d1f22";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#303338";
  for (let i = 0; i * tow < canvas.width; i++)
    for (let j = 0; j * tow < canvas.height; j++)
      if ((i + j) % 4 < 2) ctx.fillRect(i * tow, j * tow, tow, tow);

  ctx.lineJoin = "round";
  for (const pod of wheel.pods)
    for (const points of [pod, flip(pod)]) {
      trace(points);
      ctx.fillStyle = POD;
      ctx.fill();
      ctx.strokeStyle = POD;
      ctx.lineWidth = 3 * PX;
      ctx.stroke();
    }

  if (wheel.screen === "game") {
    words("LAP TELEMETRY", 6, 70.6, 4.6, WHITE);
    for (const s of [-1, 1]) {
      for (const [x, y] of [
        [89, 53.5],
        [81.5, 48.5],
      ]) {
        dot(s * x, y, 2.6, "#0c0d0f");
        dot(s * x, y, 1.9, "#1b1d20");
      }
      dot(s * 100, 71, 3.4, "#9ba0a4");
      dot(s * 68, -72, 3.4, "#9ba0a4");
      for (const [x, y] of [
        [s * 100, 71],
        [s * 68, -72],
      ]) {
        tape("", x, y, 4.2, 0.9, "#1b1d20", DARK, 0.6);
        tape("", x, y, 4.2, 0.9, "#1b1d20", DARK, 0.6 + Math.PI / 2);
      }
    }
    words("BBAL", -72.4, 11, 4, WHITE, 0, 10.5);
    words("BMIG", 72.4, 11, 4, WHITE, 0, 10.5);
    words("MID", -77, -26, 4, WHITE);
    words("ENTRY", -128, 21.5, 4.2, WHITE, 0.4);
    words("HI SPEED", 128, 21.5, 4.2, WHITE, -0.4, 17);
  } else {
    for (const s of [-1, 1]) {
      for (const [x, y] of [
        [100, 71],
        [68, -72],
        [72, 14],
      ]) {
        dot(s * x, y, 4.3, "#090a0d");
        dot(s * x, y, 2.7, "#91979c");
        dot(s * x, y, 1.3, DARK);
      }
    }
    words("PAGE", -26, -34, 4, WHITE);
    words("MAP", 26, -34, 4, WHITE);
  }
  for (const [x, y, tilt, width, r, paint, digits] of wheel.thumbwheels) {
    ctx.save();
    ctx.translate(X(x), Y(y));
    ctx.rotate(-tilt);
    // A dark slot, the part of the wheel standing out of it, and its grooves,
    // which bunch up as they turn away.
    const reach = r * 0.95;
    ctx.fillStyle = "#08090a";
    ctx.fillRect(
      (-width / 2 - 1.2) * PX,
      (-reach - 1.4) * PX,
      (width + 2.4) * PX,
      (reach + 1.4) * 2 * PX,
    );
    ctx.fillStyle = paint;
    ctx.fillRect((-width / 2) * PX, -reach * PX, width * PX, reach * 2 * PX);
    ctx.fillStyle = "#00000073";
    for (let i = -3; i <= 3; i++) {
      const a = ((i + 0.5) / TEETH) * 2 * Math.PI;
      ctx.fillRect(
        (-width / 2) * PX,
        (Math.sin(a) * r - 0.65 * Math.cos(a)) * PX,
        width * PX,
        1.3 * Math.cos(a) * PX,
      );
    }
    ctx.restore();
    // The digits run round the wheel, so along the plate for these two.
    const along = -(tilt - Math.PI / 2);
    [...digits].forEach((digit, i) => {
      const at = (i - 1) * 6.2;
      words(
        digit,
        x + Math.cos(along) * at,
        y - Math.sin(along) * at,
        5.4,
        WHITE,
        along,
      );
    });
  }

  for (const [x, paint, turn, ring] of wheel.rotaries) {
    dot(x, ROTARY_Y, 15.6, "#0e0f11");
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * 2 * Math.PI;
      ctx.fillStyle = ring[Math.floor((i / 16) * ring.length)];
      ctx.beginPath();
      ctx.arc(
        X(x),
        Y(ROTARY_Y),
        15 * PX,
        a - 0.5 * Math.PI - 0.19,
        a - 0.5 * Math.PI + 0.19,
      );
      ctx.lineTo(X(x), Y(ROTARY_Y));
      ctx.fill();
      const lit = ring[0] !== CAP && ring[Math.floor((i / 16) * ring.length)];
      words(
        String(i + 1),
        x + Math.sin(a) * 12.5,
        ROTARY_Y + Math.cos(a) * 12.5,
        3.5,
        lit && lit !== BLUE ? DARK : WHITE,
        a,
      );
    }
    dot(x, ROTARY_Y, 10.4, paint);
    // The pointer, a white drop on the knob.
    ctx.save();
    ctx.translate(X(x), Y(ROTARY_Y));
    ctx.rotate(turn);
    ctx.fillStyle = paint === BLUE ? WHITE : DARK;
    ctx.beginPath();
    ctx.moveTo(0, -8.4 * PX);
    ctx.quadraticCurveTo(3 * PX, -2 * PX, 0, -1.4 * PX);
    ctx.quadraticCurveTo(-3 * PX, -2 * PX, 0, -8.4 * PX);
    ctx.fill();
    ctx.restore();
  }
  if (wheel.screen === "game") {
    MENU.forEach((names, side) =>
      names.forEach((name, i) =>
        tape(
          name,
          (side ? 1 : -1) * 21.4,
          ROTARY_Y + 11 - i * 7.2,
          9.6,
          4.4,
          ["#1c3fc0", "#1c3fc0", side ? "#c8a21c" : "#1c3fc0", "#1c3fc0"][i],
          side && i === 2 ? DARK : WHITE,
        ),
      ),
    );
    tape("STRAT", -57.5, -36, 17, 5.4, YELLOW, DARK, -0.7);
    tape("PU", 57.5, -36, 13, 5.4, "#7fd8d0", DARK, 0.7);
  }
  for (const [x, y, r, paint, label, ink] of wheel.buttons) {
    dot(x, y, r + 1.6, "#0b0c0e");
    dot(x, y, r + 0.4, paint);
    words(
      label,
      x,
      y,
      label === "×" ? 12 : label.length > 3 ? 3.9 : label.length > 2 ? 5 : 7.4,
      ink,
      0,
      r * 1.75,
    );
  }
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}

/** Wraps a part, already in its place on the wheel, in the print. */
function onto(g: T.BufferGeometry) {
  const { position } = g.attributes;
  const uv = new Float32Array(position.count * 2);
  for (let i = 0; i < position.count; i++) {
    uv[i * 2] = (position.getX(i) - PRINT.left) / PRINT.width;
    uv[i * 2 + 1] = (position.getY(i) - PRINT.bottom) / PRINT.height;
  }
  g.setAttribute("uv", new T.BufferAttribute(uv, 2));
  return g;
}

/** A wheel with `teeth` round its edge, facing the driver. */
function knurled(r: number, depth: number, teeth: number, cut: number) {
  const points = Array.from({ length: teeth * 6 }, (_, i) => {
    const a = (i / (teeth * 6)) * 2 * Math.PI;
    const tooth = T.MathUtils.smoothstep(Math.cos(a * teeth), -0.6, 0.2);
    const reach = r - cut * (1 - tooth);
    return new T.Vector2(Math.cos(a) * reach, Math.sin(a) * reach);
  });
  return new T.ExtrudeGeometry(new T.Shape(points), {
    depth: depth - 1.6,
    bevelSegments: 2,
    bevelThickness: 0.8,
    bevelSize: 0.7,
    bevelOffset: -0.7,
  });
}

export function addWheel(
  car: T.Group,
  brand: string,
  wheel: Wheel,
  lap: ScreenLap,
) {
  const rim = new T.Group();
  rim.userData.moves = true;
  // High enough that a 16:9 onboard shows the whole screen.
  rim.position.set(0, 0.756, -0.876);
  rim.rotation.x = -0.32;
  car.add(rim);
  // Rotate everything about the steering column, including the driver's
  // contact points on each grip.
  const panel = new T.Group();
  panel.scale.setScalar(0.001);
  rim.add(panel);
  const map = print(wheel);
  const face = new T.MeshStandardMaterial({
    map,
    roughness: 0.42,
    // The caps are fluorescent, and stay bright in the shade of the cockpit.
    emissive: "#fff",
    emissiveMap: map,
    emissiveIntensity: 0.12,
  });
  const rubber = new T.MeshStandardMaterial({
    color: "#17181c",
    roughness: 0.72,
  });
  const gloss = new T.MeshStandardMaterial({
    color: "#0a0b0d",
    roughness: 0.28,
  });
  const add = (g: T.BufferGeometry, material: T.Material) =>
    panel.add(new T.Mesh(g, material));
  const slab = (points: Point[], from: number, to: number, bevel: number) =>
    new T.ExtrudeGeometry(outline(points), {
      depth: to - from - bevel * 2,
      bevelSegments: 3,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelOffset: -bevel,
    }).translate(0, 0, from + bevel);

  add(onto(slab(wheel.plate, -22, 18, 4)), face);
  for (const pod of wheel.pods)
    for (const points of [pod, flip(pod)])
      add(onto(slab(points, 16, 20.4, 1.2)), face);
  add(slab(BEZEL, 12, 23, 2), gloss);
  // A visor keeps the sky off the shift lights.
  add(
    new RoundedBoxGeometry(128, 3, 9, 2, 1.4).translate(0, 64.6, 22.5),
    gloss,
  );
  const updateScreen = addScreen(panel, 23.4, lap, wheel.screen);

  const disc = (x: number, y: number, r: number, from: number, to: number) =>
    onto(
      new T.LatheGeometry(
        [
          new T.Vector2(r, from),
          new T.Vector2(r, to - 1),
          new T.Vector2(r - 0.9, to),
          new T.Vector2(0, to),
        ],
        28,
      )
        .rotateX(Math.PI / 2)
        .translate(x, y, 0),
    );
  for (const [x, y, r] of wheel.buttons) {
    add(disc(x, y, r + 1.3, 19, 22), face);
    add(disc(x, y, r, 20, 25.6), face);
  }
  for (const [x, y, tilt, width, r] of wheel.thumbwheels)
    add(
      onto(
        knurled(r, width, TEETH, 1.6)
          .translate(0, 0, -width / 2)
          .rotateY(Math.PI / 2)
          .rotateZ(tilt)
          .translate(x, y, 16),
      ),
      face,
    );
  for (const [x] of wheel.rotaries)
    add(onto(knurled(9.8, 13, 9, 1.7).translate(x, ROTARY_Y, 17)), face);
  const lamp = new T.MeshStandardMaterial({
    color: "#7d8186",
    roughness: 0.25,
  });
  for (const s of [-1, 1]) {
    // Marshalling lights, dark: a recording carries no flags.
    for (const y of [30, 36.5, 43])
      add(new T.SphereGeometry(1.8, 12, 8).translate(s * 69, y, 18.6), lamp);
    for (const [x, y] of [
      [100, 71],
      [68, -72],
    ])
      add(disc(s * x, y, 3.3, 17, 19), face);
    // The shift paddle sits behind the fingers and the thumb opening.
    add(
      new RoundedBoxGeometry(53, 92, 7, 3, 3)
        .rotateZ(-s * 0.08)
        .translate(s * 122, 0, -38),
      rubber,
    );
    // Each grip is a horn: it leaves the shoulder and ends below the hand.
    const grip = new T.CatmullRomCurve3(
      [
        [118, 62, -2],
        [140, 50, -1],
        [149, 12, 0],
        [148, -28, 0],
        [143, -60, 1],
        [134, -88, 3],
      ].map(([x, y, z]) => new T.Vector3(s * x, y, z)),
    );
    add(new T.TubeGeometry(grip, 40, 15, 16), rubber);
    add(
      new T.SphereGeometry(15, 16, 10)
        .scale(1, 0.6, 1)
        .translate(s * 134, -88, 3),
      rubber,
    );
  }
  // The quick release and the column behind it.
  add(
    new T.CylinderGeometry(27, 32, 90, 24)
      .rotateX(Math.PI / 2)
      .translate(0, 4, -66),
    rubber,
  );
  const updateGloves = addGloves(car, rim, brand);
  // In place from the start: the car's shading is baked before any frame.
  updateGloves(0);
  return (frame: CoachFrame, moving: boolean, timing: boolean) => {
    rim.rotation.z = -frame.car.steer * Math.PI;
    updateGloves(frame.car.steer);
    updateScreen(frame, moving, timing);
  };
}
