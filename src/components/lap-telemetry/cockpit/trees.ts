import * as T from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import type { Lighting } from "./lighting";
import { grainUniforms, NOISE, seeded, VEIL, veilUniforms } from "./world";

type Random = () => number;
export type Wood = "conifer" | "broadleaf";

/** The album: each tree is photographed side on, for the forest to reuse. */
export const COLUMNS = 4,
  ROWS = 2;
/** The first five are the wood's own species, then two of the other, or of a
 * palm, and a shrub for the undergrowth. */
export const COMMON = 5;
const OTHER = 2,
  SHRUB = 7;
const tilePx = () => (matchMedia("(pointer: coarse)").matches ? 512 : 896);
/** How wide and high the photographed hillside is, in metres, and in pixels. */
export const HILLSIDE_M = 96;
const HILLSIDE_PX = 1024;

const VERTEX =
  "varying vec2 vUv; void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}";

/**
 * Sprigs of leaves and lengths of branch in a tile one unit wide and high,
 * facing the camera. `paint` is brightness, how open to the sky a leaf is,
 * leaf (1) or bark (0).
 */
function sketch() {
  const at: number[] = [],
    way: number[] = [],
    axes: number[] = [],
    paint: number[] = [];
  let left = 0,
    low = 0;
  return {
    /** Moves the pen to another tile. */
    turn(tile: number) {
      left = (tile % COLUMNS) + 0.5;
      low = Math.floor(tile / COLUMNS);
    },
    leaf(
      x: number,
      y: number,
      z: number,
      n: T.Vector3,
      w: number,
      h: number,
      spin: number,
      bright: number,
      open: number,
    ) {
      // Nothing may spill into the next tile.
      if (Math.abs(x) + w > 0.496 || y + h > 0.996 || y - h < 0.002) return;
      const c = Math.cos(spin),
        s = Math.sin(spin);
      at.push(x + left, y + low, z);
      way.push(n.x, n.y, n.z);
      axes.push(w * c, w * s, -h * s, h * c);
      paint.push(bright, open, 1);
    },
    limb(a: number[], b: number[], thick: number, thin: number) {
      const steps = 4;
      const point = (t: number) => a.map((v, k) => v + (b[k] - v) * t);
      for (let i = 0; i < steps; i++) {
        const p = point(i / steps),
          q = point((i + 1) / steps);
        const dx = (q[0] - p[0]) / 2,
          dy = (q[1] - p[1]) / 2;
        const long = Math.hypot(dx, dy) || 1;
        const r = thick + ((thin - thick) * (i + 0.5)) / steps;
        at.push(p[0] + dx + left, p[1] + dy + low, p[2]);
        way.push(0, 0, 1);
        axes.push((dy / long) * r, (-dx / long) * r, dx * 1.08, dy * 1.08);
        paint.push(0.8, 0.6, 0);
      }
    },
    geometry() {
      const g = new T.InstancedBufferGeometry();
      g.setAttribute(
        "position",
        new T.Float32BufferAttribute(
          [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0],
          3,
        ),
      );
      g.setIndex([0, 1, 2, 0, 2, 3]);
      for (const [name, values, size] of [
        ["at", at, 3],
        ["way", way, 3],
        ["axes", axes, 4],
        ["paint", paint, 3],
      ] as const)
        g.setAttribute(
          name,
          new T.InstancedBufferAttribute(new Float32Array(values), size),
        );
      return g;
    },
  };
}
type Sketch = ReturnType<typeof sketch>;

const way = new T.Vector3(),
  out = new T.Vector3();
/** A ball of leaves, thickest at its skin, facing out from the whole crown. */
function clump(
  draw: Sketch,
  random: Random,
  centre: number[],
  size: number,
  heart: number[],
  reach: number,
  leaves: number,
  leaf: number,
) {
  for (let i = 0; i < leaves; i++) {
    out.set(random() * 2 - 1, random() * 2 - 1, random() * 2 - 1);
    if (out.lengthSq() > 1) continue;
    out.normalize();
    const f = size * (0.35 + 0.75 * Math.sqrt(random()));
    const x = centre[0] + out.x * f * 1.2,
      y = centre[1] + out.y * f * 0.74,
      z = centre[2] + out.z * f * 1.2;
    way.set(x - heart[0], y - heart[1], z - heart[2]);
    const depth = Math.min(1, way.length() / reach);
    way.normalize().multiplyScalar(0.62).addScaledVector(out, 0.8);
    way.y += 0.16;
    // No two leaves lie quite the same way.
    way.x += (random() - 0.5) * 0.7;
    way.y += (random() - 0.5) * 0.7;
    way.normalize();
    const open =
      (0.25 + 0.75 * depth ** 1.4) * (0.55 + 0.45 * (out.y * 0.5 + 0.5));
    const w = leaf * (0.75 + 0.6 * random());
    draw.leaf(
      x,
      y,
      z,
      way,
      w,
      w * 0.78,
      random() * 6.3,
      0.7 + 0.5 * random(),
      open,
    );
  }
}

/** A trunk whose limbs fork to clumps of leaves, with sky between them. */
function broadleaf(draw: Sketch, random: Random) {
  const heart = [0, 0.56, 0];
  const wide = 0.33 + 0.1 * random(),
    tall = 0.27 + 0.06 * random(),
    lean = (random() - 0.5) * 0.08;
  draw.limb([0, 0, 0], [lean * 0.4, 0.44, 0], 0.017, 0.009);
  const boughs = 11 + Math.floor(random() * 5);
  for (let b = 0; b < boughs; b++) {
    const y = 1 - (2 * (b + 0.5)) / boughs,
      around = b * 2.4 + random() * 1.2,
      r = Math.sqrt(1 - y * y),
      far = 0.55 + 0.45 * random();
    const bough = [
      lean + Math.cos(around) * r * wide * far,
      0.62 + y * tall * far,
      Math.sin(around) * r * wide * far,
    ];
    draw.limb([lean * 0.4, 0.2 + 0.24 * random(), 0], bough, 0.0065, 0.0022);
    const clumps = 4 + Math.floor(random() * 4);
    for (let k = 0; k < clumps; k++) {
      const turn = k * 2.4 + random() * 2,
        off = 0.05 + 0.07 * random();
      const size = 0.032 + 0.05 * random() ** 1.5;
      clump(
        draw,
        random,
        [
          bough[0] + Math.cos(turn) * off,
          bough[1] + (random() - 0.42) * 0.1,
          bough[2] + Math.sin(turn) * off,
        ],
        size,
        heart,
        0.36,
        Math.round(size * 9500),
        0.0052,
      );
    }
  }
}

/** Low growth that hides where the wood meets the ground. */
function shrub(draw: Sketch, random: Random) {
  for (let k = 0; k < 34; k++) {
    const x = (random() - 0.5) * 0.8,
      top = 0.78 * (1 - (Math.abs(x) / 0.5) ** 2.4);
    const y = 0.04 + top * random() ** 0.8;
    clump(
      draw,
      random,
      [x, y, (random() - 0.5) * 0.5],
      0.05 + 0.05 * random(),
      [0, 0.1, 0],
      0.6,
      420,
      0.0085,
    );
  }
}

/** A spruce: tiers of drooping boughs, shorter towards the tip, some lost. */
function conifer(draw: Sketch, random: Random) {
  const lean = (random() - 0.5) * 0.02,
    full = 0.15 + random() * 0.07,
    bare = 0.04 + random() * 0.08;
  draw.limb([0, 0, 0], [lean, 0.96, 0], 0.011, 0.001);
  const tiers = 58;
  for (let k = 0; k < tiers; k++) {
    const t = (k + random() * 0.8) / tiers;
    const y = bare + (0.98 - bare) * t;
    const spread = (full * (1 - t) ** 0.86 + 0.006) * (0.72 + 0.5 * random());
    const boughs = 7 + Math.round(9 * (1 - t));
    for (let b = 0; b < boughs; b++) {
      if (random() < 0.12) continue;
      const around = b * 2.4 + k * 1.3 + random() * 0.8;
      const long = spread * (0.45 + 0.75 * random());
      const droop = 0.3 + 0.3 * random();
      const steps = 15;
      for (let i = 1; i <= steps; i++) {
        const s = i / steps;
        // Twigs hang to either side of the bough.
        const side = (random() - 0.5) * 0.02 * (1 - 0.5 * t);
        way
          .set(
            Math.cos(around) + (random() - 0.5) * 0.8,
            0.42 + 0.5 * random(),
            Math.sin(around) + (random() - 0.5) * 0.8,
          )
          .normalize();
        // Finer towards the tip, or it ends in a knob.
        const w = (0.0036 + 0.0036 * random()) * (1 - 0.5 * t);
        draw.leaf(
          lean * t + Math.cos(around) * long * s - Math.sin(around) * side,
          y - long * droop * s ** 1.4 + (random() - 0.6) * 0.01,
          Math.sin(around) * long * s + Math.cos(around) * side,
          way,
          w,
          w * 1.8,
          Math.cos(around) * -0.5 + (random() - 0.5) * 1.1,
          0.68 + 0.5 * random(),
          0.14 + 0.86 * s ** 1.7,
        );
      }
    }
  }
}

/** Arching fronds with leaflets hanging off either side of the spine. */
function palm(draw: Sketch, random: Random) {
  draw.limb([0, 0, 0], [0.02, 0.73, 0], 0.014, 0.009);
  const normal = new T.Vector3();
  for (let k = 0; k < 27; k++) {
    const angle = k * 2.4 + random() * 0.4,
      x = Math.cos(angle),
      z = Math.sin(angle);
    const reach = 0.22 + random() * 0.14,
      lift = 0.14 + random() * 0.2,
      drop = 0.13 + (0.4 * k) / 27;
    normal.set(x, 0.7, z).normalize();
    for (let i = 0; i < 52; i++) {
      const t = i / 52,
        y = 0.73 + lift * t - drop * t * t;
      const length = 0.009 + 0.052 * Math.sin(Math.PI * t);
      const spin = Math.atan2(lift - 2 * drop * t, x * reach);
      for (const side of [-1, 1])
        draw.leaf(
          0.02 + x * reach * t + side * z * length * 0.36,
          y - length * 0.3,
          z * reach * t,
          normal,
          length,
          0.0042,
          spin - side * 0.75 + (random() - 0.5) * 0.2,
          0.72 + random() * 0.5,
          1 - k * 0.022,
        );
    }
  }
}

/** A sprig of small leaves, repeated for everything in a sketch. */
function sprig(random: Random) {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  for (let i = 0; i < 7; i++) {
    const turn = i * 2.4,
      r = Math.sqrt(i / 7) * size * 0.36;
    ctx.beginPath();
    ctx.ellipse(
      size / 2 + Math.cos(turn) * r,
      size / 2 + Math.sin(turn) * r,
      size * 0.17,
      size * 0.085,
      random() * 7,
      0,
      7,
    );
    ctx.fill();
  }
  return new T.CanvasTexture(canvas);
}

/**
 * Photographs the trees: `paint` holds brightness, openness, leaf or bark,
 * and coverage; `normals` which way each leaf faces. Then a hillside of them,
 * for the woods too far off to plant.
 */
export function photograph(
  renderer: T.WebGLRenderer,
  wood: Wood,
  palms: boolean,
  /** Only a circuit with a skyline has a use for the hillside. */
  hilly: boolean,
) {
  const random = seeded(wood === "conifer" ? 31 : 17);
  const common = wood === "conifer" ? conifer : broadleaf;
  const other = palms ? palm : wood === "conifer" ? broadleaf : conifer;
  const draw = sketch();
  for (let tile = 0; tile < COLUMNS * ROWS; tile++) {
    draw.turn(tile);
    const shape = tile === SHRUB ? shrub : tile < COMMON ? common : other;
    shape(draw, random);
  }
  const map = sprig(random);
  const material = new T.ShaderMaterial({
    side: T.DoubleSide,
    uniforms: { map: { value: map }, shot: { value: 0 } },
    vertexShader: `attribute vec3 at,way,paint; attribute vec4 axes;
 varying vec3 vPaint,vWay; varying vec2 vUv; varying float vDeep;
 void main(){vPaint=paint;vWay=way;vUv=position.xy*.5+.5;vDeep=at.z+.5;
 gl_Position=projectionMatrix*vec4(at+vec3(position.x*axes.xy+position.y*axes.zw,0.),1.);}`,
    fragmentShader: `uniform sampler2D map; uniform int shot; varying vec3 vPaint,vWay; varying vec2 vUv; varying float vDeep;
 void main(){
 if(vPaint.b>.5&&texture2D(map,vUv).a<.5) discard;
 gl_FragColor=shot==0?vec4(vec3(vDeep),1.):shot==1?vec4(vPaint*vec3(.8,1.,1.),1.):vec4(normalize(vWay)*.5+.5,1.);
 }`,
  });
  const mesh = new T.Mesh(draw.geometry(), material);
  mesh.frustumCulled = false;
  const camera = new T.OrthographicCamera(0, COLUMNS, ROWS, 0, -1, 1);
  const previous = renderer.getRenderTarget();
  const clearColor = renderer.getClearColor(new T.Color()),
    clearAlpha = renderer.getClearAlpha();
  const px = tilePx();
  // Smooth edges need a multisampled film of over 100 MB, so all shots share
  // one, and only plain prints of them stay in memory.
  const film = new T.WebGLRenderTarget(px * COLUMNS, px * ROWS, { samples: 4 });
  const deep = new T.WebGLRenderTarget(px * COLUMNS, px * ROWS, {
    depthBuffer: false,
  });
  const print = new FullScreenQuad(
    new T.ShaderMaterial({
      uniforms: {
        film: { value: film.texture },
        deep: { value: null as T.Texture | null },
        shot: { value: 0 },
        texel: { value: new T.Vector2(1 / film.width, 1 / film.height) },
      },
      vertexShader: VERTEX,
      fragmentShader: `uniform sampler2D film,deep; uniform int shot; uniform vec2 texel; varying vec2 vUv;
 void main(){
 vec4 c=texture2D(film,vUv);
 // Bare edges keep the leaves' own colour, so no dark fringe shows.
 if(shot>0) c.rgb=c.a>.02?c.rgb/c.a:shot==1?vec3(.7,.6,1.):vec3(.5,.6,1.);
 if(shot==1&&c.a>.02){
 // What stands in front, and above, keeps the light off the gaps behind.
 float here=textureLod(deep,vUv,0.).r, shut=0., all=0.;
 for(int i=0;i<40;i++){
 float k=(float(i)+.5)/40., a=float(i)*2.4;
 vec2 o=vec2(cos(a),sin(a)+.35)*k*${(px * 0.075).toFixed(1)}*texel;
 vec4 s=textureLod(deep,vUv+o,0.);
 float over=(s.r-here)*s.a;
 shut+=smoothstep(.008,.09,over)*(1.-.4*k)*(1.-smoothstep(.25,.5,over)); all+=1.-.4*k;
 }
 c.g*=1.-.9*smoothstep(0.,.75,shut/all);
 }
 gl_FragColor=c;
 }`,
      depthTest: false,
      depthWrite: false,
    }),
  );
  const printer = print.material as T.ShaderMaterial;
  renderer.setClearColor(0x000000, 0);
  const shots = [0, 1, 2].map((shot) => {
    const target =
      shot === 0
        ? deep
        : new T.WebGLRenderTarget(px * COLUMNS, px * ROWS, {
            depthBuffer: false,
            generateMipmaps: true,
            minFilter: T.LinearMipmapLinearFilter,
            anisotropy: 4,
          });
    material.uniforms.shot.value = printer.uniforms.shot.value = shot;
    // Not while it is the one being printed: that draws nothing at all.
    printer.uniforms.deep.value = shot ? deep.texture : null;
    renderer.setRenderTarget(film);
    renderer.render(mesh, camera);
    renderer.setRenderTarget(target);
    print.render(renderer);
    return target;
  });
  const [, paint, normals] = shots;
  const hillside = hilly
    ? photographHillside(renderer, paint, normals, wood)
    : null;
  renderer.setRenderTarget(previous);
  renderer.setClearColor(clearColor, clearAlpha);
  film.dispose();
  deep.dispose();
  printer.dispose();
  print.dispose();
  mesh.geometry.dispose();
  map.dispose();
  material.dispose();
  return {
    paint: paint.texture,
    normals: normals.texture,
    hillside: hillside?.texture ?? null,
    dispose() {
      for (const target of [paint, normals, hillside]) target?.dispose();
    },
  };
}
export type Album = ReturnType<typeof photograph>;

/**
 * A wooded slope seen from the valley, row over row, which repeats both ways:
 * red is brightness, green openness, blue and alpha the way the leaves face.
 */
function photographHillside(
  renderer: T.WebGLRenderer,
  paint: T.WebGLRenderTarget,
  normals: T.WebGLRenderTarget,
  wood: Wood,
) {
  const rows = 26,
    high = (wood === "conifer" ? 19 : 14) / HILLSIDE_M,
    wide = (wood === "conifer" ? 15 : 17) / HILLSIDE_M,
    each = Math.round((wood === "conifer" ? 1.9 : 1.7) / wide);
  const at: number[] = [],
    form: number[] = [];
  const count = rows * 2;
  // Top rows first and one more turn of them below, so each stands in front
  // of the one behind right across the seam.
  for (let r = 0; r < count; r++) {
    const row = r % rows;
    const own = seeded(400 + row);
    for (let k = 0; k < each; k++) {
      const x = (k + own() * 0.9) / each,
        y = 1.35 - (r + own() * 0.7) / rows;
      const size = 0.72 + own() * 0.5,
        tile = own() < 0.94 ? Math.floor(own() * COMMON) : COMMON,
        flip = own() < 0.5 ? -1 : 1,
        bright = 0.72 + own() * 0.5;
      for (const wrap of [-1, 0, 1])
        if (x + wrap > -wide && x + wrap < 1 + wide) {
          at.push(x + wrap, y, tile, bright);
          form.push(wide * size * flip, high * size);
        }
    }
  }
  const g = new T.InstancedBufferGeometry();
  g.setAttribute(
    "position",
    new T.Float32BufferAttribute(
      [-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0],
      3,
    ),
  );
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.setAttribute("at", new T.InstancedBufferAttribute(new Float32Array(at), 4));
  g.setAttribute(
    "form",
    new T.InstancedBufferAttribute(new Float32Array(form), 2),
  );
  const material = new T.ShaderMaterial({
    side: T.DoubleSide,
    depthTest: false,
    depthWrite: false,
    // All four channels hold data.
    blending: T.NoBlending,
    uniforms: {
      paint: { value: paint.texture },
      normals: { value: normals.texture },
    },
    vertexShader: `attribute vec4 at; attribute vec2 form; varying vec2 vUv; varying float vUp,vFlip,vBright;
 void main(){
 vUv=vec2((mod(at.z,${COLUMNS}.)+.5+position.x*.99)/${COLUMNS}.,(floor(at.z/${COLUMNS}.)+.004+position.y*.99)/${ROWS}.);
 vUp=position.y; vFlip=sign(form.x); vBright=at.w;
 gl_Position=vec4((at.xy+vec2(position.x*form.x,position.y*form.y))*2.-1.,0.,1.);
 }`,
    fragmentShader: `uniform sampler2D paint,normals; varying vec2 vUv; varying float vUp,vFlip,vBright;
 void main(){
 vec4 t=texture2D(paint,vUv); vec3 n=texture2D(normals,vUv).xyz*2.-1.;
 if(t.a<.5||vUp>.98) discard;
 gl_FragColor=vec4(t.r*vBright,t.g*mix(.25,1.,smoothstep(.1,.75,vUp)),n.x*vFlip*.5+.5,n.y*.5+.5);
 }`,
  });
  const mesh = new T.Mesh(g, material);
  mesh.frustumCulled = false;
  const film = new T.WebGLRenderTarget(HILLSIDE_PX, HILLSIDE_PX, {
    depthBuffer: false,
    generateMipmaps: true,
    minFilter: T.LinearMipmapLinearFilter,
    anisotropy: 8,
    wrapS: T.RepeatWrapping,
    wrapT: T.RepeatWrapping,
  });
  renderer.setClearColor(0x4c4c80, 0.6);
  renderer.setRenderTarget(film);
  renderer.render(mesh, new T.Camera());
  renderer.setClearColor(0x000000, 0);
  g.dispose();
  material.dispose();
  return film;
}

/** Leaves lit by the session, shared by the woods near and far. */
export const LEAVES = `
 vec3 leaves(vec3 ink,vec3 n,vec3 look,vec3 key,vec3 sun,vec3 above,vec3 below,float open){
 float facing=dot(n,key);
 vec3 lit=sun*max(0.,facing*.86+.14)*smoothstep(.16,.8,open);
 // Light finds its way between leaves, so a wood in shade is never black.
 lit+=mix(below,above,n.y*.5+.5)*(open*1.2+.1);
 // Leaves glow when the sun is behind them, and shine a little when it isn't.
 float through=pow(max(0.,dot(look,key)),2.)*max(0.,.6-facing*.5);
 float shine=pow(max(0.,dot(reflect(look,n),key)),7.)*smoothstep(.4,.9,open);
 return ink*(lit+vec3(1.3,1.15,.42)*sun*through*open*.4)+sun*shine*.022+above*open*.008;
 }`;

/**
 * The woods. Every tree is one upright card turned to face you, lit through
 * its photographed normals, so thousands cost less than a grandstand.
 */
export function forest(light: Lighting, album: Album, random: Random) {
  const trees: { at: number[]; form: number[]; tint: number[] } = {
    at: [],
    form: [],
    tint: [],
  };
  // Apart from `random`, which places the scenery in the order it is drawn.
  const own = seeded(5);
  let usual = 0;
  const plant = (
    p: T.Vector3,
    wide: number,
    height: number,
    tile: number,
    deep: number,
    tint: T.Color,
  ) => {
    trees.at.push(p.x, p.y, p.z);
    trees.form.push(wide, height, tile, deep);
    // No two trees are quite the same green.
    const bright = 0.8 + own() * 0.34,
      warm = (own() - 0.5) * 0.26;
    trees.tint.push(
      tint.r * bright * (1 + warm),
      tint.g * bright,
      tint.b * bright * (1 - warm),
    );
  };
  return {
    /** `deep` is 0 for a tree at the edge of the wood, up to 1 inside it. */
    add(
      p: T.Vector3,
      height: number,
      common: boolean,
      tint: T.Color,
      deep: number,
      spread = 1,
    ) {
      const tile = common
        ? Math.floor(random() * COMMON)
        : COMMON + Math.floor(own() * OTHER);
      plant(
        p,
        height * spread * (0.78 + random() * 0.32) * (random() < 0.5 ? -1 : 1),
        height,
        tile,
        deep,
        tint,
      );
    },
    /** Undergrowth, or a tree nobody placed by hand. */
    scatter(p: T.Vector3, height: number, tint: T.Color, bush: boolean) {
      plant(
        p,
        height *
          (bush ? 1.5 + own() : 0.8 + own() * 0.3) *
          (own() < 0.5 ? -1 : 1),
        height,
        bush ? SHRUB : own() < 0.92 ? Math.floor(own() * COMMON) : COMMON,
        0.3,
        tint,
      );
    },
    /** Whatever comes after this is only for machines with power to spare. */
    beyond() {
      usual = trees.at.length / 3;
    },
    finish(scene: T.Scene) {
      const g = new T.InstancedBufferGeometry();
      g.setAttribute(
        "position",
        new T.Float32BufferAttribute(
          [-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0],
          3,
        ),
      );
      g.setIndex([0, 1, 2, 0, 2, 3]);
      for (const [name, values, size] of [
        ["at", trees.at, 3],
        ["form", trees.form, 4],
        ["tint", trees.tint, 3],
      ] as const)
        g.setAttribute(
          name,
          new T.InstancedBufferAttribute(new Float32Array(values), size),
        );
      const uniforms = {
        paint: { value: album.paint },
        normals: { value: album.normals },
        ...leafLight(light),
        haze: { value: light.fog },
        murk: { value: light.fogDensity },
        ...veilUniforms(light),
        ...grainUniforms,
      };
      const vertexShader = `
 attribute vec3 at,tint; attribute vec4 form;
 uniform vec3 key;
 varying vec2 vUv; varying vec3 vRight,vToward,vTint,vWorld; varying float vDeep,vUp;
 void main(){
 #ifdef CAST
 vec3 toward=key;
 #else
 vec3 toward=cameraPosition-at;
 #endif
 toward=normalize(vec3(toward.x,0.,toward.z)+1e-5);
 vec3 right=vec3(toward.z,0.,-toward.x);
 vWorld=at+right*position.x*form.x+vec3(0.,position.y*form.y,0.);
 vUv=vec2((mod(form.z,${COLUMNS}.)+.5+position.x*.996)/${COLUMNS}.,(floor(form.z/${COLUMNS}.)+.004+position.y*.99)/${ROWS}.);
 vRight=right*sign(form.x); vToward=toward; vTint=tint; vDeep=form.w; vUp=position.y;
 gl_Position=projectionMatrix*viewMatrix*vec4(vWorld,1.);
 }`;
      const material = new T.ShaderMaterial({
        uniforms,
        side: T.DoubleSide,
        alphaToCoverage: true,
        vertexShader,
        fragmentShader: `
 uniform sampler2D paint,normals; uniform vec3 key,sun,above,below,haze; uniform float murk;
 varying vec2 vUv; varying vec3 vRight,vToward,vTint,vWorld; varying float vDeep,vUp;
 ${NOISE}
 ${VEIL}
 ${LEAVES}
 void main(){
 vec4 t=texture2D(paint,vUv); vec3 n=texture2D(normals,vUv).xyz*2.-1.;
 // The next row of the album starts right above this one.
 t.a*=(1.-smoothstep(.965,1.,vUp));
 vec3 look=vWorld-cameraPosition; float away=length(look); look/=away;
 vec2 fine=vUv*vec2(${COLUMNS}.,${ROWS}.);
 // Close by, the photograph is magnified: noise gives the leaves their edges back.
 float close=1.-smoothstep(8.,40.,away);
 float grain=close>0.?noise2d(fine*420.):.5;
 float cover=t.a+(grain-.5)*.4*close;
 cover=clamp((cover-.42)/max(fwidth(cover),.02)+.5,0.,1.);
 if(cover<.03) discard;
 n=normalize(vRight*n.x+vec3(0.,n.y,0.)+vToward*n.z);
 float open=t.g*mix(1.,smoothstep(-.1,.75,vUp),.35+.5*vDeep);
 float mottle=noise2d(fine*9.+vTint.xy*40.);
 vec3 leaf=vTint*(.38+t.r*.92)*(.8+.4*mottle)*(1.+(grain-.5)*.4*close);
 // Young leaves at the outside are yellower than the old ones within.
 leaf*=mix(vec3(.86,.94,1.1),vec3(1.1,1.04,.8),clamp(open*.8+(t.r-.6)*.9,0.,1.));
 // Bark runs up the trunk, in the shade of its own crown.
 float bark=noise2d(fine*vec2(260.,34.))*.6+noise2d(fine*vec2(90.,120.))*.4;
 vec3 ink=mix(vec3(.082,.071,.06)*(.35+1.1*bark),leaf,t.b);
 open*=mix(.42,1.,t.b);
 vec3 c=leaves(ink,n,look,key,sun,above,below,open);
 c=mix(haze,c,exp(-murk*murk*away*away));
 gl_FragColor=vec4(veiled(c,vWorld),cover);
 }`,
      });
      const mesh = new T.Mesh(g, material);
      mesh.frustumCulled = false;
      mesh.castShadow = true;
      mesh.customDepthMaterial = new T.ShaderMaterial({
        uniforms,
        side: T.DoubleSide,
        defines: { CAST: "" },
        vertexShader,
        fragmentShader: `#include <packing>
 uniform sampler2D paint; varying vec2 vUv; varying vec3 vWorld,vTint;
 ${NOISE}
 void main(){
 // Sun comes through the crown in patches, which dapple the road.
 float gap=noise2d(vec2(vWorld.x+vWorld.z,vWorld.y)*1.1+vTint.xy*90.)*.6+noise2d(vec2(vWorld.x-vWorld.z,vWorld.y)*2.7)*.4;
 if(texture2D(paint,vUv).a<.45||gap>.6) discard; gl_FragColor=packDepthToRGBA(gl_FragCoord.z);}`,
      });
      // From above every tree is a round crown, for `bounceLight()`.
      mesh.userData.canopy = new T.ShaderMaterial({
        uniforms,
        side: T.DoubleSide,
        vertexShader: `attribute vec3 at,tint; attribute vec4 form; varying vec2 vAt; varying vec3 vTint;
 void main(){
 vAt=position.xy*2.-vec2(0.,1.); vTint=tint;
 vec3 p=at+vec3(vAt.x*abs(form.x)*.42,form.y*.72,vAt.y*abs(form.x)*.42);
 gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
 }`,
        fragmentShader: `uniform vec3 sun,above,key; varying vec2 vAt; varying vec3 vTint;
 void main(){if(dot(vAt,vAt)>1.) discard; gl_FragColor=vec4(vTint*(sun*key.y*.5+above),1.);}`,
      });
      scene.add(mesh);
      // After the walls and stands that hide them, before the land behind.
      mesh.renderOrder = 0.5;
      let count = usual,
        drawn = true;
      g.instanceCount = count;
      mesh.onBeforeRender = () => {
        if (!drawn) g.instanceCount = 0;
      };
      mesh.onAfterRender = () => {
        g.instanceCount = count;
      };
      return {
        /**
         * Off for a picture that doesn't need the woods. Hiding the mesh would
         * lose their shadows as well: the sun's map is drawn along with the
         * first picture of a frame, whichever that is.
         */
        set drawn(on: boolean) {
          drawn = on;
        },
        set wild(on: boolean) {
          g.instanceCount = count = on ? trees.at.length / 3 : usual;
        },
        free() {
          mesh.customDepthMaterial!.dispose();
          mesh.userData.canopy.dispose();
        },
      };
    },
  };
}

/** The session's light in the terms `LEAVES` takes it. */
export const leafLight = (light: Lighting) => ({
  key: { value: light.key },
  sun: {
    value: light.sunColor.clone().multiplyScalar(light.sunIntensity / Math.PI),
  },
  above: {
    value: light.hemi[0].clone().multiplyScalar(light.hemi[2] / Math.PI),
  },
  below: {
    value: light.hemi[1].clone().multiplyScalar(light.hemi[2] / Math.PI),
  },
});
