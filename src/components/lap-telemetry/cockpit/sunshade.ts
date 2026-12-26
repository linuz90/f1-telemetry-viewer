import * as T from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import type { Lighting } from "./lighting";

/** From the light's own cube to a texture's, a hair nearer the sun. */
const UNIT = new T.Matrix4()
  .makeScale(0.5, 0.5, 0.5)
  .setPosition(0.5, 0.5, 0.4992);

/** Phones haven't the memory for maps this fine. */
const small = () => matchMedia("(pointer: coarse)").matches;

/** Under cloud and floodlights nothing is dark enough to be worth a map. */
export const casts = (light: Lighting) => light.shadow > 0.05;

function depthMap(px: number, type: T.TextureDataType) {
  const depth = new T.DepthTexture(px, px, type);
  depth.compareFunction = T.LessEqualCompare;
  depth.minFilter = depth.magFilter = T.LinearFilter;
  // Only the depth is read: a byte of colour is the least a target can have.
  const target = new T.WebGLRenderTarget(px, px, {
    depthTexture: depth,
    format: T.RedFormat,
  });
  return { depth, target };
}

/**
 * The whole circuit's shadows. `farSun` is how much sunlight reaches a point,
 * from one map drawn at load, and `circuitSun` carries on with it past the
 * edge of the fine map around the car, so no shadow ends in mid-road. Goes
 * after a `vWorld` varying; add `farShade().uniforms`.
 */
export const FAR_SHADE = `
 uniform sampler2DShadow farMap; uniform mat4 farView;
 float farSun(vec3 p){
 vec3 q=(farView*vec4(p,1.)).xyz;
 if(any(lessThan(q,vec3(0.)))||any(greaterThan(q,vec3(1.)))) return 1.;
 vec2 r=.75/vec2(textureSize(farMap,0));
 return .25*(texture(farMap,q+vec3(r,0.))+texture(farMap,q-vec3(r,0.))+texture(farMap,q+vec3(r.x,-r.y,0.))+texture(farMap,q+vec3(-r.x,r.y,0.)));
 }
 float circuitSun(float close,vec2 at,float strength){
 vec2 e=smoothstep(vec2(0.),vec2(.07),at)*smoothstep(vec2(0.),vec2(.07),1.-at);
 float within=e.x*e.y;
 return within>=1.?close:mix(mix(1.,farSun(vWorld),strength),close,within);
 }
`;

const NEAR_SHADOW = /getShadow\( directionalShadowMap\[ i \][^;]*?\[ i \] \)/;

/** Makes a material read `circuitSun` wherever three would read the fine map. */
export function castFar(shader: { fragmentShader: string }) {
  shader.fragmentShader = shader.fragmentShader.replace(
    "#include <lights_fragment_begin>",
    T.ShaderChunk.lights_fragment_begin.replace(
      NEAR_SHADOW,
      (near) =>
        `circuitSun( ${near}, vDirectionalShadowCoord[ i ].xy, directionalLightShadow.shadowIntensity )`,
    ),
  );
}

/** Draws the shadows of the whole circuit once. */
export function farShade(renderer: T.WebGLRenderer, light: Lighting) {
  const px = !casts(light) ? 1 : small() ? 2048 : 4096;
  // Two bytes of depth over a kilometre of light is 2 cm, and half the memory.
  const { depth, target } = depthMap(px, T.UnsignedShortType);
  const uniforms = {
    farMap: { value: depth },
    farView: { value: new T.Matrix4() },
  };
  // An undrawn depth texture can't be read.
  const previous = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  renderer.clear();
  renderer.setRenderTarget(previous);
  return {
    uniforms,
    /**
     * Call once the circuit stands, with points all round it. The sun's own
     * shadow pass draws it, so trees and anything else with a depth material
     * of its own come out right.
     */
    bake(scene: T.Scene, sun: T.DirectionalLight, points: T.Vector3[]) {
      if (!sun.castShadow) return;
      const { shadow } = sun;
      const { left, right, top, bottom, near, far } = shadow.camera;
      const size = shadow.mapSize.clone();
      const from = sun.position.clone(),
        to = sun.target.position.clone();
      const middle = new T.Box3()
        .setFromPoints(points)
        .getCenter(new T.Vector3());
      // The circuit as the sun sees it, with room for what stands around it.
      const view = new T.Matrix4()
        .lookAt(light.key, new T.Vector3(), new T.Vector3(0, 1, 0))
        .setPosition(middle)
        .invert();
      const seen = new T.Box3()
        .setFromPoints(points.map((p) => p.clone().applyMatrix4(view)))
        .expandByScalar(70);
      const away = seen.max.z + 100;
      const depthM = away - seen.min.z + 100;
      Object.assign(shadow.camera, {
        left: seen.min.x,
        right: seen.max.x,
        top: seen.max.y,
        bottom: seen.min.y,
        near: 1,
        far: depthM,
      });
      shadow.camera.updateProjectionMatrix();
      shadow.mapSize.set(px, px);
      sun.target.position.copy(middle);
      sun.position.copy(middle).addScaledVector(light.key, away);
      scene.updateMatrixWorld();
      renderer.shadowMap.needsUpdate = true;
      // Shadows are only drawn as part of a picture: this one is of nothing.
      const current = renderer.getRenderTarget();
      const nothing = new T.WebGLRenderTarget(1, 1);
      const blind = new T.PerspectiveCamera(1, 1, 0.1, 0.2);
      blind.position.copy(middle).setY(5000);
      blind.lookAt(middle.x, 9000, middle.z);
      renderer.setRenderTarget(nothing);
      renderer.render(scene, blind);
      nothing.dispose();
      // The lower the sun, the more ground each pixel stands for.
      const texel = Math.max(seen.max.x - seen.min.x, seen.max.y - seen.min.y);
      const slope = Math.hypot(light.key.x, light.key.z) / light.key.y;
      const lift = 0.2 + ((0.75 * texel) / px) * slope;
      uniforms.farView.value.multiplyMatrices(
        new T.Matrix4().makeTranslation(0, 0, -lift / depthM),
        shadow.matrix,
      );

      const drawn = shadow.map!;
      const copy = new T.ShaderMaterial({
        depthFunc: T.AlwaysDepth,
        colorWrite: false,
        uniforms: { from: { value: drawn.texture } },
        vertexShader:
          "varying vec2 vUv; void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}",
        fragmentShader: `#include <packing>
 uniform sampler2D from; varying vec2 vUv;
 void main(){gl_FragDepth=unpackRGBAToDepth(texture2D(from,vUv));gl_FragColor=vec4(1.);}`,
      });
      const quad = new FullScreenQuad(copy);
      renderer.setRenderTarget(target);
      quad.render(renderer);
      renderer.setRenderTarget(current);
      quad.dispose();
      copy.dispose();
      drawn.dispose();
      shadow.map = null;

      Object.assign(shadow.camera, { left, right, top, bottom, near, far });
      shadow.camera.updateProjectionMatrix();
      shadow.mapSize.copy(size);
      sun.position.copy(from);
      sun.target.position.copy(to);
      sun.updateMatrixWorld();
      sun.target.updateMatrixWorld();
      renderer.shadowMap.needsUpdate = true;
    },
    dispose() {
      depth.dispose();
      target.dispose();
    },
  };
}
export type FarShade = ReturnType<typeof farShade>["uniforms"];

/** Half the side of the square around the followed car, and around the rest. */
const REACH_M = [22, 150] as const;
/** Car meshes sit on this layer too, for the camera that draws only shadows. */
const CASTS = 2;

/**
 * The shadows of every other car: on the road, on each other and on
 * themselves. `fieldSun` is how much sunlight they let through to a point,
 * and `fieldOnCar` to one on a car's own surface, facing `n`.
 */
export const FIELD_SHADE = `
 uniform sampler2DShadow fieldNear,fieldFar; uniform mat4 fieldNearView,fieldFarView; uniform float fieldShadow;
 float fieldTap(sampler2DShadow map,vec3 q,float wide){
 vec2 r=wide/vec2(textureSize(map,0));
 float s=texture(map,q);
 s+=texture(map,q+vec3(-.94,-.4,0.)*vec3(r,0.))+texture(map,q+vec3(.95,-.77,0.)*vec3(r,0.));
 s+=texture(map,q+vec3(-.09,.93,0.)*vec3(r,0.))+texture(map,q+vec3(.34,.29,0.)*vec3(r,0.)*.5);
 return s*.2;
 }
 bool fieldClose(vec3 q){return all(greaterThan(q,vec3(.01,.01,0.)))&&all(lessThan(q,vec3(.99,.99,1.)));}
 float fieldSun(vec3 p){
 if(fieldShadow<.01) return 1.;
 vec3 q=(fieldNearView*vec4(p,1.)).xyz;
 if(fieldClose(q)) return mix(1.,fieldTap(fieldNear,q,1.8),fieldShadow);
 q=(fieldFarView*vec4(p,1.)).xyz;
 if(!fieldClose(q)) return 1.;
 vec2 e=abs(q.xy-.5)*2.;
 return mix(1.,fieldTap(fieldFar,q,1.1),fieldShadow*(1.-smoothstep(.86,.98,max(e.x,e.y))));
 }
 // On a car itself: read off its surface, further where the map is coarser.
 float fieldOnCar(vec3 p,vec3 n){
 return fieldSun(p+n*(fieldClose((fieldNearView*vec4(p,1.)).xyz)?.03:.2));
 }
`;

/** `cars` is whether any will ever cast one. */
export function fieldShade(
  renderer: T.WebGLRenderer,
  light: Lighting,
  cars: boolean,
) {
  const px = !cars || !casts(light) ? 1 : small() ? 1024 : 2048;
  const maps = REACH_M.map((reach) => {
    const camera = new T.OrthographicCamera(
      -reach,
      reach,
      reach,
      -reach,
      1,
      2 * reach + 60,
    );
    camera.layers.set(CASTS);
    return {
      ...depthMap(px, T.UnsignedIntType),
      camera,
      reach,
      view: new T.Matrix4(),
    };
  });
  const [near, far] = maps;
  const uniforms = {
    fieldNear: { value: near.depth },
    fieldFar: { value: far.depth },
    fieldNearView: { value: near.view },
    fieldFarView: { value: far.view },
    /** 0 while there is no other car. */
    fieldShadow: { value: 0 },
  };
  const previous = renderer.getRenderTarget();
  for (const { target } of maps) {
    renderer.setRenderTarget(target);
    renderer.clear();
  }
  renderer.setRenderTarget(previous);
  // The casters stay in their own scene, and are only borrowed.
  const casters = new T.Scene();
  casters.matrixWorldAutoUpdate = false;
  casters.overrideMaterial = new T.MeshBasicMaterial({
    colorWrite: false,
    side: T.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: 2,
    polygonOffsetUnits: 4,
  });
  const known = new WeakSet<T.Object3D>();
  const middle = new T.Vector3();
  const right = new T.Vector3(0, 1, 0).cross(light.key).normalize(),
    up = light.key.clone().cross(right).normalize();
  return {
    uniforms,
    /** Call each frame once the cars stand, with where the followed one is and
     * the way the camera looks over the ground. */
    update(
      bodies: Iterable<T.Object3D>,
      at: { x: number; y: number; z: number },
      look: { x: number; z: number },
    ) {
      casters.children = [...bodies];
      uniforms.fieldShadow.value =
        casters.children.length && casts(light) ? light.shadow : 0;
      if (!uniforms.fieldShadow.value) return;
      for (const body of casters.children) {
        body.updateMatrixWorld();
        if (known.has(body)) continue;
        known.add(body);
        // The soft dark under a car lies flat on the road and casts nothing.
        body.traverse((part) => {
          if (
            part instanceof T.Mesh &&
            part.material instanceof T.MeshStandardMaterial
          )
            part.layers.enable(CASTS);
        });
      }
      const target = renderer.getRenderTarget();
      for (const map of maps) {
        const ahead = map.reach * 0.45;
        middle.set(at.x + look.x * ahead, at.y, at.z + look.z * ahead);
        // Whole texels, so an edge holds still while the map moves with the car.
        const texel = (2 * map.reach) / px;
        for (const axis of [right, up]) {
          const along = middle.dot(axis);
          middle.addScaledVector(
            axis,
            Math.round(along / texel) * texel - along,
          );
        }
        map.camera.position
          .copy(middle)
          .addScaledVector(light.key, map.reach + 30);
        map.camera.lookAt(middle);
        map.camera.updateMatrixWorld();
        map.view
          .multiplyMatrices(UNIT, map.camera.projectionMatrix)
          .multiply(map.camera.matrixWorldInverse);
        renderer.setRenderTarget(map.target);
        renderer.render(casters, map.camera);
      }
      renderer.setRenderTarget(target);
    },
    dispose() {
      for (const { depth, target } of maps) {
        depth.dispose();
        target.dispose();
      }
      (casters.overrideMaterial as T.Material).dispose();
    },
  };
}
export type FieldShade = ReturnType<typeof fieldShade>["uniforms"];
