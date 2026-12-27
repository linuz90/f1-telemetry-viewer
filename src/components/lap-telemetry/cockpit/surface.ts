import * as T from "three";
import { roadSection } from "../../../analysis/lapCoach";
import {
  RUBBER_ACROSS,
  rubberMap,
  type RubberPass,
} from "../../../analysis/rubber";
import type { Circuit } from "./circuit";
import { hills } from "./hills";
import { SKY, skyDome } from "./sky";
import type { Album } from "./trees";
import { mirroring } from "./lens";
import type { Lighting } from "./lighting";
import { CAR_SHADE } from "./shade";
import { BOUNCE, bounced } from "./bounce";
import { ASPHALT, GROUND_AT } from "./ground";
import { sunlit, SUNLIT } from "./sunlit";
import {
  castFar,
  FAR_SHADE,
  FIELD_SHADE,
  NEAR_SHADE,
  SOFT_SUN,
} from "./sunshade";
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

/** The rubber `rubberMap()` works out, as the road's shader reads it. */
export function roadRubber(gates: Gate[]) {
  const widths = gates.map((gate) => gate.width);
  const blank = () => {
    const map = new T.DataTexture(new Uint8Array(2), 1, 1, T.RGFormat);
    map.needsUpdate = true;
    return map;
  };
  const uniforms = {
    rubberMap: { value: blank() },
    /** The line's own offset from the middle of the road, by lap. */
    rubberLine: { value: blank() },
  };
  const dispose = () => {
    uniforms.rubberMap.value.dispose();
    uniforms.rubberLine.value.dispose();
  };
  return {
    uniforms,
    lay(passes: readonly RubberPass[]) {
      const { data, rows, middle } = rubberMap(passes, widths);
      const map = new T.DataTexture(data, RUBBER_ACROSS, rows, T.RGFormat);
      const line = new T.DataTexture(
        Uint16Array.from({ length: rows }, (_, i) =>
          T.DataUtils.toHalfFloat(middle(i)),
        ),
        1,
        rows,
        T.RedFormat,
        T.HalfFloatType,
      );
      for (const texture of [map, line]) {
        // The lap joins up end to end, and the road ends at its sides.
        texture.wrapT = T.RepeatWrapping;
        texture.magFilter = T.LinearFilter;
        texture.minFilter = T.LinearFilter;
        texture.needsUpdate = true;
      }
      map.minFilter = T.LinearMipmapLinearFilter;
      map.generateMipmaps = true;
      map.anisotropy = 8;
      dispose();
      uniforms.rubberMap.value = map;
      uniforms.rubberLine.value = line;
    },
    dispose,
  };
}
export type RoadRubber = ReturnType<typeof roadRubber>["uniforms"];

/** The road, with its place along and across the lap for the shader. */
export function asphalt(
  gates: Gate[],
  light: Lighting,
  shade: Shared,
  roofed: ReturnType<typeof underRoof>,
  color = "#72716e",
) {
  const positions: number[] = [],
    place: number[] = [],
    indices: number[] = [];
  for (let i = 0; i <= gates.length; i++) {
    const f = gates[i % gates.length];
    for (const x of [f.width / 2, -f.width / 2]) {
      positions.push(f.x + f.nx * x, f.y + f.bank * x, f.z + f.nz * x);
      place.push(i, x, f.width);
    }
    const j = i * 2;
    if (i) indices.push(j - 2, j - 1, j, j, j - 1, j + 1);
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("place", new T.Float32BufferAttribute(place, 3));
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
    castFar(shader);
    bounced(shader);
    Object.assign(shader.uniforms, shade, veilUniforms(light), {
      ...grainUniforms,
      skyline: { value: light.sky.horizon },
      rain: { value: light.wet },
      lamps: { value: light.lamps },
      lapM: { value: gates.length },
    });
    shader.vertexShader =
      "attribute vec3 place; attribute float cover; varying float roof; varying vec3 vRoad,vWorld;\n" +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nroof=cover; vRoad=place; vWorld=position;",
      );
    shader.fragmentShader =
      `
 varying vec3 vRoad,vWorld;
 uniform sampler2D rubberMap,rubberLine;
 uniform vec3 skyline; uniform float rain,lamps,lapM; varying float roof;
 ${NOISE}
 ${GROUND_AT}
 ${SUNLIT}
 ${VEIL}
 ${SKY}
 ${CAR_SHADE}
 ${FAR_SHADE}
 ${SOFT_SUN}
 ${NEAR_SHADE}
 ${FIELD_SHADE}
 ${BOUNCE}
 uniform float rich;
 ${WET}
 ${ASPHALT}
 vec3 bump;
 ` +
      shader.fragmentShader
        .replace(
          "#include <color_fragment>",
          `
 float wet=rain*(1.-roof);
 float d=vRoad.x, across=vRoad.y, width=vRoad.z, lapAt=d/lapM;
 // Where the field drove, and across from its own line.
 vec2 laid=texture(rubberMap,vec2(across/width+.5,lapAt)).rg;
 float x=across-texture(rubberLine,vec2(.5,lapAt)).r;
 float away=length(cameraPosition-vWorld);
 // Tyres draw the film out along the way they roll, in streaks a few
 // centimetres wide that come and go over tens of metres.
 float streaks=soft2d(vec2(d*.011,x*2.3))*.34+soft2d(vec2(d*.023+9.,x*6.1))*.36+soft2d(vec2(d*.049+5.,x*15.))*.3-.5;
 float rubber=laid.r*(1.+1.25*streaks);
 // Under braking each car leaves a pair of its own.
 float marks=0.;
 for(int i=0;i<4;i++){
 float r=float(i);
 float drift=(noise2d(vec2(d*.006,r*4.73))-.5)*2.6;
 float off=abs(abs(x+drift)-.79);
 float tyre=1.-smoothstep(.06,.17+fwidth(x),off);
 marks+=tyre*smoothstep(.5,.78,noise2d(vec2(d*.043+r*13.,r*11.)))*(.55+.45*soft2d(vec2(d*.3,x*24.)));
 }
 rubber=clamp(rubber+marks*laid.g*.55,0.,1.);
 vec4 stones=asphaltAt(vWorld.xz,away);
 // Rubber fills the gaps between the stones and hides their colour.
 float bare=1.-.7*rubber;
 // The tile leans away from each stone's middle, and BUMPED subtracts.
 bump=-vec3(stones.z,0.,stones.w)*.62*bare*(1.-.55*wet);
 float tone=cloudy(vWorld.xz);
 diffuseColor.rgb*=mix(1.,stones.x,.85*bare)*(1.+vec3(.35,.05,-.35)*stones.y*bare);
 // Each run of the paver came out a shade of its own.
 float lane=across/3.9+.31, run_=floor(lane);
 float batch=noise2d(vec2(d*.0045+run_*17.,run_*5.3))-.5;
 diffuseColor.rgb*=1.+.2*tone+.1*batch+.12*streaks*(.4+laid.r);
 // Off the line the road stays pale: dust and torn-off rubber settle there.
 float dusty=(1.-smoothstep(.02,.3,laid.r))*smoothstep(1.6,5.,abs(x));
 diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(1.17,1.15,1.1)+.008,dusty*clamp(.7+1.6*tone,0.,1.));
 diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.022,.022,.024)*(.8+.4*stones.x),.8*rubber);
 // Joints between the runs, sealed here and there.
 float joint=abs(fract(lane)-.5)*3.9+.012*(noise2d(vec2(d*1.7,run_*3.))-.5);
 float seam=(1.-smoothstep(.008,.022+fwidth(across),joint))*smoothstep(.35,.7,noise2d(vec2(d*.03,run_*7.)));
 diffuseColor.rgb*=1.-.3*seam*(1.-rubber);
 diffuseColor.rgb*=(1.-.52*wet)*(1.-.66*roof*lamps);
 vec3 up=normalize(cross(dFdx(vWorld),dFdy(vWorld))); if(up.y<0.) up=-up;
 float polish=clamp(.16+.8*rubber+.35*tone-.25*dusty,0.,1.);
 sunlit=true; given=roadGives(diffuseColor.rgb,up,stones.zw*bare,mix(1.,stones.x,bare),polish,normalize(cameraPosition-vWorld),1.-smoothstep(5.,45.,away));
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
 outgoingLight+=skyline*graze*(1.-roof)*(1.-lamps)*(.03+.09*rubber)*(1.+.6*tone);
 // Water stands in the worn tracks and wherever the road dips.
 float puddles=smoothstep(.42,.7,noise2d(vec2(d*.05,across*.5))*.7+noise2d(vec2(d*.21,across*1.3))*.3+.16*laid.r);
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
  /** More places the land stays below, and how wide. */
  lowered: { x: number; y: number; z: number; width: number }[] = [],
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
  const low = [...cuts, ...lowered];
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
      for (const f of low)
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
