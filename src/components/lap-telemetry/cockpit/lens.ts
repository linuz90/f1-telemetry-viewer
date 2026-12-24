import * as T from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import type { Lighting } from "./lighting";

const VERTEX =
  "varying vec2 vUv; void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}";
/** Blurs at half the time between frames, as a 180° film shutter does. */
const SHUTTER = 0.5;
/** Further than this between frames, in metres, is a jump and not driving. */
const CUT_M = 12;

function pass(
  fragmentShader: string,
  uniforms: Record<string, T.IUniform>,
  vertexShader = VERTEX,
) {
  return new T.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms,
    depthTest: false,
    depthWrite: false,
  });
}

/**
 * The camera's lens and film: glow around lights, the glare and faint
 * reflections of a sun in shot, motion blur while the lap plays, then exposure, tone and a little falloff towards the corners.
 * Materials that travel with the camera write alpha 0, so they stay sharp.
 */
export function addLens(renderer: T.WebGLRenderer, light: Lighting) {
  const view = new T.WebGLRenderTarget(1, 1, {
    type: T.HalfFloatType,
    samples: 4,
    depthTexture: new T.DepthTexture(1, 1),
  });
  const glow = Array.from(
    { length: 4 },
    () =>
      new T.WebGLRenderTarget(1, 1, {
        type: T.HalfFloatType,
        depthBuffer: false,
      }),
  );
  const bright = pass(
    `varying vec2 vUv; uniform sampler2D from; uniform vec2 texel; uniform float floor_;
 vec3 take(vec2 o){
 vec3 c=min(texture2D(from,vUv+o*texel).rgb,vec3(3.));
 float peak=max(c.r,max(c.g,c.b));
 return c*max(0.,peak-floor_)/max(peak,.001);
 }
 void main(){gl_FragColor=vec4((take(vec2(-1.))+take(vec2(1.,-1.))+take(vec2(-1.,1.))+take(vec2(1.)))*.25,1.);}`,
    {
      from: { value: view.texture },
      texel: { value: new T.Vector2() },
      floor_: { value: light.bloom[1] },
    },
  );
  const soften = pass(
    `varying vec2 vUv; uniform sampler2D from; uniform vec2 texel; uniform float gain;
 void main(){
 vec3 c=texture2D(from,vUv).rgb*4.;
 for(int i=0;i<4;i++){
 float a=float(i)*1.5708+.7854;
 vec2 o=vec2(cos(a),sin(a));
 c+=texture2D(from,vUv+o*texel*2.).rgb*2.+texture2D(from,vUv+vec2(o.x-o.y,o.x+o.y)*texel*1.6).rgb;
 }
 gl_FragColor=vec4(c*gain/16.,1.);
 }`,
    {
      from: { value: null },
      texel: { value: new T.Vector2() },
      gain: { value: 1 },
    },
  );
  const film = pass(
    `varying vec2 vUv; varying float vSun; uniform sampler2D view,depth,glow; uniform mat4 was;
 uniform float shutter,strength,exposure; uniform vec2 texel; uniform vec3 sun,sunlight;
 /** Light scattered in the glass around the sun, and its reflections in it. */
 vec3 flare(){
 float wide=texel.y/texel.x;
 vec2 p=(vUv-sun.xy)*vec2(wide,1.); float r=length(p), a=atan(p.y,p.x);
 float glare=.07*exp(-r*2.)+.28*exp(-r*9.)+.9*exp(-r*34.)+.12*exp(-r*5.)*(pow(abs(cos(a*3.+.35)),40.)+.5*pow(abs(cos(a*3.+1.1)),90.));
 vec3 c=vec3(glare);
 for(int i=0;i<3;i++){
 float k=i==0?.62:i==1?1.28:1.55, size=i==0?.045:i==1?.028:.1;
 float d=length((vUv-mix(sun.xy,vec2(.5),k*1.35))*vec2(wide,1.))/size;
 c+=(i==0?vec3(.5,.9,.7):i==1?vec3(1.,.7,.4):vec3(.45,.6,1.))*(1.-smoothstep(.8,1.,d))*(.3+.7*d*d)*.012;
 }
 return c*sunlight*vSun;
 }
 // The shoulder of Khronos' neutral curve: only highlights roll off.
 vec3 tone(vec3 c){
 float peak=max(c.r,max(c.g,c.b));
 if(peak<.76) return c;
 float rolled=1.-.0576/(peak-.52);
 return mix(c*rolled/peak,vec3(rolled),1.-1./(.15*(peak-rolled)+1.));
 }
 void main(){
 vec4 here=texture2D(view,vUv);
 vec3 c=here.rgb;
 float dither=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
 if(shutter>0.&&here.a>.02){
 vec4 q=was*vec4(vUv*2.-1.,texture2D(depth,vUv).r*2.-1.,1.);
 vec2 drift=(vUv-(q.xy/q.w*.5+.5))*shutter;
 drift*=min(1.,.035/max(length(drift),1e-5))*here.a;
 if(length(drift/texel)>1.){
 float all=1.;
 for(int i=0;i<8;i++){
 vec4 s=texture2D(view,vUv+drift*((float(i)+dither)/8.-.5));
 c+=s.rgb*s.a; all+=s.a;
 }
 c/=all;
 }
 }
 c+=texture2D(glow,vUv).rgb*strength;
 if(vSun>0.) c+=flare();
 vec2 off=vUv-.5;
 c*=exposure*(1.-.42*dot(off,off));
 c=sRGBTransferOETF(vec4(max(tone(c),0.),1.)).rgb;
 // A touch more contrast, and noise too fine to see that hides sky banding.
 c=mix(c,c*c*(3.-2.*c),.24);
 c=mix(vec3(dot(c,vec3(.3,.55,.15))),c,.86);
 gl_FragColor=vec4(c+(dither-.5)/255.,1.);
 }`,
    {
      view: { value: view.texture },
      depth: { value: view.depthTexture },
      glow: { value: glow[0].texture },
      was: { value: new T.Matrix4() },
      shutter: { value: 0 },
      strength: { value: light.bloom[0] },
      exposure: { value: light.exposure },
      texel: { value: new T.Vector2() },
      sun: { value: new T.Vector3() },
      sunlight: { value: light.sunColor },
    },
    // How much of the sun is in the clear, worked out once per corner of the
    // screen: anything drawn over it, down to a branch, dims the flare.
    `varying vec2 vUv; varying float vSun; uniform sampler2D depth; uniform vec3 sun; uniform vec2 texel;
 void main(){
 vUv=uv; vSun=0.;
 if(sun.z>0.) for(int i=0;i<16;i++){
 float r=.011*sqrt((float(i)+.5)/16.), a=float(i)*2.4;
 vec2 at=sun.xy+vec2(cos(a)*texel.x/texel.y,sin(a))*r;
 vSun+=step(.999995,textureLod(depth,clamp(at,.002,.998),0.).r)/16.;
 }
 vSun*=sun.z;
 gl_Position=vec4(position.xy,0.,1.);
 }`,
  );
  const quad = new FullScreenQuad();
  function run(material: T.ShaderMaterial, to: T.WebGLRenderTarget | null) {
    quad.material = material;
    renderer.setRenderTarget(to);
    quad.render(renderer);
  }
  const before = new T.Matrix4();
  const sunAt = new T.Vector3();
  const eye = new T.Vector3(),
    lastEye = new T.Vector3();
  let moved = false;
  return {
    resize(width: number, height: number) {
      view.setSize(width, height);
      glow.forEach((g, i) =>
        g.setSize(
          Math.max(1, width >> (i + 2)),
          Math.max(1, height >> (i + 2)),
        ),
      );
      bright.uniforms.texel.value.set(1 / width, 1 / height);
      film.uniforms.texel.value.set(1 / width, 1 / height);
      moved = false;
    },
    /** `moving` is on while the lap plays: a still frame is always sharp. */
    render(scene: T.Scene, camera: T.PerspectiveCamera, moving: boolean) {
      renderer.setRenderTarget(view);
      renderer.render(scene, camera);

      renderer.autoClear = false;
      run(bright, glow[0]);
      const { from, texel, gain } = soften.uniforms;
      const spread = (source: T.WebGLRenderTarget, g: number) => {
        from.value = source.texture;
        texel.value.set(1 / source.width, 1 / source.height);
        gain.value = g;
      };
      soften.blending = T.NoBlending;
      for (let i = 1; i < glow.length; i++) {
        spread(glow[i - 1], 1);
        run(soften, glow[i]);
      }
      soften.blending = T.AdditiveBlending;
      for (let i = glow.length - 1; i > 0; i--) {
        spread(glow[i], 0.85);
        run(soften, glow[i - 1]);
      }

      const { was, shutter } = film.uniforms;
      eye.setFromMatrixPosition(camera.matrixWorld);
      const drove = eye.distanceTo(lastEye) < CUT_M;
      lastEye.copy(eye);
      shutter.value = moving && moved && drove ? SHUTTER : 0;
      was.value
        .copy(before)
        .multiply(camera.matrixWorld)
        .multiply(camera.projectionMatrixInverse);
      before.multiplyMatrices(
        camera.projectionMatrix,
        camera.matrixWorldInverse,
      );
      moved = moving;
      // Where the sun is in the picture, fading as it leaves the edge.
      sunAt.copy(eye).addScaledVector(light.sun, 4000).project(camera);
      const out = Math.max(Math.abs(sunAt.x), Math.abs(sunAt.y));
      film.uniforms.sun.value.set(
        sunAt.x / 2 + 0.5,
        sunAt.y / 2 + 0.5,
        sunAt.z < 1
          ? light.disc * (1 - T.MathUtils.smoothstep(out, 0.95, 1.4))
          : 0,
      );
      run(film, null);
      renderer.autoClear = true;
    },
    dispose() {
      view.depthTexture!.dispose();
      for (const target of [view, ...glow]) target.dispose();
      for (const material of [bright, soften, film]) material.dispose();
      quad.dispose();
    },
  };
}
