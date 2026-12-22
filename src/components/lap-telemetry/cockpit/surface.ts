import * as T from "three";
import { roadSection, type CoachModel } from "../../../analysis/lapCoach";
import type { Circuit } from "./circuit";
import type { Lighting } from "./lighting";
type Gate = ReturnType<typeof roadSection>;

/** Along-track metres, metres across the worn line and its strength. */
export function asphalt(gates: Gate[], coach: CoachModel, light: Lighting) {
  const positions: number[] = [],
    wear: number[] = [],
    indices: number[] = [];
  for (let i = 0; i <= gates.length; i++) {
    const m = i % gates.length;
    const f = gates[m];
    const { offset, strength } = coach.wear(m);
    for (const x of [f.width / 2, -f.width / 2]) {
      positions.push(f.x + f.nx * x, f.y + f.bank * x, f.z + f.nz * x);
      wear.push(i, x - offset, strength);
    }
    const j = i * 2;
    if (i) indices.push(j - 2, j - 1, j, j, j - 1, j + 1);
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("wear", new T.Float32BufferAttribute(wear, 3));
  geometry.setIndex(indices);
  const mat = new T.MeshBasicMaterial({
    color: light.grade("#2d3d5d"),
    side: T.DoubleSide,
  });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader =
      "attribute vec3 wear; varying vec3 vRoad;\n" +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvRoad=wear;",
      );
    shader.fragmentShader =
      `
 varying vec3 vRoad;
 float hash2(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
 float noise2d(vec2 p){
 vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
 return mix(mix(hash2(i),hash2(i+vec2(1,0)),f.x),mix(hash2(i+vec2(0,1)),hash2(i+vec2(1,1)),f.x),f.y);
 }
 ` +
      shader.fragmentShader.replace(
        "#include <color_fragment>",
        `
 float d=vRoad.x, x=vRoad.y, amount=vRoad.z;
 float noise=noise2d(vec2(d*.066,x*1.6));
 float dry=noise2d(vec2(d*.18,x*9.));
 float haze=1.-smoothstep(.42,2.1,abs(x+.16*(noise-.5)));
 float marks=0.;
 for(int i=0;i<4;i++){
 float r=float(i);
 float drift=(noise2d(vec2(d*.026,r*4.73))-.5)*2.1;
 float width=abs(abs(x+drift)-.81);
 float tyre=1.-smoothstep(.055,.175+fwidth(x),width);
 float pressure=smoothstep(.23,.82,noise2d(vec2(d*.062,r*11.)));
 marks+=tyre*pressure*(.6+.4*dry);
 }
 float wear=(.1+.19*amount)*haze*(.68+.46*noise+.15*dry)+.155*amount*marks;
 diffuseColor.rgb*=1.-min(.56,wear)+.093*(noise2d(vRoad.xy*26.)-.5)+.058*(noise-.5);
 `,
      );
  };
  return new T.Mesh(geometry, mat);
}

export function landscape(
  scene: T.Scene,
  detail: Circuit,
  gates: Gate[],
  roadside: (m: number, s: "L" | "R", o: number) => T.Vector3,
  random: () => number,
  light: Lighting,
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
      },
      vertexShader: `varying vec3 dir;
 void main(){dir=position;gl_Position=projectionMatrix*viewMatrix*vec4(position+cameraPosition,1.);}`,
      fragmentShader: `varying vec3 dir;
 uniform vec3 top,mid,horizon,glow,sun;
 void main(){
 vec3 n=normalize(dir);
 float h=max(0.,n.y);
 vec3 c=mix(horizon,mid,smoothstep(.0,.11,h));
 c=mix(c,top,smoothstep(.05,.4,h));
 vec3 toward=normalize(vec3(sun.x,.04,sun.z));
 c+=glow*.12*pow(max(0.,dot(n,toward)),6.);
 gl_FragColor=vec4(c,1.);
 #include <colorspace_fragment>
 }`,
    }),
  );
  sky.renderOrder = -2;
  scene.add(sky);
  const { ridge, hills, axis } = detail.terrain;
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
          14 * Math.sin(x * 0.021 + z * 0.014 + layer * 4) +
          6 * Math.sin(x * 0.044 - z * 0.028) +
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
    scene.add(
      new T.Mesh(
        g,
        new T.MeshBasicMaterial({
          fog: false,
          side: T.DoubleSide,
          color: light.grade(["#525979", "#394765", "#223449"][layer]),
        }),
      ),
    );
  }
  // A coarse elevation field blends neighbouring parts of the circuit.
  // Cut the ground back under the ribbon so the crests stay clear.
  const samples = gates.filter((_, i) => i % 9 === 0);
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
    indices: number[] = [];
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
        if (d2 < 250 ** 2) {
          const w = Math.exp(-d2 / 12800);
          hs += w * f.y;
          ws += w;
        }
      }
      const d = Math.sqrt(best);
      let h = T.MathUtils.lerp(
        near,
        ws ? hs / ws : near,
        T.MathUtils.smoothstep(d, 20, 78),
      );
      const toward =
        ((x - a.x) * (b.x - a.x) + (z - a.z) * (b.z - a.z)) /
        (axisLength * Math.max(1, Math.hypot(x - a.x, z - a.z)));
      let rise =
        Math.min(13, d * (0.045 + 0.04 * Math.max(0, toward))) +
        2 * Math.sin(x * 0.013) * Math.cos(z * 0.011);
      for (const { p, h, r } of bumps)
        rise += h * Math.exp(-((x - p.x) ** 2 + (z - p.z) ** 2) / (2 * r * r));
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
      positions.push(x, h, z);
      if (i && j) indices.push(k - nx - 1, k - nx, k, k - nx - 1, k, k - 1);
    }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  g.setIndex(indices);
  const mat = new T.MeshBasicMaterial({
    side: T.DoubleSide,
    color: light.grade("#132636"),
  });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader =
      "varying float altitude;\n" +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\naltitude=position.y;",
      );
    shader.fragmentShader =
      "varying float altitude;\n" +
      shader.fragmentShader.replace(
        "#include <color_fragment>",
        `
 float level=altitude/2.;
 float width=abs(fract(level-.5)-.5)/max(fwidth(level),.0001);
 diffuseColor.rgb+=vec3(.005,.031,.038)*(1.-smoothstep(.35,1.4,width));`,
      );
  };
  scene.add(new T.Mesh(g, mat));
  return (x: number, z: number) =>
    positions[
      3 * (Math.round((z - z0) / step) * nx + Math.round((x - x0) / step)) + 1
    ];
}
