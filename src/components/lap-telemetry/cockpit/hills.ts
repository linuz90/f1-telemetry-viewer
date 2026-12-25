import * as T from "three";
import type { Circuit } from "./circuit";
import type { Lighting } from "./lighting";
import { SKY } from "./sky";
import {
  type Album,
  COLUMNS,
  COMMON,
  HILLSIDE_M,
  leafLight,
  LEAVES,
  ROWS,
} from "./trees";
import { grainUniforms, NOISE, seeded, VEIL, veilUniforms } from "./world";

/** The hills stand clear of the ground around the circuit, which ends here. */
const CLEAR_M = 335;
/** Metres along the ridge between columns, and rows from crest to foot. */
const COLUMN_M = 12,
  SLOPE_ROWS = 18,
  FLOOR_ROWS = 3;
/** The trees standing along a crest reach this high over it. */
const FRINGE_M = 17;

/** Repeatable noise for the shape of a slope, 0 to 1. */
function folds(x: number, y: number) {
  const at = (i: number, j: number) => {
    const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const i = Math.floor(x),
    j = Math.floor(y);
  const u = T.MathUtils.smoothstep(x - i, 0, 1),
    v = T.MathUtils.smoothstep(y - j, 0, 1);
  return T.MathUtils.lerp(
    T.MathUtils.lerp(at(i, j), at(i + 1, j), u),
    T.MathUtils.lerp(at(i, j + 1), at(i + 1, j + 1), u),
    v,
  );
}

function material(
  light: Lighting,
  sky: T.Texture,
  album: Album,
  terrain: Circuit["terrain"],
  trees: boolean,
  fringe: boolean,
) {
  const { fog, fogDensity } = light;
  const { woods, rock, haze = 1 } = terrain;
  return new T.ShaderMaterial({
    side: T.DoubleSide,
    alphaToCoverage: fringe,
    defines: fringe ? { FRINGE: "" } : {},
    uniforms: {
      ...leafLight(light),
      ...veilUniforms(light),
      ...grainUniforms,
      hillside: { value: album.hillside },
      skyMap: { value: sky },
      paint: { value: album.paint },
      wood: { value: new T.Color(woods ?? "#4d6134") },
      meadow: { value: new T.Color(trees ? "#5f6b3a" : "#8d8674") },
      stone: { value: new T.Color(rock ?? "#8a8578") },
      bare: { value: rock ? 1 : 0 },
      wooded: { value: trees || woods ? 1 : 0 },
      haze: { value: fog },
      cloud: { value: light.cloud },
      // At dusk the valley's own blue shade hangs in the air too.
      air: { value: 0.8 - 0.4 * light.lamps * (1 - light.wet) },
      // As hazy as the scene's own fog makes a tree 1.8 km away, but never
      // lost in it, since the hills stand further off, unless it rains.
      murk: {
        value:
          haze * Math.min(9e-4 * (1 + 1.4 * light.wet), fogDensity ** 2 * 1800),
      },
    },
    vertexShader: `attribute float along; varying vec3 vWorld,vWay; varying float vAlong,vUp,vFoot;
 void main(){vFoot=uv.x;vWorld=position;vWay=normal;vAlong=along;vUp=uv.y;gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);}`,
    fragmentShader: `varying vec3 vWorld,vWay; varying float vAlong,vUp,vFoot;
 uniform sampler2D hillside,paint; uniform vec3 key,sun,above,below,wood,meadow,stone,haze; uniform float murk,bare,wooded,cloud,air;
 ${NOISE}
 ${VEIL}
 ${LEAVES}
 ${SKY}
 void main(){
 float along=abs(vAlong);
 vec3 look=vWorld-cameraPosition; float away=length(look); look/=away;
 vec3 slope=normalize(vWay);
 // Woods give way to meadows towards the valley.
 float open_=noise2d(vec2(along*.0023,vWorld.y*.009))*.5+noise2d(vec2(along*.008,vWorld.y*.026)+9.)*.3+noise2d(vWorld.xz*.036)*.13+noise2d(vWorld.xz*.14)*.07;
 float cleared=smoothstep(0.,.03,open_-.12*bare-mix(.86,.57,smoothstep(.15,.95,vFoot)))*wooded+1.-wooded;
 vec2 tread=vec2(along,vWorld.y);
 // Shade of passing clouds.
 float shade=mix(1.,.42,smoothstep(.52,.68,noise2d(vWorld.xz*.0013+31.)*.7+noise2d(vWorld.xz*.0045)*.3)*(1.-cloud));
 vec3 lit=sun*shade;
 #ifdef FRINGE
 // Single trees along the crest, three rows of them.
 vec4 tree=vec4(0.); float grey=1.;
 vec2 dx=vec2(dFdx(along),dFdx(vUp)), dy=vec2(dFdy(along),dFdy(vUp));
 for(int k=0;k<3;k++){
 float x=along/6.4+float(k)*.36, id=floor(x), f=fract(x)-.5;
 float r=hash2(vec2(id,float(k)*17.+3.)), s=(.42+.5*r)*(.6+.75*noise2d(vec2(id*.13,float(k)*5.))), q=hash2(vec2(id*3.,float(k)*11.+8.));
 f=(f+(q-.5)*.3)*(q<.5?-1.:1.)*6.4/(${FRINGE_M.toFixed(1)}*s*.86);
 float up=vUp/s;
 if(abs(f)>.49||up>.96) continue;
 float tile=floor(q*${COMMON}.), scale=1./(${FRINGE_M.toFixed(1)}*s);
 vec4 t=textureGrad(paint,vec2((mod(tile,${COLUMNS}.)+.5+f)/${COLUMNS}.,(floor(tile/${COLUMNS}.)+up)/${ROWS}.),dx*vec2(scale/${COLUMNS}.,1./${ROWS}.),dy*vec2(scale/${COLUMNS}.,1./${ROWS}.));
 if(t.a>tree.a){tree=t; grey=.75+.5*r;}
 }
 float cover=tree.a*step(cleared,.5);
 cover=clamp((cover-.35)/max(fwidth(cover),.05)+.5,0.,1.);
 if(cover<.04) discard;
 vec3 ink=wood*(.45+.8*tree.r)*grey;
 vec3 c=leaves(ink,normalize(slope+vec3(0.,.3,0.)),look,key,lit,above,below,tree.g*(.5+.5*vUp));
 #else
 float cover=1.;
 // The photographed hillside faces whoever looks: laid across the nearest two
 // of eight ways round, or its trees would lean on slopes seen at an angle.
 float turn=atan(look.z,look.x)*2.5464791, step_=floor(turn), part=smoothstep(.3,.7,turn-step_);
 vec4 t=vec4(0.);
 for(int k=0;k<2;k++){
 float a=(step_+float(k))*.39269908; vec2 across=vec2(dot(vWorld.xz,vec2(-sin(a),cos(a))),vWorld.y);
 vec2 dx=vec2(dot(dFdx(vWorld.xz),vec2(-sin(a),cos(a))),dFdx(vWorld.y)), dy=vec2(dot(dFdy(vWorld.xz),vec2(-sin(a),cos(a))),dFdy(vWorld.y));
 t+=textureGrad(hillside,across/${HILLSIDE_M.toFixed(1)}+a,dx/${HILLSIDE_M.toFixed(1)},dy/${HILLSIDE_M.toFixed(1)})*(k==0?1.-part:part);
 }
 vec2 lean=t.ba*2.-1.;
 vec3 right=normalize(cross(vec3(0.,1.,0.),-look));
 vec3 n=normalize(right*lean.x+vec3(0.,lean.y,0.)-look*sqrt(max(.05,1.-dot(lean,lean))));
 vec3 ink=wood*(.45+.8*t.r)*(.72+.56*noise2d(vWorld.xz*.011)+.2*(noise2d(vWorld.xz*.05)-.5));
 // How squarely the whole slope faces the sun sets the light of its woods.
 float turned=clamp(.5+1.1*dot(slope,key),.12,1.35);
 vec3 c=leaves(ink,normalize(n+slope*.7),look,key,lit*turned,above,below,t.g);
 vec3 field=meadow*(.6+.55*noise2d(vWorld.xz*.02)+.25*noise2d(vWorld.xz*.09));
 // Hedges and lone trees break the meadows up.
 field=mix(field,ink*.6,smoothstep(.76,.8,noise2d(tread*vec2(.13,.2))));
 vec3 turf=field*(lit*max(0.,dot(slope,key))+mix(below,above,.5+.5*slope.y));
 c=mix(c,turf,smoothstep(.35,.65,cleared+(t.r-.6)*.5));
 if(bare>.5){
 float ledge=noise2d(vec2(along*.004,vWorld.y*.03))*.6+noise2d(vec2(along*.021,vWorld.y*.09))*.4;
 float crag=smoothstep(.42,.55,ledge+.0009*(vWorld.y-120.)+(t.r-.6)*.12);
 // Rock falls in buttresses, each with a lit side and one in shade.
 vec2 e=vec2(.9,0.); vec2 face=vec2(along*.045,vWorld.y*.02);
 float r0=noise2d(face)*.6+noise2d(face*3.1)*.3+noise2d(face*9.)*.1;
 float r1=noise2d(face+e.xy*.25)*.6+noise2d((face+e.xy*.25)*3.1)*.3+noise2d(face*9.+2.)*.1;
 vec3 rn=normalize(slope+right*(r0-r1)*2.4+vec3(0.,(r0-.5)*.8,0.));
 vec3 grey=stone*(.55+.75*r0);
 c=mix(c,grey*(lit*max(0.,dot(rn,key))+mix(below,above,.5+.5*rn.y)),crag);
 }
 #endif
 // Whatever it loses to the air takes the colour of the sky behind it.
 c=mix(mix(haze,skyAt(normalize(vec3(look.x,.035,look.z))).rgb,air),c,exp(-away*murk));
 gl_FragColor=vec4(veiled(c,vWorld),cover);
 }`,
  });
}

/**
 * The hills on the skyline: three ranges of real slopes, folded into spurs and
 * gullies, so the sun picks out their shape, with woods standing on them.
 */
export function hills(
  scene: T.Scene,
  detail: Circuit,
  samples: { x: number; y: number; z: number }[],
  light: Lighting,
  sky: T.Texture,
  album: Album,
) {
  const { ridge, rough = 1 } = detail.terrain;
  // The trees along the crests, for pictures that do without.
  const crests = new T.Group();
  scene.add(crests);
  if (ridge.length < 2) return crests;
  const trees = !!detail.style?.trees;
  const slopes = material(light, sky, album, detail.terrain, trees, false),
    fringe = material(light, sky, album, detail.terrain, trees, true);
  const random = seeded(23);
  const middle = { x: 0, z: 0 };
  for (const p of samples) {
    middle.x += p.x / samples.length;
    middle.z += p.z / samples.length;
  }
  const sparse = samples.filter((_, i) => i % 6 === 0);
  /** The nearest bit of road, and how far off it is. */
  const nearest = (x: number, z: number) => {
    let best = Infinity,
      y = 0;
    for (const p of sparse) {
      const d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d < best) {
        best = d;
        y = p.y;
      }
    }
    return { d: Math.sqrt(best), y };
  };
  const rows = SLOPE_ROWS + FLOOR_ROWS;
  for (let layer = 0; layer < 3; layer++) {
    const scale = 1.45 - 0.206 * layer;
    const crest: { x: number; z: number; h: number; along: number }[] = [];
    let along = 0;
    for (let i = 1; i < ridge.length; i++) {
      const a = ridge[i - 1],
        b = ridge[i];
      const long = Math.hypot(b[0] - a[0], b[1] - a[1]) * scale;
      const n = Math.ceil(long / COLUMN_M);
      for (let j = 0; j < n; j++) {
        const t = j / n;
        const [x, z, height] = a.map((v, k) => (v + (b[k] - v) * t) * scale);
        crest.push({
          x,
          z,
          along: along + long * t,
          h:
            height * (0.94 - 0.08 * layer) +
            14 * rough * Math.sin(x * 0.021 + z * 0.014 + layer * 4) +
            6 * rough * Math.sin(x * 0.044 - z * 0.028) +
            random() * 3,
        });
      }
      along += long;
    }
    // A closed ring meets itself; an open one stops where it stops.
    const first = ridge[0],
      last = ridge[ridge.length - 1];
    const closed = Math.hypot(first[0] - last[0], first[1] - last[1]) < 5;
    crest.push(
      closed
        ? { ...crest[0], along }
        : {
            x: last[0] * scale,
            z: last[1] * scale,
            h: last[2] * scale * (0.94 - 0.08 * layer),
            along,
          },
    );
    const n = crest.length;
    /** Counted either way from halfway round a ring, so what is laid out by
     * its size runs on across the seam instead of starting over. */
    const laid = (s: number) => (closed ? s - along / 2 : s);
    // How far each column's slope may run in before the circuit's own ground.
    const near = crest.map((p) => nearest(p.x, p.z));
    const inward = crest.map((p) => {
      const dx = middle.x - p.x,
        dz = middle.z - p.z,
        long = Math.hypot(dx, dz) || 1;
      return { x: dx / long, z: dz / long };
    });
    const room = crest.map((p, i) => {
      let far = 0;
      while (
        far < 1400 &&
        nearest(p.x + inward[i].x * (far + 40), p.z + inward[i].z * (far + 40))
          .d > CLEAR_M
      )
        far += 40;
      return far;
    });
    const even = (values: number[]) =>
      values.map((_, i) => {
        let low = Infinity;
        for (let k = -3; k <= 3; k++)
          low = Math.min(
            low,
            // The last column of a ring is its first again.
            values[
              closed
                ? (i + k + n - 1) % (n - 1)
                : Math.max(0, Math.min(n - 1, i + k))
            ],
          );
        return low;
      });
    const limits = even(room);
    const positions = new Float32Array(n * rows * 3),
      alongs = new Float32Array(n * rows),
      foot = new Float32Array(n * rows * 2);
    crest.forEach((p, i) => {
      const ground = near[i].y - 6;
      const tall = Math.max(4, p.h - ground);
      const run = Math.min(limits[i], 90 + tall * 2.5);
      for (let r = 0; r < rows; r++) {
        const slope = r < SLOPE_ROWS;
        const t = slope ? (r / (SLOPE_ROWS - 1)) ** 1.25 : 1;
        const f = slope ? 0 : (r - SLOPE_ROWS + 1) / FLOOR_ROWS;
        const off = run * t + (limits[i] - run) * f;
        const s = p.along;
        // Spurs run down from the crest, with gullies between them.
        const spur =
          1 -
          2 * Math.abs(folds(s / 210 + layer * 7, t * 1.3) - 0.5) +
          0.5 *
            (1 - 2 * Math.abs(folds(s / 83 + layer * 3, t * 2.1 + 5) - 0.5));
        const fall = (1 - t) ** 1.18;
        const y =
          ground +
          tall * fall +
          Math.sin(Math.PI * Math.min(1, t * 1.02)) *
            tall *
            0.34 *
            (spur - 0.8) -
          8 * f;
        const k = (i * rows + r) * 3;
        positions[k] = p.x + inward[i].x * off;
        positions[k + 1] = y;
        positions[k + 2] = p.z + inward[i].z * off;
        alongs[i * rows + r] = laid(s);
        foot[(i * rows + r) * 2] = t;
      }
    });
    // The folds don't come round to where they began, so the seam is closed by
    // hand.
    if (closed) positions.copyWithin((n - 1) * rows * 3, 0, rows * 3);
    const indices: number[] = [];
    for (let i = 1; i < n; i++)
      for (let r = 1; r < rows; r++) {
        const a = (i - 1) * rows + r - 1,
          b = i * rows + r - 1;
        indices.push(a, a + 1, b, b, a + 1, b + 1);
      }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.BufferAttribute(positions, 3));
    g.setAttribute("along", new T.BufferAttribute(alongs, 1));
    g.setAttribute("uv", new T.BufferAttribute(foot, 2));
    g.setIndex(indices);
    g.computeVertexNormals();
    const { normal } = g.attributes;
    // Whichever way the ridge was drawn, its slopes face up.
    let up = 0;
    for (let i = 0; i < normal.count; i++) up += normal.getY(i);
    if (up < 0)
      for (let i = 0; i < normal.count; i++)
        normal.setXYZ(i, -normal.getX(i), -normal.getY(i), -normal.getZ(i));
    if (closed)
      for (let r = 0; r < rows; r++) {
        const end = (n - 1) * rows + r;
        const x = normal.getX(r) + normal.getX(end),
          y = normal.getY(r) + normal.getY(end),
          z = normal.getZ(r) + normal.getZ(end);
        const long = Math.hypot(x, y, z) || 1;
        for (const k of [r, end])
          normal.setXYZ(k, x / long, y / long, z / long);
      }
    // The nearest range first: it hides most of the others.
    const mesh = new T.Mesh(g, slopes);
    mesh.renderOrder = 2.6 - layer * 0.2;
    scene.add(mesh);
    if (!trees) continue;
    const line = new T.BufferGeometry();
    const place: number[] = [],
      facing: number[] = [],
      uv: number[] = [],
      s: number[] = [],
      order: number[] = [];
    crest.forEach((p, i) => {
      const k = i * rows;
      for (const v of [0, 1]) {
        place.push(p.x, positions[k * 3 + 1] - 2 + v * FRINGE_M, p.z);
        facing.push(normal.getX(k), normal.getY(k), normal.getZ(k));
        uv.push(0, v);
        s.push(laid(p.along));
      }
      if (i) {
        const j = i * 2;
        order.push(j - 2, j - 1, j, j, j - 1, j + 1);
      }
    });
    line.setAttribute("position", new T.Float32BufferAttribute(place, 3));
    line.setAttribute("normal", new T.Float32BufferAttribute(facing, 3));
    line.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
    line.setAttribute("along", new T.Float32BufferAttribute(s, 1));
    line.setIndex(order);
    const edge = new T.Mesh(line, fringe);
    edge.renderOrder = 2.7 - layer * 0.2;
    crests.add(edge);
  }
  return crests;
}
