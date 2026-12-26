import * as T from "three";
import {
  carOnRoad,
  carSpec,
  type CoachFrame,
} from "../../../analysis/lapCoach";
import type { Circuit } from "./circuit";
import { fieldCars, type ReplayPose } from "./fieldCars";
import { LEVELS } from "./quality";
import { createScene } from "./renderer";
import type { ReplayView } from "./replayCamera";

type Label = { index: number; x: number; y: number };

/** Orbit the chassis, keeping its usual framing at each preset. Overhead
 * tracks the road instead of spinning with the car. The rear lens is bolted
 * above the cockpit, so it swivels and changes focal length in place. */
function aim(
  camera: T.PerspectiveCamera,
  view: ReplayView,
  car: ReturnType<typeof carOnRoad>,
) {
  const { degToRad, radToDeg } = T.MathUtils;
  const overhead = view.camera === "overhead";
  const rear = view.camera === "rear";
  const pan =
    degToRad(view.pan) +
    (overhead ? car.heading - car.roadHeading : rear ? Math.PI : 0);
  const tilt = degToRad(view.tilt);
  const fov = Math.max(
    overhead ? 46 : rear ? 52 : 43,
    radToDeg(2 * Math.atan(0.64 / camera.aspect)),
  );
  camera.fov = fov;
  camera.near = 0.11;
  if (rear) {
    camera.position.set(0, 1.45, 0.25);
    camera.rotation.set(-degToRad(5) - tilt, pan, 0, "YXZ");
    camera.fov = radToDeg(
      2 * Math.atan(Math.tan(degToRad(fov) / 2) / view.zoom),
    );
  } else {
    // Chase starts 7.8 m behind the eye, looking a little over the nose.
    // Tilt the camera and its offset together, including at the zenith.
    const ahead = overhead ? 0 : 0.75;
    const back = overhead ? 0 : 7.8 + ahead;
    const height = (overhead ? 30 : 3.1) - 0.55;
    const out = (back * Math.cos(tilt) - height * Math.sin(tilt)) / view.zoom;
    const up = (back * Math.sin(tilt) + height * Math.cos(tilt)) / view.zoom;
    camera.position.set(
      out * Math.sin(pan),
      0.55 + up,
      out * Math.cos(pan) - ahead,
    );
    camera.rotation.set(-degToRad(overhead ? 90 : 12) - tilt, pan, 0, "YXZ");
    // Clip bridges and roofs from above. As the view tilts, leave room
    // for the car's nose and nearby cars in front of the focal point.
    if (overhead)
      camera.near = Math.max(0.11, up - 2.45 - 12 * Math.abs(Math.sin(tilt)));
  }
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
  const grid = fieldCars(stage, spec);
  const external = new T.PerspectiveCamera(43, 16 / 9, 0.11, 9000);
  stage.driver.add(external);
  const point = new T.Vector3();
  let lastView: ReplayView | undefined, lastCar: number | undefined;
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
      view: ReplayView,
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
      const onboard = view.camera === "onboard";
      const eye = onboard ? stage.camera : external;
      if (!onboard) aim(external, view, car);
      const playing = moving && lastCar === focus && lastView === view;
      lastView = view;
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
