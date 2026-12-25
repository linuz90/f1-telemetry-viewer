import * as T from "three";
import { GROUND_AT } from "./ground";
import type { Lighting } from "./lighting";
import { sunlit, SUNLIT } from "./sunlit";
import {
  grainUniforms,
  NOISE,
  seeded,
  type Shared,
  TURF,
  turfUniforms,
  VEIL,
  veilOver,
  veilUniforms,
} from "./world";

/** A blade is under a pixel wide beyond this, so further ones grow wider. */
const REACH_M = 46;
/** And this far where the machine has power to spare. */
const FAR_M = 95;
/** Metres of lap whose grass is drawn, or skipped, together. */
const STRETCH_M = 24;
/** Tufts keep all their blades this close, where each one shows. */
const CLOSE_M = 9;
/** Blades in a tuft up close and further off, usually and with power to
 * spare. The first ones are the middle of the tuft. */
const USUAL = [11, 5],
  THICK = [52, 22];

/** One tuft: thin blades bowing out from its middle, 1 high and wide. */
function tuft(random: () => number) {
  const position: number[] = [],
    normal: number[] = [],
    index: number[] = [];
  for (let i = 0; i < THICK[0]; i++) {
    const turn = i * 2.4 + random(),
      out = Math.sqrt((i + 0.5) / 14) * 0.5;
    const x = Math.cos(turn) * out,
      z = Math.sin(turn) * out;
    // Each leans its own way, more towards the tip.
    const bow = turn + (random() - 0.5) * 2.6,
      lean = 0.12 + random() * 0.42,
      tall = 0.45 + random() ** 1.5 * 0.55;
    // Blades turn any way they like, so some always show their face.
    const face = random() * Math.PI,
      w = 0.026 + random() * 0.02;
    const dx = Math.cos(face) * w,
      dz = Math.sin(face) * w;
    const ox = Math.cos(bow) * lean,
      oz = Math.sin(bow) * lean;
    const k = position.length / 3;
    position.push(x - dx, 0, z - dz, x + dx, 0, z + dz);
    position.push(
      x + ox * 0.35 - dx * 0.8,
      tall * 0.6,
      z + oz * 0.35 - dz * 0.8,
      x + ox * 0.35 + dx * 0.8,
      tall * 0.6,
      z + oz * 0.35 + dz * 0.8,
    );
    position.push(x + ox, tall, z + oz);
    index.push(k, k + 1, k + 2, k + 2, k + 1, k + 3, k + 2, k + 3, k + 4);
    // Lit as the ground is, or the verge would change shade where they end.
    for (let j = 0; j < 5; j++) normal.push(0, 1, 0);
  }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(position, 3));
  g.setAttribute("normal", new T.Float32BufferAttribute(normal, 3));
  g.setIndex(index);
  return g;
}

/**
 * Standing grass along the verges, near enough to tell the blades apart. Its
 * roots take the ground's own colour, so it thins into it with distance.
 */
export function blades(light: Lighting, ink: T.Color, shared: Shared) {
  // Its own numbers: the scenery's place every tree, in the order drawn.
  const random = seeded(11);
  const stretches = new Map<number, number[]>();
  const reach = { value: REACH_M };
  const levels: { near: T.LOD; radius: number }[] = [];
  const group = new T.Group();
  return {
    random,
    /** A tuft at lap metre `m`. */
    add(m: number, p: T.Vector3) {
      const id = Math.floor(m / STRETCH_M);
      const list = stretches.get(id) ?? [];
      if (!list.length) stretches.set(id, list);
      list.push(p.x, p.y, p.z, random());
    },
    /** Thicker grass, further out, or back to the usual. */
    set thick(on: boolean) {
      reach.value = on ? FAR_M : REACH_M;
      for (const { near, radius } of levels) {
        (on ? THICK : USUAL).forEach((blades, i) =>
          (near.children[i] as T.Mesh).geometry.setDrawRange(0, 9 * blades),
        );
        near.levels[2].distance = radius + reach.value;
      }
    },
    group,
    finish(scene: T.Scene) {
      scene.add(group);
      const shape = tuft(random);
      const mat = new T.MeshLambertMaterial({ color: ink, side: T.DoubleSide });
      mat.onBeforeCompile = (shader) => {
        sunlit(shader, light);
        Object.assign(
          shader.uniforms,
          {
            reach,
            groundMap: shared.groundMap,
            groundMean: shared.groundMean,
            rich: shared.rich,
          },
          grainUniforms,
          veilUniforms(light),
          turfUniforms(ink),
        );
        shader.vertexShader =
          "attribute vec4 at; uniform float reach; varying vec3 vWorld,vRoot; varying float vUp;\n" +
          shader.vertexShader.replace(
            "#include <begin_vertex>",
            `float away=distance(at.xyz,cameraPosition);
 float size=(.75+.5*fract(at.w*7.))*(1.-smoothstep(reach*.45,reach,away));
 float turn=at.w*6.283;
 // Fine up close, then never thinner than a pixel.
 float wide=.24*clamp(away/26.,.55,2.4);
 vec3 blade=position*vec3(wide,.095,wide)*size;
 blade.xz=mat2(cos(turn),sin(turn),-sin(turn),cos(turn))*blade.xz;
 vec3 transformed=at.xyz+blade;
 vRoot=at.xyz; vWorld=transformed; vUp=position.y;`,
          );
        shader.fragmentShader =
          `uniform float reach; varying vec3 vWorld,vRoot; varying float vUp;\n${NOISE}${GROUND_AT}${TURF}${SUNLIT}${VEIL}` +
          shader.fragmentShader
            .replace(
              "#include <color_fragment>",
              `float away=length(vWorld-cameraPosition);
 vec2 lie; diffuseColor.rgb=turf(diffuseColor.rgb,vRoot.xz,away,vec2(.05,0.),vec2(0.,.05),lie);
 // Dark between the stems, pale and dry at the tips.
 float far=smoothstep(reach*.4,reach,away);
 diffuseColor.rgb*=mix(mix(.6,1.55,vUp),1.,far);
 // A blade shows the side the sun is on, or the light coming through it.
 vec3 eye=normalize(cameraPosition-vWorld), side=normalize(cross(dFdx(vWorld),dFdy(vWorld)));
 float faces=smoothstep(-.12,.12,dot(side,sunAt)*sign(dot(side,eye)));
 sunlit=true; given=grassGives(diffuseColor.rgb,vec3(0.,1.,0.),vRoot.xz,vec2(.05,0.),vec2(0.,.05),lie*.3+side.xz*.25,eye,mix(faces,sunSide(eye),.35+.65*far));`,
            )
            // Both sides of a blade face the sky.
            .replace(
              "#include <normal_fragment_begin>",
              "#include <normal_fragment_begin>\nnormal=normalize(vNormal);",
            )
            .replace("#include <fog_fragment>", veilOver);
      };
      for (const list of stretches.values()) {
        const at = new T.InstancedBufferAttribute(new Float32Array(list), 4);
        const box = new T.Box3();
        for (let i = 0; i < list.length; i += 4)
          box.expandByPoint(new T.Vector3(list[i], list[i + 1], list[i + 2]));
        const { center, radius } = box.getBoundingSphere(new T.Sphere());
        // Beyond reach a stretch costs nothing: its far level is empty.
        const near = new T.LOD();
        near.position.copy(center);
        for (const [i, from] of [0, radius + CLOSE_M].entries()) {
          const g = new T.InstancedBufferGeometry();
          g.attributes = { ...shape.attributes, at };
          g.setIndex(shape.index);
          g.setDrawRange(0, 9 * USUAL[i]);
          // The bounds are the stretch's own, about the point it is drawn from.
          g.boundingSphere = new T.Sphere(center, radius + 0.3);
          const mesh = new T.Mesh(g, mat);
          mesh.receiveShadow = true;
          mesh.position.copy(center).negate();
          near.addLevel(mesh, from);
        }
        near.addLevel(new T.Object3D(), radius + REACH_M);
        levels.push({ near, radius });
        group.add(near);
      }
    },
  };
}

/**
 * The dark line where a wall meets the ground, on both: neither sees much sky
 * there. Drawn as a soft strip, since the scenery has no lighting of its own
 * finer than the sun's shadows.
 */
export function contact() {
  const position: number[] = [],
    color: number[] = [];
  return {
    /** A strip dark along `a` to `b` and clear along `d` to `c`. */
    add(corners: T.Vector3[], dark: number) {
      for (const i of [0, 1, 2, 0, 2, 3]) {
        position.push(...corners[i].toArray());
        color.push(0, 0, 0, i < 2 ? dark : 0);
      }
    },
    finish(scene: T.Scene) {
      const g = new T.BufferGeometry();
      g.setAttribute("position", new T.Float32BufferAttribute(position, 3));
      g.setAttribute("color", new T.Float32BufferAttribute(color, 4));
      const mesh = new T.Mesh(
        g,
        new T.MeshBasicMaterial({
          vertexColors: true,
          transparent: true,
          depthWrite: false,
          side: T.DoubleSide,
          fog: false,
          // Keeps the alpha the lens reads motion from.
          blending: T.CustomBlending,
          blendSrc: T.SrcAlphaFactor,
          blendDst: T.OneMinusSrcAlphaFactor,
          blendSrcAlpha: T.ZeroFactor,
          blendDstAlpha: T.OneFactor,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -2,
        }),
      );
      // Under the fences and lettering, which are see-through too.
      mesh.renderOrder = -1;
      scene.add(mesh);
    },
  };
}
