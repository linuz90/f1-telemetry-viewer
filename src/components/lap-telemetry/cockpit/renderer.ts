import * as T from "three";
import { buildCircuit, type Circuit } from "./circuit";
import type { WheelFrame } from "./wheelScreen";
import { addWheel } from "./wheel";
import { addMirrors } from "./mirrors";
import { DESIGNS } from "./design";
import { makeCar } from "./car";
import { makeGhost } from "./ghost";
import { fitOut, roadGlow, surroundings, weld } from "./finish";
import { addLens } from "./lens";
import { bakeOpenness, carShade } from "./shade";
import { bounceLight } from "./bounce";
import { farShade, fieldShade, nearShade } from "./sunshade";
import { roadRubber } from "./surface";
import { rainfall } from "./rain";
import { liveSurroundings } from "./probe";
import { racingLines } from "./lines";
import { distanceLine } from "./marker";
import { lightingFor } from "./lighting";
import { bakeGround } from "./ground";
import { bakeSky } from "./sky";
import { freeGrain, sunlight } from "./world";
import { affords, LEVELS, pickLevel, slowdown } from "./quality";
import { VIEW_FOV, VIEW_HALF_WIDTH } from "./view";
import { COMPOUND_COLORS } from "../../../constants/colors";
import {
  roadSection,
  type CoachFrame,
  type CoachModel,
} from "../../../analysis/lapCoach";

interface Session {
  layout: string;
  timeOfDay?: number;
  weather?: string;
  compound?: string;
  lapNumber?: number;
  /** Decides what the wheel calls the manual burst; the 2026 car if unsaid. */
  is2026?: boolean;
  /** Other cars stand on the road with it, and cast shadows. */
  field?: boolean;
}

/** The circuit, lighting and driver's cockpit live for the whole replay.
 * Extra cars belong to the caller, which places them before the mirrors draw. */
export function createScene(
  canvas: HTMLCanvasElement,
  track: Circuit,
  coach: Pick<CoachModel, "spec" | "wear"> &
    Partial<Pick<CoachModel, "recorded">>,
  session: Session,
) {
  const light = lightingFor(session.layout, session.timeOfDay, session.weather);
  const renderer = new T.WebGLRenderer({ canvas, alpha: false });
  const scene = new T.Scene();
  scene.fog = new T.FogExp2(light.fog, light.fogDensity);
  const camera = new T.PerspectiveCamera(VIEW_FOV, 16 / 9, 0.11, 9000);
  const { sun, follow } = sunlight(renderer, light);
  scene.add(sun, sun.target, new T.HemisphereLight(...light.hemi));
  const style = getComputedStyle(canvas);
  const css = (color: string) =>
    color.replace(/var\((.+)\)/, (_, name) =>
      style.getPropertyValue(name).trim(),
    );
  const colors = ["var(--color-chart-you)", "var(--color-chart-compare)"].map(
    css,
  );
  // Reserve the lap colours for the traces, HUD and comparison ghost.
  const brand = css("var(--color-brand)");
  const compound = COMPOUND_COLORS[session.compound ?? ""];
  const band = compound && css(compound);
  const { spec } = coach;
  const design = DESIGNS[spec.model];
  const car = makeCar(spec, design, brand, band);
  const mirrors = addMirrors(car.root, design.mirror);
  const updateWheel = addWheel(car.root, brand, design.wheel, {
    number: session.lapNumber,
    recorded: coach.recorded,
    tyre: band ? { initial: session.compound![0], color: band } : undefined,
    is2026: session.is2026 ?? true,
  });
  weld(car.root);
  bakeOpenness(renderer, car.root);
  const shade = carShade(renderer, car.root, light);
  const sky = bakeSky(renderer, light);
  const ground = bakeGround(renderer);
  const reflections = surroundings(
    renderer,
    light,
    !track.style?.trees,
    sky.texture,
  );
  const probe = liveSurroundings();
  const far = farShade(renderer, light),
    near = nearShade(renderer, light),
    field = fieldShade(renderer, light, !!session.field),
    bounce = bounceLight(renderer);
  const paint = fitOut(
    car.root,
    reflections.texture,
    shade.uniforms,
    sun,
    probe.uniforms,
    light.wet,
  );
  car.root.traverse((part) => (part.receiveShadow = true));
  const rubber = roadRubber(
    track.edges.map((_, m) => roadSection(track.edges, m)),
  );
  rubber.lay(coach.wear);
  const world = {
    ...shade.uniforms,
    ...rubber.uniforms,
    ...far.uniforms,
    ...near.uniforms,
    ...field.uniforms,
    ...bounce.uniforms,
    ...ground.uniforms,
    skyMap: { value: sky.texture },
    rich: { value: 0 },
  };
  const circuit = buildCircuit(
    renderer,
    scene,
    track,
    light,
    session.layout,
    world,
  );
  const along = track.edges.flatMap(([ax, ay, az, bx, by, bz], m) =>
    m % 8
      ? []
      : [new T.Vector3((ax + bx) / 2e3, (ay + by) / 2e3, (az + bz) / 2e3)],
  );
  // Shadows first: the ground they lie on sends less light back.
  far.bake(scene, sun, along);
  bounce.bake(scene, along);
  // Three would place every object again for each picture of the scene, and a
  // frame takes several: `prepare()` does it once for them all.
  scene.matrixWorldAutoUpdate = false;
  scene.add(car.root);
  const rain = light.wet ? rainfall(light) : null;
  if (rain) scene.add(rain.mesh);
  camera.position.set(0, 1.15, 0);
  camera.rotation.x = -T.MathUtils.degToRad(6.4);
  car.root.add(camera);
  const lens = addLens(renderer, light, sky.texture);

  const unseen = [car.root];
  return {
    renderer,
    scene,
    driver: car.root,
    camera,
    colors,
    css,
    env: reflections.texture,
    unseen,
    layRubber: rubber.lay,
    settle: circuit.settle,
    /** What `FIELD_SHADE` and `FAR_SHADE` read, for the cars and under them. */
    fieldShade: {
      ...field.uniforms,
      ...far.uniforms,
      ...bounce.uniforms,
      roadGlow: { value: roadGlow(light) },
    },
    set rich(rich: boolean) {
      lens.rich = circuit.rich = probe.on = near.on = field.close = rich;
      world.rich.value = rich ? 1 : 0;
    },
    resize(w: number, h: number, ratio: number, halfWidth = VIEW_HALF_WIDTH) {
      const across = Math.round(w * ratio),
        down = Math.round(h * ratio);
      renderer.setSize(across, down, false);
      lens.resize(across, down);
      camera.aspect = w / h;
      // Preserve the onboard field of view on wide screens. On narrow ones,
      // keep both mirror tips in frame (about 0.60 m out per metre ahead).
      camera.fov = Math.max(
        VIEW_FOV,
        T.MathUtils.radToDeg(2 * Math.atan(halfWidth / camera.aspect)),
      );
      camera.updateProjectionMatrix();
    },
    /** Stands the car and everything that follows it. `outside` is the way a
     * camera outside the car looks over the ground, and how much of its view
     * lies ahead of the car, 0 straight down, and how far away it is, metres. `others` are the cars besides the cockpit,
     * for their shadows. */
    prepare(
      frame: WheelFrame,
      moving: boolean,
      {
        tuning = false,
        outside,
        others = [],
      }: {
        tuning?: boolean;
        outside?: { heading: number; far: number; away: number };
        others?: Iterable<T.Object3D>;
      } = {},
    ) {
      const onboard = !outside;
      car.root.visible = true;
      car.update(frame.car);
      if (onboard) updateWheel(frame, moving, tuning);
      scene.updateMatrixWorld();
      const {
        heading,
        far: reach,
        away,
      } = outside ?? {
        heading: frame.car.heading,
        far: 1,
        away: 7,
      };
      follow(frame.car, heading, reach);
      const look = {
        x: Math.cos(heading) * reach,
        z: Math.sin(heading) * reach,
      };
      near.update(scene, sun, frame.car, look, away);
      field.update(others, frame.car, look);
      shade.update(frame.car, onboard);
      car.root.visible = onboard;
      rain?.update(frame, moving, circuit.open(frame.car));
      if (!onboard) return;
      // The mirrors do without anything growing or falling: they are there to
      // show the road and who is on it. The car's paint only skips what is too
      // fine for it.
      circuit.grass = circuit.trees = false;
      if (rain) rain.mesh.visible = false;
      mirrors.draw(renderer, scene);
      circuit.trees = true;
      probe.update(renderer, scene, car.root.position, unseen, tuning);
      if (rain) rain.mesh.visible = true;
      circuit.grass = true;
      paint.update();
    },
    render(eye: T.PerspectiveCamera, moving: boolean) {
      lens.render(scene, eye, moving);
    },
    dispose() {
      scene.traverse((obj) => {
        if (obj instanceof T.Mesh) {
          obj.geometry.dispose();
          if (!obj.material.map?.isRenderTargetTexture)
            obj.material.map?.dispose();
          obj.material.dispose();
        }
      });
      sun.dispose();
      mirrors.dispose();
      circuit.free();
      shade.dispose();
      far.dispose();
      near.dispose();
      rubber.dispose();
      field.dispose();
      bounce.dispose();
      probe.dispose();
      reflections.dispose();
      sky.dispose();
      ground.dispose();
      freeGrain();
      lens.dispose();
      renderer.dispose();
    },
  };
}

type Scene = ReturnType<typeof createScene>;

/** The level a view last settled at, and the highest that kept up: a machine
 * is the same one from visit to visit, but each kind of view asks its own of it. */
export const paceMemory = () => ({ settled: 0, ceiling: LEVELS.length - 1 });
const onboard = paceMemory();

/** Draws a scene as well as this machine can afford, and no better. */
export function paced(stage: Scene, memory: ReturnType<typeof paceMemory>) {
  const slowed = slowdown();
  let tuning = false;
  let level = 0,
    width = 0,
    height = 0,
    halfWidth = VIEW_HALF_WIDTH;
  const pixelRatio = (l: number) =>
    Math.min(
      devicePixelRatio,
      2,
      Math.sqrt(LEVELS[l].pixels / (width * height)),
    );
  const fit = () => stage.resize(width, height, pixelRatio(level), halfWidth);
  function use(next: number) {
    const { rich } = LEVELS[next];
    if (rich !== LEVELS[level].rich) stage.rich = rich;
    const resized = pixelRatio(next) !== pixelRatio(level);
    level = next;
    if (resized) fit();
  }
  return {
    get tuning() {
      return tuning;
    },
    /** Sets a level by hand, for side-by-side pictures and timings. */
    use,
    /** `half` widens the view, for a still that fits any window. */
    resize(w: number, h: number, half = VIEW_HALF_WIDTH) {
      width = w;
      height = h;
      halfWidth = half;
      fit();
    },
    /**
     * Picks how much this machine can afford by timing a few real frames, so
     * call it while nothing moves, and draw again after. `interval` is the
     * screen's time between frames, in ms.
     */
    tune(draw: () => void, interval: number) {
      if (!width || !height) return;
      const gl = stage.renderer.getContext();
      const pixel = new Uint8Array(4);
      /** Draws and waits until the graphics card is done. */
      const time = () => {
        const start = performance.now();
        draw();
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        return performance.now() - start;
      };
      tuning = true;
      const next = pickLevel(
        memory.settled,
        memory.ceiling,
        (l) => {
          use(l);
          return affords(interval, time);
        },
        (l) =>
          LEVELS[l].rich === LEVELS[l - 1].rich &&
          pixelRatio(l) === pixelRatio(l - 1),
      );
      tuning = false;
      use(next);
      memory.settled = next;
    },
    /** Call before each frame: steps down when playback falls behind. */
    watch(moving: boolean) {
      if (tuning || !slowed(performance.now(), moving) || !level) return;
      memory.ceiling = memory.settled = level - 1;
      use(memory.ceiling);
    },
  };
}

export function createRenderer(
  canvas: HTMLCanvasElement,
  track: Circuit,
  coach: CoachModel,
  session: Session,
) {
  const stage = createScene(canvas, track, coach, session);
  const { renderer, scene, colors, env, camera } = stage;
  // A lap alone, or against one that recorded no position, has no other car.
  const ghost = coach.sample(0, 0).ghost
    ? makeGhost(renderer, colors[1], env, coach.spec, DESIGNS[coach.spec.model])
    : null;
  const lines = racingLines(
    coach,
    colors,
    track.pitLanes?.some((l) => l.tunnel) ? stage.settle : undefined,
  );
  const line = distanceLine(colors[1]);
  scene.add(line.root, lines);
  if (ghost) {
    scene.add(ghost.root);
    stage.unseen.push(ghost.root);
  }
  const tag = new T.Vector3();
  const pace = paced(stage, onboard);
  const view = {
    use: pace.use,
    resize: pace.resize,
    tune(frame: CoachFrame, showLines: boolean, interval: number) {
      pace.tune(() => view.draw(frame, showLines, true), interval);
    },
    /** `moving` while the lap plays, for the blur of the road going by. */
    draw(sample: CoachFrame, showLines: boolean, moving = false) {
      pace.watch(moving);
      const frame = {
        ...sample,
        car: stage.settle(sample.car, coach.pitOut[0]),
        ghost: sample.ghost && stage.settle(sample.ghost, coach.pitOut[1]),
      };
      const other = frame.ghost;
      if (ghost && other) ghost.update(other);
      const at = frame.marker;
      if (at) line.update(at);
      // Paint racing lines only in the forward view.
      lines.visible = false;
      stage.prepare(frame, moving, { tuning: pace.tuning });
      lines.visible = showLines;
      if (ghost && other?.behind) ghost.root.visible = false;
      stage.render(camera, moving);
      if (at) {
        if (at.aheadM < 1.5)
          return at.aheadM < -1.5
            ? { x: 0.94, y: 0.66, arrow: "↓", opacity: 1 }
            : null;
        tag.set(at.x, at.y + 0.3 + at.aheadM * 0.03, at.z).project(camera);
        if (tag.z > 1 || Math.abs(tag.x) > 1.4) return null;
        return {
          x: (T.MathUtils.clamp(tag.x, -0.88, 0.88) + 1) / 2,
          y: T.MathUtils.clamp((1 - tag.y) / 2, 0.18, 0.7),
          arrow: "",
          opacity: 1,
        };
      }
      if (!other) return null;
      if (other.behind) return { x: 0.94, y: 0.66, arrow: "↓", opacity: 1 };
      if (other.opacity === 0) return null;
      // Over the ghost's wing at a distance, down at eye level alongside,
      // where the same height would put the label up in the sky.
      const near = Math.hypot(other.x - frame.car.x, other.z - frame.car.z);
      const height = T.MathUtils.mapLinear(Math.min(near, 8), 0, 8, 1.1, 1.4);
      tag.set(other.x, other.y + height, other.z).project(camera);
      const offscreen = tag.z > 1 || Math.abs(tag.x) > 0.91;
      const right = tag.z > 1 ? tag.x < 0 : tag.x > 0;
      return {
        x: offscreen ? (right ? 0.94 : 0.06) : (tag.x + 1) / 2,
        y: offscreen ? 0.48 : T.MathUtils.clamp((1 - tag.y) / 2, 0.18, 0.78),
        arrow: offscreen ? (right ? "→" : "←") : "",
        opacity: other.opacity,
      };
    },
    dispose: stage.dispose,
  };
  return view;
}
