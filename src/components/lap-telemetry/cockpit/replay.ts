import * as T from "three";
import {
  carOnRoad,
  carSpec,
  litLights,
  roadSection,
  type CoachFrame,
} from "../../../analysis/lapCoach";
import type { Circuit } from "./circuit";
import { fieldCars, type ReplayPose } from "./fieldCars";
import { createScene, paced, paceMemory } from "./renderer";
import type { ReplayView } from "./replayCamera";

/** Where a car's tag goes in the view, 0 to 1, and how far off the car is. */
export interface CarTag {
  index: number;
  x: number;
  y: number;
  awayM: number;
}
/** Cars further off than this are too small to name. */
const TAGGED_M = 160;

/** Orbit the chassis, keeping its usual framing at each preset. Chase follows
 * a moment behind, so the car is seen turning in. Overhead tracks the road
 * instead of spinning with the car. The rear lens is bolted
 * above the cockpit, so it swivels and changes focal length in place. */
function aim(
  camera: T.PerspectiveCamera,
  view: ReplayView,
  car: ReturnType<typeof carOnRoad>,
  trail: number,
  /** The highest the road climbs above the car within so many metres. */
  climb: (reachM: number) => number,
) {
  const { degToRad, radToDeg } = T.MathUtils;
  const overhead = view.camera === "overhead";
  const rear = view.camera === "rear";
  const behind = car.heading - (overhead ? car.roadHeading : trail);
  const pan =
    degToRad(view.pan) +
    // The short way round, whichever side of half a turn the two lie.
    (rear ? Math.PI : Math.atan2(Math.sin(behind), Math.cos(behind)));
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
    // Its own road may climb across the picture, and must stay whole.
    if (overhead) {
      const across = up * Math.tan(degToRad(fov) / 2);
      const top = 2.45 + climb(across * Math.max(1, camera.aspect));
      camera.near = Math.max(0.11, up - top - 12 * Math.abs(Math.sin(tilt)));
    }
  }
  camera.updateProjectionMatrix();
}

const memory = paceMemory();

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
  const stage = createScene(
    canvas,
    track,
    { spec, wear: [] },
    { ...session, field: true },
  );
  const grid = fieldCars(stage, spec);
  const pace = paced(stage, memory);
  const external = new T.PerspectiveCamera(43, 16 / 9, 0.11, 9000);
  stage.driver.add(external);
  const point = new T.Vector3();
  let lastView: ReplayView | undefined, lastCar: number | undefined;
  let time = 0;
  let lastTick = performance.now();
  const view = {
    resize(w: number, h: number) {
      if (w <= 0 || h <= 0) return;
      pace.resize(w, h);
      external.aspect = w / h;
    },
    /** See `paced()`: call while nothing moves, and draw again after. */
    tune(
      cars: readonly ReplayPose[],
      focus: number,
      shot: ReplayView,
      interval: number,
    ) {
      if (cars.some((p) => p.index === focus))
        pace.tune(() => view.draw(cars, focus, shot, true), interval);
    },
    draw(
      cars: readonly ReplayPose[],
      focus: number,
      shot: ReplayView,
      moving: boolean,
    ): CarTag[] {
      pace.watch(moving);
      const chosen = cars.find((p) => p.index === focus);
      if (!chosen) {
        stage.renderer.clear();
        lastCar = undefined;
        return [];
      }
      const onRoad = (car: ReplayPose) =>
        stage.settle(
          carOnRoad(track.edges, session.trackLengthM, car, track.bankedRunoff),
        );
      const car = onRoad(chosen);
      const onboard = shot.camera === "onboard";
      const eye = onboard ? stage.camera : external;
      if (!onboard)
        aim(external, shot, car, chosen.trail, (reachM) => {
          const { edges } = track;
          const at = (chosen.d * edges.length) / session.trackLengthM;
          let top = 0;
          // By lap distance, so a road crossing overhead is not taken for it.
          for (let m = -reachM; m <= reachM; m += 6) {
            const { y, bank, width } = roadSection(edges, at + m);
            top = Math.max(top, y + (Math.abs(bank) * width) / 2 - car.y);
          }
          return top;
        });
      const playing = moving && lastCar === focus && lastView === shot;
      lastView = shot;
      lastCar = focus;
      const now = performance.now();
      if (playing) time += Math.min(0.1, (now - lastTick) / 1000);
      lastTick = now;
      const rivals: {
        index: number;
        awayM: number;
        car: CoachFrame["car"];
      }[] = [];
      grid.clear();
      if (!onboard) grid.place(chosen, car);
      for (const pose of cars) {
        if (pose.index === focus) continue;
        const distance = Math.hypot(pose.x - car.x, pose.z - car.z);
        if (distance > 350) continue;
        const other = onRoad(pose);
        grid.place(pose, other);
        if (distance < TAGGED_M)
          rivals.push({ index: pose.index, awayM: distance, car: other });
      }
      stage.prepare(
        {
          car,
          time: chosen.time ?? time,
          hideClock: chosen.time === undefined,
          gear: chosen.gear,
          pedals: { throttle: chosen.throttle, brake: chosen.brake },
          rpm: chosen.rpm ?? 0,
          lights: litLights(spec, chosen.rpm),
          battery: chosen.battery ?? null,
          energy: null,
          ersMode: chosen.ersMode ?? null,
          delta: null,
        },
        playing,
        {
          tuning: pace.tuning,
          others: grid.bodies(),
          outside: onboard
            ? undefined
            : {
                heading: car.heading - external.rotation.y,
                far: Math.cos(external.rotation.x),
                away: external.position.length(),
              },
        },
      );
      stage.render(eye, playing);
      const labels: CarTag[] = [];
      for (const { index, awayM, car: other } of rivals) {
        point.set(other.x, other.y + 1.35, other.z).project(eye);
        if (
          Math.abs(point.x) > 1 ||
          Math.abs(point.y) > 1 ||
          Math.abs(point.z) > 1
        )
          continue;
        labels.push({
          index,
          awayM,
          x: (1 + point.x) / 2,
          y: (1 - point.y) / 2,
        });
      }
      return labels;
    },
    /** Lays the field's own racing line, once its laps have loaded. */
    layRubber: stage.layRubber,
    dispose: stage.dispose,
  };
  return view;
}
