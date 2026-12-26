import * as T from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";

/** Trees draw their crowns on this layer, flat, for the view from above. */
export const CANOPY_LAYER = 3;
/** Far enough up that no material shows its close detail or its haze. */
const ABOVE_M = 100_000;
/** How far round a place something can keep the sky off it, metres. */
const REACH_M = 70;

/**
 * Light that has already bounced once. The circuit is seen from above, lit by
 * its sun and with its shadows, which gives the light each patch of ground
 * sends back up. `bouncedAt` is that light at a place, blurred over `wide`
 * metres. `skyLight` is what a face there gets from the sky and from its
 * surroundings together, in place of a hemisphere light's one ground colour.
 * Goes after a `vWorld` varying; add `bounceLight().uniforms`.
 */
export const BOUNCE = `
 uniform sampler2D bounceMap,skyShare; uniform vec4 bounceView; uniform vec2 bounceScale;
 vec2 bounceUv(vec2 at){return (at-bounceView.xy)*bounceView.zw;}
 vec3 bouncedAt(vec2 at,float wide){return textureLod(bounceMap,bounceUv(at),log2(max(1.,wide*bounceScale.x))).rgb;}
 /** How much of the sky a place sees, and what its surroundings send it. */
 vec4 surroundingsAt(vec3 p,vec3 n){
 vec2 uv=bounceUv(p.xz+n.xz*2.5);
 vec4 s=textureLod(skyShare,uv,0.);
 float up=p.y-bounceScale.y-textureLod(bounceMap,uv,0.).a;
 // Above its surroundings it sees more, and under a roof or a bridge little.
 s.a=mix(mix(s.a,1.,smoothstep(1.,24.,up)),.55,smoothstep(-1.6,-3.6,up));
 return s;
 }
 /** 1 under a roof, where the map shows the sunlit top of it instead of what
 * lies below. Its own underside counts for a part. */
 float roofedOver(vec3 p,vec3 n){
 float up=p.y-bounceScale.y-textureLod(bounceMap,bounceUv(p.xz),0.).a;
 return max(smoothstep(-1.6,-3.6,up),.6*step(n.y,-.5)*step(up,-.1));
 }
 vec3 skyLight(vec3 sky,vec3 n,vec3 p){
 vec4 s=surroundingsAt(p,n);
 float over=.5+.5*n.y;
 vec3 back=s.rgb*over+bouncedAt(p.xz+n.xz*2.2,4.)*(1.-over);
 return sky*over*s.a+3.1416*back*(1.-.65*roofedOver(p,n));
 }
`;

const HEMISPHERE =
  "getHemisphereLightIrradiance( hemisphereLights[ i ], geometryNormal )";

/** Lights a material by `skyLight`. Call it after `castFar()`. */
export function bounced(shader: { fragmentShader: string }) {
  const { lights_fragment_begin } = T.ShaderChunk;
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <lights_fragment_begin>", lights_fragment_begin)
    .replace(
      HEMISPHERE,
      "skyLight( hemisphereLights[ i ].skyColor, inverseTransformDirection( geometryNormal, viewMatrix ), vWorld )",
    );
}

const VERTEX =
  "varying vec2 vUv; void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}";

const plain = (rgba: [number, number, number, number]) => {
  const map = new T.DataTexture(
    Float32Array.from(rgba),
    1,
    1,
    T.RGBAFormat,
    T.FloatType,
  );
  map.needsUpdate = true;
  return map;
};

export function bounceLight(renderer: T.WebGLRenderer) {
  const px = matchMedia("(pointer: coarse)").matches ? 1024 : 2048;
  const target = (size: number, mips: boolean, depth = false) =>
    new T.WebGLRenderTarget(size, size, {
      type: T.HalfFloatType,
      generateMipmaps: mips,
      minFilter: mips ? T.LinearMipmapLinearFilter : T.LinearFilter,
      depthBuffer: depth,
      depthTexture: depth ? new T.DepthTexture(size, size, T.FloatType) : null,
    });
  const ground = target(px, true),
    share = target(px / 2, false);
  // Until it is baked: open sky everywhere, over ground that sends nothing.
  const blank = [plain([0, 0, 0, -9999]), plain([0, 0, 0, 1])];
  const uniforms = {
    bounceMap: { value: blank[0] as T.Texture },
    skyShare: { value: blank[1] as T.Texture },
    /** Where the map starts, and one over how far it reaches. */
    bounceView: { value: new T.Vector4(0, 0, 1, 1) },
    /** Pixels to a metre, and the height its heights count from. */
    bounceScale: { value: new T.Vector2(1, 0) },
  };
  return {
    uniforms,
    /** Call once the circuit stands and `farShade()` has its shadows. */
    bake(scene: T.Scene, points: T.Vector3[]) {
      const box = new T.Box3().setFromPoints(points).expandByScalar(130);
      const middle = box.getCenter(new T.Vector3()),
        size = box.getSize(new T.Vector3());
      const half = Math.max(size.x, size.z) / 2;
      const camera = new T.OrthographicCamera(
        -half,
        half,
        half,
        -half,
        ABOVE_M - 250,
        ABOVE_M + size.y,
      );
      // North of the picture is towards -z, as the shader's rows run.
      camera.up.set(0, 0, 1);
      camera.position.set(middle.x, middle.y + ABOVE_M, middle.z);
      camera.lookAt(middle);
      camera.updateMatrixWorld();

      const seen = target(px, false, true),
        crowns = target(px / 2, false, true);
      const previous = renderer.getRenderTarget();
      const clear = renderer.getClearColor(new T.Color()),
        alpha = renderer.getClearAlpha();
      const fog = scene.fog;
      scene.fog = new T.FogExp2(0, 0);
      renderer.setClearColor(0, 0);
      renderer.setRenderTarget(seen);
      renderer.render(scene, camera);

      const swapped: [T.Mesh, T.Material][] = [];
      scene.traverse((part) => {
        if (part instanceof T.Mesh && part.userData.canopy) {
          swapped.push([part, part.material as T.Material]);
          part.material = part.userData.canopy;
          part.layers.enable(CANOPY_LAYER);
        }
      });
      camera.layers.set(CANOPY_LAYER);
      renderer.setRenderTarget(crowns);
      renderer.render(scene, camera);
      for (const [mesh, material] of swapped) mesh.material = material;
      scene.fog = fog;
      renderer.setClearColor(clear, alpha);

      const across = 2 * half;
      const heights = {
        near: { value: camera.near },
        deep: { value: camera.far - camera.near },
      };
      const height = `uniform float near,deep;
 float heightOf(float z){return ${ABOVE_M.toFixed(1)}-near-z*deep;}`;
      const quad = new FullScreenQuad();
      const run = (material: T.ShaderMaterial, to: T.WebGLRenderTarget) => {
        quad.material = material;
        renderer.setRenderTarget(to);
        quad.render(renderer);
        material.dispose();
      };
      // The camera looks down with +x to its left: turn the picture back.
      const pass = (fragmentShader: string, more: Record<string, T.IUniform>) =>
        new T.ShaderMaterial({
          depthTest: false,
          depthWrite: false,
          blending: T.NoBlending,
          vertexShader: VERTEX,
          fragmentShader,
          uniforms: { ...heights, ...more },
        });
      run(
        pass(
          `varying vec2 vUv; uniform sampler2D lit,depth; ${height}
 void main(){
 vec2 at=vec2(1.-vUv.x,vUv.y);
 // Lamps and the glints of a low sun are not what lights a verge.
 gl_FragColor=vec4(min(texture2D(lit,at).rgb,vec3(1.2)),heightOf(texture2D(depth,at).r));
 }`,
          {
            lit: { value: seen.texture },
            depth: { value: seen.depthTexture },
          },
        ),
        ground,
      );
      run(
        pass(
          `varying vec2 vUv; uniform sampler2D ground,crowns,crownDepth; uniform float across; ${height}
 void main(){
 float here=texture2D(ground,vUv).a;
 vec2 own=vec2(1.-vUv.x,vUv.y);
 vec3 light=vec3(0.); float open=0.;
 float spin=6.2832*fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))/16.;
 for(int i=0;i<16;i++){
 float a=float(i)*.3927+spin; vec2 way=vec2(cos(a),sin(a));
 float shut=0.;
 for(int k=0;k<11;k++){
 float r=1.6*pow(${(REACH_M / 1.6).toFixed(2)},(float(k)+.5)/11.);
 vec2 at=vUv+way*r/across;
 float lod=log2(max(1.,r*.22*float(textureSize(ground,0).x)/across));
 vec4 g=textureLod(ground,at,lod);
 vec2 turned=vec2(1.-at.x,at.y);
 vec4 crown=texture2D(crowns,turned);
 float tall=max(0.,g.a-here); float s=tall/length(vec2(tall,r)); s*=s;
 if(s>shut){light+=g.rgb*.6*(s-shut); shut=s;}
 if(crown.a>.3){
 // Leaves let some of the sky through.
 tall=max(0.,heightOf(texture2D(crownDepth,turned).r)-here); s=tall/length(vec2(tall,r)); s*=s*.82;
 if(s>shut){light+=crown.rgb*(s-shut); shut=s;}
 }
 }
 open+=1.-shut;
 }
 float under=texture2D(crowns,own).a>.3?.55:1.;
 gl_FragColor=vec4(light/16.,max(.12,open/16.*under));
 }`,
          {
            ground: { value: ground.texture },
            crowns: { value: crowns.texture },
            crownDepth: { value: crowns.depthTexture },
            across: { value: across },
          },
        ),
        share,
      );
      renderer.setRenderTarget(previous);
      quad.dispose();
      for (const used of [seen, crowns]) {
        used.depthTexture!.dispose();
        used.dispose();
      }
      uniforms.bounceMap.value = ground.texture;
      uniforms.skyShare.value = share.texture;
      uniforms.bounceView.value.set(
        middle.x - half,
        middle.z - half,
        1 / across,
        1 / across,
      );
      uniforms.bounceScale.value.set(px / across, middle.y);
    },
    dispose() {
      for (const map of [...blank, ground, share]) map.dispose();
    },
  };
}
export type BounceLight = ReturnType<typeof bounceLight>["uniforms"];
