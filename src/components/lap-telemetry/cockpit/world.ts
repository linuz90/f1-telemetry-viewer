import * as T from "three";
import { mirroring } from "./lens";
import type { Lighting } from "./lighting";
import { BOUNCE, bounced, type BounceLight } from "./bounce";
import { GROUND, GROUND_AT } from "./ground";
import { CAR_SHADE, type CarShade } from "./shade";
import { SKY } from "./sky";
import { sunlit, SUNLIT } from "./sunlit";
import type { RoadRubber } from "./surface";
import {
  castFar,
  casts,
  FAR_SHADE,
  NEAR_SHADE,
  SOFT_SUN,
  type NearShade,
  FIELD_SHADE,
  type FarShade,
  type FieldShade,
} from "./sunshade";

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

/** Grass seen from above, for the ground and the blades that stand on it.
 * Goes after `NOISE` and `GROUND_AT`; `lean` is which way it lies. */
export const TURF = `
 uniform vec3 straw; uniform float rich;
 vec3 turf(vec3 ink,vec2 ground,float away,vec2 dx,vec2 dy,out vec2 lean){
 float patches=noise2d(ground*.055)*.55+noise2d(ground*.31)*.45;
 // Past where a pixel can show them, both settle to their average.
 bool shows=away<140.;
 float clumps=shows?noise2d(ground*1.15)*.6+noise2d(ground*3.1)*.4:.5;
 // The lawn, and again turned and a little larger, so neither shows its
 // repeats. Any larger and its blades read as straw.
 const mat2 round_=mat2(.79,.61,-.61,.79); const float one=1./${GROUND.grass.metres.toFixed(1)}, two=one*.73;
 vec4 fine=shows?groundAt(ground*one,dx*one,dy*one,${GROUND.grass.layer}.):vec4(1.,0.,0.,0.);
 vec4 other=rich>.5&&shows?groundAt(round_*ground*two,round_*dx*two,round_*dy*two,${GROUND.grass.layer}.):fine;
 float share=noise2d(ground*.7+19.);
 fine=mix(fine,other,smoothstep(.35,.65,share));
 lean=fine.zw;
 // From further off a lawn is a soft surface, not a heap of blades.
 float crisp=mix(.3,.8,1.-smoothstep(4.,26.,away));
 vec3 c=mix(ink,straw,smoothstep(.5,1.,patches)*.32+smoothstep(.66,.95,clumps)*.12+max(0.,fine.y)*.7*crisp);
 // Lusher where it is not dry.
 c*=mix(vec3(.74,.9,.7),vec3(1.),smoothstep(.12,.55,patches));
 return c*(.88+.24*patches+(clumps-.5)*.26)*mix(1.,fine.x,crisp);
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

/** What every material of the world is lit by or made of. */
export type Shared = CarShade &
  FarShade &
  FieldShade &
  NearShade &
  RoadRubber &
  BounceLight & {
    /** From `bakeGround()`, for `GROUND_AT`. */
    groundMap: { value: T.Texture };
    groundMean: { value: T.Vector4[] };
    /** From `bakeSky()`, for `SKY`. */
    skyMap: { value: T.Texture };
    /** 1 on a machine with power to spare: finer ground, and a lens that draws
     * what a wet surface mirrors. */
    rich: { value: number };
  };

/** Shader lines for anything the car can stand over or cast its shadow on. */
export const underCar = `
 reflectedLight.directDiffuse*=fieldSun(vWorld);
 if(carHere>0.&&length(vWorld-cameraPosition)<12.){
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
  /** Plus up to 0.4 for how sheltered from the rain it is. */
  paint: 4,
  glow: 5,
  glass: 6,
  fixture: 7,
  office: 8,
  /** Plus the metres along it, which place the ridges. */
  kerb: 10,
} as const;
export type Kind = keyof typeof KIND;

/** The sky in a wet surface, for machines whose lens doesn't mirror: `film` is
 * how much water stands on it. Goes after `rich` and `SKY`. */
export const WET = `
 vec3 wetted(vec3 c,vec3 p,float film){
 vec3 look=normalize(p-cameraPosition);
 float strong=(.02+.98*pow(1.-abs(look.y),5.))*(.55+.45*film)*smoothstep(0.,.3,film)*(1.-rich);
 if(strong<=0.) return c;
 // Trees and stands hide the lowest of it.
 return mix(c,skyAt(normalize(vec3(look.x,max(.09,-look.y),look.z))).rgb*mix(.4,.9,smoothstep(.03,.2,-look.y)),strong);
 }`;

/** For a see-through material: draws over what is there but leaves its alpha,
 * which tells the lens what moves and what mirrors. */
export const OVERLAY = {
  transparent: true,
  depthWrite: false,
  blending: T.CustomBlending,
  blendSrc: T.SrcAlphaFactor,
  blendDst: T.OneMinusSrcAlphaFactor,
  blendSrcAlpha: T.ZeroFactor,
  blendDstAlpha: T.OneFactor,
} as const;

/** Leans a face by `bump`, in the world's own axes. A face too thin for the
 * screen has no slope to read there and would come out black: it lies flat. */
export const BUMPED = `if(!(dot(normal,normal)>.5)) normal=viewMatrix[1].xyz;
 normal=normalize(normal-(viewMatrix*vec4(bump,0.)).xyz);`;

/**
 * The scenery's one material: vertex paint under the session's sun, with
 * grass, gravel, crowds, worn paint and glass drawn from world position, so no
 * circuit needs textures. Each pattern settles to its average with distance.
 */
export function worldMaterial(
  light: Lighting,
  shade: Shared,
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
    sunlit(shader, light);
    castFar(shader);
    bounced(shader);
    Object.assign(shader.uniforms, shade, veilUniforms(light), {
      ...grainUniforms,
      ...turfUniforms(grass),
      lamps: { value: light.lamps },
      rain: { value: light.wet },
      crowd: { value: shirts[0] },
      crowd2: { value: shirts[1] ?? shirts[0] },
      skyline: { value: light.sky.horizon },
    });
    shader.vertexShader =
      "attribute float kind; centroid varying float vKind; varying vec3 vWorld;\n" +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvKind=kind; vWorld=position;",
      );
    shader.fragmentShader =
      `uniform float lamps; uniform vec3 skyline,crowd,crowd2; centroid varying float vKind; varying vec3 vWorld;
 ${NOISE}
 ${GROUND_AT}
 ${TURF}
 ${SUNLIT}
 ${VEIL}
 ${SKY}
 ${CAR_SHADE}
 ${FAR_SHADE}
 ${SOFT_SUN}
 ${NEAR_SHADE}
 ${FIELD_SHADE}
 ${BOUNCE}
 ${WET}
 uniform float rain; vec3 bump; float film;
 ` +
      shader.fragmentShader
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
 vec2 ground=vWorld.xz;
 float away=length(vWorld-cameraPosition);
 float close=1.-smoothstep(18.,90.,away);
 // Derivatives are only defined outside the branches that use them.
 vec3 facet=cross(dFdx(vWorld),dFdy(vWorld)); facet/=max(length(facet),1e-20);
 vec2 gx=dFdx(ground), gy=dFdy(ground);
 // Walls take their grain from along the wall and up it.
 bool stands=abs(facet.y)<.6, east=abs(facet.x)>abs(facet.z);
 vec2 face=stands?vec2(east?vWorld.z:vWorld.x,vWorld.y):ground;
 vec2 fx=dFdx(face), fy=dFdy(face);
 vec3 upward=facet.y<0.?-facet:facet, eye=normalize(cameraPosition-vWorld);
 bump=vec3(0.); film=0.; float spark=1.;
 float seat=vColor.r/.52, many=fwidth(seat);
 float storey=vWorld.y/3.8, line=max(fwidth(storey),1e-4);
 float ridges=(vKind-10.)/.11, finer=fwidth(ridges);
 vec2 climbs=vec2(dFdx(vKind),dFdy(vKind));
 if(vKind<.5){
 // Nothing left outdoors keeps one flat colour. Rain runs straight down, so
 // its streaks follow the ground plan alone, whichever way a wall faces.
 vec2 spread=ground+vWorld.y*vec2(.61,-.47);
 float soil=noise2d(spread*.33)*.5+noise2d(spread*1.7)*.5;
 float run=close>0.?noise2d(ground*5.3)*.6+noise2d(ground*14.)*.4:.5;
 const float mould=1./${GROUND.concrete.metres.toFixed(1)};
 vec4 pores=close>0.?groundAt(face*mould,fx*mould,fy*mould,${GROUND.concrete.layer}.):vec4(1.,0.,0.,0.);
 float upright=1.-smoothstep(.4,.8,abs(facet.y));
 diffuseColor.rgb*=(.86+.24*soil)*mix(1.,pores.x,.55*close);
 bump=(stands?(east?vec3(0.,pores.w,pores.z):vec3(pores.z,pores.w,0.)):vec3(pores.z,0.,pores.w))*.35*close;
 // Signs are wiped clean more often than concrete.
 float peak=max(diffuseColor.r,max(diffuseColor.g,diffuseColor.b)), low=min(diffuseColor.r,min(diffuseColor.g,diffuseColor.b));
 diffuseColor.rgb*=1.-upright*close*mix(.3,.1,smoothstep(.2,.5,peak))*(1.-.85*smoothstep(.2,.7,(peak-low)/max(peak,.01)))*smoothstep(.55,.85,run)*(.4+.9*soil);
 }else if(vKind>7.5&&vKind<8.5){
 // Storeys of glass between bands of cladding, with a blind down here and there.
 float sill=smoothstep(.7-line,.7+line,fract(storey))*(1.-smoothstep(1.-line,1.,fract(storey)));
 sill=mix(.28,sill,1.-smoothstep(.25,.6,line));
 float room=hash2(vec2(floor(storey)*7.,floor((ground.x+ground.y)*.31))+hash2(floor(ground*.012))*90.);
 // Around the building's own colour, which was measured from afar.
 diffuseColor.rgb*=mix(.88+.26*room*room,1.,max(sill,smoothstep(150.,500.,away)));
 diffuseColor.rgb*=1.+(.75*sill-.21)*step(abs(facet.y),.6);
 }else if(vKind<1.5){
 // Down a steep bank, along its face: from above it would smear.
 vec2 lie; diffuseColor.rgb=turf(diffuseColor.rgb,face,away,fx,fy,lie);
 bump=vec3(lie.x,0.,lie.y)*.55*(1.-smoothstep(20.,160.,away));
 sunlit=true; given=grassGives(diffuseColor.rgb,upward,face,fx,fy,lie,eye,sunSide(eye));
 }else if(vKind>1.5&&vKind<2.5){
 const float bed=1./${GROUND.gravel.metres.toFixed(1)};
 vec4 stones=groundAt(ground*bed,gx*bed,gy*bed,${GROUND.gravel.layer}.), more=groundAt(ground.yx*bed*.37,gx.yx*bed*.37,gy.yx*bed*.37,${GROUND.gravel.layer}.);
 // Raked into furrows, then scattered by whoever went off.
 float rake=noise2d(ground*.35), furrow=noise2d(vec2(ground.x*.8+ground.y*.3,ground.y*.1))*close;
 diffuseColor.rgb*=(.86+.2*rake+.12*furrow)*mix(1.,stones.x,.9)*mix(1.,more.x,.4)*(1.+vec3(.9,.1,-.9)*(stones.y+more.y));
 bump=vec3(-stones.z,0.,-stones.w)*.8*close;
 // A pebble nearer the sun that leans away from it throws its shadow here.
 vec2 sunward=normalize(sunAt.xz)*.016;
 vec4 before=groundAt((ground+sunward)*bed,gx*bed,gy*bed,${GROUND.gravel.layer}.);
 float behind=1.-.8*smoothstep(.05,.5,-dot(before.zw,normalize(sunAt.xz)));
 sunlit=true; given=gravelGives(diffuseColor.rgb,upward,stones.zw,behind,eye,close);
 }else if(vKind>2.5&&vKind<3.5){
 // People half a metre apart: a head over shoulders, no two dressed alike.
 float row=floor(vColor.g*9.+.31), who=hash2(vec2(floor(seat),row)), shade=hash2(vec2(floor(seat)+31.,row)), dye=fract(who*13.+shade*5.);
 vec2 body=vec2((fract(seat)-.5-(shade-.5)*.3)*.52,(vKind-2.6)-.5-.24*shade);
 // The stand's own colour as seen from afar, worn by more of them the stronger it is.
 float peak=max(crowd.r,max(crowd.g,crowd.b)), low=min(crowd.r,min(crowd.g,crowd.b));
 float fans=peak>0.?mix(.3,.74,smoothstep(.25,.7,(peak-low)/peak)):0.;
 vec3 shirt=dye<.22?vec3(.5,.5,.48):dye<.32?vec3(.4,.035,.03):dye<.42?vec3(.03,.07,.24):dye<.49?vec3(.42,.3,.05):dye<.56?vec3(.12,.24,.3):dye<.62?vec3(.4,.15,.03):vec3(.055,.058,.07);
 if(who<fans) shirt=(dye>.5?crowd2:crowd)*(.7+.8*shade);
 shirt*=1.+1.2*shade;
 float head=1.-smoothstep(.085,.105,length(body*vec2(1.,.82)));
 float torso=1.-smoothstep(.8,1.1,pow(abs(body.x)/.2,3.)+pow(max(0.,body.y+.3)/.21,3.));
 // Knees and the row in front keep the light off whatever is lower down.
 float lap_=smoothstep(-.62,-.2,body.y);
 vec3 gap=vec3(.05,.048,.05)+crowd*.1;
 vec3 person=mix(gap,shirt*mix(.35,1.,lap_),torso);
 person=mix(person,mix(vec3(.4,.24,.16),vec3(.07,.05,.04),step(.5,fract(who*7.)))*(.7+.5*shade),head);
 // Too far off to tell apart, their colours still flicker.
 vec3 far=mix(gap*1.6,mix(vec3(.17,.15,.145),(crowd+crowd2)*.5,fans)*1.35,.55+.45*shade)*(.55+.9*noise2d(vec2(seat*.9,row*1.7)));
 diffuseColor.rgb=abs(facet.y)>.5?gap*2.2:mix(person,far,smoothstep(.3,.8,many));
 }else if(vKind>3.5&&vKind<4.5||vKind>9.5){
 // Paint on the ground: scuffed, dusty, and worn through in places.
 float worn=noise2d(ground*.8)*.45+noise2d(ground*3.7)*.35+(close>0.?mix(.5,noise2d(ground*15.),close):.5)*.2;
 float dust=dot(diffuseColor.rgb,vec3(.3,.5,.2));
 diffuseColor.rgb=mix(diffuseColor.rgb,vec3(dust*.6+.07),.1+.2*worn);
 diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.15,.147,.14),smoothstep(.62,.86,worn)*.5);
 const float laid=1./${GROUND.asphalt.metres.toFixed(1)};
 vec4 under=close>0.?groundAt(ground*laid,gx*laid,gy*laid,${GROUND.asphalt.layer}.):vec4(1.,0.,0.,0.);
 diffuseColor.rgb*=(.8+.32*worn)*mix(1.,under.x,.4*close);
 bump=vec3(-under.z,0.,-under.w)*.4*close*(1.-.6*rain); spark=under.x;
 float dry=vKind<4.5?clamp((vKind-4.)*2.5,0.,1.):0.;
 film=rain*(1.-dry)*(.5+.5*smoothstep(.5,.8,noise2d(ground*.23)));
 }
 if(vKind>9.5){
 // Kerbs are cast in ridges you can hear, laid across the way you drive.
 vec2 along=vec2(climbs.x*gy.y-climbs.y*gx.y,climbs.y*gx.x-climbs.x*gy.x)*sign(gx.x*gy.y-gx.y*gy.x);
 along/=max(length(along),1e-9);
 float shows=1.-smoothstep(.12,.45,finer), t=fract(ridges);
 float slope=mix(.3,-.7,smoothstep(.62,.76,t)*(1.-smoothstep(.92,1.,t)));
 bump+=vec3(along.x,0.,along.y)*slope*.26*shows;
 diffuseColor.rgb*=1.-shows*.2*smoothstep(.66,.8,t)*(1.-smoothstep(.88,1.,t));
 // Tyres leave rubber on the way over.
 float mark=smoothstep(.55,.85,noise2d(vec2(dot(ground,along)*.35,dot(ground,vec2(-along.y,along.x))*3.1)));
 diffuseColor.rgb*=1.-.4*mark;
 }
 if(vKind>3.5&&vKind<4.5||vKind>9.5){
 // Paint is smoother than the asphalt under it, and catches more of the sun.
 float most=max(diffuseColor.r,max(diffuseColor.g,diffuseColor.b)), least=min(diffuseColor.r,min(diffuseColor.g,diffuseColor.b));
 float painted=max(smoothstep(.25,.6,(most-least)/max(most,.01)),smoothstep(.25,.5,least));
 sunlit=true; given=roadGives(diffuseColor.rgb,upward,-bump.xz*.55,spark,.12+.4*painted,eye,close);
 }
 // Rain darkens whatever soaks it up.
 float soaked=1.-rain*(vKind<2.5||film>0.?.34:vKind<4.5?.18:0.);
 diffuseColor.rgb*=soaked; given*=soaked;`,
        )
        .replace("#include <normal_fragment_maps>", BUMPED)
        .replace("#include <aomap_fragment>", underCar)
        .replace("#include <fog_fragment>", veilOver)
        .replace(
          "#include <opaque_fragment>",
          `if(vKind<.5){
 // Boards and painted steel catch the sky at a glancing look.
 vec3 look=normalize(vWorld-cameraPosition), off=reflect(look,facet);
 float glance=pow(1.-abs(dot(look,facet)),5.)*step(abs(facet.y),.6)*(.3+.3*rain)*(1.-lamps);
 if(glance>.01) outgoingLight=mix(outgoingLight,skyAt(vec3(off.x,max(.04,off.y),off.z)).rgb*.7,glance);
 }
 if(vKind>5.5&&vKind<6.5||vKind>7.5&&vKind<8.5){
 float shiny=vKind>7.5?.16:1.;
 vec3 look=normalize(vWorld-cameraPosition), off=reflect(look,facet);
 float glance=pow(1.-abs(dot(look,facet)),4.);
 outgoingLight=mix(outgoingLight,mix(skyline*.6,skyAt(off).rgb,smoothstep(-.02,.05,off.y))*.85,(.16+.6*glance)*shiny);
 }
 if(film>0.) outgoingLight=wetted(outgoingLight,vWorld,film);
 #include <opaque_fragment>
 ${mirroring("film")}`,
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
    ...OVERLAY,
    opacity: 0.5,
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
    ...OVERLAY,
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
    ...OVERLAY,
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
  if (casts(light)) {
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
    /** Keeps the finest shadows ahead of a car at `p`, along the way the camera
     * looks. `share` is 0 for a camera that looks straight down on it. */
    follow(
      p: { x: number; y: number; z: number },
      heading: number,
      share: number,
    ) {
      if (!sun.castShadow) return;
      const ahead = SHADOW_REACH * 0.72 * share;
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
