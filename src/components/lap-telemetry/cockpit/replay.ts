import * as T from "three";
import {
  carOnRoad,
  carSpec,
  type CarSpec,
  type CoachFrame,
} from "../../../analysis/lapCoach";
import { stand } from "./car";
import type { Circuit } from "./circuit";
import { DESIGNS } from "./design";
import { weld } from "./finish";
import { contactShadow } from "./ghost";
import { ghostBody } from "./ghostBody";
import { LEVELS } from "./quality";
import { createScene } from "./renderer";
import { bakeOpenness } from "./shade";

export type ReplayCamera = "chase" | "onboard" | "overhead" | "rear";
export interface ReplayPose {
  index: number;
  color: string;
  /** Map metres, heading in radians from +X towards +Z. */
  x: number;
  z: number;
  heading: number;
  d: number;
  speed: number;
  steer: number;
  gear: number;
  throttle: number;
  brake: number;
  /** Elapsed lap seconds, when recorded. */
  time?: number;
}

type Scene = ReturnType<typeof createScene>;
type Label = { index: number; x: number; y: number };

/** A single shell and a single bake for the grid. White marks the panels
 * that take the driver's colour, leaving tyres, carbon and trim alone. */
function field(stage: Scene, spec: CarSpec) {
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

/** Local to the driver's eye. The high near plane looks through bridges,
 * signs and tunnel roofs, keeping the three metres above the road. */
const MOUNTS = {
  chase: { height: 3.1, back: 7.8, down: 12, fov: 43, near: 0.11 },
  rear: { height: 1.45, back: 0.25, down: 5, fov: 52, near: 0.11 },
  overhead: { height: 30, back: 0, down: 90, fov: 46, near: 27 },
};

function aim(
  camera: T.PerspectiveCamera,
  view: keyof typeof MOUNTS,
  car: ReturnType<typeof carOnRoad>,
) {
  const mount = MOUNTS[view];
  camera.position.set(0, mount.height, mount.back);
  // From above it is the car that spins. The road keeps pointing up.
  const pan =
    view === "overhead"
      ? car.heading - car.roadHeading
      : view === "rear"
        ? Math.PI
        : 0;
  camera.rotation.set(-T.MathUtils.degToRad(mount.down), pan, 0, "YXZ");
  camera.near = mount.near;
  camera.fov = Math.max(
    mount.fov,
    T.MathUtils.radToDeg(2 * Math.atan(0.64 / camera.aspect)),
  );
  camera.updateProjectionMatrix();
}

export function createReplayRenderer(
  canvas: HTMLCanvasElement,
  track: Circuit,
  session: {
    layout: string;
    formula?: string;
    trackLengthM: number;
    timeOfDay?: number;
    weather?: string;
    is2026: boolean;
  },
) {
  const spec = carSpec(session.formula);
  // A session has no single driven line to trace in rubber.
  const stage = createScene(
    canvas,
    track,
    { spec, wear: () => ({ offset: 0, strength: 0 }) },
    session,
  );
  const grid = field(stage, spec);
  const external = new T.PerspectiveCamera(43, 16 / 9, 0.11, 9000);
  stage.driver.add(external);
  const point = new T.Vector3();
  let lastView: ReplayCamera | undefined, lastCar: number | undefined;
  let time = 0;
  let lastTick = performance.now();
  return {
    resize(w: number, h: number) {
      if (w <= 0 || h <= 0) return;
      const ratio = Math.min(
        devicePixelRatio,
        2,
        Math.sqrt(LEVELS[0].pixels / (w * h)),
      );
      stage.resize(w, h, ratio);
      external.aspect = w / h;
    },
    draw(
      cars: readonly ReplayPose[],
      focus: number,
      camera: ReplayCamera,
      moving: boolean,
    ): Label[] {
      const chosen = cars.find((p) => p.index === focus);
      if (!chosen) {
        stage.renderer.clear();
        lastCar = undefined;
        return [];
      }
      const onRoad = (car: ReplayPose) =>
        carOnRoad(track.edges, session.trackLengthM, car);
      const car = onRoad(chosen);
      const onboard = camera === "onboard";
      const eye = onboard ? stage.camera : external;
      if (!onboard) aim(external, camera, car);
      const playing = moving && lastCar === focus && lastView === camera;
      lastView = camera;
      lastCar = focus;
      const now = performance.now();
      if (playing) time += Math.min(0.1, (now - lastTick) / 1000);
      lastTick = now;
      const rivals: { index: number; car: CoachFrame["car"] }[] = [];
      grid.clear();
      if (!onboard) grid.place(chosen, car);
      for (const pose of cars) {
        if (pose.index === focus) continue;
        const distance = Math.hypot(pose.x - car.x, pose.z - car.z);
        if (distance > 350) continue;
        const other = onRoad(pose);
        grid.place(pose, other);
        if (distance < 80) rivals.push({ index: pose.index, car: other });
      }
      stage.prepare(
        {
          car,
          time: chosen.time ?? time,
          hideClock: chosen.time === undefined,
          gear: chosen.gear,
          pedals: { throttle: chosen.throttle, brake: chosen.brake },
          rpm: 0,
          lights: null,
          battery: null,
          energy: null,
          ersMode: null,
          delta: null,
        },
        playing,
        onboard,
      );
      stage.render(eye, playing);
      const labels: Label[] = [];
      for (const { index, car: other } of rivals) {
        point.set(other.x, other.y + 1.35, other.z).project(eye);
        if (
          Math.abs(point.x) > 1 ||
          Math.abs(point.y) > 1 ||
          Math.abs(point.z) > 1
        )
          continue;
        labels.push({ index, x: (1 + point.x) / 2, y: (1 - point.y) / 2 });
      }
      return labels;
    },
    dispose: stage.dispose,
  };
}
