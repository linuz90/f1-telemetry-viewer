import * as T from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import type { Lighting } from "./lighting";
import { grainUniforms, NOISE, seeded, VEIL, veilUniforms } from "./world";

type Random = () => number;
export type Wood = "conifer" | "broadleaf";

/** Each tree is photographed at this size, side on, for the forest to reuse. */
const TILE = 1024;

/**
 * Quads in a tile one unit wide and high, facing the camera. `paint` is
 * brightness, how open to the sky a leaf is, leaf (1) or bark (0), and
 * whether it covers anything.
 */
function sketch() {
  const position: number[] = [],
    normal: number[] = [],
    uv: number[] = [],
    paint: number[] = [];
  const add = (
    corners: number[][],
    normals: number[][],
    ink: [number, number, number, number],
  ) => {
    for (const i of [0, 1, 2, 0, 2, 3]) {
      position.push(...corners[i]);
      normal.push(...normals[i]);
      uv.push(i === 1 || i === 2 ? 1 : 0, i > 1 ? 1 : 0);
      paint.push(...ink);
    }
  };
  return {
    leaf(
      [x, y, z]: number[],
      way: T.Vector3,
      w: number,
      h: number,
      spin: number,
      bright: number,
      open: number,
    ) {
      const c = Math.cos(spin),
        s = Math.sin(spin);
      const corner = (u: number, v: number) => [
        x + u * w * c - v * h * s,
        y + u * w * s + v * h * c,
        z,
      ];
      const n = way.toArray();
      add(
        [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)],
        [n, n, n, n],
        [bright, open, 1, 1],
      );
    },
    limb(a: number[], b: number[], thick: number, thin: number) {
      const long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const sx = (b[1] - a[1]) / long,
        sy = -(b[0] - a[0]) / long;
      const edge = (p: number[], r: number) => [
        p[0] + sx * r,
        p[1] + sy * r,
        p[2],
      ];
      const l = [-0.8 * sx, -0.8 * sy, 0.5],
        r = [0.8 * sx, 0.8 * sy, 0.5];
      add(
        [edge(a, -thick), edge(a, thick), edge(b, thin), edge(b, -thin)],
        [l, r, r, l],
        [0.8, 0.6, 0, 1],
      );
    },
    /** Leaf green behind everything, so no dark fringe bleeds into the edges. */
    backdrop(width: number) {
      const n = [0, 0.2, 1];
      add(
        [
          [0, 0, -0.98],
          [width, 0, -0.98],
          [width, 1, -0.98],
          [0, 1, -0.98],
        ],
        [n, n, n, n],
        [0.8, 0.6, 1, 0],
      );
    },
    shift(from: number, x: number) {
      for (let i = from * 3; i < position.length; i += 3) position[i] += x;
    },
    count: () => position.length / 3,
    geometry() {
      const g = new T.BufferGeometry();
      g.setAttribute("position", new T.Float32BufferAttribute(position, 3));
      g.setAttribute("normal", new T.Float32BufferAttribute(normal, 3));
      g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
      g.setAttribute("paint", new T.Float32BufferAttribute(paint, 4));
      return g;
    },
  };
}
type Sketch = ReturnType<typeof sketch>;

/** A trunk whose limbs each carry a clump of leaves, with sky between them. */
function broadleaf(draw: Sketch, random: Random) {
  const clumps = 32 + Math.floor(random() * 8);
  const heart = new T.Vector3(0, 0.6, 0);
  const way = new T.Vector3(),
    out = new T.Vector3();
  draw.limb([0, 0, 0], [0.01, 0.5, 0], 0.017, 0.008);
  for (let k = 0; k < clumps; k++) {
    const y = 1 - (2 * (k + 0.5)) / clumps,
      around = k * 2.4 + random(),
      r = Math.sqrt(1 - y * y),
      reach = 0.5 + 0.58 * random();
    const centre = [
      Math.cos(around) * r * 0.31 * reach,
      0.6 + y * 0.25 * reach,
      Math.sin(around) * r * 0.31 * reach,
    ];
    const size = 0.055 + 0.065 * random() ** 1.4;
    // A few limbs show between the leaves; one to each clump reads as a fan.
    if (k % 4 === 0)
      draw.limb(
        [0.004, 0.2 + 0.26 * random(), 0],
        [centre[0], centre[1] - size * 0.3, centre[2]],
        0.006,
        0.002,
      );
    const dense = Math.round(size * 10500);
    for (let i = 0; i < dense; i++) {
      out.set(random() * 2 - 1, random() * 2 - 1, random() * 2 - 1);
      if (out.lengthSq() > 1) continue;
      out.normalize();
      const f = size * (0.5 + 0.62 * random());
      const p = [
        centre[0] + out.x * f * 1.15,
        centre[1] + out.y * f * 0.78,
        centre[2] + out.z * f * 1.15,
      ];
      if (p[1] > 0.985 || Math.abs(p[0]) > 0.485) continue;
      way.set(p[0], p[1], p[2]).sub(heart);
      const depth = Math.min(1, way.length() / 0.36);
      way.normalize().multiplyScalar(0.7).addScaledVector(out, 0.75);
      way.y += 0.12;
      way.normalize();
      const open =
        (0.22 + 0.78 * depth ** 1.6) * (0.62 + 0.38 * (out.y * 0.5 + 0.5));
      const w = 0.0052 + 0.0058 * random();
      draw.leaf(p, way, w, w * 0.8, random() * 6, 0.78 + 0.44 * random(), open);
    }
  }
}

/** A spruce: tiers of drooping boughs, shorter towards the tip. */
function conifer(draw: Sketch, random: Random) {
  const way = new T.Vector3();
  draw.limb([0, 0, 0], [0, 0.96, 0], 0.011, 0.001);
  const tiers = 52;
  for (let k = 0; k < tiers; k++) {
    const t = (k + random() * 0.6) / tiers;
    const y = 0.06 + 0.92 * t;
    const spread = (0.19 * (1 - t) ** 0.88 + 0.008) * (0.86 + 0.26 * random());
    const boughs = 9 + Math.round(9 * (1 - t));
    for (let b = 0; b < boughs; b++) {
      const around = b * 2.4 + k * 1.3 + random() * 0.5;
      const long = spread * (0.55 + 0.6 * random());
      for (let i = 1; i <= 11; i++) {
        const s = i / 11;
        const p = [
          Math.cos(around) * long * s,
          y - long * 0.42 * s ** 1.4 + random() * 0.006,
          Math.sin(around) * long * s,
        ];
        way
          .set(Math.cos(around), 0.42 + 0.3 * random(), Math.sin(around))
          .normalize();
        // Finer towards the tip, or it ends in a knob.
        const w = (0.005 + 0.005 * random()) * (1 - 0.6 * t);
        const lean = Math.cos(around) * -0.45 + (random() - 0.5) * 0.9;
        draw.leaf(
          p,
          way,
          w,
          w * 1.35,
          lean,
          0.76 + 0.44 * random(),
          0.2 + 0.8 * s ** 1.5,
        );
      }
    }
  }
}

/** Arching fronds with leaflets hanging off either side of the spine. */
function palm(draw: Sketch, random: Random) {
  draw.limb([0, 0, 0], [0.02, 0.73, 0], 0.014, 0.009);
  for (let k = 0; k < 23; k++) {
    const angle = k * 2.4,
      x = Math.cos(angle),
      z = Math.sin(angle);
    const reach = 0.22 + random() * 0.14,
      lift = 0.14 + random() * 0.2,
      drop = 0.13 + (0.36 * k) / 23;
    const normal = new T.Vector3(x, 0.7, z).normalize();
    for (let i = 0; i < 38; i++) {
      const t = i / 38,
        y = 0.73 + lift * t - drop * t * t;
      const length = 0.009 + 0.052 * Math.sin(Math.PI * t);
      const spin = Math.atan2(lift - 2 * drop * t, x * reach);
      for (const side of [-1, 1]) {
        draw.leaf(
          [
            0.02 + x * reach * t + side * z * length * 0.36,
            y - length * 0.3,
            z * reach * t,
          ],
          normal,
          length,
          0.006,
          spin - side * 0.75,
          0.8 + random() * 0.42,
          1 - k * 0.021,
        );
      }
    }
  }
}

/** A sprig of small leaves, repeated for every quad in a sketch. */
function sprig(random: Random) {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  for (let i = 0; i < 9; i++) {
    const turn = i * 2.4,
      r = Math.sqrt(i / 9) * size * 0.36;
    ctx.beginPath();
    ctx.ellipse(
      size / 2 + Math.cos(turn) * r,
      size / 2 + Math.sin(turn) * r,
      size * 0.15,
      size * 0.075,
      random() * 7,
      0,
      7,
    );
    ctx.fill();
  }
  return new T.CanvasTexture(canvas);
}

/** Photographs a few trees: their paint and coverage, then their normals. */
function photograph(
  renderer: T.WebGLRenderer,
  wood: Wood,
  random: Random,
  palms: boolean,
) {
  // Palm rows reuse the fourth tile normally reserved for the other species.
  const common = wood === "conifer" ? conifer : broadleaf;
  const other = palms ? palm : wood === "conifer" ? broadleaf : conifer;
  const shapes = [common, common, common, other];
  const draw = sketch();
  draw.backdrop(shapes.length);
  shapes.forEach((shape, i) => {
    const from = draw.count();
    shape(draw, random);
    draw.shift(from, i + 0.5);
  });
  const material = new T.ShaderMaterial({
    side: T.DoubleSide,
    uniforms: { map: { value: sprig(random) }, normals: { value: false } },
    vertexShader: `attribute vec4 paint; varying vec4 vPaint; varying vec3 way; varying vec2 vUv;
 void main(){vPaint=paint;way=normal;vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `uniform sampler2D map; uniform bool normals; varying vec4 vPaint; varying vec3 way; varying vec2 vUv;
 void main(){
 if(vPaint.b*vPaint.a>.5&&texture2D(map,vUv).a<.5) discard;
 gl_FragColor=vec4(normals?normalize(way)*.5+.5:vPaint.rgb*vec3(.8,1.,1.),vPaint.a);
 }`,
  });
  const mesh = new T.Mesh(draw.geometry(), material);
  const camera = new T.OrthographicCamera(0, shapes.length, 1, 0, -1, 1);
  const previous = renderer.getRenderTarget();
  // Smooth edges need a multisampled film of over 100 MB, so both shots share
  // one, and only plain prints of them stay in memory.
  const film = new T.WebGLRenderTarget(TILE * shapes.length, TILE, {
    samples: 4,
  });
  const print = new FullScreenQuad(
    new T.ShaderMaterial({
      uniforms: { film: { value: film.texture } },
      vertexShader:
        "varying vec2 vUv; void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}",
      fragmentShader:
        "uniform sampler2D film; varying vec2 vUv; void main(){gl_FragColor=texture2D(film,vUv);}",
      depthTest: false,
      depthWrite: false,
    }),
  );
  const shots = [false, true].map((normals) => {
    const target = new T.WebGLRenderTarget(TILE * shapes.length, TILE, {
      depthBuffer: false,
      generateMipmaps: true,
      minFilter: T.LinearMipmapLinearFilter,
      anisotropy: 4,
    });
    material.uniforms.normals.value = normals;
    renderer.setRenderTarget(film);
    renderer.render(mesh, camera);
    renderer.setRenderTarget(target);
    print.render(renderer);
    return target;
  });
  renderer.setRenderTarget(previous);
  film.dispose();
  (print.material as T.Material).dispose();
  print.dispose();
  mesh.geometry.dispose();
  material.uniforms.map.value.dispose();
  material.dispose();
  return { shots, shapes };
}

/**
 * The woods. Every tree is one upright card turned to face you, lit through
 * its photographed normals, so thousands cost less than a grandstand.
 */
export function forest(
  renderer: T.WebGLRenderer,
  light: Lighting,
  wood: Wood,
  random: Random,
  palms: boolean,
) {
  const trees: { at: number[]; form: number[]; tint: number[] } = {
    at: [],
    form: [],
    tint: [],
  };
  // Apart from `random`, which places the scenery in the order it is drawn.
  const own = seeded(5);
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
      const tile = common ? Math.floor(random() * 3) : 3;
      trees.at.push(p.x, p.y, p.z);
      trees.form.push(
        height * spread * (0.78 + random() * 0.32) * (random() < 0.5 ? -1 : 1),
        height,
        tile,
        deep,
      );
      // No two trees are quite the same green.
      const bright = 0.82 + own() * 0.3,
        warm = (own() - 0.5) * 0.22;
      trees.tint.push(
        tint.r * bright * (1 + warm),
        tint.g * bright,
        tint.b * bright * (1 - warm),
      );
    },
    finish(scene: T.Scene) {
      if (!trees.at.length) return () => {};
      const { shots, shapes } = photograph(renderer, wood, random, palms);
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
        paint: { value: shots[0].texture },
        normals: { value: shots[1].texture },
        key: { value: light.key },
        sun: {
          value: light.sunColor
            .clone()
            .multiplyScalar(light.sunIntensity / Math.PI),
        },
        above: {
          value: light.hemi[0].clone().multiplyScalar(light.hemi[2] / Math.PI),
        },
        below: {
          value: light.hemi[1].clone().multiplyScalar(light.hemi[2] / Math.PI),
        },
        haze: { value: light.fog },
        murk: { value: light.fogDensity },
        ...veilUniforms(light),
        ...grainUniforms,
      };
      const vertexShader = `
 attribute vec3 at,tint; attribute vec4 form;
 uniform vec3 key;
 varying vec2 vUv; varying vec3 vRight,vToward,vTint,vWorld; varying float vDeep;
 void main(){
 #ifdef CAST
 vec3 toward=key;
 #else
 vec3 toward=cameraPosition-at;
 #endif
 toward=normalize(vec3(toward.x,0.,toward.z)+1e-5);
 vec3 right=vec3(toward.z,0.,-toward.x);
 vWorld=at+right*position.x*form.x+vec3(0.,position.y*form.y,0.);
 vUv=vec2((form.z+.5+position.x*.996)/${shapes.length}.,position.y);
 vRight=right*sign(form.x); vToward=toward; vTint=tint; vDeep=form.w;
 gl_Position=projectionMatrix*viewMatrix*vec4(vWorld,1.);
 }`;
      const material = new T.ShaderMaterial({
        uniforms,
        side: T.DoubleSide,
        alphaToCoverage: true,
        vertexShader,
        fragmentShader: `
 uniform sampler2D paint,normals; uniform vec3 key,sun,above,below,haze; uniform float murk;
 varying vec2 vUv; varying vec3 vRight,vToward,vTint,vWorld; varying float vDeep;
 ${NOISE}
 ${VEIL}
 void main(){
 vec4 t=texture2D(paint,vUv);
 vec3 look=vWorld-cameraPosition; float away=length(look); look/=away;
 vec2 fine=vUv*vec2(${shapes.length}.,1.);
 // Close by, the photograph is magnified: noise gives the leaves their edges back.
 float close=1.-smoothstep(14.,60.,away);
 float grain=close>0.?noise2d(fine*330.):.5;
 float cover=t.a+(grain-.5)*.5*close;
 cover=clamp((cover-.42)/max(fwidth(cover),.02)+.5,0.,1.);
 if(cover<.03) discard;
 vec3 n=texture2D(normals,vUv).xyz*2.-1.;
 n=normalize(vRight*n.x+vec3(0.,n.y,0.)+vToward*n.z);
 float open=t.g*mix(1.,smoothstep(-.1,.75,vUv.y),.35+.5*vDeep);
 vec3 leaf=vTint*(t.r*1.25)*(.72+.5*noise2d(fine*7.+vTint.xy*40.))*(1.+(grain-.5)*.5*close);
 vec3 ink=mix(vec3(.085,.068,.052),leaf,t.b);
 float facing=dot(n,key);
 vec3 lit=sun*max(0.,facing*.82+.18)*smoothstep(.12,.75,open);
 // Light finds its way between leaves, so a wood in shade is never black.
 lit+=mix(below,above,n.y*.5+.5)*(open*1.25+.18);
 vec3 c=ink*lit;
 // Leaves glow when the sun is behind them.
 float through=pow(max(0.,dot(look,key)),2.)*max(0.,.5-facing*.5);
 c+=leaf*vec3(1.25,1.15,.5)*sun*through*open*t.b*.3;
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
      scene.add(mesh);
      return () => {
        mesh.customDepthMaterial!.dispose();
        for (const shot of shots) shot.dispose();
      };
    },
  };
}
