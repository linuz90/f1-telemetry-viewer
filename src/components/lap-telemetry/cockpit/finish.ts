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

/** What the car's paint reflects: the session's sky over a lit trackside. */
export function surroundings(
  renderer: T.WebGLRenderer,
  light: Lighting,
  open: boolean,
  sky: T.Texture,
) {
  const lit = light.sunColor
    .clone()
    .multiplyScalar((light.sunIntensity * light.key.y) / Math.PI)
    .add(light.hemi[0].clone().multiplyScalar(light.hemi[2] / Math.PI));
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
        road: { value: new T.Color("#72716e").multiply(lit) },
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
 varying vec2 vSeam; varying vec3 vCloth;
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
 vSeam=uv; vCloth=position*1000.;
 #endif`,
        );
      shader.fragmentShader =
        finish +
        `varying float vOpen,vOutside; varying vec3 vWorld,vCar;
 #ifdef FINISH
 varying vec2 vFinish;
 #endif
 #ifdef CLOTH
 varying vec2 vSeam; varying vec3 vCloth; uniform vec3 trim;
 ${NOISE}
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
 // A pale back, dark suede where the hand grips, and a seam between them.
 float cut=max(fwidth(vSeam.x),.2), hem=max(fwidth(vSeam.y),.2);
 float back=smoothstep(-cut,cut,vSeam.x)*(1.-smoothstep(-hem,hem,vSeam.y-82.));
 float seam=1.-smoothstep(.7,.7+cut,abs(vSeam.x)), band=1.-smoothstep(1.4,1.4+hem,abs(vSeam.y-111.));
 vec3 dye=mix(vec3(.017,.018,.021),vec3(.3,.3,.32),back);
 if(vSeam.y<-500.) dye=vec3(.042,.045,.055);
 dye=mix(dye,vec3(.006),seam*step(vSeam.y,82.)*.85);
 dye=mix(dye,trim,band);
 float knit=noise2d(vCloth.xy*.9+vCloth.z*.7)*.5+noise2d(vCloth.zy*.33)*.5;
 diffuseColor.rgb*=dye*(.84+.32*knit);
 #endif`,
          )
          .replace(
            "#include <normal_fragment_maps>",
            `#include <normal_fragment_maps>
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
 outgoingLight+=1.6*pow(1.-saturate(dot(normal,normalize(vViewPosition))),3.)*diffuseColor.rgb;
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
