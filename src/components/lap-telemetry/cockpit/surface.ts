import * as T from "three";
import { roadSection, type CoachModel } from "../../../analysis/lapCoach";
import type { Circuit } from "./circuit";
import { hills } from "./hills";
import { SKY, skyDome } from "./sky";
import type { Album } from "./trees";
import { mirroring } from "./lens";
import type { Lighting } from "./lighting";
import { CAR_SHADE } from "./shade";
import { GROUND, GROUND_AT } from "./ground";
import { sunlit, SUNLIT } from "./sunlit";
import {
  BUMPED,
  grainUniforms,
  KIND,
  NOISE,
  type Shared,
  underCar,
  VEIL,
  veilOver,
  veilUniforms,
  WET,
  withoutNormals,
  worldMaterial,
} from "./world";
type Gate = ReturnType<typeof roadSection>;

/** Every lap metre under a tunnel's roof, and how far inside it is from 0 to 1:
 * rain and open-air light fade over the first and last 12 m. */
export function underRoof(tunnels: Circuit["tunnels"] = []) {
  const roofed = new Map<number, number>();
  for (const [a, b] of tunnels)
    for (let m = Math.ceil(a); m < b; m++)
      roofed.set(m, T.MathUtils.smoothstep(Math.min(m - a, b - m), 0, 12));
  return roofed;
}

/** Along-track metres, metres across the worn line and its strength. */
export function asphalt(
  gates: Gate[],
  coach: Pick<CoachModel, "wear">,
  light: Lighting,
  shade: Shared,
  roofed: ReturnType<typeof underRoof>,
  color = "#72716e",
) {
  const positions: number[] = [],
    wear: number[] = [],
    indices: number[] = [];
  for (let i = 0; i <= gates.length; i++) {
    const m = i % gates.length;
    const f = gates[m];
    const { offset, strength } = coach.wear(m);
    for (const x of [f.width / 2, -f.width / 2]) {
      positions.push(f.x + f.nx * x, f.y + f.bank * x, f.z + f.nz * x);
      wear.push(i, x - offset, strength, offset);
    }
    const j = i * 2;
    if (i) indices.push(j - 2, j - 1, j, j, j - 1, j + 1);
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("wear", new T.Float32BufferAttribute(wear, 4));
  geometry.setIndex(indices);
  const cover = new Float32Array(2 * (gates.length + 1));
  for (const [m, inside] of roofed) cover[m * 2] = cover[m * 2 + 1] = inside;
  geometry.setAttribute("cover", new T.BufferAttribute(cover, 1));
  const mat = new T.MeshLambertMaterial({
    color,
    side: T.DoubleSide,
    flatShading: true,
  });
  mat.onBeforeCompile = (shader) => {
    withoutNormals(shader);
    sunlit(shader, light);
    Object.assign(shader.uniforms, shade, veilUniforms(light), {
      ...grainUniforms,
      skyline: { value: light.sky.horizon },
      rain: { value: light.wet },
      lamps: { value: light.lamps },
    });
    shader.vertexShader =
      "attribute vec4 wear; attribute float cover; varying float roof; varying vec4 vRoad; varying vec3 vWorld;\n" +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nroof=cover; vRoad=wear; vWorld=position;",
      );
    shader.fragmentShader =
      `
 varying vec4 vRoad; varying vec3 vWorld;
 uniform vec3 skyline; uniform float rain,lamps; varying float roof;
 ${NOISE}
 ${GROUND_AT}
 ${SUNLIT}
 ${VEIL}
 ${SKY}
 ${CAR_SHADE}
 uniform float rich;
 ${WET}
 // Three neighbours on a triangular grid each address a different patch
 // of aggregate. Offsets stay fixed in world space. Keep the unshifted
 // derivatives for mip selection so no triangle edge shows at speed.
 vec4 aggregate(vec2 uv,vec2 cell,vec2 dx,vec2 dy){
   vec2 offset=vec2(hash2(cell),hash2(cell+vec2(71.,113.)));
   return groundAt(uv+offset,dx,dy,${GROUND.asphalt.layer}.)-vec4(1.,0.,0.,0.);
 }
 vec4 asphaltAt(vec2 uv){
   vec2 dx=dFdx(uv),dy=dFdy(uv);
   // Once the aggregate is too fine to resolve, use its average.
   float detail=1.-smoothstep(45.,95.,length(cameraPosition-vWorld));
   if(detail<=0.) return vec4(1.,0.,0.,0.);
   vec2 grid=vec2(uv.x-uv.y*.57735,uv.y*1.1547)*1.37;
   vec2 cell=floor(grid), f=fract(grid);
   float upper=step(1.,f.x+f.y);
   vec3 weights=vec3(abs(1.-f.x-f.y),mix(f,1.-f.yx,upper));
   // Preserve the contrast of the stone chips through the crossfade.
   weights=normalize(weights*weights)*detail;
   return vec4(1.,0.,0.,0.)
     +weights.x*aggregate(uv,cell+upper,dx,dy)
     +weights.y*aggregate(uv,cell+vec2(1.,0.),dx,dy)
     +weights.z*aggregate(uv,cell+vec2(0.,1.),dx,dy);
 }
 vec3 bump;
 ` +
      shader.fragmentShader
        .replace(
          "#include <color_fragment>",
          `
 float wet=rain*(1.-roof);
 float d=vRoad.x, x=vRoad.y, amount=vRoad.z, across=x+vRoad.w;
 float noise=soft2d(vec2(d*.066,x*1.6));
 float dry=soft2d(vec2(d*.18,x*9.));
 float groove=1.-smoothstep(.42,2.1,abs(x+.16*(noise-.5)));
 float marks=0.;
 for(int i=0;i<4;i++){
 float r=float(i);
 float drift=(noise2d(vec2(d*.026,r*4.73))-.5)*2.1;
 float width=abs(abs(x+drift)-.81);
 float tyre=1.-smoothstep(.055,.175+fwidth(x),width);
 float pressure=smoothstep(.23,.82,noise2d(vec2(d*.062,r*11.)));
 marks+=tyre*pressure*(.6+.4*dry);
 }
 // Every tyre that ever passed drew the surface out along the lap.
 float drawn=soft2d(vec2(d*.013,across*1.7))*.4+soft2d(vec2(d*.03+9.,across*5.3))*.35+soft2d(vec2(d*.07+5.,across*17.))*.25-.5;
 float rubber=(.17+.26*amount)*groove*(.68+.46*noise+.15*dry)+.2*amount*marks;
 float lanes=noise2d(vec2(d*.011,x*.42));
 vec4 stones=asphaltAt(vWorld.xz/${GROUND.asphalt.metres.toFixed(2)});
 // Broad changes in the binder are independent of the fine stone texture.
 float binder=1.+.085*(soft2d(vWorld.xz*.87)-.5)+.055*(soft2d(vWorld.xz*4.8)-.5);
 // Rubber fills the gaps between them where everyone drives.
 float bare=1.-.62*groove*(.35+.65*amount);
 // The tile leans away from each stone's middle, and BUMPED subtracts.
 bump=-vec3(stones.z,0.,stones.w)*.62*bare*(1.-.55*wet);
 diffuseColor.rgb*=mix(1.,stones.x,.8*bare)*binder*(1.+vec3(.35,.05,-.35)*stones.y);
 diffuseColor.rgb*=1.-min(.58,rubber)+.07*(noise-.5)+.15*(lanes-.5)+(.3+.16*groove)*drawn;
 // Dust settles where nobody drives.
 float dusty=smoothstep(2.2,6.5,abs(x))*(.55+.9*(noise-.5)+drawn);
 diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(1.2,1.17,1.1)+.012,clamp(dusty,0.,1.)*.75);
 // Joints between the paver's passes, and the odd patch of newer asphalt.
 float joint=abs(fract(across/3.9+.31)-.5)*3.9;
 float seam=(1.-smoothstep(.012,.03+fwidth(across),joint))*smoothstep(.25,.6,noise2d(vec2(d*.045,floor(across/3.9)*7.)));
 float patchy=smoothstep(.76,.8,noise2d(vec2(d*.016+3.,floor(across/3.9+.31)*5.)));
 diffuseColor.rgb*=(1.-.2*seam)*(1.-.09*patchy);
 diffuseColor.rgb*=(1.-.52*wet)*(1.-.66*roof*lamps);
 vec3 up=normalize(cross(dFdx(vWorld),dFdy(vWorld))); if(up.y<0.) up=-up;
 float polish=clamp(.18+.75*groove*(.35+.65*amount)+.5*(drawn+noise-.5)-.3*dusty,0.,1.);
 sunlit=true; given=roadGives(diffuseColor.rgb,up,stones.zw*bare,stones.x*binder,polish,normalize(cameraPosition-vWorld),1.-smoothstep(5.,45.,length(vWorld-cameraPosition)));
 `,
        )
        .replace("#include <normal_fragment_maps>", BUMPED)
        .replace("#include <aomap_fragment>", underCar)
        .replace("#include <fog_fragment>", veilOver)
        .replace(
          "#include <opaque_fragment>",
          `
 // A wet road mirrors the sky.
 vec3 look=normalize(vWorld-cameraPosition);
 float graze=pow(1.-abs(look.y),10.);
 // Rubbered asphalt is smoother, and shows a little of the sky far ahead.
 outgoingLight+=skyline*graze*(1.-roof)*(1.-lamps)*(.035+.075*groove*(.4+amount))*(.7+.6*noise);
 // Water stands in the worn tracks and wherever the road dips.
 float puddles=smoothstep(.42,.7,noise2d(vec2(d*.05,across*.5))*.7+noise2d(vec2(d*.21,across*1.3))*.3+.14*groove);
 float film=wet*(.45+.55*puddles);
 if(film>0.) outgoingLight=wetted(outgoingLight,vWorld,film);
 #include <opaque_fragment>
 ${mirroring("film")}`,
        );
  };
  const road = new T.Mesh(geometry, mat);
  road.receiveShadow = true;
  return road;
}

export function landscape(
  scene: T.Scene,
  detail: Circuit,
  gates: Gate[],
  roadside: (m: number, s: "L" | "R", o: number) => T.Vector3,
  light: Lighting,
  shade: Shared,
  album: Album,
) {
  scene.add(skyDome(light, shade.skyMap.value));
  const { hills: mounds, axis } = detail.terrain;
  // A coarse elevation field blends neighbouring parts of the circuit.
  // Cut the ground back under the ribbon so the crests stay clear.
  // Ground level at a crossing comes from the lower road.
  const samples = gates.filter(
    (_, i) => i % 9 === 0 && !detail.decks?.some(([a, b]) => i >= a && i <= b),
  );
  const crests = hills(
    scene,
    detail,
    samples,
    light,
    shade.skyMap.value,
    album,
  );
  const cuts = (detail.terrain.cuts ?? []).flatMap(([a, b]) =>
    gates.slice(a, b).filter((_, i) => i % 5 === 0),
  );
  const xs = samples.map((p) => p.x),
    zs = samples.map((p) => p.z);
  const step = 14,
    x0 = Math.min(...xs) - 350,
    z0 = Math.min(...zs) - 350;
  const nx = Math.ceil((Math.max(...xs) + 350 - x0) / step) + 1,
    nz = Math.ceil((Math.max(...zs) + 350 - z0) / step) + 1;
  const bumps = mounds.map(([m, s, o, h, r]) => ({
    p: roadside(m, s, o),
    h,
    r,
  }));
  const stands = detail.stands.map(
    ([m, side, o, length, depth, height, rise]) => ({
      base: roadside(m, side, o),
      gate: roadSection(detail.edges, m),
      sign: side === "L" ? 1 : -1,
      o,
      length,
      depth,
      height,
      rise,
    }),
  );
  const [a, b] = axis.map((m) => roadSection(detail.edges, m));
  const axisLength = Math.hypot(b.x - a.x, b.z - a.z);
  const positions: number[] = [],
    indices: number[] = [],
    far: number[] = [];
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const x = x0 + i * step,
        z = z0 + j * step,
        k = j * nx + i;
      let best = Infinity,
        near = 0,
        hs = 0,
        ws = 0;
      for (const f of samples) {
        const d2 = (x - f.x) ** 2 + (z - f.z) ** 2;
        if (d2 < best) {
          best = d2;
          near = f.y;
        }
        // Every part of the track pulls, the nearest most, so the land
        // slopes from one level to another instead of stepping.
        const w = 1 / (d2 + 1500) ** 2;
        hs += w * f.y;
        ws += w;
      }
      const d = Math.sqrt(best);
      let h = T.MathUtils.lerp(
        near,
        hs / ws,
        T.MathUtils.smoothstep(d, 20, 78),
      );
      const toward =
        ((x - a.x) * (b.x - a.x) + (z - a.z) * (b.z - a.z)) /
        (axisLength * Math.max(1, Math.hypot(x - a.x, z - a.z)));
      let rise =
        Math.min(13, d * (0.045 + 0.04 * Math.max(0, toward))) +
        2 * Math.sin(x * 0.013) * Math.cos(z * 0.011);
      if (detail.terrain.flat) rise = 0;
      for (const { p, h, r } of bumps)
        rise += h * Math.exp(-((x - p.x) ** 2 + (z - p.z) ** 2) / (2 * r * r));
      // Hills sink back before the grid ends, so none stops at a cliff.
      const rim = Math.min(i, nx - 1 - i, j, nz - 1 - j) * step;
      rise *= T.MathUtils.smoothstep(rim, 0, 220);
      far.push(d);
      h += rise * T.MathUtils.smoothstep(d, 26, 70) - 3;
      // Cut into the hillside in each grandstand’s own frame, keeping
      // clear sight lines over the bank to the first row.
      for (const {
        base,
        gate,
        sign,
        o,
        length,
        depth,
        height,
        rise,
      } of stands) {
        const dx = x - base.x,
          dz = z - base.z;
        const across = sign * (dx * gate.nx + dz * gate.nz);
        const along = Math.abs(dz * gate.nx - dx * gate.nz);
        const influence =
          (1 - T.MathUtils.smoothstep(along, length / 2, length / 2 + 28)) *
          T.MathUtils.smoothstep(across, -o, -o * 0.2) *
          (1 - T.MathUtils.smoothstep(across, depth, depth + 24));
        const roof =
          base.y +
          height -
          2 +
          rise * T.MathUtils.clamp(across / depth, 0, 1) +
          (Math.min(0, across) * height) / o;
        h = T.MathUtils.lerp(h, Math.min(h, roof), influence);
      }
      // A triangle can span both streets at a steep hairpin. Lower the
      // whole cell under the cut even when the upper street is nearer.
      for (const f of cuts)
        if (
          (x - f.x) ** 2 + (z - f.z) ** 2 <
          (step * Math.SQRT2 + f.width / 2) ** 2
        )
          h = Math.min(h, f.y - 1);
      positions.push(x, h, z);
      if (i && j) indices.push(k - nx - 1, k - nx, k, k - nx - 1, k, k - 1);
    }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  g.setIndex(indices);
  const n = positions.length / 3;
  const { trees, grass } = detail.style ?? {};
  // Away from the track the land is woods, seen as a darker green.
  const ground = new T.Color(
      detail.terrain.ground ?? (trees ? (grass ?? "#626d36") : "#8d8674"),
    ),
    distant = new T.Color(
      detail.terrain.ground ?? (trees ? "#48553a" : "#8d8674"),
    );
  g.setAttribute(
    "color",
    new T.Float32BufferAttribute(
      far.flatMap((d) =>
        ground
          .clone()
          .lerp(distant, T.MathUtils.smoothstep(d, 80, 190))
          .toArray(),
      ),
      3,
    ),
  );
  g.setAttribute(
    "kind",
    new T.Float32BufferAttribute(
      new Float32Array(n).fill(trees ? KIND.grass : KIND.gravel),
      1,
    ),
  );
  const land = new T.Mesh(g, worldMaterial(light, shade, undefined, grass));
  land.receiveShadow = true;
  // Under everything else, so most of it is never worked out.
  land.renderOrder = 1;
  scene.add(land);
  return {
    crests,
    terrainHeight: (x: number, z: number) =>
      positions[
        3 * (Math.round((z - z0) / step) * nx + Math.round((x - x0) / step)) + 1
      ],
  };
}
