import * as T from "three";
import { stand } from "./car";
import { weld } from "./finish";
import { ghostBody } from "./ghostBody";
import { bakeOpenness } from "./shade";
import {
  FAR_SHADE,
  FIELD_SHADE,
  SOFT_SUN,
  type FarShade,
  type FieldShade,
} from "./sunshade";
import { OVERLAY } from "./world";
import type { CarDesign } from "./design";
import type { CarSpec, CoachFrame } from "../../../analysis/lapCoach";

/** After the racing lines, which show through it and lie in its shadow, and
 * before the rain. */
const ORDER = 2.5;

/** Running level, parts of the ghost cross your eyes: those dissolve, so the
 * rest can stay in view without blocking the road. */
const NEAR = "smoothstep(.8,3.,vViewPosition.z)";

/**
 * The comparison lap's car: a real one in the lap's colour, see-through and
 * edged in light. Only its outermost surface is drawn, or it would show its
 * own insides rather than the road behind it.
 */
export function makeGhost(
  renderer: T.WebGLRenderer,
  accent: string,
  env: T.Texture,
  spec: CarSpec,
  design: CarDesign,
) {
  const paint = new T.MeshStandardMaterial({
    vertexColors: true,
    envMap: env,
    transparent: true,
    depthWrite: false,
    // The ghost keeps pace with you, so the lens must not smear it as it does
    // the road: it clears the alpha that marks what moves.
    blending: T.CustomBlending,
    blendSrc: T.SrcAlphaFactor,
    blendDst: T.OneMinusSrcAlphaFactor,
    blendSrcAlpha: T.ZeroFactor,
    blendDstAlpha: T.ZeroFactor,
  });
  // Read inside the triangle: at the middle of a pixel that a thin one only
  // touches, colours overshoot to below black and gloss to a mirror.
  const given =
    "centroid varying float vRough,vWeave,vOpen; centroid varying vec3 vColor;\n";
  paint.onBeforeCompile = (shader) => {
    shader.uniforms.accent = { value: new T.Color(accent) };
    shader.vertexShader =
      "attribute vec2 finish; attribute float open;\n" +
      shader.vertexShader
        .replace("#include <color_pars_vertex>", given)
        .replace(
          "#include <begin_vertex>",
          "#include <begin_vertex>\nvRough=finish.x; vWeave=finish.y; vOpen=open;",
        );
    shader.fragmentShader =
      "uniform vec3 accent;\n" +
      shader.fragmentShader
        .replace("#include <color_pars_fragment>", given)
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
 // Carbon and rubber take some of the lap's colour, so the car stays one thing.
 diffuseColor.rgb+=accent*.012;`,
        )
        .replace(
          "#include <roughnessmap_fragment>",
          "float roughnessFactor=min(vRough,1.);",
        )
        .replace(
          "#include <lights_fragment_begin>",
          `#include <lights_fragment_begin>
 // The sky already comes with the reflections.
 irradiance=vec3(0.);`,
        )
        .replace(
          "#include <aomap_fragment>",
          `reflectedLight.indirectDiffuse*=vOpen;
 reflectedLight.indirectSpecular*=smoothstep(.12,.8,vOpen);
 reflectedLight.directDiffuse*=smoothstep(0.,.5,vOpen);
 reflectedLight.directSpecular*=smoothstep(.1,.6,vOpen);`,
        )
        .replace(
          "#include <opaque_fragment>",
          `// Light along its outline, but little on carbon and none in its hollows:
 // glowing, its many small vanes would only clutter it.
 float edge=pow(max(0.,1.-abs(dot(normal,normalize(vViewPosition)))),3.5)*smoothstep(.25,.75,vOpen)*(1.-.8*vWeave);
 outgoingLight+=accent*edge*.6+vColor*.1*vOpen;
 if(vRough>1.5) outgoingLight=vColor*1.5;
 // The road shows through its tyres most, and hardly where it is dark for
 // being deep.
 float solid=vRough>.9?.97:mix(mix(.8,.87,smoothstep(.05,.4,max(vColor.r,vColor.b))),.9,vWeave);
 diffuseColor.a*=mix(solid,.96,edge)*${NEAR};
 if(diffuseColor.a<.01) discard;
 #include <opaque_fragment>`,
        );
  };
  // Settles which surface is in front before any paint goes on.
  const front = new T.MeshBasicMaterial({
    transparent: true,
    colorWrite: false,
    alphaToCoverage: true,
    // Phones may place the same vertex a hair apart in two shaders.
    polygonOffset: true,
    polygonOffsetFactor: 0.1,
    polygonOffsetUnits: 16,
  });
  front.onBeforeCompile = (shader) => {
    shader.vertexShader =
      "varying vec3 vViewPosition;\n" +
      shader.vertexShader.replace(
        "#include <project_vertex>",
        "#include <project_vertex>\nvViewPosition=-mvPosition.xyz;",
      );
    // What dissolves gives way to the parts behind it, a sample at a time. The
    // grain hides the steps between samples; past it every sample counts.
    shader.fragmentShader =
      "varying vec3 vViewPosition;\n" +
      shader.fragmentShader.replace(
        "#include <opaque_fragment>",
        `#include <opaque_fragment>
 float grain=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
 gl_FragColor.a=${NEAR}*1.24-.24*grain;`,
      );
  };
  const { root, steered } = ghostBody(accent, paint, spec, design);
  weld(root);
  bakeOpenness(renderer, root, new T.Vector3(0, 0.5, -0.82), 2.75);
  const parts: T.Mesh[] = [];
  root.traverse((part) => {
    if (part instanceof T.Mesh) parts.push(part);
  });
  for (const part of parts) {
    part.renderOrder = ORDER + 0.2;
    const shape = new T.Mesh(part.geometry, front);
    shape.renderOrder = ORDER + 0.1;
    part.parent!.add(shape);
  }

  const shadow = contactShadow(spec);
  root.add(shadow);
  root.visible = false;
  return {
    root,
    update(p: NonNullable<CoachFrame["ghost"]>) {
      root.visible = p.opacity > 0;
      if (!root.visible) return;
      stand(root, steered, p);
      paint.opacity = shadow.material.opacity = p.opacity;
    },
  };
}

/** The dark of the sky a car hides from the road under it. With `shade`, from a
 * scene that also draws the cars' sun shadows, it gives way where the sun
 * gets in: there the sky is only a small part of the light. */
export function contactShadow(spec: CarSpec, shade?: FieldShade & FarShade) {
  // The road under a car is dark in any light, and without that it floats.
  const under = new T.MeshBasicMaterial({
    color: "#000000",
    ...OVERLAY,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -40,
  });
  under.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shade);
    shader.vertexShader =
      "varying vec2 vAt; varying vec3 vWorld;\n" +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvAt=position.xz; vWorld=(modelMatrix*vec4(position,1.)).xyz;",
      );
    shader.fragmentShader =
      `varying vec2 vAt; varying vec3 vWorld;
 ${shade ? FAR_SHADE + SOFT_SUN + FIELD_SHADE : ""}
 // How much of the sky a box over the road hides, softly past its sides.
 float hides(vec2 middle,vec2 half_,float soft){
 vec2 d=max(abs(vec2(abs(vAt.x),vAt.y)-middle)-half_,0.);
 return 1.-smoothstep(0.,soft,length(d));
 }
 ` +
      shader.fragmentShader.replace(
        "#include <color_fragment>",
        `#include <color_fragment>
 float body=max(.8*hides(vec2(0.,.05),vec2(.45,1.3),.5),.5*hides(vec2(0.,-2.9),vec2(.7,.2),.5));
 float tyres=max(hides(vec2(${spec.rearTrack / 2},1.1),vec2(.14,.06),.32),hides(vec2(${spec.frontTrack / 2},-${spec.front}),vec2(.12,.06),.32));
 diffuseColor.a*=1.-(1.-body)*(1.-.75*tyres);
 ${shade ? "diffuseColor.a*=1.-.8*fieldShadow*fieldSun(vWorld)*farSun(vWorld);" : ""}`,
      );
  };
  const shadow = new T.Mesh(
    new T.PlaneGeometry(3.2, 6.4)
      .rotateX(-Math.PI / 2)
      .translate(0, 0.035, -0.8),
    under,
  );
  shadow.renderOrder = ORDER;
  return shadow;
}
