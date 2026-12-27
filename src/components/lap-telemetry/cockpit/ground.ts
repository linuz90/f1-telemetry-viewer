import * as T from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import { seeded } from "./world";

const TILE_PX = 1024;
/** Metres each tile covers before it repeats. */
export const GROUND = {
  grass: { layer: 0, metres: 2.4 },
  gravel: { layer: 1, metres: 1.5 },
  asphalt: { layer: 2, metres: 0.95 },
  concrete: { layer: 3, metres: 2.6 },
};

/**
 * Reads what the ground is made of, close up: x is brightness against the
 * tile's own average, y how warm the colour is (0 for as painted), zw the way
 * the surface leans. Take the derivatives outside any branch. Add `groundMap`
 * and `groundMean` to the uniforms.
 */
export const GROUND_AT = `
 uniform highp sampler2DArray groundMap; uniform vec4 groundMean[4];
 vec4 groundAt(vec2 at,vec2 dx,vec2 dy,float layer){
 vec4 t=textureGrad(groundMap,vec3(at,layer),dx,dy), mean=groundMean[int(layer)];
 return vec4(t.r/mean.r,t.g-mean.g,(t.ba-mean.ba)*2.);
 }`;

/**
 * Asphalt from a hand's breadth to a hundred metres. `asphaltAt` is the stones,
 * read as `groundAt` is: three patches of the tile, each turned and shifted
 * its own way, share every spot, so nothing comes round twice. `cloudy` is
 * the unevenness of a laid road, about 0. Goes after `NOISE` and `GROUND_AT`, outside branches.
 */
export const ASPHALT = `
 vec4 aggregate(vec2 at,vec2 cell,vec2 dx,vec2 dy){
 float a=6.2832*hash2(cell+vec2(19.,43.)); mat2 turn=mat2(cos(a),sin(a),-sin(a),cos(a));
 vec4 t=groundAt(turn*at+vec2(hash2(cell),hash2(cell+vec2(71.,113.))),turn*dx,turn*dy,${GROUND.asphalt.layer}.);
 return vec4(t.x-1.,t.y,t.zw*turn);
 }
 vec4 asphaltAt(vec2 ground,float away){
 vec2 at=ground/${GROUND.asphalt.metres.toFixed(2)}, dx=dFdx(at), dy=dFdy(at);
 // Once the stones are too fine to resolve, use their average.
 float detail=1.-smoothstep(45.,95.,away);
 if(detail<=0.) return vec4(1.,0.,0.,0.);
 vec2 grid=vec2(at.x-at.y*.57735,at.y*1.1547)*1.37;
 vec2 cell=floor(grid), f=fract(grid);
 float upper=step(1.,f.x+f.y);
 vec3 weights=vec3(abs(1.-f.x-f.y),mix(f,1.-f.yx,upper));
 // Preserve the contrast of the stone chips through the crossfade.
 weights=normalize(weights*weights*weights)*detail;
 return vec4(1.,0.,0.,0.)
 +weights.x*aggregate(at,cell+upper,dx,dy)
 +weights.y*aggregate(at,cell+vec2(1.,0.),dx,dy)
 +weights.z*aggregate(at,cell+vec2(0.,1.),dx,dy);
 }
 // Each octave is turned against the last, or their lattices line up and the
 // road looks woven.
 float cloudy(vec2 p){
 const mat2 turn=mat2(.7986,.6018,-.6018,.7986);
 float s=soft2d(p*.057)*.3; p=turn*p;
 s+=soft2d(p*.171+7.)*.26; p=turn*p;
 s+=soft2d(p*.63+3.)*.2; p=turn*p;
 s+=soft2d(p*2.3+11.)*.13; p=turn*p;
 return s+soft2d(p*8.7+5.)*.11-.5;
 }`;

const VERTEX =
  "varying vec2 vUv; void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}";

/** A patch of lawn from straight above: some sixty thousand blades, each
 * lighter towards its tip and leaning its own way, with a few gone to straw. */
function lawn() {
  const random = seeded(3);
  const metres = GROUND.grass.metres;
  const at: number[] = [],
    blade: number[] = [];
  for (let i = 0; i < 46000; i++) {
    const x = random(),
      y = random();
    // Blades of one tuft lie much the same way.
    const swirl =
      Math.sin(x * 12.566 + 1) * Math.cos(y * 12.566) * 2.2 +
      Math.sin((x + y) * 25.13) * 0.9;
    const turn = swirl + (random() - 0.5) * 3.4,
      long = (0.022 + 0.05 * random()) / metres,
      wide = (0.0021 + 0.0016 * random()) / metres;
    const straw = random() < 0.075 ? 1 : 0;
    const z = random();
    const bright = (0.62 + 0.5 * random()) * (straw ? 1.35 : 1);
    const dx = Math.cos(turn) * long,
      dy = Math.sin(turn) * long;
    for (const ox of [-1, 0, 1])
      for (const oy of [-1, 0, 1]) {
        const px = x + ox,
          py = y + oy;
        if (px < -0.04 || px > 1.04 || py < -0.04 || py > 1.04) continue;
        at.push(px, py, z, bright);
        blade.push(dx, dy, wide, straw);
      }
  }
  const g = new T.InstancedBufferGeometry();
  g.setAttribute(
    "position",
    new T.Float32BufferAttribute(
      [-1, 0, 0, 1, 0, 0, 0.75, 0.6, 0, -0.75, 0.6, 0, 0, 1, 0],
      3,
    ),
  );
  g.setIndex([0, 1, 2, 0, 2, 3, 3, 2, 4]);
  g.setAttribute("at", new T.InstancedBufferAttribute(new Float32Array(at), 4));
  g.setAttribute(
    "blade",
    new T.InstancedBufferAttribute(new Float32Array(blade), 4),
  );
  const mesh = new T.Mesh(
    g,
    new T.ShaderMaterial({
      side: T.DoubleSide,
      blending: T.NoBlending,
      vertexShader: `attribute vec4 at,blade; varying vec4 vInk; varying float vSide;
 void main(){
 vec2 long_=blade.xy, side=normalize(vec2(-long_.y,long_.x))*blade.z;
 vec2 p=at.xy+long_*position.y+side*position.x;
 vSide=position.x;
 vec2 lean=normalize(long_)*mix(.25,.62,position.y);
 // Dark at the root, where the next blade shades it.
 vInk=vec4(at.w*mix(.2,1.,pow(position.y,.8))*mix(.55,1.,at.z),blade.w,lean);
 gl_Position=vec4(p*2.-1.,1.-1.9*(at.z*.6+position.y*.35),1.);
 }`,
      fragmentShader: `varying vec4 vInk; varying float vSide;
 void main(){
 vec2 side=normalize(vec2(-vInk.w,vInk.z)+1e-5)*vSide*.3;
 gl_FragColor=vec4(vInk.x*.62,.5+.3*vInk.y+.06*(vInk.x-.6),(vInk.zw+side)*.5+.5);
 }`,
    }),
  );
  mesh.frustumCulled = false;
  return mesh;
}

/** Stones of every size, packed: `cobble` gives the nearest one's middle. */
const STONES = `
 vec2 hash(vec2 p){
 uvec2 q=uvec2(ivec2(p))*uvec2(1597334673u,3812015801u); uint n=(q.x^q.y)*1597334673u;
 return vec2(uvec2(n,n*3812015801u))/4294967295.;
 }
 float smooth2(vec2 p,float f){
 p*=f; vec2 i=floor(p),r=fract(p),u=r*r*(3.-2.*r);
 return mix(mix(hash(mod(i,f)).x,hash(mod(i+vec2(1.,0.),f)).x,u.x),mix(hash(mod(i+vec2(0.,1.),f)).x,hash(mod(i+1.,f)).x,u.x),u.y);
 }
 // xy points away from the middle, z is how far inside its edge, w a number of its own.
 vec4 cobble(vec2 p,float f){
 p*=f; vec2 i=floor(p),r=fract(p); float d=9.,e=9.; vec2 to=vec2(0.),id=vec2(0.);
 for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){
 vec2 o=vec2(x,y), h=hash(mod(i+o,f)+f*7.); vec2 c=o+.12+.76*h-r;
 // Each a little longer one way than the other.
 float a=h.y*6.28, s=.8+.5*h.x; vec2 q=mat2(cos(a),sin(a),-sin(a),cos(a))*c*vec2(s,1./s);
 float l=dot(q,q); if(l<d){e=d;d=l;to=-c;id=mod(i+o,f)+3.;} else e=min(e,l);
 }
 return vec4(to,sqrt(e)-sqrt(d),hash(id+f).x);
 }`;

function stones() {
  return new T.ShaderMaterial({
    depthTest: false,
    blending: T.NoBlending,
    uniforms: { layer: { value: 0 } },
    vertexShader: VERTEX,
    fragmentShader: `varying vec2 vUv; uniform int layer;
 ${STONES}
 void main(){
 float bright=.5,warm=.5; vec2 lean=vec2(0.);
 if(layer==${GROUND.gravel.layer}){
 // Rounded pebbles: big ones lying among smaller, each a tone of its own.
 bright=.16;
 for(int k=0;k<4;k++){
 float f=k==0?92.:k==1?58.:k==2?41.:27.;
 vec4 c=cobble(vUv+float(k)*.137,f);
 float there=step(k==0?0.:k==1?.35:k==2?.62:.8,c.w), rim=smoothstep(.03,.2,c.z);
 float own=fract(c.w*47.);
 if(there*rim>.0){
 float dome=1.-dot(c.xy,c.xy)*1.6;
 bright=mix(bright*.72,(.42+.62*own*own+.2*own)*(.7+.3*dome)*(.9+.2*smooth2(vUv,256.)),rim);
 warm=mix(warm,.42+.2*fract(c.w*91.),rim);
 lean=mix(lean,c.xy*1.25,rim);
 }
 }
 bright*=.62;
 }else if(layer==${GROUND.asphalt.layer}){
 // Crushed stone bound in bitumen, worn level by traffic.
 bright=.3+.12*smooth2(vUv,300.);
 for(int k=0;k<3;k++){
 float f=k==0?230.:k==1?150.:96.;
 vec4 c=cobble(vUv+float(k)*.211,f);
 float own=fract(c.w*53.), there=step(k==0?.2:k==1?.45:.66,c.w), rim=smoothstep(.02,.16,c.z)*there;
 bright=mix(bright*mix(1.,.8,there*(1.-rim)),.3+.5*own+.34*step(.9,own),rim*.85);
 warm=mix(warm,.4+.2*fract(c.w*17.),rim*.6);
 lean=mix(lean,c.xy*.62+(vec2(fract(c.w*7.),fract(c.w*29.))-.5)*.4,rim*.8);
 }
 bright*=.75;
 }else{
 // Cast concrete: cloudy, with a few holes where air was caught.
 float cloudy=smooth2(vUv,6.)*.45+smooth2(vUv+.3,17.)*.3+smooth2(vUv,61.)*.25;
 vec4 hole=cobble(vUv,54.);
 float pit=step(.86,hole.w)*(1.-smoothstep(.05,.13+.15*fract(hole.w*31.),length(hole.xy)));
 bright=(.62+.42*(cloudy-.5)+.16*(smooth2(vUv,340.)-.5))*(1.-.6*pit);
 warm=.5+.1*(smooth2(vUv+.7,9.)-.5);
 lean=vec2(smooth2(vUv,120.)-.5,smooth2(vUv+.4,120.)-.5)*.35+hole.xy*pit*2.;
 }
 gl_FragColor=vec4(bright,warm,clamp(lean*.5+.5,0.,1.));
 }`,
  });
}

/** Bakes the four tiles into one texture. Everything near the car reads it. */
export function bakeGround(renderer: T.WebGLRenderer) {
  const target = new T.WebGLArrayRenderTarget(TILE_PX, TILE_PX, 4, {
    generateMipmaps: true,
    minFilter: T.LinearMipmapLinearFilter,
    magFilter: T.LinearFilter,
    wrapS: T.RepeatWrapping,
    wrapT: T.RepeatWrapping,
    anisotropy: 8,
  });
  const previous = renderer.getRenderTarget();
  const color = renderer.getClearColor(new T.Color()),
    alpha = renderer.getClearAlpha();
  const grass = lawn();
  renderer.setClearColor(
    new T.Color().setRGB(0.09, 0.62, 0.5, T.LinearSRGBColorSpace),
    0.5,
  );
  renderer.setRenderTarget(target, GROUND.grass.layer);
  renderer.render(grass, new T.Camera());
  renderer.setClearColor(color, alpha);
  const material = stones();
  const quad = new FullScreenQuad(material);
  for (const { layer } of [GROUND.gravel, GROUND.asphalt, GROUND.concrete]) {
    material.uniforms.layer.value = layer;
    renderer.setRenderTarget(target, layer);
    quad.render(renderer);
  }
  // Each tile's average, read back once here rather than at every pixel.
  const averages = new T.WebGLRenderTarget(4, 1, { depthBuffer: false });
  const average = new T.ShaderMaterial({
    depthTest: false,
    blending: T.NoBlending,
    uniforms: { map: { value: target.texture } },
    vertexShader: VERTEX,
    fragmentShader: `uniform highp sampler2DArray map; varying vec2 vUv;
 void main(){gl_FragColor=textureLod(map,vec3(.5,.5,floor(vUv.x*4.)),12.);}`,
  });
  quad.material = average;
  renderer.setRenderTarget(averages);
  quad.render(renderer);
  const bytes = new Uint8Array(16);
  renderer.readRenderTargetPixels(averages, 0, 0, 4, 1, bytes);
  averages.dispose();
  average.dispose();
  renderer.setRenderTarget(previous);
  grass.geometry.dispose();
  (grass.material as T.Material).dispose();
  material.dispose();
  quad.dispose();
  return {
    uniforms: {
      groundMap: { value: target.texture },
      groundMean: {
        value: [0, 4, 8, 12].map((i) =>
          new T.Vector4().fromArray(bytes, i).divideScalar(255),
        ),
      },
    },
    dispose: () => target.dispose(),
  };
}
