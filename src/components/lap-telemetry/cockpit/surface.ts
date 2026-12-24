import * as T from "three";
import { roadSection, type CoachModel } from "../../../analysis/lapCoach";
import type { Circuit } from "./circuit";
import type { Lighting } from "./lighting";
import { CAR_SHADE, type CarShade } from "./shade";
import {
  grainUniforms,
  KIND,
  NOISE,
  underCar,
  VEIL,
  veilOver,
  veilUniforms,
  withoutNormals,
  worldMaterial,
} from "./world";
type Gate = ReturnType<typeof roadSection>;

/** Along-track metres, metres across the worn line and its strength. */
export function asphalt(
  gates: Gate[],
  coach: CoachModel,
  light: Lighting,
  shade: CarShade,
  color = "#72716e",
  tunnels: Circuit["tunnels"] = [],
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
  // Fade rain and open-air lighting over the first and last 12 m under a roof.
  const cover = new Float32Array(2 * (gates.length + 1));
  for (const [a, b] of tunnels)
    for (let m = Math.ceil(a); m < b; m++)
      cover[m * 2] = cover[m * 2 + 1] = T.MathUtils.smoothstep(
        Math.min(m - a, b - m),
        0,
        12,
      );
  geometry.setAttribute("cover", new T.BufferAttribute(cover, 1));
  const mat = new T.MeshLambertMaterial({
    color,
    side: T.DoubleSide,
    flatShading: true,
  });
  mat.onBeforeCompile = (shader) => {
    withoutNormals(shader);
    const { sun, key, sunColor, sunIntensity } = light;
    Object.assign(shader.uniforms, shade, veilUniforms(light), {
      ...grainUniforms,
      toSun: { value: new T.Vector2(sun.x, sun.z).normalize() },
      sheen: {
        value: sunColor.clone().multiplyScalar(0.5 * light.shadow),
      },
      // A sunlit road's direct light, to tell how much of it a point gets.
      full: { value: (sunColor.g * sunIntensity * key.y) / Math.PI },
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
 uniform vec2 toSun; uniform vec3 sheen,skyline; uniform float full,rain,lamps; varying float roof;
 ${NOISE}
 ${VEIL}
 ${CAR_SHADE}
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
 float rubber=(.12+.2*amount)*groove*(.68+.46*noise+.15*dry)+.155*amount*marks;
 float lanes=noise2d(vec2(d*.011,x*.42));
 float close=1.-smoothstep(10.,60.,length(vWorld-cameraPosition));
 float grain=soft2d(vRoad.xy*vec2(15.,24.))*.6+soft2d(vRoad.xy*41.)*.4-.5;
 diffuseColor.rgb*=1.-min(.58,rubber)+.17*grain*close+.07*(noise-.5)+.15*(lanes-.5)+(.3+.16*groove)*drawn;
 // Dust settles where nobody drives.
 float dusty=smoothstep(2.2,6.5,abs(x))*(.55+.9*(noise-.5)+drawn);
 diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(1.2,1.17,1.1)+.012,clamp(dusty,0.,1.)*.75);
 // Joints between the paver's passes, and the odd patch of newer asphalt.
 float joint=abs(fract(across/3.9+.31)-.5)*3.9;
 float seam=(1.-smoothstep(.012,.03+fwidth(across),joint))*smoothstep(.25,.6,noise2d(vec2(d*.045,floor(across/3.9)*7.)));
 float patchy=smoothstep(.76,.8,noise2d(vec2(d*.016+3.,floor(across/3.9+.31)*5.)));
 diffuseColor.rgb*=(1.-.2*seam)*(1.-.09*patchy);
 // Stones in the surface, some of them bright, filled in where rubber lies.
 float stone=soft2d(vRoad.xy*75.);
 float bare=close*close*(1.-.6*groove*amount);
 diffuseColor.rgb*=1.+(stone-.5)*.34*bare+.5*smoothstep(.93,.99,stone)*bare;
 diffuseColor.rgb*=(1.-.38*wet)*(1.-.66*roof*lamps);
 `,
        )
        .replace("#include <aomap_fragment>", underCar)
        .replace("#include <fog_fragment>", veilOver)
        .replace(
          "#include <opaque_fragment>",
          `
 // Low light skims off the asphalt when you drive towards the sun, and a wet
 // road mirrors the sky.
 vec3 look=normalize(vWorld-cameraPosition);
 float graze=pow(1.-abs(look.y),10.);
 float facing=pow(max(0.,dot(normalize(look.xz),toSun)),4.);
 float lit=clamp(reflectedLight.directDiffuse.g/max(.001,diffuseColor.g*full),0.,1.);
 outgoingLight+=sheen*(1.-roof)*facing*graze*lit*(.75+.5*noise);
 // Rubbered asphalt is smoother, and shows a little of the sky far ahead.
 outgoingLight+=skyline*graze*(1.-roof)*(1.-lamps)*(.035+.075*groove*(.4+amount))*(.7+.6*noise);
 float puddles=smoothstep(.35,.75,noise2d(vec2(d*.05,across*.5)));
 outgoingLight=mix(outgoingLight,skyline*.9,wet*pow(1.-abs(look.y),4.)*(.3+.45*puddles));
 #include <opaque_fragment>`,
        );
  };
  const road = new T.Mesh(geometry, mat);
  road.receiveShadow = true;
  return road;
}

/**
 * Wooded hills on the skyline: mottled treetops, paler the further off, with
 * bare `rock` in bands across the upper slopes where a circuit has it.
 */
function ridgeMaterial(
  color: T.Color,
  rock: T.Color | null,
  light: Lighting,
  thick = 1,
) {
  const { fog, fogDensity } = light;
  const mat = new T.MeshBasicMaterial({
    fog: false,
    side: T.DoubleSide,
    color,
  });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, veilUniforms(light), grainUniforms);
    shader.uniforms.haze = { value: fog };
    shader.uniforms.rock = { value: rock ?? color };
    shader.uniforms.bare = { value: rock ? 1 : 0 };
    // As hazy as the scene's own fog makes a tree 1.8 km away, but never
    // lost in it, since the hills stand further off.
    shader.uniforms.murk = {
      value: thick * Math.min(9e-4, fogDensity ** 2 * 1800),
    };
    shader.vertexShader =
      "varying vec3 vWorld;\n" +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvWorld=position;",
      );
    shader.fragmentShader =
      `varying vec3 vWorld; uniform vec3 haze,rock; uniform float murk,bare;\n${NOISE}${VEIL}` +
      shader.fragmentShader.replace(
        "#include <color_fragment>",
        `vec2 slope=vec2(vWorld.x+vWorld.z*.6,vWorld.y*2.2-vWorld.z*.3);
 if(bare>.5){
 float along=vWorld.x+vWorld.z;
 float ledge=noise2d(vec2(along*.004,vWorld.y*.03))*.6+noise2d(vec2(along*.021,vWorld.y*.09))*.4;
 float crag=smoothstep(.42,.62,ledge+.0009*(vWorld.y-120.));
 vec3 stone=rock*(.6+.6*noise2d(vec2(along*.05,vWorld.y*.022)));
 diffuseColor.rgb=mix(diffuseColor.rgb,stone,crag);
 }
 diffuseColor.rgb*=.84+.2*noise2d(slope*.012)+.13*noise2d(slope*.09);
 diffuseColor.rgb=mix(haze,diffuseColor.rgb,exp(-length(vWorld-cameraPosition)*murk));
 diffuseColor.rgb=veiled(diffuseColor.rgb,vWorld);`,
      );
  };
  return mat;
}

export function landscape(
  scene: T.Scene,
  detail: Circuit,
  gates: Gate[],
  roadside: (m: number, s: "L" | "R", o: number) => T.Vector3,
  random: () => number,
  light: Lighting,
  shade: CarShade,
) {
  const sky = new T.Mesh(
    new T.SphereGeometry(5400, 32, 24),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      uniforms: {
        top: { value: light.sky.top },
        mid: { value: light.sky.mid },
        horizon: { value: light.sky.horizon },
        glow: { value: light.sky.glow },
        sun: { value: light.sun },
        cloud: { value: light.cloud },
        day: { value: 1 - light.lamps },
        disc: { value: light.disc },
        ...grainUniforms,
      },
      vertexShader: `varying vec3 dir;
 void main(){dir=position;gl_Position=projectionMatrix*viewMatrix*vec4(position+cameraPosition,1.);}`,
      fragmentShader: `varying vec3 dir;
 uniform vec3 top,mid,horizon,glow,sun; uniform float cloud,day,disc;
 ${NOISE}
 void main(){
 vec3 n=normalize(dir);
 float h=max(0.,n.y);
 vec3 c=mix(horizon,mid,smoothstep(.0,.16,h));
 c=mix(c,top,smoothstep(.08,.62,h));
 if(cloud>.05){
 vec2 p=n.xz/(h+.09)*.9;
 float puffs=noise2d(p)*.5+noise2d(p*2.3+7.)*.28+noise2d(p*5.1)*.14+noise2d(p*11.)*.08;
 float cover=smoothstep(.72-.42*cloud,.95-.35*cloud,puffs)*smoothstep(.02,.16,h);
 c=mix(c,mix(horizon*1.06,horizon*.72,smoothstep(.45,.95,puffs)*cloud),cover*.8);
 }
 // High, thin streaks even on a clear day.
 vec2 far=n.xz/(h+.22);
 float streaks=noise2d(far*vec2(1.1,3.4)+3.)*.55+noise2d(far*vec2(3.,9.)+far.yx)*.3+noise2d(far*vec2(9.,21.))*.15;
 c=mix(c,c*.55+horizon*.52,smoothstep(.45,.95,streaks)*.55*day*smoothstep(.03,.2,h));
 float near=max(0.,dot(n,normalize(sun)));
 float level=max(0.,dot(normalize(vec3(n.x,.0001,n.z)),normalize(vec3(sun.x,0.,sun.z))));
 c+=glow*(.16*pow(near,5.)+.35*pow(near,60.)+.13*pow(level,4.)*(1.-smoothstep(0.,.4,h)));
 // The sun itself, far brighter than the screen can show, for the lens.
 c+=glow*disc*(.5*pow(near,900.)+24.*smoothstep(.99992,.99997,near));
 gl_FragColor=vec4(c,1.);
 #include <colorspace_fragment>
 }`,
    }),
  );
  sky.renderOrder = -2;
  scene.add(sky);
  const { ridge, hills, axis, rock, woods, haze, rough = 1 } = detail.terrain;
  const lit = (ink: string) =>
    new T.Color(ink).multiply(
      light.sunColor
        .clone()
        .multiplyScalar(light.sunIntensity * 0.5)
        .add(light.hemi[0].clone().multiplyScalar(light.hemi[2]))
        .multiplyScalar(1 / Math.PI),
    );
  const ridges = ridgeMaterial(
    lit(woods ?? "#4d6134"),
    rock ? lit(rock) : null,
    light,
    haze,
  );
  for (let layer = 0; layer < 3; layer++) {
    const vertices: number[] = [],
      indices: number[] = [];
    const scale = 1.45 - 0.206 * layer;
    for (let i = 1; i < ridge.length; i++) {
      const a = ridge[i - 1],
        b = ridge[i];
      const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 8);
      for (let j = 0; j < n; j++) {
        const [x, z, height] = a.map(
          (v, k) => (v + ((b[k] - v) * j) / n) * scale,
        );
        const h =
          height * (0.94 - 0.08 * layer) +
          14 * rough * Math.sin(x * 0.021 + z * 0.014 + layer * 4) +
          6 * rough * Math.sin(x * 0.044 - z * 0.028) +
          random() * 6;
        vertices.push(x, -300, z, x, h, z);
      }
    }
    for (let i = 0; i < vertices.length / 3; i += 2) {
      const j = (i + 2) % (vertices.length / 3);
      indices.push(i, i + 1, j, j, i + 1, j + 1);
    }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
    g.setIndex(indices);
    scene.add(new T.Mesh(g, ridges));
  }
  // A coarse elevation field blends neighbouring parts of the circuit.
  // Cut the ground back under the ribbon so the crests stay clear.
  // Ground level at a crossing comes from the lower road.
  const samples = gates.filter(
    (_, i) => i % 9 === 0 && !detail.decks?.some(([a, b]) => i >= a && i <= b),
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
  const bumps = hills.map(([m, s, o, h, r]) => ({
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
  scene.add(land);
  return (x: number, z: number) =>
    positions[
      3 * (Math.round((z - z0) / step) * nx + Math.round((x - x0) / step)) + 1
    ];
}
