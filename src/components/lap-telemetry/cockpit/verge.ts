import * as T from "three";
import type { Lighting } from "./lighting";
import {
  grainUniforms,
  NOISE,
  seeded,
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
const STRETCH_M = 40;
/** Blades in a tuft, from the middle out, and with power to spare. */
const BLADES = 14,
  THICK = 34;

/** One tuft: single triangles leaning out from its middle, 1 high and wide. */
function tuft(random: () => number) {
  const position: number[] = [],
    normal: number[] = [];
  for (let i = 0; i < THICK; i++) {
    const turn = i * 2.4 + random(),
      out = Math.sqrt((i + 0.5) / BLADES) * 0.5;
    const x = Math.cos(turn) * out,
      z = Math.sin(turn) * out;
    const lean = 0.35 + random() * 0.6,
      tall = 0.55 + random() * 0.45;
    // Blades turn any way they like, so some always show their face.
    const face = random() * Math.PI,
      w = 0.045 + random() * 0.03;
    const dx = Math.cos(face) * w,
      dz = Math.sin(face) * w;
    position.push(x - dx, 0, z - dz, x + dx, 0, z + dz);
    position.push(x * (1 + lean), tall, z * (1 + lean));
    // Lit as the ground is, or the verge would change shade where they end.
    for (let k = 0; k < 3; k++) normal.push(0, 1, 0);
  }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(position, 3));
  g.setAttribute("normal", new T.Float32BufferAttribute(normal, 3));
  return g;
}

/**
 * Standing grass along the verges, near enough to tell the blades apart. Its
 * roots take the ground's own colour, so it thins into it with distance.
 */
export function blades(light: Lighting, ink: T.Color) {
  // Its own numbers: the scenery's place every tree, in the order drawn.
  const random = seeded(11);
  const stretches = new Map<number, number[]>();
  const reach = { value: REACH_M };
  const levels: { near: T.LOD; radius: number }[] = [];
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
        const { geometry } = near.children[0] as T.Mesh;
        geometry.setDrawRange(0, 3 * (on ? THICK : BLADES));
        near.levels[1].distance = radius + reach.value;
      }
    },
    finish(scene: T.Scene) {
      const shape = tuft(random);
      const mat = new T.MeshLambertMaterial({ color: ink, side: T.DoubleSide });
      mat.onBeforeCompile = (shader) => {
        Object.assign(
          shader.uniforms,
          { reach },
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
 float wide=.2*clamp(away/26.,.42,2.4);
 vec3 blade=position*vec3(wide,.085,wide)*size;
 blade.xz=mat2(cos(turn),sin(turn),-sin(turn),cos(turn))*blade.xz;
 vec3 transformed=at.xyz+blade;
 vRoot=at.xyz; vWorld=transformed; vUp=position.y;`,
          );
        shader.fragmentShader =
          `uniform float reach; varying vec3 vWorld,vRoot; varying float vUp;\n${NOISE}${TURF}${VEIL}` +
          shader.fragmentShader
            .replace(
              "#include <color_fragment>",
              `float away=length(vWorld-cameraPosition);
 diffuseColor.rgb=turf(diffuseColor.rgb,vRoot.xz,away);
 // Dark between the stems, pale and dry at the tips.
 float far=smoothstep(reach*.4,reach,away);
 diffuseColor.rgb*=mix(mix(.6,1.45,vUp),1.,far);`,
            )
            // Both sides of a blade face the sky.
            .replace(
              "#include <normal_fragment_begin>",
              "#include <normal_fragment_begin>\nnormal=normalize(vNormal);",
            )
            .replace("#include <fog_fragment>", veilOver);
      };
      for (const list of stretches.values()) {
        const g = new T.InstancedBufferGeometry();
        g.attributes = { ...shape.attributes };
        const points = new Float32Array(list);
        g.setAttribute("at", new T.InstancedBufferAttribute(points, 4));
        const box = new T.Box3();
        for (let i = 0; i < list.length; i += 4)
          box.expandByPoint(new T.Vector3(list[i], list[i + 1], list[i + 2]));
        const sphere = box.getBoundingSphere(new T.Sphere());
        const mesh = new T.Mesh(g, mat);
        mesh.receiveShadow = true;
        // The bounds are the stretch's own, about the point it is drawn from.
        g.boundingSphere = new T.Sphere(sphere.center, sphere.radius + 0.3);
        // Beyond reach a stretch costs nothing: its far level is empty.
        const near = new T.LOD();
        near.position.copy(sphere.center);
        mesh.position.copy(sphere.center).negate();
        near.addLevel(mesh, 0);
        near.addLevel(new T.Object3D(), sphere.radius + REACH_M);
        g.setDrawRange(0, 3 * BLADES);
        levels.push({ near, radius: sphere.radius });
        scene.add(near);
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
