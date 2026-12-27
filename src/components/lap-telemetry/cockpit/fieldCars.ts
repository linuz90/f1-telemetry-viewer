import * as T from "three";
import type { CarSpec, CoachFrame } from "../../../analysis/lapCoach";
import { COMPOUND_COLORS } from "../../../constants/colors";
import { transfers, LIVERY } from "./livery";
import { carDetail } from "./carDetail";
import { stand } from "./car";
import { DESIGNS } from "./design";
import { DRIVER_INK } from "./driver";
import { contactShadow } from "./ghost";
import { ghostBody } from "./ghostBody";
import type { createScene } from "./renderer";
import { BOUNCE } from "./bounce";
import { REAL_GROUND } from "./finish";
import { FIELD_SHADE, SOFT_SUN } from "./sunshade";

export interface ReplayPose {
  index: number;
  /** The team's colour, a CSS colour. */
  color: string;
  /** The race number on the car. */
  number?: number;
  /** The tyres' visual compound, a key of `COMPOUND_COLORS`. */
  compound?: string;
  /** Map metres, heading in radians from +X towards +Z. */
  x: number;
  z: number;
  heading: number;
  /** Where it pointed a moment ago, for the camera that follows it. */
  trail: number;
  /** Lap distance, and metres driven since the first lap began. */
  d: number;
  travelled: number;
  pitOutLap?: boolean;
  speed: number;
  steer: number;
  gear: number;
  throttle: number;
  brake: number;
  rpm?: number;
  /** 0 to 1, when recorded. */
  battery?: number;
  ersMode?: number;
  /** Elapsed lap seconds, when recorded. */
  time?: number;
}

type Scene = ReturnType<typeof createScene>;

/** A single shell and a single bake for the grid. White marks the panels
 * that take the driver's colour, leaving tyres, carbon and trim alone. */
export function fieldCars(stage: Scene, spec: CarSpec) {
  const printMap = transfers();
  const material = new T.MeshPhysicalMaterial({
    clearcoat: 0.8,
    clearcoatRoughness: 0.087,
    vertexColors: true,
    envMap: stage.env,
  });
  const { root } = ghostBody(
    "#ffffff",
    material,
    spec,
    DESIGNS[spec.model],
    true,
  );
  const shape = carDetail(stage.renderer, root);
  const shadow = contactShadow(spec, stage.fieldShade);
  material.addEventListener("dispose", () => printMap.dispose());
  shape.visible = false;
  stage.scene.add(shape);

  function spawn(color: string) {
    const body = new T.Group();
    const detail = shape.clone();
    detail.visible = true;
    body.add(detail, shadow.clone());
    const paint = material.clone();
    const look = {
      dallara: { value: spec.model === "dallara" },
      printMap: { value: printMap },
      spin: { value: new T.Vector2() },
      blur: { value: new T.Vector2() },
      number_: { value: -1 },
      pattern: { value: 0 },
      compound: { value: new T.Color("#88888a") },
    };
    function repaint(css: string) {
      paint.color.set(stage.css(css));
      const { r, g, b } = paint.color;
      look.pattern.value = Math.round(r * 31 + g * 43 + b * 97) % 3;
      paint.color.multiplyScalar(0.72);
    }
    repaint(color);
    paint.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, look, stage.fieldShade);
      const varying =
        "centroid varying vec4 vSurface; centroid varying vec3 vCar, vFacing; centroid varying vec2 vWheel; varying vec3 vWorld;\n";
      shader.vertexShader =
        `attribute vec2 finish; attribute float open;\n` +
        varying +
        shader.vertexShader.replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
        vSurface=vec4(finish,open,step(.999,color.g));
        vCar=position;vFacing=normal;vWheel=uv;
        vWorld=(modelMatrix*vec4(position,1.)).xyz;`,
        );
      shader.fragmentShader =
        varying +
        LIVERY +
        DRIVER_INK +
        SOFT_SUN +
        FIELD_SHADE +
        BOUNCE +
        REAL_GROUND +
        shader.fragmentShader
          .replace(
            "#include <color_fragment>",
            `float roughnessFactor=clamp(vSurface.x,.12,1.);
            float metalnessFactor=0.;
            float coat=.0;
            vec3 ink=vColor.rgb;
            if(vSurface.y<-.5){
              ink=wheel(vWheel,-vSurface.y-2.,sign(vFacing.x),roughnessFactor,metalnessFactor);
            }else if(vSurface.y<-.1){
              ink=driverInk(vCar,vFacing,vSurface.y,diffuse,roughnessFactor,coat);
            }else if(vSurface.w>.001){
              vec3 scheme=livery(vCar,vFacing,diffuse);
              ink=mix(max(ink-vSurface.w,vec3(.004)),scheme,smoothstep(.35,.55,vSurface.w));
              coat=.82;
              metalnessFactor=.16;
            }else if(vSurface.y>.5&&roughnessFactor<.6){
              vec2 weave=vec2(vCar.x+vCar.z,vCar.y+.46*vCar.z)*224.;
              float show=1.-smoothstep(.2,.8,length(fwidth(weave)));
              float tow=step(2.,mod(dot(floor(weave),vec2(1.)),4.));
              ink*=1.+show*(tow-.5)*.64;
              roughnessFactor+=show*(.5-tow)*.055;
              coat=.09;
            }else if(roughnessFactor<.32) metalnessFactor=.61;
            diffuseColor.rgb=max(ink,vec3(0.));`,
          )
          .replace("#include <roughnessmap_fragment>", "")
          .replace("#include <metalnessmap_fragment>", "")
          .replace(
            "#include <lights_physical_fragment>",
            `#include <lights_physical_fragment>
          material.clearcoat=coat;`,
          )
          .replace(
            "#include <lights_fragment_begin>",
            `#include <lights_fragment_begin>
          float sunlight=fieldOnCar(vWorld,inverseTransformDirection(geometryNormal,viewMatrix));
          reflectedLight.directDiffuse*=sunlight;
          reflectedLight.directSpecular*=sunlight;
          clearcoatSpecularDirect*=sunlight;
          irradiance=vec3(0.);`,
          )
          .replace(
            "#include <lights_fragment_maps>",
            `#include <lights_fragment_maps>
          vec3 facing=inverseTransformDirection(geometryNormal,viewMatrix);
          vec3 off=inverseTransformDirection(reflect(-geometryViewDir,geometryNormal),viewMatrix);
          iblIrradiance=surrounded(iblIrradiance,vWorld,facing,1.);
          radiance=surrounded(radiance,vWorld,off,material.roughness);
          clearcoatRadiance=surrounded(clearcoatRadiance,vWorld,off,0.);`,
          )
          .replace(
            "#include <aomap_fragment>",
            `
          float ambient=clamp(vSurface.z,.04,1.);
          float shine=smoothstep(.08,.84,ambient);
          reflectedLight.indirectDiffuse*=ambient*.84;
          reflectedLight.indirectSpecular*=shine;
          clearcoatSpecularIndirect*=shine*1.35;
          `,
          )
          .replace(
            "#include <opaque_fragment>",
            `
          if(vSurface.x>1.5){
            vec2 cell=vec2(vCar.x/.017,(vCar.y-.36)/.018);
            vec2 grid=abs(fract(cell+.5)-.5);
            if(abs(vCar.x)>.3)grid.x=0.;
            float lens=1.-smoothstep(.26,.46,max(grid.x,grid.y));
            float leds=mix(lens,.54,smoothstep(.35,1.,fwidth(cell.y)));
            outgoingLight=mix(vec3(.16,.003,.001),vec3(3.2,.073,.028),leds);
          }
          #include <opaque_fragment>
          // Cars moving with the camera stay sharp through the lens.
          gl_FragColor.a=0.;`,
          );
    };
    const wheels: T.Group[] = [];
    body.traverse((part) => {
      if (part instanceof T.Group && part.userData.moves) wheels.push(part);
      if (part instanceof T.Mesh && part.material === material) {
        part.material = paint;
        part.receiveShadow = true;
      }
    });
    stage.scene.add(body);
    return { body, wheels, color, repaint, look, compound: "" };
  }

  const bodies = new Map<number, ReturnType<typeof spawn>>();
  return {
    clear() {
      for (const { body } of bodies.values()) body.visible = false;
    },
    /** The cars standing now, for their shadows. */
    *bodies() {
      for (const { body } of bodies.values()) if (body.visible) yield body;
    },
    place(p: ReplayPose, car: CoachFrame["car"]) {
      let entry = bodies.get(p.index);
      if (!entry) {
        entry = spawn(p.color);
        bodies.set(p.index, entry);
      }
      if (entry.color !== p.color) {
        entry.repaint(p.color);
        entry.color = p.color;
      }
      const { look } = entry;
      if (entry.compound !== (p.compound ?? "")) {
        look.compound.value.set(
          stage.css(COMPOUND_COLORS[p.compound ?? ""] ?? "#88888a"),
        );
        entry.compound = p.compound ?? "";
      }
      const angle = p.travelled / 0.35;
      look.spin.value.set(Math.cos(angle), Math.sin(angle));
      // Ten spoke pairs pass in the time it takes a sidewall inscription
      // to go round once. Fade them sooner to avoid backwards rotation.
      const speed = Math.abs(p.speed);
      look.blur.value.set(
        T.MathUtils.smoothstep(speed, 3, 21),
        T.MathUtils.smoothstep(speed, 6, 55),
      );
      look.number_.value = p.number ?? -1;
      entry.body.visible = true;
      stand(entry.body, entry.wheels, car);
    },
  };
}
