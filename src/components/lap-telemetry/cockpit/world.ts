import * as T from "three";
import type { Lighting } from "./lighting";
import { CAR_SHADE, type CarShade } from "./shade";

/** Repeatable random numbers from 0 to 1, so a circuit is the same each time. */
export function seeded(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

const GRAIN_PX = 256;
/** Random numbers in a tile, to look up rather than work out per pixel. */
const grain = (() => {
  const data = new Uint8Array(GRAIN_PX * GRAIN_PX);
  const random = seeded(7);
  for (let i = 0; i < data.length; i++) data[i] = random() * 256;
  const map = new T.DataTexture(data, GRAIN_PX, GRAIN_PX, T.RedFormat);
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.magFilter = T.LinearFilter;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = 8;
  map.needsUpdate = true;
  return map;
})();
export const grainUniforms = { grainMap: { value: grain } };
/** Frees the tile's copy on the graphics card. It loads again when needed. */
export const freeGrain = () => grain.dispose();

/**
 * Value noise shared by the road, the scenery and the clouds; add
 * `grainUniforms` to a shader that uses it. `soft2d` settles to its average
 * where it is finer than a pixel, but only works outside branches.
 */
export const NOISE = `
 uniform sampler2D grainMap;
 float hash2(vec2 p){return texelFetch(grainMap,ivec2(mod(p,${GRAIN_PX}.)),0).r;}
 vec2 grainAt(vec2 p){vec2 i=floor(p),f=fract(p); return (i+f*f*(3.-2.*f)+.5)/${GRAIN_PX}.;}
 float noise2d(vec2 p){return textureLod(grainMap,grainAt(p),0.).r;}
 float soft2d(vec2 p){return texture(grainMap,grainAt(p)).r;}
 `;

/** Grass seen from above, for the ground and the blades that stand on it. */
export const TURF = `
 uniform vec3 straw;
 vec3 turf(vec3 ink,vec2 ground,float away){
 float close=1.-smoothstep(25.,140.,away), fine=1.-smoothstep(6.,34.,away);
 float patches=noise2d(ground*.055)*.55+noise2d(ground*.31)*.45;
 // Tufts at three sizes, the finest only where a pixel can show them.
 float clumps=close>0.?noise2d(ground*1.15)*.6+noise2d(ground*3.1)*.4:.5;
 float tufts=fine>0.?noise2d(ground*9.7):.5;
 float blades=fine>0.?noise2d(ground*27.)*.6+hash2(floor(ground*55.))*.4:.5;
 vec3 c=mix(ink,straw,smoothstep(.4,.9,patches)*.5+smoothstep(.62,.9,mix(clumps,tufts,.5))*.35*close);
 // Lusher where it is not dry.
 c*=mix(vec3(.72,.86,.7),vec3(1.),smoothstep(.12,.5,patches));
 return c*(.82+.32*patches+(clumps-.5)*.62*close+((tufts-.5)*.5+(blades-.5)*.8)*fine);
 }
 `;
export const turfUniforms = (grass: T.ColorRepresentation = "#9b9250") => ({
  straw: { value: new T.Color("#9b9250").lerp(new T.Color(grass), 0.6) },
});

/**
 * Flat shading takes its normals from the screen, so the geometry stores
 * none, but the shadow lookup still normalises one: any real one will do.
 */
export function withoutNormals(shader: { vertexShader: string }) {
  shader.vertexShader = shader.vertexShader.replace(
    "#include <beginnormal_vertex>",
    "vec3 objectNormal=vec3(0.,1.,0.);",
  );
}

/** Shader lines for anything the car can stand over or cast its shadow on. */
export const underCar = `
 if(length(vWorld-cameraPosition)<12.){
 reflectedLight.directDiffuse*=carSun(vWorld);
 reflectedLight.indirectDiffuse*=carGround(vWorld);
 }`;

/** Haze lit by a low sun: what lies towards it pales within a few hundred metres. */
export const VEIL = `
 uniform vec2 veilSun; uniform vec4 veil;
 vec3 veiled(vec3 c,vec3 p){
 vec3 look=p-cameraPosition; float away=length(look);
 float facing=max(0.,dot(look.xz,veilSun)/max(1.,away));
 return mix(c,veil.rgb,veil.a*facing*facing*facing*(1.-exp(-pow(away*.0017,1.6))));
 }
 `;
export const veilUniforms = (light: Lighting) => {
  const { r, g, b } = light.sky.horizon.clone().lerp(light.sunColor, 0.35);
  return {
    veilSun: { value: new T.Vector2(light.sun.x, light.sun.z).normalize() },
    veil: { value: new T.Vector4(r, g, b, light.veil) },
  };
};
export const veilOver =
  "#include <fog_fragment>\ngl_FragColor.rgb=veiled(gl_FragColor.rgb,vWorld);";

/** What a face is made of, for the detail its paint alone can't show. */
export const KIND = {
  plain: 0,
  grass: 1,
  gravel: 2,
  crowd: 3,
  paint: 4,
  glow: 5,
  glass: 6,
  fixture: 7,
  office: 8,
} as const;
export type Kind = keyof typeof KIND;

/**
 * The scenery's one material: vertex paint under the session's sun, with
 * grass, gravel, crowds, worn paint and glass drawn from world position, so no
 * circuit needs textures. Each pattern settles to its average with distance.
 */
export function worldMaterial(
  light: Lighting,
  shade: CarShade,
  crowd = "#000000",
  grass?: string,
) {
  const shirts = crowd.split("/").map((ink) => new T.Color(ink));
  const mat = new T.MeshLambertMaterial({
    vertexColors: true,
    side: T.DoubleSide,
    // Face normals come from the geometry, so the batches carry none.
    flatShading: true,
  });
  mat.onBeforeCompile = (shader) => {
    withoutNormals(shader);
    Object.assign(shader.uniforms, shade, veilUniforms(light), {
      ...grainUniforms,
      ...turfUniforms(grass),
      lamps: { value: light.lamps },
      crowd: { value: shirts[0] },
      crowd2: { value: shirts[1] ?? shirts[0] },
      skyline: { value: light.sky.horizon },
      overhead: { value: light.sky.mid },
    });
    shader.vertexShader =
      "attribute float kind; centroid varying float vKind; varying vec3 vWorld;\n" +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvKind=kind; vWorld=position;",
      );
    shader.fragmentShader =
      `uniform float lamps; uniform vec3 skyline,overhead,crowd,crowd2; centroid varying float vKind; varying vec3 vWorld;
 ${NOISE}
 ${TURF}
 ${VEIL}
 ${CAR_SHADE}
 ` +
      shader.fragmentShader
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
 vec2 ground=vWorld.xz;
 float away=length(vWorld-cameraPosition);
 float close=1.-smoothstep(18.,90.,away);
 // Derivatives are only defined outside the branches that use them.
 vec3 facet=normalize(cross(dFdx(vWorld),dFdy(vWorld)));
 if(vKind<.5){
 // Nothing left outdoors keeps one flat colour. Rain runs straight down, so
 // its streaks follow the ground plan alone, whichever way a wall faces.
 vec2 spread=ground+vWorld.y*vec2(.61,-.47);
 float soil=noise2d(spread*.33)*.5+noise2d(spread*1.7)*.5;
 float run=close>0.?noise2d(ground*5.3)*.6+noise2d(ground*14.)*.4:.5;
 float pores=close>0.?noise2d(spread*31.):.5;
 float upright=1.-smoothstep(.4,.8,abs(facet.y));
 diffuseColor.rgb*=.86+.24*soil+(pores-.5)*.14*close;
 // Signs are wiped clean more often than concrete.
 float peak=max(diffuseColor.r,max(diffuseColor.g,diffuseColor.b)), low=min(diffuseColor.r,min(diffuseColor.g,diffuseColor.b));
 diffuseColor.rgb*=1.-upright*close*mix(.3,.1,smoothstep(.2,.5,peak))*(1.-.85*smoothstep(.2,.7,(peak-low)/max(peak,.01)))*smoothstep(.55,.85,run)*(.4+.9*soil);
 }else if(vKind>7.5){
 // Storeys of glass between bands of cladding, with a blind down here and there.
 float storey=vWorld.y/3.8, line=fwidth(storey);
 float sill=smoothstep(.7-line,.7+line,fract(storey))*(1.-smoothstep(1.-line,1.,fract(storey)));
 sill=mix(.28,sill,1.-smoothstep(.25,.6,line));
 float room=hash2(vec2(floor(storey)*7.,floor((ground.x+ground.y)*.31))+hash2(floor(ground*.012))*90.);
 // Around the building's own colour, which was measured from afar.
 diffuseColor.rgb*=mix(.88+.26*room*room,1.,max(sill,smoothstep(150.,500.,away)));
 diffuseColor.rgb*=1.+(.75*sill-.21)*step(abs(facet.y),.6);
 }else if(vKind<1.5){
 diffuseColor.rgb=turf(diffuseColor.rgb,ground,away);
 }else if(vKind>1.5&&vKind<2.5){
 float stones=close>0.?noise2d(ground*11.)*.5+noise2d(ground*27.)*.5:.5;
 diffuseColor.rgb*=.9+.2*noise2d(ground*.35)+(stones-.5)*.85*close;
 }else if(vKind>2.5&&vKind<3.5){
 // People half a metre apart: a head over shoulders, many in dark clothes.
 float seat=vColor.r/.52, row=floor(vColor.g*9.+.31);
 float who=hash2(vec2(floor(seat),row)), shade=hash2(vec2(floor(seat)+31.,row));
 vec2 body=vec2((fract(seat)-.5-(who-.5)*.3)*.52,(vKind-2.6)-.5-.24*shade);
 vec3 shirt=who<.13?vec3(.42,.03,.03):who<.24?vec3(.5,.49,.46):who<.31?vec3(.45,.16,.03):who<.4?vec3(.03,.06,.2):who<.44?vec3(.42,.3,.04):mix(vec3(.035),vec3(.13,.12,.115),shade);
 if(who>.44&&length(crowd)>0.) shirt=who>.72?crowd2:crowd;
 float head=1.-smoothstep(.085,.105,length(body*vec2(1.,.82)));
 float torso=(1.-smoothstep(.17,.2,abs(body.x)+max(0.,body.y+.2)*.9))*step(body.y,-.09);
 vec3 person=mix(vec3(.05,.05,.053)+crowd*.2,shirt*(1.35+.9*shade),torso);
 person=mix(person,mix(vec3(.46,.27,.18),vec3(.07,.05,.04),step(.55,fract(who*7.))),head);
 vec3 blur=(vec3(.17,.135,.125)+(crowd+crowd2)*.2)*(.6+.8*noise2d(vec2(seat*.9,row*1.7)));
 diffuseColor.rgb=abs(facet.y)>.5?blur*.95:mix(person,blur,smoothstep(70.,220.,away));
 }else if(vKind>3.5&&vKind<4.5){
 // Paint on the ground: scuffed, dusty, and worn through in places.
 float worn=noise2d(ground*.8)*.45+noise2d(ground*3.7)*.35+(close>0.?mix(.5,noise2d(ground*15.),close):.5)*.2;
 float dust=dot(diffuseColor.rgb,vec3(.3,.5,.2));
 diffuseColor.rgb=mix(diffuseColor.rgb,vec3(dust*.6+.07),.1+.2*worn);
 diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.15,.147,.14),smoothstep(.62,.86,worn)*.5);
 diffuseColor.rgb*=.8+.32*worn;
 }`,
        )
        .replace("#include <aomap_fragment>", underCar)
        .replace("#include <fog_fragment>", veilOver)
        .replace(
          "#include <opaque_fragment>",
          `if(vKind>5.5&&vKind<6.5||vKind>7.5){
 float shiny=vKind>7.5?.16:1.;
 vec3 look=normalize(vWorld-cameraPosition), off=reflect(look,facet);
 float glance=pow(1.-abs(dot(look,facet)),4.);
 outgoingLight=mix(outgoingLight,mix(skyline,overhead,smoothstep(0.,.35,off.y))*.8,(.16+.6*glance)*shiny);
 }
 #include <opaque_fragment>`,
        )
        .replace(
          "#include <emissivemap_fragment>",
          "#include <emissivemap_fragment>\nif(vKind>4.5&&vKind<5.5) totalEmissiveRadiance+=vColor.rgb*lamps*1.9;\nif(vKind>6.5&&vKind<7.5) totalEmissiveRadiance+=vColor.rgb*1.9;",
        );
  };
  return mat;
}

/** Chain-link on the debris fences, thinning to a haze with distance. */
export function fenceMaterial() {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 5;
  for (const k of [-1, 0, 1])
    for (const dir of [1, -1]) {
      ctx.beginPath();
      ctx.moveTo(-8, dir > 0 ? k * size - 8 : (k + 1) * size + 8);
      ctx.lineTo(size + 8, dir > 0 ? (k + 1) * size + 8 : k * size - 8);
      ctx.stroke();
    }
  const map = new T.CanvasTexture(canvas);
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.anisotropy = 8;
  const material = new T.MeshLambertMaterial({
    color: "#aeb4b8",
    map,
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
    side: T.DoubleSide,
    flatShading: true,
  });
  material.onBeforeCompile = withoutNormals;
  return material;
}

/** Woven shade cloth: open seen straight on, closed along a straight. */
export function clothMaterial() {
  const material = new T.MeshLambertMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    flatShading: true,
  });
  material.onBeforeCompile = (shader) => {
    withoutNormals(shader);
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <opaque_fragment>",
      `diffuseColor.a=mix(.93,.5,abs(dot(normal,normalize(vViewPosition))));
 #include <opaque_fragment>`,
    );
  };
  return material;
}

/** A row of words, one under the other, for walls and gantries. */
export function lettering(words: string[], seatLabels: string[] = []) {
  const row = 128;
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = row * (words.length + seatLabels.length);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.textBaseline = "middle";
  ctx.font = `800 108px "Geist Variable", sans-serif`;
  const spans = [...words, ...seatLabels].map((word, i) => {
    // Seat names may include ideographs taller than Latin capitals.
    const seat = i >= words.length;
    const width = Math.min(1016, ctx.measureText(word).width);
    ctx.fillText(word, 4, row * (i + 0.53), 1016);
    return {
      aspect: width / 82,
      // The capitals' own box, so a word fills the height it is given.
      u: (width + 8) / 1024,
      v0: 1 - (row * i + (seat ? 126 : 110)) / canvas.height,
      v1: 1 - (row * i + (seat ? 2 : 20)) / canvas.height,
    };
  });
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 8;
  const material = new T.MeshLambertMaterial({
    map,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    flatShading: true,
  });
  material.onBeforeCompile = withoutNormals;
  return { material, spans };
}

const SHADOW_REACH = 150;
/** 7 cm to a pixel, or fence posts smear along the road when the sun is low.
 * That takes 128 MB, which a phone doesn't have to spare. */
const shadowPx = () => (matchMedia("(pointer: coarse)").matches ? 2048 : 4096);
const SHADOW_STEP = 30;
/** Turning swings the map's centre further than the car itself moves. */
const SHADOW_SWING = 60;

/**
 * The sun and its shadows. The world never moves, so the shadow map is drawn
 * again only once the car has covered some ground, never every frame.
 */
export function sunlight(renderer: T.WebGLRenderer, light: Lighting) {
  const sun = new T.DirectionalLight(light.sunColor, light.sunIntensity);
  sun.position.copy(light.key);
  const strength = light.shadow;
  const mapPx = shadowPx();
  if (strength > 0.05) {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;
    sun.castShadow = true;
    const { shadow } = sun;
    shadow.intensity = strength;
    shadow.mapSize.set(mapPx, mapPx);
    shadow.bias = -1 / mapPx - 0.0003;
    Object.assign(shadow.camera, {
      left: -SHADOW_REACH,
      right: SHADOW_REACH,
      top: SHADOW_REACH,
      bottom: -SHADOW_REACH,
      near: 10,
      far: 1100,
    });
    shadow.camera.updateProjectionMatrix();
  }
  const last = new T.Vector3(Infinity, 0, 0),
    centre = new T.Vector3(),
    car = new T.Vector3(),
    lastCar = new T.Vector3();
  const right = new T.Vector3(0, 1, 0).cross(light.key).normalize(),
    up = light.key.clone().cross(right).normalize();
  const texel = (2 * SHADOW_REACH) / mapPx;
  return {
    sun,
    /** Keeps the shadows ahead of a car at `p` driving along `heading`. */
    follow(p: { x: number; y: number; z: number }, heading: number) {
      if (!sun.castShadow) return;
      const ahead = SHADOW_REACH * 0.72;
      centre.set(
        p.x + Math.cos(heading) * ahead,
        p.y,
        p.z + Math.sin(heading) * ahead,
      );
      car.set(p.x, p.y, p.z);
      if (
        car.distanceTo(lastCar) < SHADOW_STEP &&
        centre.distanceTo(last) < SHADOW_SWING
      )
        return;
      last.copy(centre);
      lastCar.copy(car);
      // Whole texels, so standing shadows hold still when the map moves.
      for (const axis of [right, up]) {
        const along = centre.dot(axis);
        centre.addScaledVector(axis, Math.round(along / texel) * texel - along);
      }
      sun.target.position.copy(centre);
      sun.position.copy(centre).addScaledVector(light.key, 500);
      sun.updateMatrixWorld();
      sun.target.updateMatrixWorld();
      renderer.shadowMap.needsUpdate = true;
    },
  };
}
