import * as T from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { CoachFrame } from "../../../analysis/lapCoach";
import type { Lighting } from "./lighting";

const MAP_PX = 1024;
/** Half the side of the square of light the car's own shadow map covers. */
const REACH_M = 3.4;

/**
 * What the car keeps the light from: `carSun` is how much sunlight it lets
 * through to a point, `carGround` how much of the sky the ground under and
 * beside it still sees. Add `carShade().uniforms` to a shader that uses it.
 */
export const CAR_SHADE = `
 uniform sampler2DShadow carMap; uniform mat4 carView,carSpace; uniform float carShadow,carHere;
 float carSun(vec3 p){
 vec3 q=(carView*vec4(p,1.)).xyz;
 if(carShadow<.01||any(lessThan(q,vec3(0.)))||any(greaterThan(q,vec3(1.)))) return 1.;
 const float r=1.6/${MAP_PX}.;
 float s=texture(carMap,q);
 s+=texture(carMap,q+vec3(-.94,-.4,0.)*r)+texture(carMap,q+vec3(.95,-.77,0.)*r);
 s+=texture(carMap,q+vec3(-.09,.93,0.)*r)+texture(carMap,q+vec3(.34,.29,0.)*r*.5);
 return mix(1.,s*.2,carShadow);
 }
 float carGround(vec3 p){
 vec3 q=(carSpace*vec4(p,1.)).xyz;
 vec2 d=max(abs(q.xz-vec2(0.,-.65))-vec2(.62,2.2),0.);
 return abs(q.y)>.7?1.:mix(.16,1.,smoothstep(0.,.75,length(d)));
 }
`;

/**
 * The car's own shadow, on itself and on the road. The circuit's shadow map
 * is drawn for ground 300 m across and rarely; this one covers the car alone,
 * sharply, and follows it every frame.
 */
export function carShade(
  renderer: T.WebGLRenderer,
  root: T.Group,
  light: Lighting,
) {
  const depth = new T.DepthTexture(MAP_PX, MAP_PX);
  depth.compareFunction = T.LessEqualCompare;
  depth.minFilter = depth.magFilter = T.LinearFilter;
  const target = new T.WebGLRenderTarget(MAP_PX, MAP_PX, {
    depthTexture: depth,
  });
  const camera = new T.OrthographicCamera(
    -REACH_M,
    REACH_M,
    REACH_M,
    -REACH_M,
    1,
    17,
  );
  const uniforms = {
    carMap: { value: depth },
    carView: { value: new T.Matrix4() },
    carSpace: { value: new T.Matrix4() },
    carShadow: { value: light.shadow },
    /** 0 while the camera is outside and the cockpit's car is not drawn. */
    carHere: { value: 1 },
  };
  // The casters are the car's own meshes, borrowed rather than reparented.
  const casters = new T.Scene();
  // The driver's helmet, shoulders and the airbox are behind the camera, so
  // nothing draws them, but they keep a low sun behind off the wheel.
  const unseen = new T.Mesh(
    mergeGeometries([
      new T.SphereGeometry(0.15, 12, 8).translate(0, 0.96, 0.12),
      new T.BoxGeometry(0.62, 0.45, 0.5).translate(0, 0.6, 0.3),
      new T.BoxGeometry(0.34, 0.65, 0.9).translate(0, 0.8, 0.85),
    ]),
  );
  casters.children.push(root, unseen);
  casters.matrixWorldAutoUpdate = false;
  casters.overrideMaterial = new T.MeshBasicMaterial({
    colorWrite: false,
    side: T.DoubleSide,
    // Or a surface the sun only skims shades itself in stripes.
    polygonOffset: true,
    polygonOffsetFactor: 2.5,
    polygonOffsetUnits: 4,
  });
  // An undrawn depth texture can't be read, and at night none is ever drawn.
  const current = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  renderer.clear();
  renderer.setRenderTarget(current);
  const unit = new T.Matrix4()
    .makeScale(0.5, 0.5, 0.5)
    .setPosition(0.5, 0.5, 0.4985);
  const centre = new T.Vector3();
  return {
    uniforms,
    /** Call once the car stands where this frame has it. */
    update(car: CoachFrame["car"], here = true) {
      uniforms.carHere.value = here ? 1 : 0;
      if (!here) return;
      root.updateMatrixWorld();
      unseen.matrixWorld.copy(root.matrixWorld);
      uniforms.carSpace.value.copy(root.matrixWorld).invert();
      if (light.shadow < 0.01) return;
      centre.set(
        car.x + Math.cos(car.heading) * 0.8,
        car.y + 0.4,
        car.z + Math.sin(car.heading) * 0.8,
      );
      camera.position.copy(centre).addScaledVector(light.key, 9);
      camera.lookAt(centre);
      camera.updateMatrixWorld();
      uniforms.carView.value
        .multiplyMatrices(unit, camera.projectionMatrix)
        .multiply(camera.matrixWorldInverse);
      const previous = renderer.getRenderTarget();
      renderer.setRenderTarget(target);
      renderer.render(casters, camera);
      renderer.setRenderTarget(previous);
    },
    dispose() {
      depth.dispose();
      target.dispose();
      unseen.geometry.dispose();
      (casters.overrideMaterial as T.Material).dispose();
    },
  };
}

export type CarShade = ReturnType<typeof carShade>["uniforms"];

const VIEWS = 40;
const COLUMNS = 8;
const VIEW_PX = 256;

/**
 * Bakes how open to the sky every corner of the car is into an `open`
 * attribute: the car is drawn from 40 directions, and each vertex counts the
 * ones that reach it. Done once, so the cockpit's dark corners cost nothing.
 * Only what lies within `reach` metres of `centre` counts: by default all the
 * driver sees of the car.
 */
export function bakeOpenness(
  renderer: T.WebGLRenderer,
  root: T.Group,
  centre = new T.Vector3(0, 0.5, -1.35),
  reach = 2.25,
) {
  const target = new T.WebGLRenderTarget(
    VIEW_PX * COLUMNS,
    (VIEW_PX * VIEWS) / COLUMNS,
    { minFilter: T.NearestFilter, magFilter: T.NearestFilter },
  );
  target.scissorTest = true;
  // Depth split over two bytes, which every device can read back.
  const material = new T.ShaderMaterial({
    side: T.DoubleSide,
    vertexShader:
      "void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
    fragmentShader:
      "void main(){float z=min(gl_FragCoord.z,.9999)*255.;gl_FragColor=vec4(floor(z)/255.,fract(z),0.,1.);}",
  });
  const casters = new T.Scene();
  casters.children.push(root);
  casters.overrideMaterial = material;
  casters.background = new T.Color(1, 1, 1);
  const camera = new T.OrthographicCamera(-reach, reach, reach, -reach, 0.1, 8);
  root.updateMatrixWorld(true);
  const previous = renderer.getRenderTarget();
  const views = Array.from({ length: VIEWS }, (_, i) => {
    // Evenly over the sky and a little below the horizon, where light comes
    // back off the road.
    const y = 1 - ((i + 0.5) / VIEWS) * 1.3,
      r = Math.sqrt(1 - y * y);
    const way = new T.Vector3(Math.cos(i * 2.4) * r, y, Math.sin(i * 2.4) * r);
    camera.position.copy(centre).addScaledVector(way, 4);
    camera.lookAt(centre);
    camera.updateMatrixWorld();
    const column = (i % COLUMNS) * VIEW_PX,
      row = Math.floor(i / COLUMNS) * VIEW_PX;
    target.viewport.set(column, row, VIEW_PX, VIEW_PX);
    target.scissor.set(column, row, VIEW_PX, VIEW_PX);
    renderer.setRenderTarget(target);
    renderer.render(casters, camera);
    const m = new T.Matrix4().multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse,
    );
    return { way, m: m.elements, column, row, weight: y > 0 ? 1 : 0.45 };
  });
  const pixels = new Uint8Array(target.width * target.height * 4);
  renderer.readRenderTargetPixels(
    target,
    0,
    0,
    target.width,
    target.height,
    pixels,
  );
  renderer.setRenderTarget(previous);
  target.dispose();
  material.dispose();

  const p = new T.Vector3(),
    n = new T.Vector3(),
    turn = new T.Matrix3();
  root.traverse((mesh) => {
    if (
      !(mesh instanceof T.Mesh) ||
      !(mesh.material instanceof T.MeshStandardMaterial)
    )
      return;
    const { position, normal } = mesh.geometry.attributes;
    const open = new Float32Array(position.count);
    turn.getNormalMatrix(mesh.matrixWorld);
    for (let i = 0; i < position.count; i++) {
      n.fromBufferAttribute(normal, i).applyMatrix3(turn).normalize();
      p.fromBufferAttribute(position, i)
        .applyMatrix4(mesh.matrixWorld)
        .addScaledVector(n, 0.018);
      let seen = 0,
        all = 0;
      for (const { way, m, column, row, weight } of views) {
        const facing = n.dot(way) * weight;
        if (facing <= 0) continue;
        all += facing;
        const u = (m[0] * p.x + m[4] * p.y + m[8] * p.z + m[12]) * 0.5 + 0.5,
          v = (m[1] * p.x + m[5] * p.y + m[9] * p.z + m[13]) * 0.5 + 0.5,
          z = (m[2] * p.x + m[6] * p.y + m[10] * p.z + m[14]) * 0.5 + 0.5;
        if (u < 0 || u > 1 || v < 0 || v > 1) {
          seen += facing;
          continue;
        }
        // Four neighbours, so the edge of a shadow is soft.
        const x = u * VIEW_PX - 0.5,
          y = v * VIEW_PX - 0.5;
        for (let k = 0; k < 4; k++) {
          const a = Math.min(VIEW_PX - 1, Math.max(0, Math.floor(x) + (k & 1))),
            b = Math.min(VIEW_PX - 1, Math.max(0, Math.floor(y) + (k >> 1)));
          const at = ((row + b) * target.width + column + a) * 4;
          const near = pixels[at] / 255 + pixels[at + 1] / 65025;
          if (near > z - 0.002) seen += facing / 4;
        }
      }
      open[i] = all ? seen / all : 1;
    }
    mesh.geometry.setAttribute("open", new T.BufferAttribute(open, 1));
  });
}
