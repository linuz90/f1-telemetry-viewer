import * as T from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { Lighting } from "./lighting";
import type { LiveSurroundings } from "./probe";
import { CAR_SHADE, type CarShade } from "./shade";
import { SKY } from "./sky";
import { grainUniforms, NOISE } from "./world";

/** How rough a surface is, and how much carbon weave shows through it. */
export type Finish = [roughness: number, weave: number];

/**
 * Gives a geometry one colour and finish, or a finish for every vertex, so
 * the whole body can share one material and one draw call.
 */
export function painted(
  g: T.BufferGeometry,
  finish: Finish | Finish[],
  ink?: string,
) {
  const n = g.attributes.position.count;
  const each = Array.isArray(finish[0]) ? (finish as Finish[]) : null;
  g.setAttribute(
    "finish",
    new T.Float32BufferAttribute(
      Array.from({ length: n }, (_, i) =>
        each ? each[i] : (finish as Finish),
      ).flat(),
      2,
    ),
  );
  if (ink) {
    const c = new T.Color(ink).toArray();
    g.setAttribute(
      "color",
      new T.Float32BufferAttribute(
        Array.from({ length: n }, () => c).flat(),
        3,
      ),
    );
  }
  return g;
}

/** The body's one material; `painted()` geometry brings colour and finish. */
export function bodyMaterial() {
  const body = new T.MeshStandardMaterial({ vertexColors: true });
  body.userData.finish = true;
  return body;
}

/**
 * Merges the meshes that never move against each other into one per
 * material. `moves` marks a group that turns on its own.
 */
export function weld(group: T.Object3D) {
  const parts = new Map<T.Material, T.BufferGeometry[]>();
  const done: T.Mesh[] = [];
  group.updateMatrixWorld(true);
  const home = group.matrixWorld.clone().invert();
  const visit = (node: T.Object3D) => {
    for (const child of node.children) {
      if (child.userData.moves) {
        if (!(child instanceof T.Mesh)) weld(child);
        continue;
      }
      if (child instanceof T.Mesh && !Array.isArray(child.material)) {
        const m = home.clone().multiply(child.matrixWorld);
        const g = (child.geometry as T.BufferGeometry).clone().applyMatrix4(m);
        const { position, uv } = g.attributes;
        if (!uv)
          g.setAttribute(
            "uv",
            new T.Float32BufferAttribute(
              new Float32Array(position.count * 2),
              2,
            ),
          );
        if (!g.index)
          g.setIndex(Array.from({ length: position.count }, (_, i) => i));
        // A mirrored part would come out inside out.
        if (m.determinant() < 0) {
          const { array } = g.index!;
          for (let i = 0; i < array.length; i += 3)
            [array[i], array[i + 1]] = [array[i + 1], array[i]];
        }
        const list = parts.get(child.material) ?? [];
        parts.set(child.material, [...list, g]);
        done.push(child);
      }
      visit(child);
    }
  };
  visit(group);
  for (const mesh of done) {
    mesh.removeFromParent();
    // Children of a merged mesh were merged too.
    mesh.geometry.dispose();
  }
  for (const [material, list] of parts) {
    group.add(new T.Mesh(mergeGeometries(list), material));
    for (const g of list) g.dispose();
  }
}

/** What open ground gets from the sun and the sky, over π. */
const groundLight = (light: Lighting) =>
  light.sunColor
    .clone()
    .multiplyScalar((light.sunIntensity * light.key.y) / Math.PI)
    .add(light.hemi[0].clone().multiplyScalar(light.hemi[2] / Math.PI));

const ROAD = "#72716e";
/** The light `surroundings()` has coming off the road, for `REAL_GROUND`. */
export const roadGlow = (light: Lighting) =>
  new T.Color(ROAD).multiply(groundLight(light));

/**
 * `surroundings()` knows one sunlit road and an open sky. These trade them for
 * what is really round the car: `realGround` is the light off the ground
 * towards `way` as a share of that road's, and the sky's share in w. Goes
 * after `BOUNCE`; add `roadGlow` to the uniforms.
 */
export const REAL_GROUND = `
 uniform vec3 roadGlow;
 vec3 realGround(vec3 p,vec3 way,float rough){
 float down=max(.12,-way.y), high=max(.1,p.y-bounceScale.y-textureLod(bounceMap,bounceUv(p.xz),0.).a);
 vec2 at=p.xz+way.xz*min(9.,high/down);
 vec3 share=clamp(bouncedAt(at,1.+rough*5.)/roadGlow,vec3(.05),vec3(3.));
 return mix(share,vec3(.4),roofedOver(p,vec3(0.,1.,0.)));
 }
 vec3 surrounded(vec3 light,vec3 p,vec3 way,float rough){
 float sees=mix(.3,1.,surroundingsAt(p,vec3(0.)).a);
 return light*mix(vec3(sees),realGround(p,way,rough),smoothstep(.06+rough*.3,-.06-rough*.3,way.y));
 }
`;

/** What the car's paint reflects: the session's sky over a lit trackside. */
export function surroundings(
  renderer: T.WebGLRenderer,
  light: Lighting,
  open: boolean,
  sky: T.Texture,
) {
  const lit = groundLight(light);
  const dome = new T.Mesh(
    new T.SphereGeometry(50, 48, 32),
    new T.ShaderMaterial({
      side: T.BackSide,
      uniforms: {
        ...grainUniforms,
        skyMap: { value: sky },
        glow: { value: light.sky.glow },
        sun: { value: light.sun },
        lamps: { value: light.lamps },
        road: { value: new T.Color(ROAD).multiply(lit) },
        side: {
          value: new T.Color(open ? "#8d8674" : "#4a5c2c")
            .multiply(lit)
            .multiplyScalar(0.55),
        },
      },
      vertexShader:
        "varying vec3 dir; void main(){dir=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
      fragmentShader: `varying vec3 dir;
 uniform vec3 glow,sun,road,side; uniform float lamps;
 ${NOISE}
 ${SKY}
 void main(){
 vec3 n=normalize(dir);
 float around=atan(n.z,n.x);
 vec3 c=skyAt(n).rgb;
 float near=max(0.,dot(n,normalize(sun)));
 c+=glow*(.04*pow(near,5.)+.15*pow(near,60.));
 // A broken line of trees and stands, then the road.
 float skyline=.05+.09*noise2d(vec2(around*2.+20.,3.))+.05*noise2d(vec2(around*9.+70.,1.));
 c=mix(side*(.7+.6*noise2d(vec2(around*14.+90.,n.y*30.))),c,smoothstep(skyline-.02,skyline+.02,n.y));
 // The haze over a circuit takes most of the blue out of what paint shows.
 c=mix(vec3(dot(c,vec3(.3,.55,.15))),c,.55);
 c=mix(road,c,smoothstep(-.05,-.01,n.y));
 float row=smoothstep(.93,.98,sin(around*13.))*(1.-smoothstep(0.,.025,abs(n.y-.42)));
 c+=vec3(1.,.94,.82)*row*lamps*14.;
 gl_FragColor=vec4(c,1.);
 }`,
    }),
  );
  const scene = new T.Scene();
  scene.add(dome);
  const generator = new T.PMREMGenerator(renderer);
  const map = generator.fromScene(scene, 0, 0.1, 100);
  generator.dispose();
  dome.geometry.dispose();
  dome.material.dispose();
  return map;
}

/**
 * What gloves and overalls are sewn from. `rest` is where a point was before
 * the arm bent, in mm, and `lay` where it is on the glove (`layOn()`).
 */
const CLOTH = `
 float weave(vec3 p,float size){
 return noise2d(p.xy/size+p.z/size*.7)*.5+noise2d(p.zy/size+17.)*.5;
 }
 /** Sharp creases with round cloth between them. */
 float creased(vec3 p,float size){
 return abs(weave(p,size)-.5)*2.;
 }
 float band(float x,float from,float to,float soft){
 return smoothstep(from-soft,from+soft,x)*(1.-smoothstep(to-soft,to+soft,x));
 }
 vec3 sewn(inout float rough,inout float lift){
 vec3 p=vRest.xyz;
 float px=max(length(fwidth(p)),.05), fine=1.-smoothstep(.5,1.6,px);
 float knit=weave(p,.9)*.6+weave(p,2.3)*.4;
 vec3 dye;
 if(vPart<-.5){
 // Overalls: quilted Nomex, with a seam down the arm between two stripes.
 dye=vec3(.05,.053,.063)*(.8+.4*knit);
 float round_=atan(p.y,p.x)*46., line=abs(round_-20.);
 dye=mix(dye,trim*.8,band(line,3.,5.,max(px*.7,.2)));
 dye=mix(dye,vec3(.006),band(line,-1.,.5,max(px*.7,.2)));
 lift+=(1.-smoothstep(.3,1.4,line))*-.5+creased(vec3(p.xy*.55,p.z+p.x*.5),24.)*1.3+creased(p,8.)*.22+knit*.05*fine;
 rough=.9;
 return dye;
 }
 float back=vLay.x, along=vLay.y, s=vLay.w;
 float cut=max(fwidth(back)*.7,.15), hem=max(fwidth(s)*.7,.15), step_=max(fwidth(along)*.7,.15);
 float arm=smoothstep(-2.,2.,s-1.);
 float thumb=step(.5,vPart), upper=smoothstep(-cut,cut,back);
 // Palm and fingertips: suede under rows of silicone.
 vec3 suede=vec3(.02,.021,.024)*(.75+.5*knit);
 vec2 cell=vec2(vLay.z,along)/vec2(4.2,3.1); cell.x+=.5*step(1.,mod(cell.y,2.));
 vec2 in_=abs(fract(cell)-.5);
 float dots=(1.-smoothstep(.3,.42,max(in_.x,in_.y)))*(1.-upper)*(1.-arm)*fine*smoothstep(-30.,-20.,along);
 // Back of the hand: pale Nomex, a dark stretch panel over the knuckles.
 vec3 nomex=vec3(.46,.455,.45)*(.86+.28*knit);
 float ribs=band(along,-17.,5.,step_)*(1.-thumb)+band(along,-27.,-17.,step_)*thumb;
 vec3 stretch=vec3(.03,.031,.035);
 dye=mix(suede+dots*.012,mix(nomex,stretch,ribs),upper);
 rough=mix(mix(.95,.6,dots),.9,upper);
 // Piping along the side of the hand, a plain seam on into the fingers.
 float pipe=band(back,-1.1,1.1,cut);
 dye=mix(dye,along<2.&&thumb<.5?trim:vec3(.012),pipe);
 lift+=dots*.12+ribs*upper*.45*sin(along*2.6)*fine;
 lift+=.6*(1.-smoothstep(.2,1.3,abs(back)))-.5*band(abs(back),1.3,2.2,.4);
 // Two rows of thread beside the seam.
 float true_=fwidth(back)/px;
 float thread=band(abs(abs(back)-3.4),-1.,.32,max(px*.6,.15))*step(.4,fract(along*.42))*fine*band(true_,.4,1.6,.1);
 dye=mix(dye,vec3(.12),thread*.6); lift+=thread*.2;
 // The strap round the wrist, with its tab, then the gauntlet.
 float strap=band(s,3.,25.,hem), cuff=smoothstep(-hem,hem,s-25.);
 float tab=strap*smoothstep(-px,px,p.x-141.)*(1.-smoothstep(-px,px,p.x-176.));
 vec3 sleeve_=vec3(.028,.029,.034)*(.8+.4*knit);
 dye=mix(dye,vec3(.022),max(strap,0.)); dye=mix(dye,trim*.9,tab);
 dye=mix(dye,sleeve_,cuff);
 dye=mix(dye,nomex,cuff*band(s,34.,37.,hem));
 dye=mix(dye,trim,band(s,59.,63.,hem));
 dye=mix(dye,vec3(.01),band(s,66.,200.,hem));
 rough=mix(rough,.62,strap); rough=mix(rough,.9,cuff);
 lift+=strap*(.07*sin(s*4.2)*fine-.5*(1.-smoothstep(.0,.8,min(abs(s-3.),abs(s-25.)))));
 lift-=.4*(1.-smoothstep(.2,.9,abs(s-57.5)))*cuff;
 // Loose cloth creases, most where the hand bends.
 float loose=mix(.45,1.,smoothstep(-34.,-4.,s))*(1.-strap);
 lift+=loose*(creased(p,10.)*.85+creased(p+31.,4.4)*.3)+knit*.06*fine;
 return dye;
 }
 /** Tilts a surface by how far each pixel stands out from it, in metres. */
 vec3 raised(vec3 n,vec3 at,float h){
 vec3 x=dFdx(at), y=dFdy(at);
 vec3 r1=cross(y,n), r2=cross(n,x);
 float det=dot(x,r1);
 return normalize(abs(det)*n-sign(det)*(dFdx(h)*r1+dFdy(h)*r2));
 }`;

/** Alpha tells the lens which pixels travel with the camera. */
function stayPut(shader: { fragmentShader: string }) {
  shader.fragmentShader = shader.fragmentShader.replace(
    "#include <opaque_fragment>",
    "#include <opaque_fragment>\ngl_FragColor.a=0.;",
  );
}

/**
 * Lights the car: reflections and sky from `surroundings()`, the baked
 * corners, its own shadow, and the shade of whatever it drives past.
 */
export function fitOut(
  root: T.Group,
  env: T.Texture,
  shade: CarShade,
  sun: T.DirectionalLight,
  live: LiveSurroundings,
  wet: number,
) {
  // The circuit's shadow map, read once per vertex around the car, tells the
  // reflections when a stand or a wood hides the sky as well as the sun.
  const rain = { value: wet };
  const outside = {
    sunMap: { value: null as T.Texture | null },
    sunView: { value: sun.shadow.matrix },
  };
  const materials = new Set<T.MeshStandardMaterial>();
  root.traverse((mesh) => {
    if (
      mesh instanceof T.Mesh &&
      mesh.material instanceof T.MeshStandardMaterial
    )
      materials.add(mesh.material);
  });
  root.traverse((mesh) => {
    if (mesh instanceof T.Mesh && mesh.material instanceof T.MeshBasicMaterial)
      mesh.material.onBeforeCompile = stayPut;
  });
  for (const mat of materials) {
    mat.envMap = env;
    const finish = mat.userData.finish
      ? "#define FINISH\n"
      : mat.userData.cloth
        ? "#define CLOTH\n"
        : "";
    const trim = { value: mat.userData.cloth };
    // Materials alike but for this would otherwise share one program.
    mat.customProgramCacheKey = () => "car" + finish;
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, shade, outside, live, grainUniforms, {
        rain,
        // Nothing stays on a wheel that spins.
        still: { value: !mat.userData.spins },
        trim,
      });
      shader.vertexShader =
        finish +
        `attribute float open; varying float vOpen,vOutside; varying vec3 vWorld,vCar;
 #ifdef FINISH
 attribute vec2 finish; varying vec2 vFinish;
 #endif
 #ifdef CLOTH
 attribute vec4 rest,lay; attribute float part;
 varying vec4 vRest,vLay; varying float vPart;
 #endif
 uniform mat4 carSpace,sunView; uniform sampler2D sunMap;
 #include <packing>
 float sunAt(vec3 p){
 vec3 q=(sunView*vec4(p,1.)).xyz;
 return step(q.z-.004,unpackRGBAToDepth(texture2D(sunMap,q.xy)));
 }
` +
        shader.vertexShader.replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
 vWorld=(modelMatrix*vec4(position,1.)).xyz;
 vCar=(carSpace*vec4(vWorld,1.)).xyz;
 vOpen=open; vOutside=1.;
 #ifdef USE_SHADOWMAP
 mat3 car=transpose(mat3(carSpace));
 vec3 eye=-car*carSpace[3].xyz+vec3(0.,1.6,0.);
 vOutside=(sunAt(eye)+sunAt(eye+car[0]*1.4)+sunAt(eye-car[0]*1.4)+sunAt(eye-car[2]*3.)+sunAt(eye+car[2]*2.))*.2;
 #endif
 #ifdef FINISH
 vFinish=finish;
 #endif
 #ifdef CLOTH
 vRest=rest; vLay=lay; vPart=part;
 // An arm raised off its place in the bake comes out into the light.
 vOpen=max(open,.62*smoothstep(.6,.95,vCar.y))*(part<-.5?rest.w:1.);
 #endif`,
        );
      shader.fragmentShader =
        finish +
        `varying float vOpen,vOutside; varying vec3 vWorld,vCar;
 #ifdef FINISH
 varying vec2 vFinish;
 #endif
 #ifdef CLOTH
 varying vec4 vRest,vLay; varying float vPart; uniform vec3 trim;
 ${NOISE}
 ${CLOTH}
 #endif
 ${CAR_SHADE}
 uniform samplerCube liveMap; uniform float live,rain; uniform bool still;
 // Drops standing on the paint: how far each leans the surface, and whether
 // one is there.
 vec3 beads(vec2 at,float size,float share){
 vec2 cell=floor(at/size), f=fract(at/size)-.5;
 vec2 r=fract(sin(vec2(dot(cell,vec2(127.1,311.7)),dot(cell,vec2(269.5,183.3))))*43758.5453);
 vec2 o=f-(r-.5)*.5; float wide=.14+.2*r.x*r.y, d=length(o)/wide;
 return step(fract(r.x*17.+r.y*5.),share)*step(d,1.)*vec3(o/wide,1.);
 }
` +
        shader.fragmentShader
          .replace(
            "#include <roughnessmap_fragment>",
            `#include <roughnessmap_fragment>
 #ifdef FINISH
 roughnessFactor=vFinish.x;
 // Derivatives are only defined outside the branch.
 vec3 face=abs(cross(dFdx(vCar),dFdy(vCar)));
 vec3 grain=fwidth(vCar);
 if(vFinish.y>.02){
 // A 2×2 twill of 4 mm tows, on whichever plane the surface faces.
 bool top=face.y>face.x&&face.y>face.z, side=face.x>face.z;
 vec2 tow=(top?vCar.xz:side?vCar.zy:vCar.xy)/.0042;
 vec2 step_=(top?grain.xz:side?grain.zy:grain.xy)/.0042;
 vec2 cell=floor(tow);
 float over=step(2.,mod(cell.x+cell.y,4.));
 vec2 bow=abs(fract(tow)-.5);
 float clear=vFinish.y*(1.-smoothstep(.22,.7,length(step_)));
 diffuseColor.rgb*=1.+clear*(over*.5-.2-.3*(over>.5?bow.y:bow.x));
 roughnessFactor+=clear*(.5-over)*.03;
 }
 #endif
 #ifdef CLOTH
 float lift=0.;
 diffuseColor.rgb*=sewn(roughnessFactor,lift)*vRest.w;
 #endif`,
          )
          .replace(
            "#include <normal_fragment_maps>",
            `#include <normal_fragment_maps>
 #ifdef CLOTH
 normal=raised(normal,-vViewPosition,lift*.001);
 #endif
 vec3 reach_=fwidth(vCar);
 if(rain>0.&&vOpen>.2&&still){
 vec3 lies=abs((carSpace*vec4(inverseTransformDirection(normal,viewMatrix),0.)).xyz);
 bool flat_=lies.y>lies.x&&lies.y>lies.z;
 vec2 on=flat_?vCar.xz:lies.x>lies.z?vCar.zy:vCar.xy;
 float shows=1.-smoothstep(.0012,.004,max(reach_.x,max(reach_.y,reach_.z)));
 vec3 drop=beads(on,.0105,.62*rain); if(drop.z<.5) drop=beads(on+.37,.0062,.7*rain);
 drop*=shows*smoothstep(.15,.5,vOpen);
 vec3 tilt=flat_?vec3(drop.x,0.,drop.y):lies.x>lies.z?vec3(0.,drop.y,drop.x):vec3(drop.xy,0.);
 normal=normalize(normal+(viewMatrix*vec4(transpose(mat3(carSpace))*tilt,0.)).xyz*.85);
 roughnessFactor=mix(roughnessFactor*mix(1.,.62,rain),.06,drop.z);
 diffuseColor.rgb*=mix(1.,.8,rain);
 }`,
          )
          .replace(
            "#include <lights_fragment_begin>",
            `#include <lights_fragment_begin>
 float direct=carSun(vWorld);
 reflectedLight.directDiffuse*=direct; reflectedLight.directSpecular*=direct;
 // The sky already comes with the reflections.
 irradiance=vec3(0.);`,
          )
          .replace(
            "#include <opaque_fragment>",
            `#ifdef CLOTH
 // Fibres catch the light round the edge of a sleeve.
 outgoingLight+=vOpen*pow(1.-saturate(dot(normal,normalize(vViewPosition))),3.)*diffuseColor.rgb;
 #endif
 #include <opaque_fragment>`,
          )
          .replace(
            "#include <lights_fragment_maps>",
            `#include <lights_fragment_maps>
 iblIrradiance*=.62;
 // Smooth paint shows the circuit going by, blurred the more it is rough.
 if(live>0.){
 vec3 past=textureLod(liveMap,inverseTransformDirection(reflect(-geometryViewDir,geometryNormal),viewMatrix),roughnessFactor*7.).rgb;
 radiance=mix(radiance,min(past,vec3(8.)),1.-smoothstep(.4,.7,roughnessFactor));
 }`,
          )
          .replace(
            "#include <aomap_fragment>",
            `float sky=mix(.6,1.,vOutside);
 reflectedLight.indirectDiffuse*=vOpen*sky;
 reflectedLight.indirectSpecular*=smoothstep(.12,.8,vOpen)*sky;`,
          );
      stayPut(shader);
    };
  }
  return {
    /** The circuit's shadow map only exists once it has been drawn. */
    update() {
      outside.sunMap.value = sun.shadow.map?.texture ?? null;
    },
  };
}
