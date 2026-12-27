import * as T from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import type { Lighting } from "./lighting";
import { SKY } from "./sky";

const VERTEX =
  "varying vec2 vUv; void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}";
/** Blurs at half the time between frames, as a 180° film shutter does. */
const SHUTTER = 0.5;
/** Further than this between frames, in metres, is a jump and not driving. */
const CUT_M = 12;

/** Shade reaches this far around a point, as a share of its distance, m. */
const CREVICE = { share: 0.12, min: 0.9, max: 5 };
/** Metres from a pixel of the depth map, in the camera's own frame. */
const PLACE = `uniform sampler2D depth; uniform vec4 lensing;
 float awayAt(vec2 uv){return lensing.w/(textureLod(depth,uv,0.).r*2.-1.+lensing.z);}
 // From the middle of the pixel the depth was read at: half a pixel is a long
 // way along a road seen from this low.
 vec3 placeAt(vec2 uv){vec2 size=vec2(textureSize(depth,0)); uv=(floor(uv*size)+.5)/size; float z=awayAt(uv); return vec3((uv*2.-1.)*lensing.xy*-z,z);}`;

/**
 * What the alpha of a drawn pixel says: 0 for what travels with the camera, 1
 * for the world, and from there down to a half for how well it mirrors.
 */
const ALPHA = `
 float outside(float a){return smoothstep(0.,.45,a);}
 float mirrors(float a){return a>.48&&a<.99?(1.-a)*2.:0.;}`;
/** A shader line that marks a wet surface for the lens, `amount` from 0 to 1. */
export const mirroring = (amount: string) =>
  `gl_FragColor.a=1.-.5*clamp(${amount},0.,1.);`;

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
export function addLens(
  renderer: T.WebGLRenderer,
  light: Lighting,
  sky: T.Texture,
) {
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
  // Half size is plenty for something this soft: how open each point is to
  // the sky, and how far off it lies.
  const nooks = [0, 1].map(
    () =>
      new T.WebGLRenderTarget(1, 1, {
        type: T.HalfFloatType,
        format: T.RGFormat,
        minFilter: T.NearestFilter,
        magFilter: T.NearestFilter,
        depthBuffer: false,
      }),
  );
  // A wet road's reflections, half size: rain on the road blurs them anyway.
  const puddles = [0, 1].map(
    () =>
      new T.WebGLRenderTarget(1, 1, {
        type: T.HalfFloatType,
        depthBuffer: false,
      }),
  );
  const rays = new T.WebGLRenderTarget(1, 1, { depthBuffer: false });
  const wet = light.wet > 0,
    sunny = light.disc > 0.05;
  let rich = false;
  const lensing = { value: new T.Vector4() };
  const occlude = pass(
    `varying vec2 vUv; uniform vec2 texel; uniform sampler2D view; ${PLACE} ${ALPHA}
 void main(){
 // The middle of one full-size pixel: this one's own middle falls between four.
 vec2 mid=(floor(gl_FragCoord.xy)*2.+.5)*texel;
 vec3 p=placeAt(mid); float away=-p.z;
 // The car has shade of its own, and haze takes over far away.
 if(away<3.5||away>220.){gl_FragColor=vec4(1.,min(away,1e4),0.,1.);return;}
 vec3 l=p-placeAt(mid-vec2(texel.x,0.)), r=placeAt(mid+vec2(texel.x,0.))-p;
 vec3 b=p-placeAt(mid-vec2(0.,texel.y)), t=placeAt(mid+vec2(0.,texel.y))-p;
 vec3 n=normalize(cross(abs(l.z)<abs(r.z)?l:r,abs(b.z)<abs(t.z)?b:t));
 float reach=clamp(away*${[CREVICE.share, CREVICE.min, CREVICE.max].map((v) => v.toFixed(2))}), r2=reach*reach;
 vec2 span=reach/away/lensing.xy*.5;
 float turn=6.2832*fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
 float shut=0.;
 for(int i=0;i<14;i++){
 float k=(float(i)+.5)/14., a=float(i)*2.4+turn;
 vec2 at=mid+vec2(cos(a),sin(a))*span*k;
 vec3 v=placeAt(at)-p;
 // Cars bring the shade under them along: counted here too, it rings them.
 float vv=dot(v,v), f=max(0.,1.-vv/r2)*outside(textureLod(view,at,0.).a);
 shut+=f*f*max(0.,(dot(v,n)-.004*away-.01)/sqrt(vv+.0004));
 }
 // Never black: light still finds its way between leaves.
 gl_FragColor=vec4(mix(max(.45,1.-shut/14.*7.),1.,smoothstep(120.,220.,away)),away,0.,1.);
 }`,
    {
      view: { value: view.texture },
      depth: { value: view.depthTexture },
      texel: { value: new T.Vector2() },
      lensing,
    },
  );
  // Evens out the grain, without crossing from one thing to another.
  const settle = pass(
    `varying vec2 vUv; uniform sampler2D from; uniform vec2 texel;
 void main(){
 vec2 here=texture2D(from,vUv).rg; float sum=0., all=0.;
 for(int y=-2;y<=1;y++) for(int x=-2;x<=1;x++){
 vec2 s=texture2D(from,vUv+(vec2(x,y)+.5)*texel).rg;
 float w=max(.001,1.-abs(s.g-here.g)/(here.g*.03+.05));
 sum+=s.r*w; all+=w;
 }
 gl_FragColor=vec4(sum/all,here.g,0.,1.);
 }`,
    {
      from: { value: nooks[0].texture },
      texel: { value: new T.Vector2() },
    },
  );
  const mirror = pass(
    `varying vec2 vUv; uniform sampler2D view; uniform vec2 texel; uniform mat4 out_; ${PLACE} ${ALPHA} ${SKY}
 float hash(vec2 p){return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))));}
 void main(){
 vec2 mid=(floor(gl_FragCoord.xy)*2.+.5)*texel;
 float much=mirrors(texture2D(view,mid).a);
 vec3 p=placeAt(mid); float away=-p.z;
 gl_FragColor=vec4(0.);
 if(much<=0.||away<1.6||away>600.) return;
 vec2 o=texel*3.;
 vec3 l=p-placeAt(mid-vec2(o.x,0.)), r=placeAt(mid+vec2(o.x,0.))-p;
 vec3 b=p-placeAt(mid-vec2(0.,o.y)), t=placeAt(mid+vec2(0.,o.y))-p;
 vec3 n=normalize(cross(abs(l.z)<abs(r.z)?l:r,abs(b.z)<abs(t.z)?b:t));
 // Only ground mirrors: the soft edge of a leaf or a fence reads as half wet.
 if((mat3(out_)*n).y<.8) return;
 // Standing water lies flat; a film of it follows the stones underneath.
 float spin=hash(gl_FragCoord.xy)*6.2832, far=hash(gl_FragCoord.yx+17.);
 n=normalize(n+vec3(cos(spin),0.,sin(spin))*far*mix(.055,.008,smoothstep(.6,.95,much)));
 vec3 look=normalize(p), way=reflect(look,n);
 float fresnel=.02+.98*pow(clamp(1.-dot(-look,n),0.,1.),5.);
 float k=.2+away*.015, last=0.; vec2 at=vec2(-1.); vec3 seen=skyAt(normalize(mat3(out_)*way)).rgb;
 for(int i=0;i<30;i++){
 vec3 q=p+way*k;
 if(q.z>-.3||k>900.) break;
 vec2 uv=q.xy/-q.z/lensing.xy*.5+.5;
 if(any(lessThan(uv,vec2(0.)))||any(greaterThan(uv,vec2(1.)))) break;
 float behind=awayAt(uv)-q.z;
 if(behind>0.&&behind<max(.5,(k-last)*1.5)){
 float low=last,high=k;
 for(int j=0;j<5;j++){
 float m=(low+high)*.5; vec3 s=p+way*m; vec2 u=s.xy/-s.z/lensing.xy*.5+.5;
 if(awayAt(u)-s.z>0.){high=m;uv=u;}else low=m;
 }
 vec4 hit=textureLod(view,uv,0.);
 if(outside(hit.a)>.9){
 // Fades towards the edge of the picture, past which nothing is known.
 vec2 e=smoothstep(vec2(0.),vec2(.06),uv)*smoothstep(vec2(0.),vec2(.06),1.-uv);
 seen=mix(seen,min(hit.rgb,vec3(6.)),e.x*e.y);
 break;
 }
 }
 last=k; k=k*1.2+.12;
 }
 float strong=fresnel*mix(.62,1.,much)*smoothstep(0.,.3,much)*(1.-smoothstep(400.,600.,away));
 gl_FragColor=vec4(seen*strong,strong);
 }`,
    {
      view: { value: view.texture },
      depth: { value: view.depthTexture },
      texel: { value: new T.Vector2() },
      out_: { value: new T.Matrix4() },
      skyMap: { value: sky },
      lensing,
    },
  );
  // Ripples draw reflections out up and down the road.
  const ripple = pass(
    `varying vec2 vUv; uniform sampler2D from; uniform vec2 texel;
 void main(){
 vec4 here=texture2D(from,vUv); if(here.a<=0.){gl_FragColor=here;return;}
 vec4 sum=here; float all=1.;
 for(int i=0;i<16;i++){
 float a=float(i)*2.4, r=sqrt((float(i)+.5)/16.);
 vec4 s=textureLod(from,vUv+vec2(cos(a)*1.6,sin(a)*7.)*r*texel,0.);
 float w=step(.0001,s.a)*(1.-.5*r); sum+=s*w; all+=w;
 }
 gl_FragColor=sum/all;
 }`,
    {
      from: { value: puddles[0].texture },
      texel: { value: new T.Vector2() },
    },
  );
  // Where the sun gets past whatever stands in front of it, spread outwards.
  const beams = pass(
    `varying vec2 vUv; uniform sampler2D depth; uniform vec3 sun; uniform float wide;
 void main(){
 vec2 to=sun.xy-vUv; float sum=0.;
 float start=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
 for(int i=0;i<28;i++){
 vec2 at=vUv+to*(float(i)+start)/28.;
 sum+=step(.99999,textureLod(depth,clamp(at,0.,1.),0.).r);
 }
 gl_FragColor=vec4(vec3(sum/28.*exp(-length(to*vec2(wide,1.))*2.6)*sun.z),1.);
 }`,
    {
      depth: { value: view.depthTexture },
      sun: { value: new T.Vector3() },
      wide: { value: 16 / 9 },
    },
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
    `varying vec2 vUv; varying float vSun; uniform sampler2D view,glow,nooks,puddles,rays; uniform float crevices,wet,beaming; ${PLACE} ${ALPHA} uniform mat4 was;
 uniform float shutter,taps,strength,exposure; uniform vec2 texel; uniform vec3 sun,sunlight;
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
 vec3 c=here.rgb; float world=outside(here.a);
 float dither=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
 if(shutter>0.&&world>.02){
 vec4 q=was*vec4(vUv*2.-1.,texture2D(depth,vUv).r*2.-1.,1.);
 vec2 drift=(vUv-(q.xy/q.w*.5+.5))*shutter;
 drift*=min(1.,.035/max(length(drift),1e-5))*world;
 if(length(drift/texel)>1.){
 float all=1.;
 for(int i=0;i<14;i++){
 if(float(i)>=taps) break;
 vec4 s=textureLod(view,vUv+drift*((float(i)+dither)/taps-.5),0.);
 float w=outside(s.a); c+=s.rgb*w; all+=w;
 }
 c/=all;
 }
 }
 if(crevices>0.&&world>.02){
 // Nearest in depth of the four around, so edges stay clean.
 float away=-awayAt(vUv), open=0., all=0.;
 vec2 size=vec2(textureSize(nooks,0)), base=(floor(vUv*size-.5)+.5)/size;
 for(int i=0;i<4;i++){
 vec2 s=texture2D(nooks,base+vec2(i&1,i>>1)/size).rg;
 float w=1./(.01+abs(s.g-away)/away); open+=s.r*w; all+=w;
 }
 // Only the sky's light is blocked in a corner: sunlight still gets in.
 float sunny=smoothstep(.12,.55,dot(c,vec3(.3,.55,.15)));
 c*=mix(vec3(1.),mix(vec3(open/all),vec3(1.),vec3(.1,.06,0.)),crevices*(1.-.5*sunny)*world);
 }
 if(wet>0.){vec4 water=texture2D(puddles,vUv)*smoothstep(0.,.2,mirrors(here.a)); c=c*(1.-water.a)+water.rgb;}
 c+=texture2D(glow,vUv).rgb*strength;
 if(beaming>0.) c+=sunlight*texture2D(rays,vUv).r*beaming*(.35+.65*world);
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
      nooks: { value: nooks[1].texture },
      crevices: { value: 0 },
      puddles: { value: puddles[1].texture },
      rays: { value: rays.texture },
      wet: { value: 0 },
      beaming: { value: 0 },
      lensing,
      was: { value: new T.Matrix4() },
      shutter: { value: 0 },
      taps: { value: 8 },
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
    /** Shade in corners and under things, mirrors in the wet and beams of low
     * sun, where the machine has time for them. */
    set rich(on: boolean) {
      rich = on;
      film.uniforms.crevices.value = on ? 1 : 0;
      film.uniforms.wet.value = on && wet ? 1 : 0;
      film.uniforms.taps.value = on ? 14 : 8;
    },
    resize(width: number, height: number) {
      view.setSize(width, height);
      glow.forEach((g, i) =>
        g.setSize(
          Math.max(1, width >> (i + 2)),
          Math.max(1, height >> (i + 2)),
        ),
      );
      for (const nook of nooks)
        nook.setSize(Math.ceil(width / 2), Math.ceil(height / 2));
      for (const puddle of puddles)
        puddle.setSize(Math.ceil(width / 2), Math.ceil(height / 2));
      rays.setSize(Math.ceil(width / 4), Math.ceil(height / 4));
      mirror.uniforms.texel.value.set(1 / width, 1 / height);
      ripple.uniforms.texel.value.set(
        1 / puddles[0].width,
        1 / puddles[0].height,
      );
      beams.uniforms.wide.value = width / height;
      settle.uniforms.texel.value.set(1 / nooks[0].width, 1 / nooks[0].height);
      occlude.uniforms.texel.value.set(1 / width, 1 / height);
      bright.uniforms.texel.value.set(1 / width, 1 / height);
      film.uniforms.texel.value.set(1 / width, 1 / height);
      moved = false;
    },
    /** `moving` is on while the lap plays: a still frame is always sharp. */
    render(scene: T.Scene, camera: T.PerspectiveCamera, moving: boolean) {
      renderer.setRenderTarget(view);
      renderer.render(scene, camera);

      renderer.autoClear = false;
      const p = camera.projectionMatrix.elements;
      lensing.value.set(1 / p[0], 1 / p[5], p[10], -p[14]);
      if (rich) {
        run(occlude, nooks[0]);
        run(settle, nooks[1]);
      }
      if (rich && wet) {
        mirror.uniforms.out_.value.copy(camera.matrixWorld);
        run(mirror, puddles[0]);
        run(ripple, puddles[1]);
      }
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
      const facing = film.uniforms.sun.value.z;
      const beaming = rich && sunny && facing > 0.01;
      film.uniforms.beaming.value = beaming ? 0.5 * light.veil : 0;
      if (beaming) {
        beams.uniforms.sun.value.copy(film.uniforms.sun.value);
        run(beams, rays);
      }
      run(film, null);
      renderer.autoClear = true;
    },
    dispose() {
      view.depthTexture!.dispose();
      for (const target of [view, rays, ...glow, ...nooks, ...puddles])
        target.dispose();
      for (const material of [
        occlude,
        settle,
        mirror,
        ripple,
        beams,
        bright,
        soften,
        film,
      ])
        material.dispose();
      quad.dispose();
    },
  };
}
