import * as T from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import type { Lighting } from "./lighting";

/** Voxels along a side of the noise the clouds are carved from. */
const NOISE_VX = 64;
/** The sky is stored once, all the way round and finest at the horizon, where
 * the onboard looks. A phone gets half the detail. */
const HIGH_PX = 768;
const widePx = ({ capabilities }: T.WebGLRenderer) =>
  Math.min(
    capabilities.maxTextureSize,
    matchMedia("(pointer: coarse)").matches ? 2048 : 6144,
  );

const VERTEX =
  "varying vec2 vUv; void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}";

/**
 * Reads the baked sky in a direction: its light, and how much of a sun behind
 * the clouds gets through. Add `skyMap` to the uniforms.
 */
export const SKY = `
 uniform sampler2D skyMap;
 vec4 skyAt(vec3 n){return textureLod(skyMap,vec2(atan(n.z,n.x)*.15915494+.5,pow(max(0.,asin(clamp(n.y,-1.,1.))*.63661977),.55)),0.);}
 `;

/** Smooth and cellular noise that repeats, in a cube the clouds sample. */
function noiseCube(renderer: T.WebGLRenderer) {
  const target = new T.WebGL3DRenderTarget(NOISE_VX, NOISE_VX, NOISE_VX, {
    depthBuffer: false,
    minFilter: T.LinearFilter,
    magFilter: T.LinearFilter,
    wrapS: T.RepeatWrapping,
    wrapT: T.RepeatWrapping,
  });
  target.texture.wrapR = T.RepeatWrapping;
  const material = new T.ShaderMaterial({
    depthTest: false,
    uniforms: { slice: { value: 0 } },
    vertexShader: VERTEX,
    fragmentShader: `varying vec2 vUv; uniform float slice;
 vec3 hash(vec3 p){
 uvec3 q=uvec3(ivec3(p))*uvec3(1597334673u,3812015801u,2798796415u);
 uint n=(q.x^q.y^q.z);
 return vec3(uvec3(n*1597334673u,n*3812015801u,n*2798796415u))/4294967295.;
 }
 float cells(vec3 p,float f){
 p*=f; vec3 i=floor(p), r=fract(p); float d=9.;
 for(int x=-1;x<=1;x++) for(int y=-1;y<=1;y++) for(int z=-1;z<=1;z++){
 vec3 o=vec3(x,y,z); vec3 c=o+hash(mod(i+o,f))-r; d=min(d,dot(c,c));
 }
 return 1.-clamp(sqrt(d),0.,1.);
 }
 float smoothly(vec3 p,float f){
 p*=f; vec3 i=floor(p), r=fract(p), u=r*r*r*(r*(r*6.-15.)+10.); float sum=0.;
 for(int k=0;k<8;k++){
 vec3 o=vec3(k&1,(k>>1)&1,k>>2);
 vec3 w=mix(1.-u,u,o);
 sum+=dot(hash(mod(i+o,f))*2.-1.,r-o)*w.x*w.y*w.z;
 }
 return sum;
 }
 void main(){
 vec3 p=vec3(vUv,slice);
 float soft=.5+.62*(smoothly(p,4.)+.5*smoothly(p,8.)+.25*smoothly(p,16.));
 vec3 c=vec3(cells(p,4.),cells(p,8.),cells(p,16.));
 float billow=c.x*.625+c.y*.25+c.z*.125;
 // Smooth shapes with rounded edges: the outline of a cumulus.
 gl_FragColor=vec4(clamp((soft-(billow-1.))/(2.-billow),0.,1.),billow,c.y*.625+c.z*.375,soft);
 }`,
  });
  const quad = new FullScreenQuad(material);
  for (let z = 0; z < NOISE_VX; z++) {
    material.uniforms.slice.value = (z + 0.5) / NOISE_VX;
    renderer.setRenderTarget(target, z);
    quad.render(renderer);
  }
  material.dispose();
  quad.dispose();
  return target;
}

/**
 * The session's whole sky, worked out once at load: the measured colours from
 * overhead to horizon, the glow round the sun, and clouds marched through and
 * lit from the sun's side, so drawing them costs one texture read.
 */
export function bakeSky(renderer: T.WebGLRenderer, light: Lighting) {
  const previous = renderer.getRenderTarget();
  const noise = noiseCube(renderer);
  const target = new T.WebGLRenderTarget(widePx(renderer), HIGH_PX, {
    type: T.HalfFloatType,
    depthBuffer: false,
    wrapS: T.RepeatWrapping,
  });
  const material = new T.ShaderMaterial({
    depthTest: false,
    uniforms: {
      noise: { value: noise.texture },
      top: { value: light.sky.top },
      mid: { value: light.sky.mid },
      horizon: { value: light.sky.horizon },
      glow: { value: light.sky.glow },
      sun: { value: light.sun.clone().normalize() },
      sunlight: {
        value: light.sunColor.clone().multiplyScalar(light.sunIntensity / 6),
      },
      cloud: { value: light.cloud },
      wet: { value: light.wet },
      day: { value: 1 - light.lamps },
      disc: { value: light.disc },
    },
    vertexShader: VERTEX,
    fragmentShader: `precision highp sampler3D;
 varying vec2 vUv; uniform sampler3D noise;
 uniform vec3 top,mid,horizon,glow,sun,sunlight; uniform float cloud,wet,day,disc;
 // Read at a set size: how it changes from pixel to pixel is unknown past a branch.
 vec4 cloudAt(vec3 p){return textureLod(noise,p,0.);}
 const float EARTH=6371000.;
 float layerAt(float up,float height){float s=EARTH*up; return -s+sqrt(s*s+2.*EARTH*height+height*height);}
 float ground,ceiling_,amount;
 // How thick the cloud is at a point: a layout of the sky, shaped into
 // flat-based heaps and eaten away at the edges.
 float dense(vec3 p,bool fine){
 float h=(length(p+vec3(0.,EARTH,0.))-EARTH-ground)/(ceiling_-ground);
 if(h<0.||h>1.) return 0.;
 vec3 q=p+vec3(4100.,0.,-2600.);
 float map=cloudAt(vec3(q.xz/21000.,.21)).a*.62+cloudAt(vec3(q.zx/7400.,.67)).a*.38;
 // The sun stays out where the light says it is.
 vec3 way=normalize(p); float clear=smoothstep(.72,.97,dot(way,sun))*disc;
 float cover=clamp(amount+(map-.5)*1.7-clear*.6,0.,1.);
 float heap=smoothstep(0.,.09,h)*mix(1.-smoothstep(.2+.7*cover,1.,h),1.-smoothstep(.6,1.,h),cloud);
 float shape=cloudAt(q/vec3(5200.,3900.,5200.)).r*heap;
 float d=clamp((shape-(1.-cover))/max(cover,.05),0.,1.);
 if(d<=0.||!fine) return d;
 // Finer the closer it is, or a cloud overhead is a smooth blob.
 float near_=1.-smoothstep(4000.,14000.,length(p));
 float eaten=cloudAt(q/1500.+.3).g*.5+cloudAt(q/520.).b*.3+mix(.1,cloudAt(q/170.).b*.2,near_);
 return clamp((d-(1.-eaten)*mix(.42,.62,near_)*(1.-.5*d))/mix(.72,.4,near_),0.,1.);
 }
 void main(){
 float round_=(vUv.x-.5)*6.2831853, el=pow(vUv.y,1./.55)*1.5707963;
 vec3 n=vec3(cos(round_)*cos(el),sin(el),sin(round_)*cos(el));
 float h=n.y;
 vec3 sky=mix(horizon,mid,smoothstep(0.,.16,h));
 sky=mix(sky,top,smoothstep(.08,.62,h));
 float near=max(0.,dot(n,sun));
 float level=max(0.,dot(normalize(vec3(n.x,.0001,n.z)),normalize(vec3(sun.x,0.,sun.z))));
 sky+=glow*(.16*pow(near,5.)+.35*pow(near,60.)+.13*pow(level,4.)*(1.-smoothstep(0.,.4,h)));
 // High ice cloud, combed out by the wind.
 vec2 far=n.xz/(h+.16); mat2 wind=mat2(.83,.56,-.56,.83); vec2 w=wind*far;
 float warp=cloudAt(vec3(w*.11,.4)).a;
 float veils=cloudAt(vec3(w*vec2(.05,.17)+warp*.12,.13)).a*.6+cloudAt(vec3(w*vec2(.16,.7)+warp*.3,.55)).a*.28+cloudAt(vec3(w*vec2(.5,2.6),.8)).a*.12;
 float cirrus=smoothstep(.47,.78,veils)*smoothstep(.02,.16,h)*(1.-cloud);
 sky=mix(sky,sky*.5+horizon*.62+glow*.1*pow(near,3.),cirrus*(.2+.45*day));
 // A layer of cumulus, lower and unbroken as the weather closes in.
 ground=mix(1500.,750.,cloud); ceiling_=mix(2900.,2500.,cloud); amount=mix(.13,1.05,pow(cloud,.8));
 float from=layerAt(h,ground), to=min(layerAt(h,ceiling_),70000.);
 vec3 light=vec3(0.); float through=1., reached=0., weight=0.;
 if(from<60000.){
 const int STEPS=110; float long_=min(to-from,26000.), t=from, step_=long_/float(STEPS);
 vec3 lamp=normalize(mix(sun,vec3(0.,1.,0.),cloud*.8));
 // Towards the sun, light gets round the edge of a cloud.
 float c=dot(n,sun), phase=mix(.62+.38*c*c,1.9*pow(max(0.,c),14.)+1.,.5);
 for(int i=0;i<STEPS;i++){
 vec3 p=n*(t+step_*.5); float d=dense(p,true); t+=step_;
 if(d<=.002) continue;
 float up=clamp((length(p+vec3(0.,EARTH,0.))-EARTH-ground)/(ceiling_-ground),0.,1.);
 float deep=0.; for(int k=0;k<5;k++) deep+=dense(p+lamp*(60.+130.*float(k*k)*.55),false)*(90.+90.*float(k));
 float lit=exp(-deep*.0062)*.78+exp(-deep*.0014)*.3;
 float inside=1.-exp(-d*5.);
 vec3 above=mix(horizon*.62,mix(mid,top,.35)*.95+horizon*.3,up*.65+.2)*mix(1.,.86+.2*up,cloud);
 vec3 glare=sunlight*mix(vec3(1.),vec3(1.03,1.,.95),.5)*lit*phase*mix(1.32,.24,smoothstep(0.,.9,cloud))*mix(.65,1.,inside);
 float belly=mix(1.,.2+1.5*(cloudAt(p/vec3(9000.,20000.,9000.)).g*.6+cloudAt(p/vec3(2600.,9000.,2600.)).g*.4),cloud*cloud);
 vec3 c2=glare*day+above*mix(.72,1.08,cloud)*belly*(.55+.45*exp(-deep*.0011))+glow*lit*.32*(1.-day);
 float gone=1.-exp(-d*step_*mix(.0052,.012,1.-smoothstep(4000.,14000.,t)));
 light+=through*gone*c2; weight+=through*gone; reached+=through*gone*t; through*=1.-gone;
 if(through<.01) break;
 }
 if(weight>0.){
 // Far cloud sinks into the haze over the horizon.
 float away=reached/weight, haze=exp(-away/mix(34000.,17000.,cloud));
 light=mix(sky*weight,light,haze);
 }
 }
 vec3 c=sky*through+light;
 // Rain hangs under it in curtains.
 float curtain=wet*(1.-smoothstep(.0,.2,h))*(.35+.65*cloudAt(vec3(round_*.35,.2,h*.8)).a);
 c=mix(c,horizon*.8,curtain*.55);
 gl_FragColor=vec4(max(c,0.),through);
 }`,
  });
  const quad = new FullScreenQuad(material);
  renderer.setRenderTarget(target);
  quad.render(renderer);
  renderer.setRenderTarget(previous);
  material.dispose();
  quad.dispose();
  noise.dispose();
  return target;
}

/** The dome everything else stands in front of. */
export function skyDome(light: Lighting, map: T.Texture) {
  const dome = new T.Mesh(
    new T.SphereGeometry(5400, 32, 24),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      uniforms: {
        skyMap: { value: map },
        glow: { value: light.sky.glow },
        sun: { value: light.sun.clone().normalize() },
        disc: { value: light.disc },
      },
      vertexShader: `varying vec3 dir;
 void main(){dir=position;gl_Position=projectionMatrix*viewMatrix*vec4(position+cameraPosition,1.);
 // As far away as anything can be, whatever the hills measure.
 gl_Position.z=gl_Position.w*.9999999;}`,
      fragmentShader: `varying vec3 dir; uniform vec3 glow,sun; uniform float disc;
 ${SKY}
 void main(){
 vec3 n=normalize(dir); vec4 c=skyAt(n);
 // The sun itself, far brighter than the screen can show, for the lens.
 float near=max(0.,dot(n,sun));
 c.rgb+=glow*disc*c.a*(.5*pow(near,900.)+24.*smoothstep(.99992,.99997,near));
 gl_FragColor=vec4(c.rgb,1.);
 #include <colorspace_fragment>
 }`,
    }),
  );
  // After the ground and the hills, so only what shows of it is worked out.
  dome.renderOrder = 3;
  return dome;
}
