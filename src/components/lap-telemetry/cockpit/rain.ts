import * as T from "three";
import type { CoachFrame } from "../../../analysis/lapCoach";
import type { Lighting } from "./lighting";
import { seeded } from "./world";

/** Metres of air around the car the drops fill, over and over. */
const BOX = new T.Vector3(26, 11, 34);
const DROPS = 9000;
/** Metres a second a drop falls, and how far the wind takes it. */
const FALL = new T.Vector3(1.4, -8.6, 0.6);
/** Seconds the camera's shutter stays open: a still shows short streaks. */
const SHUTTER = 1 / 95;

/**
 * Rain in the air. Each drop has its own place in the world and falls with
 * the lap's own clock, so the car drives into it: straight down when it is
 * parked, and in from where the road leads at speed.
 */
export function rainfall(light: Lighting) {
  const random = seeded(29);
  const seeds = new Float32Array(DROPS * 4);
  for (let i = 0; i < seeds.length; i++) seeds[i] = random();
  const g = new T.InstancedBufferGeometry();
  g.setAttribute(
    "position",
    new T.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3),
  );
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.setAttribute("seed", new T.InstancedBufferAttribute(seeds, 4));
  g.instanceCount = Math.round(DROPS * light.wet);
  const uniforms = {
    time: { value: 0 },
    streak: { value: new T.Vector3() },
    ink: {
      // Drops gather light from the whole sky, and glint under floodlights.
      value: light.sky.horizon
        .clone()
        .lerp(light.sky.mid, 0.3)
        .addScalar(0.02)
        .add(light.sunColor.clone().multiplyScalar(0.22 * light.lamps)),
    },
    fall: { value: FALL },
    box: { value: BOX },
  };
  const material = new T.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    // Keeps the alpha the lens reads motion and reflections from.
    blending: T.CustomBlending,
    blendSrc: T.SrcAlphaFactor,
    blendDst: T.OneMinusSrcAlphaFactor,
    blendSrcAlpha: T.ZeroFactor,
    blendDstAlpha: T.OneFactor,
    vertexShader: `attribute vec4 seed; uniform float time; uniform vec3 streak,fall,box;
 varying vec2 vAt; varying float vFade;
 void main(){
 vec3 p=mod(seed.xyz*box+fall*(.8+.4*seed.w)*time-cameraPosition,box)-box*.5;
 float away=length(p);
 vec3 world=cameraPosition+p;
 vec4 a=viewMatrix*vec4(world,1.), b=viewMatrix*vec4(world-streak*(.75+.5*seed.w),1.);
 vec4 v=mix(a,b,position.y);
 // Always broadside on, and never thinner than half a pixel.
 vec2 along=b.xy/min(-.2,b.z)-a.xy/min(-.2,a.z); along=normalize(along+vec2(1e-5,0.));
 float wide=max(.0011+.0012*seed.w,away*.00032);
 v.xy+=vec2(-along.y,along.x)*position.x*wide;
 vAt=position.xy;
 vFade=smoothstep(.9,2.6,-max(a.z,b.z))*(1.-smoothstep(box.x*.3,box.x*.5,away))*(.0011+.0012*seed.w)/wide;
 gl_Position=projectionMatrix*v;
 }`,
    fragmentShader: `uniform vec3 ink; varying vec2 vAt; varying float vFade;
 void main(){
 float a=(1.-vAt.x*vAt.x)*smoothstep(0.,.2,vAt.y)*(1.-smoothstep(.5,1.,vAt.y));
 gl_FragColor=vec4(ink,a*vFade*.6);
 }`,
  });
  const mesh = new T.Mesh(g, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  const last = new T.Vector3(),
    now = new T.Vector3();
  let lastTime = 0;
  return {
    mesh,
    update({ car, time }: CoachFrame, moving: boolean) {
      uniforms.time.value = time;
      now.set(car.x, car.y, car.z);
      const took = time - lastTime;
      const { value: streak } = uniforms.streak;
      streak.copy(FALL);
      // A pause or a jump along the lap has no speed to show.
      if (moving && took > 0.001 && took < 0.2)
        streak.addScaledVector(now.clone().sub(last), -1 / took);
      streak.multiplyScalar(-SHUTTER * (moving ? 1 : 2.2));
      last.copy(now);
      lastTime = time;
    },
  };
}
