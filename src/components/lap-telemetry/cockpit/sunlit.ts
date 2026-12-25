import * as T from "three";
import { GROUND } from "./ground";
import type { Lighting } from "./lighting";

/**
 * What grass, gravel and asphalt do with sunlight, which none of them does as
 * a flat surface would. Each function gives the share of the sun's light sent
 * to the eye, for `given`; set `sunlit` too, or the face stays plainly lit.
 * `eye` points to the camera and `lean` is the way the tile's surface tilts.
 * Under cloud or floodlights they settle to flat. Goes after `NOISE` and `GROUND_AT`; put the
 * shader through `sunlit()`.
 */
export const SUNLIT = `
 uniform vec3 sunAt; uniform float sunHard;
 bool sunlit=false; vec3 given=vec3(0.);
 const float PER=.3183;
 vec3 flatly(vec3 ink,vec3 n){return ink*PER*max(0.,dot(n,sunAt));}
 // Glancing light is thrown off, not soaked up. Rounding can leave the base a
 // hair under 0, and a NaN here spreads through the glow.
 float glancing(vec3 eye,vec3 h){return .04+.96*pow(clamp(1.-dot(eye,h),0.,1.),5.);}
 // A rough shiny face: how much of the sun it throws at the eye.
 float shine(vec3 n,vec3 eye,float rough){
 vec3 h=normalize(eye+sunAt);
 float nl=max(0.,dot(n,sunAt)), nv=max(.02,abs(dot(n,eye))), nh=max(0.,dot(n,h)), a=rough*rough, a2=a*a;
 float d=nh*nh*(a2-1.)+1.;
 float mask=.5/max(1e-3,nl*sqrt(nv*nv*(1.-a2)+a2)+nv*sqrt(nl*nl*(1.-a2)+a2));
 return min(8.,nl*a2/(3.1416*d*d)*mask*glancing(eye,h));
 }
 /** Blades stand up, so the sun strikes their sides however low it is, and
 * comes through them: grass glows towards the sun and pales away from it. */
 vec3 grassGives(vec3 ink,vec3 n,vec2 at,vec2 dx,vec2 dy,vec2 lean,vec3 eye,float faces){
 const float one=1./${GROUND.grass.metres.toFixed(1)};
 float low=length(sunAt.xz), skim=1.-abs(eye.y);
 // The taller neighbour on the sun's side keeps it off this blade.
 vec2 sunward=sunAt.xz/max(low,.01)*mix(.006,.026,low*low);
 // Too fine to see beyond a few metres, where it settles to even light.
 float tall=1., next=1.;
 if(dot(dx,dx)+dot(dy,dy)<.02){tall=groundAt(at*one,dx*one,dy*one,${GROUND.grass.layer}.).x; next=groundAt((at+sunward)*one,dx*one,dy*one,${GROUND.grass.layer}.).x;}
 float open=clamp(1.-(next-tall)*.42*low,.45,1.35);
 // Wind and mowers comb it one way or another, a few metres at a time.
 vec2 nap=vec2(noise2d(at*.23+3.),noise2d(at*.23+41.))+.6*vec2(noise2d(at*.9+7.),noise2d(at*.9+29.))-.8;
 float shown=clamp(faces+dot(nap,eye.xz)*.35,0.,1.);
 float caught=mix(max(0.,dot(n,sunAt)),.64*low+.36*sunAt.y,.15*skim);
 vec3 through=ink*vec3(1.,1.12,.52);
 vec3 c=caught*PER*open*mix(ink*mix(1.02,1.12,shown),through*1.32,(1.-smoothstep(.0,.62,shown)));
 // Bent blades are waxy, and flash where they lie across the light.
 vec3 along=normalize(vec3(lean.x*1.7+nap.x*.5,.42,lean.y*1.7+nap.y*.5)), h=normalize(eye+sunAt);
 float lies=dot(along,h), across=max(0.,1.-lies*lies);
 c+=pow(across,22.)*glancing(eye,h)*.07*open*(.4+.6*tall);
 return mix(flatly(ink,n),c,sunHard);
 }
 /** The share of blades seen from the side the sun is on. */
 float sunSide(vec3 eye){return .5+.5*dot(eye.xz,sunAt.xz);}
 /** Loose stones: bright with the sun behind you, where each hides its own
 * shadow, and dark between glinting tops when you look towards it. */
 vec3 gravelGives(vec3 ink,vec3 up,vec2 lean,float behind,vec3 eye,float close){
 vec3 n=normalize(up+vec3(lean.x,0.,lean.y)*1.3*close);
 float nl=max(0.,dot(n,sunAt)), low=length(sunAt.xz);
 float opposite=dot(eye,sunAt);
 float c=mix(nl,nl*behind,close*low)*(1.+.42*opposite*low);
 vec3 dry=ink*PER*c+shine(n,eye,.55)*.3;
 return mix(flatly(ink,up),dry,sunHard);
 }
 /** Asphalt: polished stones that glint one by one up close, and further off
 * a road that catches a low sun, most where rubber has worn it smooth. */
 vec3 roadGives(vec3 ink,vec3 up,vec2 lean,float spark,float polish,vec3 eye,float close){
 vec3 n=normalize(up+vec3(lean.x,0.,lean.y)*1.2*close);
 float low=length(sunAt.xz);
 float c=max(0.,dot(n,sunAt))*(1.+.22*dot(eye,sunAt)*low);
 // Dry stone scatters the glare wide; a wet road is what mirrors the sun.
 float far=shine(up,eye,mix(.97,.74,polish)), glint=shine(n,eye,.5);
 vec3 road=ink*PER*c+(far*(.1+.16*pow(max(0.,1.-abs(eye.y)),12.))*(.35+1.3*polish)+glint*.05*close)*mix(1.,spark*spark,.75);
 return mix(flatly(ink,up),road,sunHard);
 }
`;

/** Lights a Lambert material by `given` wherever its shader sets `sunlit`. */
export function sunlit(
  shader: T.WebGLProgramParametersWithUniforms,
  light: Lighting,
) {
  Object.assign(shader.uniforms, {
    sunAt: { value: light.key },
    sunHard: { value: light.shadow },
  });
  shader.fragmentShader = shader.fragmentShader.replace(
    "#include <lights_lambert_pars_fragment>",
    `#include <lights_lambert_pars_fragment>
 void RE_Direct_Sunlit(const in IncidentLight sun,const in vec3 p,const in vec3 n,const in vec3 v,const in vec3 c,const in LambertMaterial m,inout ReflectedLight r){
 if(sunlit) r.directDiffuse+=sun.color*given; else RE_Direct_Lambert(sun,p,n,v,c,m,r);
 }
 #undef RE_Direct
 #define RE_Direct RE_Direct_Sunlit`,
  );
}
