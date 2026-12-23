import * as T from "three";
import type { Lighting } from "./lighting";

/** Value noise shared by the road, the scenery and the clouds. */
export const NOISE = `
 float hash2(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
 float noise2d(vec2 p){
 vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
 return mix(mix(hash2(i),hash2(i+vec2(1,0)),f.x),mix(hash2(i+vec2(0,1)),hash2(i+vec2(1,1)),f.x),f.y);
 }
 `;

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

/** What a face is made of, for the detail its paint alone can't show. */
export const KIND = {
  plain: 0,
  grass: 1,
  gravel: 2,
  crowd: 3,
  foliage: 4,
  glow: 5,
} as const;
export type Kind = keyof typeof KIND;

/**
 * The scenery's one material: vertex paint under the session's sun, with
 * grass, gravel, crowds and leaves drawn from world position, so no circuit
 * needs textures. Each pattern settles to its average with distance.
 */
export function worldMaterial(light: Lighting) {
  const mat = new T.MeshLambertMaterial({
    vertexColors: true,
    side: T.DoubleSide,
    // Face normals come from the geometry, so the batches carry none.
    flatShading: true,
  });
  mat.onBeforeCompile = (shader) => {
    withoutNormals(shader);
    shader.uniforms.lamps = { value: light.lamps };
    shader.vertexShader =
      "attribute float kind; varying float vKind; varying vec3 vWorld;\n" +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
 vKind=kind; vWorld=position;
 #ifdef USE_INSTANCING
 vWorld=(instanceMatrix*vec4(position,1.)).xyz;
 #endif`,
      );
    shader.fragmentShader =
      `uniform float lamps; varying float vKind; varying vec3 vWorld;
 ${NOISE}
 ` +
      shader.fragmentShader
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
 vec2 ground=vWorld.xz;
 float away=length(vWorld-cameraPosition);
 float close=1.-smoothstep(18.,90.,away);
 if(vKind>.5&&vKind<1.5){
 float patches=noise2d(ground*.055)*.6+noise2d(ground*.31)*.4;
 float blades=close>0.?noise2d(ground*5.)*.6+noise2d(ground*13.)*.4:.5;
 diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.30,.27,.105),smoothstep(.45,.85,patches)*.42);
 diffuseColor.rgb*=.84+.32*patches+(blades-.5)*.62*close;
 }else if(vKind>1.5&&vKind<2.5){
 float stones=close>0.?noise2d(ground*11.)*.5+noise2d(ground*27.)*.5:.5;
 diffuseColor.rgb*=.9+.2*noise2d(ground*.35)+(stones-.5)*.85*close;
 }else if(vKind>2.5&&vKind<3.5){
 // People about half a metre apart, in shirts of a few bright colours.
 vec3 seat=vWorld*vec3(2.1,1.7,2.1);
 vec2 cell=floor(vec2(seat.x+seat.z*.37,seat.z-seat.x*.37)+floor(seat.y)*vec2(7.,3.));
 float who=hash2(cell), shade=hash2(cell+31.);
 vec3 shirt=who<.3?vec3(.52,.045,.035):who<.52?vec3(.62,.6,.56):who<.6?vec3(.5,.2,.045):who<.78?vec3(.05,.09,.28):who<.86?vec3(.55,.42,.08):vec3(.06,.06,.065);
 shirt=mix(shirt,vec3(.42,.24,.16),step(.62,fract(seat.y)));
 shirt*=.55+.7*shade;
 float far=smoothstep(45.,190.,away);
 diffuseColor.rgb=mix(shirt,vec3(.27,.165,.135)*(.72+.56*noise2d(cell*.21)),far*.8);
 }else if(vKind>3.5&&vKind<4.5){
 float twigs=noise2d(vWorld.xz*2.6+vWorld.y*1.9)*.5+noise2d(vWorld.xz*7.1-vWorld.y*6.3)*.5;
 float clumps=noise2d(vWorld.xz*.7+vWorld.y*.8);
 diffuseColor.rgb*=(.5+.5*clumps)*(.62+.76*twigs);
 }`,
        )
        .replace(
          "#include <normal_fragment_begin>",
          `#include <normal_fragment_begin>
 if(vKind>3.5&&vKind<4.5){
 // Clumps of leaves catch the light their own way, not the facet's.
 vec3 q=vWorld*1.15;
 vec3 lean=vec3(noise2d(q.xz+q.y),noise2d(q.zy+q.x*.7+9.),noise2d(q.xy-q.z*.8+17.))-.5;
 normal=normalize(normal*.8+(viewMatrix*vec4(lean*1.7+vec3(0.,.35,0.),0.)).xyz);
 }`,
        )
        .replace(
          "#include <emissivemap_fragment>",
          "#include <emissivemap_fragment>\nif(vKind>4.5) totalEmissiveRadiance+=vColor.rgb*lamps*1.9;",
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

/** Clusters of leaves for the nearest trees, lit as one rounded crown. */
export function leafMaterial() {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 230; i++) {
    const turn = random() * 7,
      r = Math.sqrt(random()) * size * 0.43;
    const shade = 120 + Math.floor(random() * 135);
    ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
    ctx.beginPath();
    ctx.ellipse(
      size / 2 + Math.cos(turn) * r,
      size / 2 + Math.sin(turn) * r,
      3 + random() * 3.5,
      1.8 + random() * 1.8,
      random() * 7,
      0,
      7,
    );
    ctx.fill();
  }
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  const material = new T.MeshLambertMaterial({
    map,
    vertexColors: true,
    alphaTest: 0.35,
    side: T.DoubleSide,
  });
  material.onBeforeCompile = (shader) => {
    // Both faces of a cluster take the crown's own normal.
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <normal_fragment_begin>",
      "vec3 normal=normalize(vNormal); vec3 nonPerturbedNormal=normal;",
    );
  };
  return material;
}

/** A row of words, one under the other, for walls and gantries. */
export function lettering(words: string[]) {
  const row = 128;
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = row * words.length;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.textBaseline = "middle";
  ctx.font = `800 108px "Geist Variable", sans-serif`;
  const spans = words.map((word, i) => {
    const width = Math.min(1016, ctx.measureText(word).width);
    ctx.fillText(word, 4, row * (i + 0.53), 1016);
    return {
      aspect: width / 82,
      // The capitals' own box, so a word fills the height it is given.
      u: (width + 8) / 1024,
      v0: 1 - (row * i + 110) / canvas.height,
      v1: 1 - (row * i + 20) / canvas.height,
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
  if (strength > 0.05) {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;
    sun.castShadow = true;
    const { shadow } = sun;
    shadow.intensity = strength;
    shadow.mapSize.set(2048, 2048);
    shadow.bias = -0.0009;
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
  const texel = (2 * SHADOW_REACH) / 2048;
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
