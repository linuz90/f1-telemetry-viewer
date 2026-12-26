import * as T from "three";
import type { CarSpec, CoachFrame } from "../../../analysis/lapCoach";
import { stand } from "./car";
import { DESIGNS } from "./design";
import { weld } from "./finish";
import { contactShadow } from "./ghost";
import { ghostBody } from "./ghostBody";
import type { createScene } from "./renderer";
import { bakeOpenness } from "./shade";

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
  /** Lap distance, and metres driven since the first lap began. */
  d: number;
  travelled: number;
  speed: number;
  steer: number;
  gear: number;
  throttle: number;
  brake: number;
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
  const material = new T.MeshStandardMaterial({
    vertexColors: true,
    envMap: stage.env,
  });
  const { root } = ghostBody("#ffffff", material, spec, DESIGNS[spec.model]);
  weld(root);
  bakeOpenness(stage.renderer, root, new T.Vector3(0, 0.5, -0.82), 2.75);
  root.add(contactShadow(spec));
  root.visible = false;
  stage.scene.add(root);

  function spawn(color: string) {
    const body = root.clone();
    const paint = material.clone();
    paint.color.set(stage.css(color));
    paint.onBeforeCompile = (shader) => {
      shader.vertexShader =
        `attribute vec2 finish; attribute float open;
      varying vec3 vSurface;\n` +
        shader.vertexShader.replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
        vSurface=vec3(finish.x,open,step(.999,color.g));`,
        );
      shader.fragmentShader =
        "varying vec3 vSurface;\n" +
        shader.fragmentShader
          .replace(
            "#include <color_fragment>",
            "diffuseColor.rgb=mix(vColor.rgb,diffuseColor.rgb,vSurface.z);",
          )
          .replace(
            "#include <roughnessmap_fragment>",
            "float roughnessFactor=min(vSurface.x,1.);",
          )
          .replace(
            "#include <lights_fragment_begin>",
            `#include <lights_fragment_begin>
          irradiance=vec3(0.);`,
          )
          .replace(
            "#include <opaque_fragment>",
            `
          outgoingLight*=vSurface.y;
          if(vSurface.x>1.5) outgoingLight=vColor.rgb*1.5;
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
    return { body, wheels, color, paint };
  }

  const bodies = new Map<number, ReturnType<typeof spawn>>();
  return {
    clear() {
      for (const { body } of bodies.values()) body.visible = false;
    },
    place(p: ReplayPose, car: CoachFrame["car"]) {
      let entry = bodies.get(p.index);
      if (!entry) {
        entry = spawn(p.color);
        bodies.set(p.index, entry);
      }
      if (entry.color !== p.color) {
        entry.paint.color.set(stage.css(p.color));
        entry.color = p.color;
      }
      entry.body.visible = true;
      stand(entry.body, entry.wheels, car);
    },
  };
}
