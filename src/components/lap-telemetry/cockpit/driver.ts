import * as T from "three";
import { gripShape, HAND } from "./gloves";
import {
  box,
  carbon,
  hollow,
  type Paint,
  type Panels,
  type Point,
} from "./panels";
import { HUB, type Wheel } from "./wheel";

/**
 * The driver in the cockpit as the cameras outside the car see them. Every
 * part is a regular grid, which is what lets `carDetail.ts` thin it out with
 * distance. Weaves below zero are marks for `DRIVER_INK`, which paints the
 * helmet and the overalls for each car: all of them share this one body.
 */
const SHELL: Paint[1] = [0.33, -0.25],
  SUIT: Paint[1] = [0.86, -0.4];

const black: Paint = ["#0c0c0e", [0.8, 0]],
  padding: Paint = ["#24262b", [0.74, 0]],
  strap: Paint = ["#24262c", [0.62, 0]],
  // Rough enough not to be taken for bare metal.
  trim: Paint = ["#d6d7da", [0.4, 0]],
  // Mirrored, so what it shows is mostly the sky.
  visor: Paint = ["#39404f", [0.12, 0]];

/** The middle of the head in the car, metres. */
const HEAD: Point = [0, 0.766, -0.2];

/**
 * Paints those marks in the shader of a car, after `LIVERY`, whose colours and
 * race number it borrows. Everyone's helmet is their own: `number_` picks the
 * design and its colours, round the team's.
 */
export const DRIVER_INK = `
 float pick(float salt){return fract(sin((number_+7.)*12.9898+salt*78.233)*43758.5453);}
 float side_(float d){float aa=max(fwidth(d),.0001);return smoothstep(-aa*.5,aa*.5,d);}
 vec3 helmetInk(vec3 pos,vec3 team){
 vec3 p=(pos-vec3(${HEAD.join(",")}))/vec3(.124,.138,.156);
 float turn=atan(p.x,-p.z), out_=abs(turn), lum=dot(team,vec3(.2126,.7152,.0722));
 vec3 against=lum>.26?graphite:chalk;
 float which=pick(1.);
 vec3 ground=which<.42?team:which<.74?chalk:graphite;
 vec3 second=which<.42?against:team;
 float hue=floor(pick(2.)*6.);
 vec3 third=hue<1.?vec3(.86,.5,.01):hue<2.?vec3(.62,.012,.016):hue<3.?vec3(.008,.2,.62):hue<4.?vec3(.74,.05,.24):hue<5.?vec3(.32,.66,.03):against;
 float design=floor(pick(3.)*5.);
 vec3 ink=ground;
 if(design<1.){
 // A broad stripe over the crown, and a dipped chin.
 float edge=abs(p.x)-.3-.1*p.z;
 ink=mix(second,ink,side_(edge)); ink=mix(ink,third,line(edge-.07,.026));
 float chin=p.y+.42-.3*smoothstep(1.,3.,out_);
 ink=mix(third,ink,side_(chin)); ink=mix(ink,second,line(chin-.05,.03));
 }else if(design<2.){
 // A blade that sweeps up from the chin to the back of the crown.
 float sweep=p.y-.08-.62*p.z-.16*sin(out_*2.);
 ink=mix(ink,second,side_(sweep+.36)*side_(.12-sweep)); ink=mix(ink,third,line(sweep-.2,.045));
 ink=mix(ink,second,side_(sweep-.42));
 }else if(design<3.){
 // A crown cut in points.
 float points=p.y-.44-.17*abs(fract(turn*1.2732+.5)*2.-1.);
 ink=mix(ink,second,side_(points)); ink=mix(ink,third,line(points+.09,.03));
 ink=mix(ink,third,side_(-.62-p.y));
 }else if(design<4.){
 // Rings, thinner as they climb.
 for(int i=0;i<3;i++){
 float k=float(i);
 ink=mix(ink,i==1?third:second,line(p.y-.5-.17*k+.1*p.z,.062-.014*k));
 }
 ink=mix(ink,second,side_(-.3-p.y-.35*p.z));
 }else{
 // Rays from the top, over a solid band.
 float ray=abs(fract(turn*1.5915)-.5)-.25;
 ink=mix(ink,second,side_(ray*.6)*side_(p.y-.42)); ink=mix(ink,third,side_(p.y-.93));
 ink=mix(ink,third,line(p.y-.36,.05)); ink=mix(ink,second,side_(-.42-p.y));
 }
 vec2 plate=vec2((out_-2.31)*-sign(p.x)/.43,(.03-p.y)/.5);
 vec3 disc=dot(ground,vec3(.33))>.3?graphite:chalk;
 ink=mix(ink,disc,numberAt(plate)*side_(out_-1.75));
 return mix(vec3(.01),ink,side_(p.y+.9));
 }
 vec3 suitInk(vec3 pos,vec3 normal_,vec3 team){
 float x=abs(pos.x), lum=dot(team,vec3(.2126,.7152,.0722));
 vec3 against=lum>.2?vec3(.02,.021,.027):vec3(.6,.61,.63);
 // Contrasting shoulders, a band above the glove and piping down the front
 // and the legs. The cloth is a little pale, as little light gets down there.
 vec3 ink=mix(team,vec3(lum),.1)*1.25+.012;
 vec3 pipe=lum>.2&&lum<.5?chalk:against;
 float yoke=x-.118-.2*(pos.z+.26);
 float top=side_(pos.z+.31);
 ink=mix(ink,against,side_(yoke)*top);
 ink=mix(ink,pipe,line(yoke,.004)*top);
 ink=mix(ink,against,line(pos.z+.6,.022)*step(.545,pos.y)*step(.12,x));
 ink=mix(ink,pipe,line(x-.1,.0035)*(1.-top)*step(pos.y,.6));
 return ink;
 }
 vec3 driverInk(vec3 pos,vec3 normal_,float mark,vec3 team,inout float rough,inout float coat){
 if(mark<-.32){rough=.88; return suitInk(pos,normal_,team);}
 rough=.3; coat=.9;
 return helmetInk(pos,team);
 }
`;

/** A smooth sheet, `rows` by `cols`, seen from the side its columns run
 * anticlockwise on. `wraps` when the last column meets the first. */
function sheet(
  rows: number,
  cols: number,
  at: (u: number, v: number) => Point,
  wraps = false,
) {
  const position: number[] = [],
    index: number[] = [];
  for (let i = 0; i <= rows; i++)
    for (let j = 0; j <= cols; j++) {
      position.push(...at(i / rows, j / cols));
      if (!i || !j) continue;
      const k = i * (cols + 1) + j,
        b = k - cols - 1;
      index.push(b - 1, k - 1, b, b, k - 1, k);
    }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(position, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  if (wraps) {
    const { normal } = g.attributes;
    const a = new T.Vector3(),
      b = new T.Vector3();
    for (let i = 0; i <= rows; i++) {
      const [first, last] = [i * (cols + 1), i * (cols + 1) + cols];
      a.fromBufferAttribute(normal, first)
        .add(b.fromBufferAttribute(normal, last))
        .normalize();
      for (const k of [first, last]) normal.setXYZ(k, a.x, a.y, a.z);
    }
  }
  g.userData.grid = [rows, cols];
  return g;
}

/** A limb through some points, closed at both ends: how wide it is each way
 * by how far along. */
function limb(
  points: Point[],
  size: (t: number, angle: number) => [across: number, up: number],
  rows: number,
  cols: number,
  upright = new T.Vector3(0, 1, 0),
) {
  const path = new T.CatmullRomCurve3(points.map((p) => new T.Vector3(...p)));
  const middle = new T.Vector3(),
    along = new T.Vector3(),
    across = new T.Vector3(),
    up = new T.Vector3();
  return sheet(
    rows,
    cols,
    (u, v) => {
      // The first and last rows close the ends the next ones open.
      const row = Math.round(u * rows);
      const t = T.MathUtils.clamp((row - 1) / (rows - 2), 0, 1);
      const open = row > 0 && row < rows ? 1 : 0;
      path.getPoint(t, middle);
      path.getTangent(t, along);
      across.crossVectors(along, upright).normalize();
      up.crossVectors(across, along);
      const a = v * 2 * Math.PI;
      const [w, h] = size(t, a).map((r) => r * open);
      middle
        .addScaledVector(across, Math.cos(a) * w)
        .addScaledVector(up, Math.sin(a) * h);
      return middle.toArray();
    },
    true,
  );
}

/** The helmet from crown to neck: height, half width, front and back. */
const SECTIONS = [
  [0.138, 0, 0, 0],
  [0.134, 0.036, 0.042, 0.048],
  [0.117, 0.072, 0.085, 0.094],
  [0.085, 0.1, 0.119, 0.126],
  [0.045, 0.117, 0.141, 0.146],
  [0.005, 0.1235, 0.152, 0.154],
  [-0.035, 0.124, 0.157, 0.151],
  [-0.072, 0.12, 0.162, 0.138],
  [-0.104, 0.112, 0.16, 0.122],
  [-0.128, 0.103, 0.148, 0.11],
  [-0.137, 0.093, 0.132, 0.1],
  [-0.128, 0.082, 0.112, 0.088],
].map(([y, w, front, back]) => new T.Vector4(y, w, front, back));

const section = new T.Vector4();
/** The helmet's section `t` of the way from crown to neck. */
function sectionAt(t: number) {
  const at = Math.min(t * (SECTIONS.length - 1), SECTIONS.length - 1.0001);
  const i = Math.floor(at),
    f = at - i;
  const point = (k: number) =>
    SECTIONS[T.MathUtils.clamp(k, 0, SECTIONS.length - 1)];
  const [a, b, c, d] = [point(i - 1), point(i), point(i + 1), point(i + 2)];
  for (const key of ["x", "y", "z", "w"] as const)
    section[key] =
      b[key] +
      0.5 *
        f *
        (c[key] -
          a[key] +
          f *
            (2 * a[key] -
              5 * b[key] +
              4 * c[key] -
              d[key] +
              f * (3 * (b[key] - c[key]) + d[key] - a[key])));
  return section;
}
/** On the shell, `turn` radians round from the front, `lift` metres off it. */
function onShell(t: number, turn: number, lift = 0): Point {
  const { x: y, y: w, z: front, w: back } = sectionAt(t);
  // Squarer than an ellipse: flat cheeks and a blunt chin.
  const bend = (v: number) => Math.sign(v) * Math.abs(v) ** 0.9;
  const s = bend(Math.sin(turn)),
    c = bend(Math.cos(turn));
  const long = c > 0 ? front : back;
  const p = new T.Vector3(s * w, y, -c * long);
  // Straight out of the shell, or near enough for a few millimetres.
  const out = new T.Vector3(p.x, p.y * 0.8, p.z).normalize();
  return p
    .addScaledVector(out, lift)
    .add(new T.Vector3(...HEAD))
    .toArray();
}
/** How far down the shell a height above the head's middle is. */
function depthOf(y: number) {
  let [a, b] = [0, 0.9];
  for (let i = 0; i < 18; i++) {
    const m = (a + b) / 2;
    if (sectionAt(m).x > y) a = m;
    else b = m;
  }
  return a;
}
/** A piece lying on the shell: its height and turn, and how far it stands off. */
const piece = (
  rows: number,
  cols: number,
  at: (u: number, v: number) => [y: number, turn: number, lift: number],
) =>
  sheet(rows, cols, (u, v) => {
    const [y, turn, lift] = at(u, v);
    return onShell(depthOf(y), turn, lift);
  });

const { lerp, smoothstep: smooth } = T.MathUtils;
/** Rises over the first `edge` of a piece and falls over the last. */
const domed = (x: number, edge: number) =>
  Math.sqrt(Math.min(1, Math.min(x, 1 - x) / edge));

function helmet({ add, both, paint }: Panels) {
  add(
    sheet(24, 32, (u, v) => onShell(u, (0.5 - v) * 2 * Math.PI), true),
    [paint[0], SHELL],
  );
  // The visor: deep in front, drawn in to its pivots beside the ears.
  const wide = 1.72;
  /** Its upper and lower edges, meeting in a round end at each pivot. */
  const port = (v: number, more: number) => {
    const side = Math.abs(v * 2 - 1);
    const shut = smooth(side, 0.45, 0.9);
    const high = lerp(0.066, 0.035, shut) + more,
      low = lerp(-0.034, -0.014, shut) - more;
    const end = Math.max(0, side - 0.88) / 0.12;
    const half = ((high - low) / 2) * Math.sqrt(1 - end * end);
    return [(high + low) / 2 + half, (high + low) / 2 - half];
  };
  // Every piece clears the shell by more than its flat panels cut corners.
  const glass = (
    from: number,
    to: number,
    lift: number,
    more: number,
    rows: number,
  ) =>
    piece(rows, 24, (u, v) => {
      const [high, low] = port(v, more);
      const down = lerp(from, to, u);
      return [
        lerp(high, low, down),
        (1 - v * 2) * (wide + more * 4),
        lift + (more ? 0 : 0.0026 * domed(down, 0.2)),
      ];
    });
  // Its rubber seal, the glass, and the strip that keeps the sun out.
  add(glass(0, 1, 0.0014, 0.0055, 3), black);
  add(glass(0, 1, 0.0026, 0, 6), visor);
  add(glass(0.03, 0.25, 0.0034, 0, 1), trim);
  // The pivots, and the tabs of the tear-offs on them.
  both(
    piece(1, 8, (u, v) => {
      const a = v * 2 * Math.PI;
      return [
        0.011 + Math.sin(a) * 0.017 * u,
        wide - 0.1 - Math.cos(a) * 0.12 * u,
        0.0074 - u * 0.0016,
      ];
    }),
    ["#3b3d43", [0.36, 0]],
  );
  add(
    piece(1, 3, (u, v) => [
      lerp(0.019, 0.003, u),
      -(wide - 0.42) - v * 0.17,
      0.008 + v * 0.004,
    ]),
    trim,
  );
  // The chin bar's grille: one long opening under the visor, in three.
  for (const [from, to] of [
    [0.56, 0.21],
    [0.18, -0.18],
    [-0.21, -0.56],
  ])
    add(
      piece(1, 5, (u, v) => {
        const turn = lerp(from, to, v);
        // Lower in the middle, and pinched towards the cheeks.
        const half = 0.0075 - 0.009 * turn * turn;
        return [-0.066 + 0.02 * turn * turn + (1 - 2 * u) * half, turn, 0.0013];
      }),
      hollow,
    );
  // Two low scoops over the brow, open in front.
  both(
    piece(4, 6, (u, v) => {
      const high = domed(v, 0.45) * smooth(u, 0, 0.8);
      return [lerp(0.121, 0.09, u), lerp(0.52, 0.2, v), 0.0015 + 0.01 * high];
    }),
    ["#17181b", [0.4, 0]],
  );
  // The spoiler: it leaves the crown, stands off it and is cut square.
  add(
    piece(5, 12, (u, v) => {
      const long = 0.052 * domed(v, 0.3),
        run = Math.min(1, u / 0.8);
      return [
        0.1 - long * run,
        Math.PI + (0.5 - v) * 1.9,
        0.0016 + 0.02 * (u > 0.99 ? 0 : run ** 1.6) * domed(v, 0.2),
      ];
    }),
    ["#17181b", [0.4, 0]],
  );
}

/** The collar that holds the head in a crash, on the shoulders under the
 * belts, and the two tethers from it to the helmet. */
function collar({ add, both }: Panels) {
  add(
    limb(
      [
        [-0.078, 0.592, -0.36],
        [-0.092, 0.625, -0.25],
        [-0.096, 0.646, -0.15],
        [-0.062, 0.662, -0.076],
        [0, 0.668, -0.056],
        [0.062, 0.662, -0.076],
        [0.096, 0.646, -0.15],
        [0.092, 0.625, -0.25],
        [0.078, 0.592, -0.36],
      ],
      (t) => {
        const back = Math.sin(t * Math.PI) ** 3;
        return [lerp(0.03, 0.013, back), lerp(0.009, 0.038, back)];
      },
      15,
      6,
    ),
    carbon,
  );
  // The neck, in a balaclava.
  add(
    limb(
      [
        [0, 0.56, -0.19],
        [0, 0.7, -0.195],
      ],
      () => [0.075, 0.08],
      4,
      8,
      new T.Vector3(0, 0, 1),
    ),
    black,
  );
  both(
    limb(
      [
        [0.112, 0.7, -0.13],
        [0.1, 0.668, -0.108],
        [0.07, 0.655, -0.07],
      ],
      () => [0.003, 0.011],
      5,
      4,
    ),
    strap,
  );
}

/** Chest and shoulders in overalls, with the belts over them. */
function body({ add, both, paint }: Panels) {
  /** Its surface, `x` across and `u` of the way from the seat to the lap. */
  const chest = (u: number, x: number, lift = 0): Point => {
    const z = lerp(0, -0.62, u);
    const out = Math.abs(x) / 0.222;
    const high = lerp(0.61, 0.6, smooth(u, 0, 0.3)) - 0.135 * smooth(u, 0.3, 1);
    const fall = 0.03 * out + 0.17 * out ** 6;
    // Cloth pulled towards the belts and the arms.
    const fold =
      0.0045 *
      Math.sin(z * 62 + 2.4 * Math.sin(x * 17) + 7 * Math.abs(x)) *
      smooth(out, 0.2, 0.6);
    return [x, high - fall + fold + lift, z];
  };
  add(
    sheet(12, 16, (u, v) => chest(u, (0.5 - v) * 0.444)),
    [paint[0], SUIT],
  );
  // Legs, up to the knees under the wheel.
  both(
    limb(
      [
        [0.09, 0.43, -0.5],
        [0.1, 0.48, -0.68],
        [0.105, 0.5, -0.86],
        [0.105, 0.44, -1.02],
      ],
      (t, a) => {
        const r = lerp(0.084, 0.062, t);
        const fold = 1 + 0.035 * Math.sin(t * 40 + 2 * Math.sin(a));
        return [r * fold, r * fold];
      },
      10,
      8,
    ),
    [paint[0], SUIT],
  );
  // Shoulder straps, over the collar and down to the buckle.
  both(
    sheet(10, 2, (u, v) => {
      const middle = lerp(0.082, 0.032, smooth(u, 0.05, 1));
      const over = 0.021 * (1 - smooth(u, 0.25, 0.5));
      const p = chest(lerp(0.05, 0.84, u), middle + (0.5 - v) * 0.062, 0);
      p[1] += 0.006 + over - 0.0035 * Math.abs(v * 2 - 1) ** 4;
      return p;
    }),
    strap,
  );
  // The adjusters, and the buckle where every strap meets.
  both(box([0.052, 0.556, -0.37], [0.066, 0.009, 0.03], 0, -0.3), [
    "#8b8d94",
    [0.3, 0],
  ]);
  add(
    new T.CylinderGeometry(0.036, 0.04, 0.02, 12)
      .rotateX(-0.35)
      .translate(0, 0.504, -0.55),
    ["#b01c1c", [0.42, 0]],
  );
}

/** The wheel's frame of the car, for what is given in its millimetres. Set
 * down into the cockpit: `HUB` holds it up to where the onboard sees it all. */
const onWheel = new T.Matrix4()
  .makeRotationX(HUB.lean)
  .setPosition(HUB.at[0], HUB.at[1] - 0.085, HUB.at[2] + 0.045)
  .scale(new T.Vector3(0.001, 0.001, 0.001));
const inCar = (p: Point) =>
  new T.Vector3(...p).applyMatrix4(onWheel).toArray() as Point;

function arms({ both, paint }: Panels) {
  const wrist = inCar(HAND.wrist),
    cuff = inCar([145, -76, 125]);
  const mid = cuff.map((v, i) => (v + wrist[i]) / 2) as Point;
  // From the shoulder round the elbow and up into the glove.
  both(
    limb(
      [
        [0.13, 0.566, -0.1],
        [0.172, 0.565, -0.2],
        [0.187, 0.548, -0.34],
        [0.18, 0.538, -0.47],
        [0.165, 0.566, -0.59],
        mid,
      ],
      (t, a) => {
        const r =
          lerp(0.058, 0.046, smooth(t, 0, 0.5)) - 0.018 * smooth(t, 0.6, 1);
        // Creases bunch on the inside of the elbow.
        const fold =
          0.055 *
          Math.sin(t * 36 + 2.2 * Math.sin(a + 0.5)) *
          (0.5 + 0.5 * Math.sin(a * 2 + t * 9));
        return [r * (1 + fold), r * (1 + fold)];
      },
      20,
      9,
    ),
    [paint[0], SUIT],
  );
  both(
    limb(
      [cuff, mid, wrist],
      (t) => {
        const r = lerp(0.04, 0.028, smooth(t, 0, 0.9));
        return [r, r];
      },
      6,
      9,
    ),
    ["#202126", [0.8, 0]],
  );
  // The hand on the grip: a palm from the wrist to the knuckles, then the
  // fingers and thumb where the onboard has them.
  const glove: Paint = ["#cbccd0", [0.82, 0]];
  const [first, , , last] = HAND.fingers.map(([knuckle]) => knuckle);
  const knuckles = first.map((v, i) => (v + last[i]) / 2) as Point;
  const row = new T.Vector3(...first).sub(new T.Vector3(...last)).normalize();
  const digit = (points: Point[], r: number[], rows: number) =>
    limb(
      points,
      (t) => {
        const at = t * (r.length - 1),
          i = Math.min(Math.floor(at), r.length - 2);
        // Rounded off at the tip.
        const girth =
          lerp(r[i], r[i + 1], at - i) * Math.sqrt(1 - smooth(t, 0.82, 1.001));
        return [girth, girth];
      },
      rows,
      5,
    ).applyMatrix4(onWheel);
  both(
    limb(
      [HAND.wrist, [168, -30, 34], knuckles],
      (t) => [lerp(20, 13, t), lerp(26, 40, smooth(t, 0, 0.8))],
      7,
      8,
      row,
    ).applyMatrix4(onWheel),
    glove,
  );
  HAND.fingers.forEach((points, i) =>
    both(digit(points, HAND.girth[i], 7), glove),
  );
  both(
    digit(
      [[137, -18, 54], ...HAND.thumb, [98, 21, 24]],
      [15, 13, 11, 9.4, 9],
      6,
    ),
    glove,
  );
}

function wheelTop({ add, both }: Panels, wheel: Wheel) {
  const part = (g: T.BufferGeometry, ink: Paint) =>
    add(g.applyMatrix4(onWheel), ink);
  const plate = new T.Shape(wheel.plate.map((p) => new T.Vector2(...p)));
  part(
    new T.ExtrudeGeometry(plate, { depth: 38, bevelEnabled: false }).translate(
      0,
      0,
      -20,
    ),
    carbon,
  );
  part(new T.PlaneGeometry(126, 88).translate(0, 20, 20), [
    "#10151c",
    [0.34, 0],
  ]);
  part(new T.PlaneGeometry(52, 34).translate(0, 26, 20.6), [
    "#aeb7c0",
    [0.5, 0],
  ]);
  for (const [x, y, r, ink] of wheel.buttons)
    part(new T.CircleGeometry(r, 8).translate(x, y, 21), [ink, [0.45, 0]]);
  for (const [x, ink] of wheel.rotaries)
    part(new T.CircleGeometry(11, 10).translate(x, -54, 22), [ink, [0.45, 0]]);
  const grip = gripShape(10, 6).applyMatrix4(onWheel);
  both(grip, ["#17181c", [0.7, 0]]);
  part(
    new T.CylinderGeometry(24, 34, 150, 10, 1, true)
      .rotateX(Math.PI / 2)
      .translate(0, 4, -92),
    carbon,
  );
}

/** What fills the opening round the driver: the padded surround their head
 * rests in, the lining down the sides, and the bulkhead ahead of the wheel. */
function surround({ add, both }: Panels) {
  add(
    limb(
      [
        [-0.186, 0.638, -0.52],
        [-0.192, 0.648, -0.34],
        [-0.196, 0.66, -0.16],
        [-0.168, 0.7, 0.0],
        [-0.088, 0.744, 0.068],
        [0, 0.756, 0.084],
        [0.088, 0.744, 0.068],
        [0.168, 0.7, 0.0],
        [0.196, 0.66, -0.16],
        [0.192, 0.648, -0.34],
        [0.186, 0.638, -0.52],
      ],
      (t, a) => {
        const back = Math.sin(t * Math.PI) ** 4;
        // Moulded foam in a box: flat on top, its edges rounded.
        const square =
          (Math.abs(Math.cos(a)) ** 6 + Math.abs(Math.sin(a)) ** 6) ** (-1 / 6);
        return [
          lerp(0.022, 0.036, back) * square,
          lerp(0.034, 0.085, back) * square,
        ];
      },
      18,
      10,
    ),
    padding,
  );
  both(box([0.215, 0.56, -0.6], [0.02, 0.2, 0.62]), hollow);
  add(box([0, 0.6, -1.0], [0.2, 0.2, 0.03]), hollow);
  add(box([0, 0.55, 0.05], [0.44, 0.2, 0.16]), hollow);
}

/** The driver, their wheel and the inside of the cockpit. */
export function driver(parts: Panels, wheel: Wheel) {
  surround(parts);
  body(parts);
  collar(parts);
  arms(parts);
  wheelTop(parts, wheel);
  helmet(parts);
}
