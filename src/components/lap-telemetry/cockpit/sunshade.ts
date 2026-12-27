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

/** How wide the sun is in the sky, in radians: a little over its true size, for
 * the bright haze round it. Decides how fast a shadow's edge softens. */
const SUN_WIDTH = 0.013;

/**
 * Sunlight past an edge that is sharp where the shadow starts and softens with
 * the distance to whatever casts it. A few looks at `deep`, the same depths as
 * `map` in colours, find that distance, and end it there for the most pixels:
 * those in plain sun, or well inside a shadow.
 *
 * `q` is the point on the map, 0 to 1. `tilt` is how the surface it lies on
 * deepens across the map, `size` the map's width, depth and pixel in metres,
 * `wide` the softest an edge gets, `tile` its corner and share of the texture,
 * and `way` how the pattern of looks is turned.
 */
export const SOFT_SUN = `
 float sunDepth(vec4 v){return dot(v,vec4(.99609375,.0038909912,1.5199184e-5,5.9604645e-8));}
 float sunDepth(vec2 v){return dot(v,vec2(.99609375,.00390625));}
 // On rough ground every pixel turns the pattern its own way, which hides that
 // it is coarse. Smooth paint would show that as a weave, so it keeps still.
 const vec2 STILL=vec2(1.,0.);
 vec2 sunTurn(){float a=6.2831853*fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))); return vec2(cos(a),sin(a));}
 const mat2 GOLDEN=mat2(-.7373688,-.6754903,.6754903,-.7373688);
 #define SOFT_SUN(NAME,READ) \
 float NAME(sampler2DShadow map,sampler2D deep,vec3 q,vec2 tilt,vec3 size,float wide,vec4 tile,vec2 way){ \
 float sum=0.,hits=0.,reach=wide/size.x; \
 for(int i=0;i<12;i++){ \
 way=GOLDEN*way; vec2 o=way*sqrt((float(i)+.5)/12.)*reach; \
 float z=sunDepth(texture(deep,clamp(q.xy+o,0.,1.)*tile.zw+tile.xy).READ)-dot(o,tilt); \
 if(z<q.z){sum+=z;hits+=1.;} \
 } \
 if(hits<.5) return 1.; \
 float soft=(q.z-sum/hits)*size.y*${(SUN_WIDTH / 2).toFixed(5)}; \
 if(hits>11.5&&soft<wide*.7) return 0.; \
 reach=clamp(soft,size.z*.9,wide)/size.x; sum=0.; \
 for(int i=0;i<16;i++){ \
 way=GOLDEN*way; vec2 o=way*sqrt((float(i)+.5)/16.)*reach; \
 sum+=texture(map,vec3(clamp(q.xy+o,0.,1.)*tile.zw+tile.xy,q.z+dot(o,tilt))); \
 } \
 return sum/16.; \
 }
`;

/**
 * The scenery's shadows around the camera, finely: `nearSun` is how much
 * sunlight reaches a point on a surface that faces `face`, and `nearness` how
 * far to go by it. Goes after `SOFT_SUN`. The cars read three's own map instead:
 * leaves this sharp come out as blotches on smooth paint.
 */
export const NEAR_SHADE = `
 uniform sampler2DShadow nearMap; uniform sampler2D nearDeep; uniform mat4 nearView; uniform vec3 nearSize; uniform vec4 nearAt;
 SOFT_SUN(softStanding,rgba)
 float nearness(vec3 p){return nearAt.w>0.?1.-smoothstep(nearAt.w*.72,nearAt.w,distance(p,nearAt.xyz)):0.;}
 float nearSun(vec3 p,vec3 face){
 vec3 q=(nearView*vec4(p,1.)).xyz;
 // The surface goes on under the shadow's edge, and must not shade itself.
 vec3 n=mat3(nearView)*face*vec3(nearSize.xx*nearSize.xx,nearSize.y*nearSize.y);
 float steep=0.; vec2 tilt=vec2(0.);
 if(abs(n.z)>1e-9){
 tilt=-n.xy/n.z; steep=length(tilt)*nearSize.y/nearSize.x;
 tilt*=min(1.,9./max(steep,1e-6)); steep=min(steep,9.);
 }
 q.z-=(.012+nearSize.z*steep*.8)/nearSize.y;
 return softStanding(nearMap,nearDeep,q,tilt,nearSize,min(.16,nearSize.z*7.),vec4(0.,0.,1.,1.),sunTurn());
 }
`;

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

/** Makes a material of the scenery read `nearSun` and `circuitSun` wherever
 * three would read its own map. */
export function castFar(shader: { fragmentShader: string }) {
  const strength = "directionalLightShadow.shadowIntensity";
  shader.fragmentShader = shader.fragmentShader.replace(
    "#include <lights_fragment_begin>",
    // Derivatives are only defined outside the branch that uses them.
    `vec3 lies=cross(dFdx(vWorld),dFdy(vWorld));
 float beside=nearness(vWorld), standing=beside>0.?nearSun(vWorld,lies):1.;
 ` +
      T.ShaderChunk.lights_fragment_begin.replace(
        NEAR_SHADOW,
        (near) =>
          `(beside>=1.?mix(1.,standing,${strength}):mix(circuitSun( ${near}, vDirectionalShadowCoord[ i ].xy, ${strength} ),mix(1.,standing,${strength}),beside))`,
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

/** The near map shrinks and grows with how far the camera is, in steps. */
const NEAR_REACH = { min: 11, max: 44 };

/** The scenery close by, drawn again whenever the camera has moved on a bit. */
export function nearShade(renderer: T.WebGLRenderer, light: Lighting) {
  const on = casts(light) && !small();
  const px = on ? 2048 : 1;
  const depth = new T.DepthTexture(px, px, T.UnsignedIntType);
  depth.compareFunction = T.LessEqualCompare;
  depth.minFilter = depth.magFilter = T.LinearFilter;
  // Three's shadow pass fills the colours, and the depth comes with them.
  const target = new T.WebGLRenderTarget(px, px, {
    depthTexture: depth,
    minFilter: T.NearestFilter,
    magFilter: T.NearestFilter,
  });
  const uniforms = {
    nearMap: { value: depth },
    nearDeep: { value: target.texture },
    nearView: { value: new T.Matrix4() },
    /** Its width, depth and one pixel, metres. */
    nearSize: { value: new T.Vector3(1, 1, 1) },
    /** The middle of what it is used for, and how far out. */
    nearAt: { value: new T.Vector4(0, 0, 0, 0) },
  };
  const previous = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  renderer.clear();
  renderer.setRenderTarget(previous);
  const nothing = new T.WebGLRenderTarget(1, 1);
  const blind = new T.PerspectiveCamera(1, 1, 0.1, 0.2);
  const centre = new T.Vector3(),
    drawn = new T.Vector3(Infinity, 0, 0),
    usual = new T.Matrix4();
  let reach = 0,
    active = false;
  const right = new T.Vector3(0, 1, 0).cross(light.key).normalize(),
    up = light.key.clone().cross(right).normalize();
  return {
    uniforms,
    /** Call each frame before the picture: `at` is the car, `look` the way the
     * camera looks over the ground, and `away` how far it is, metres. */
    update(
      scene: T.Scene,
      sun: T.DirectionalLight,
      at: { x: number; y: number; z: number },
      look: { x: number; z: number },
      away: number,
    ) {
      if (!on || !active || !sun.castShadow) return;
      const ahead = Math.hypot(look.x, look.z);
      const wanted = T.MathUtils.clamp(
        away * (1.1 + 1.3 * ahead),
        NEAR_REACH.min,
        NEAR_REACH.max,
      );
      // Only in steps, so that zooming doesn't draw it anew every frame.
      const step = 2 ** (Math.ceil(Math.log2(wanted) * 2) / 2);
      centre.set(at.x + look.x * step * 0.6, at.y, at.z + look.z * step * 0.6);
      const { x, y, z } = centre;
      const slack = step * 0.16;
      uniforms.nearAt.value.set(x, y, z, step - slack);
      if (step === reach && centre.distanceTo(drawn) < slack) return;
      reach = step;
      drawn.copy(centre);
      const texel = (2 * reach) / px;
      // Whole texels, so an edge holds still when the map moves.
      for (const axis of [right, up]) {
        const along = centre.dot(axis);
        centre.addScaledVector(axis, Math.round(along / texel) * texel - along);
      }
      const { shadow } = sun;
      const { left, right: far, top, bottom } = shadow.camera;
      const size = shadow.mapSize.x,
        own = shadow.map,
        due = renderer.shadowMap.needsUpdate;
      const from = sun.position.clone(),
        to = sun.target.position.clone();
      usual.copy(shadow.matrix);
      const frame = (l: number, r: number, t: number, b: number) => {
        Object.assign(shadow.camera, { left: l, right: r, top: t, bottom: b });
        shadow.camera.updateProjectionMatrix();
      };
      frame(-reach, reach, reach, -reach);
      shadow.mapSize.set(px, px);
      shadow.map = target;
      sun.target.position.copy(centre);
      sun.position.copy(centre).addScaledVector(light.key, 500);
      sun.updateMatrixWorld();
      sun.target.updateMatrixWorld();
      renderer.shadowMap.needsUpdate = true;
      // Three draws shadows only as part of a picture: this one is of nothing.
      const current = renderer.getRenderTarget();
      blind.position.set(centre.x, centre.y + 5000, centre.z);
      blind.lookAt(centre.x, centre.y + 9000, centre.z);
      renderer.setRenderTarget(nothing);
      renderer.render(scene, blind);
      renderer.setRenderTarget(current);
      uniforms.nearView.value.copy(shadow.matrix);
      const deep = shadow.camera.far - shadow.camera.near;
      uniforms.nearSize.value.set(2 * reach, deep, texel);

      frame(left, far, top, bottom);
      shadow.mapSize.set(size, size);
      shadow.map = own;
      shadow.matrix.copy(usual);
      sun.position.copy(from);
      sun.target.position.copy(to);
      sun.updateMatrixWorld();
      sun.target.updateMatrixWorld();
      renderer.shadowMap.needsUpdate = due;
    },
    /** Off, every surface goes back to three's own map. */
    set on(value: boolean) {
      active = value;
      if (value) return;
      uniforms.nearAt.value.w = 0;
      reach = 0;
    },
    dispose() {
      depth.dispose();
      target.dispose();
      nothing.dispose();
    },
  };
}
export type NearShade = ReturnType<typeof nearShade>["uniforms"];

/** Half the side of the squares around the followed car alone, around it and its
 * neighbours, and around the rest. */
const REACH_M = [3.5, 22, 150] as const;
/** A car's middle in its own frame, and how far from it any part can be. */
const CAR_MIDDLE = new T.Vector3(0, 0.4, -0.8);
const CAR_M = 3.1;
/** Car meshes sit on this layer too, for the camera that draws only shadows. */
const CASTS = 2;

/**
 * The shadows of every other car: on the road, on each other and on
 * themselves. `fieldSun` is how much sunlight they let through to a point,
 * and `fieldOnCar` to one on a car's own surface, facing `n`. Its three maps
 * lie one above the other in one texture. Goes after `SOFT_SUN`.
 */
export const FIELD_SHADE = `
 uniform sampler2DShadow fieldMap; uniform sampler2D fieldDeep; uniform mat4 fieldView[${REACH_M.length}]; uniform vec3 fieldSize[${REACH_M.length}]; uniform float fieldShadow;
 SOFT_SUN(softCar,rg)
 const vec2 FIELD_TILE=vec2(1.,1./${REACH_M.length}.);
 bool fieldIn(vec3 q){return all(greaterThan(q,vec3(.01,.01,0.)))&&all(lessThan(q,vec3(.99,.99,1.)));}
 // Five looks a pixel or so apart: at this size an edge can't be any softer.
 float fieldTap(vec3 q,int k,float wide){
 vec3 size=fieldSize[k]; vec3 r=vec3(wide*size.z/size.x*FIELD_TILE,0.);
 q.xy=(q.xy+vec2(0.,float(k)))*FIELD_TILE;
 float s=texture(fieldMap,q)+texture(fieldMap,q+vec3(-.94,-.4,0.)*r)+texture(fieldMap,q+vec3(.95,-.77,0.)*r);
 return .2*(s+texture(fieldMap,q+vec3(-.09,.93,0.)*r)+texture(fieldMap,q+vec3(.34,.29,0.)*r*.5));
 }
 float fieldSun(vec3 p,vec2 way){
 if(fieldShadow<.01) return 1.;
 vec3 q=(fieldView[0]*vec4(p,1.)).xyz;
 if(fieldIn(q)) return mix(1.,softCar(fieldMap,fieldDeep,q,vec2(0.),fieldSize[0],.05,vec4(0.,0.,FIELD_TILE),way),fieldShadow);
 q=(fieldView[1]*vec4(p,1.)).xyz;
 if(fieldIn(q)) return mix(1.,fieldTap(q,1,1.),fieldShadow);
 q=(fieldView[2]*vec4(p,1.)).xyz;
 if(!fieldIn(q)) return 1.;
 vec2 e=abs(q.xy-.5)*2.;
 return mix(1.,fieldTap(q,2,.8),fieldShadow*(1.-smoothstep(.86,.98,max(e.x,e.y))));
 }
 float fieldSun(vec3 p){return fieldSun(p,sunTurn());}
 // On a car itself: read off its surface, further where the map is coarser.
 float fieldOnCar(vec3 p,vec3 n){
 return fieldSun(p+n*(fieldIn((fieldView[0]*vec4(p,1.)).xyz)?.012:fieldIn((fieldView[1]*vec4(p,1.)).xyz)?.03:.2),STILL);
 }
`;

/** `cars` is whether any will ever cast one. */
export function fieldShade(
  renderer: T.WebGLRenderer,
  light: Lighting,
  cars: boolean,
) {
  const px = !cars || !casts(light) ? 1 : small() ? 1024 : 2048;
  const rows = REACH_M.length;
  const depth = new T.DepthTexture(px, px * rows, T.UnsignedShortType);
  depth.compareFunction = T.LessEqualCompare;
  depth.minFilter = depth.magFilter = T.LinearFilter;
  // The same depths in two bytes of colour, which can be read as they are.
  const target = new T.WebGLRenderTarget(px, px * rows, {
    depthTexture: depth,
    format: T.RGFormat,
    minFilter: T.NearestFilter,
    magFilter: T.NearestFilter,
  });
  target.scissorTest = true;
  const maps = REACH_M.map((reach) => {
    // From close enough up that the followed car casts its finest detail, which
    // it only shows a camera within 13 m.
    const above = reach < 10 ? 10 : reach + 30;
    const deep = reach < 10 ? 35 : 2 * reach + 60;
    const camera = new T.OrthographicCamera(
      -reach,
      reach,
      reach,
      -reach,
      1,
      1 + deep,
    );
    camera.layers.set(CASTS);
    return { camera, reach, above, deep, view: new T.Matrix4() };
  });
  const uniforms = {
    fieldMap: { value: depth },
    fieldDeep: { value: target.texture },
    fieldView: { value: maps.map(({ view }) => view) },
    fieldSize: {
      value: maps.map(
        ({ reach, deep }) => new T.Vector3(2 * reach, deep, (2 * reach) / px),
      ),
    },
    /** 0 while there is no other car. */
    fieldShadow: { value: 0 },
  };
  const previous = renderer.getRenderTarget();
  target.viewport.set(0, 0, px, px * rows);
  target.scissor.set(0, 0, px, px * rows);
  renderer.setRenderTarget(target);
  renderer.clear();
  renderer.setRenderTarget(previous);
  // The casters stay in their own scene, and are only borrowed.
  const casters = new T.Scene();
  casters.matrixWorldAutoUpdate = false;
  casters.background = new T.Color(1, 1, 1);
  casters.overrideMaterial = new T.MeshDepthMaterial({
    depthPacking: T.RGDepthPacking,
    side: T.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: 2,
    polygonOffsetUnits: 4,
  });
  const known = new WeakSet<T.Object3D>();
  let closeUp = false;
  const middle = new T.Vector3(),
    part = new T.Vector3();
  const right = new T.Vector3(0, 1, 0).cross(light.key).normalize(),
    up = light.key.clone().cross(right).normalize();
  return {
    uniforms,
    /** Call each frame once the cars stand, with where the followed one is and
     * the way the camera looks over the ground. */
    update(
      bodies: Iterable<T.Object3D>,
      at: { x: number; y: number; z: number; heading: number },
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
      const current = renderer.getRenderTarget();
      let left = casters.children;
      for (const [k, map] of maps.entries()) {
        if (!k && !closeUp) continue;
        const ahead = map.reach * 0.45;
        if (!k)
          middle.set(
            at.x - Math.cos(at.heading) * CAR_MIDDLE.z,
            at.y + CAR_MIDDLE.y,
            at.z - Math.sin(at.heading) * CAR_MIDDLE.z,
          );
        else middle.set(at.x + look.x * ahead, at.y, at.z + look.z * ahead);
        // Whole texels, so an edge holds still while the map moves with the car.
        const texel = (2 * map.reach) / px;
        for (const axis of [right, up]) {
          const along = middle.dot(axis);
          middle.addScaledVector(
            axis,
            Math.round(along / texel) * texel - along,
          );
        }
        map.camera.position.copy(middle).addScaledVector(light.key, map.above);
        map.camera.lookAt(middle);
        map.camera.updateMatrixWorld();
        map.view
          .multiplyMatrices(UNIT, map.camera.projectionMatrix)
          .multiply(map.camera.matrixWorldInverse);
        target.viewport.set(0, k * px, px, px);
        target.scissor.set(0, k * px, px, px);
        renderer.setRenderTarget(target);
        casters.children = left;
        renderer.render(casters, map.camera);
        // Whatever stands whole in this map is never looked up in the next.
        left = left.filter(
          (body) =>
            part
              .copy(CAR_MIDDLE)
              .applyMatrix4(body.matrixWorld)
              .distanceTo(middle) >
            map.reach * 0.98 - 0.05 - CAR_M,
        );
      }
      renderer.setRenderTarget(current);
    },
    /** The followed car's own map. Off, no point is ever inside it. */
    set close(on: boolean) {
      closeUp = on;
      if (!on) maps[0].view.multiplyScalar(0);
    },
    dispose() {
      depth.dispose();
      target.dispose();
      (casters.overrideMaterial as T.Material).dispose();
    },
  };
}
export type FieldShade = ReturnType<typeof fieldShade>["uniforms"];
