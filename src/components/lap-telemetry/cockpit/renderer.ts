import * as T from "three";
import { buildCircuit, type Circuit } from "./circuit";
import type { WheelFrame } from "./wheelScreen";
import { addWheel } from "./wheel";
import { addMirrors } from "./mirrors";
import { DESIGNS } from "./design";
import { makeCar } from "./car";
import { makeGhost } from "./ghost";
import { fitOut, surroundings, weld } from "./finish";
import { addLens } from "./lens";
import { bakeOpenness, carShade } from "./shade";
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
import type { CoachFrame, CoachModel } from "../../../analysis/lapCoach";

interface Session {
  layout: string;
  timeOfDay?: number;
  weather?: string;
  compound?: string;
  lapNumber?: number;
  /** Decides what the wheel calls the manual burst; the 2026 car if unsaid. */
  is2026?: boolean;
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
  const paint = fitOut(
    car.root,
    reflections.texture,
    shade.uniforms,
    sun,
    probe.uniforms,
    light.wet,
  );
  car.root.traverse((part) => (part.receiveShadow = true));
  const world = {
    ...shade.uniforms,
    ...ground.uniforms,
    skyMap: { value: sky.texture },
    rich: { value: 0 },
  };
  const circuit = buildCircuit(
    renderer,
    scene,
    track,
    coach,
    light,
    session.layout,
    world,
  );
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
    set rich(rich: boolean) {
      lens.rich = circuit.rich = probe.on = rich;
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
    prepare(
      frame: WheelFrame,
      moving: boolean,
      onboard: boolean,
      tuning = false,
    ) {
      car.root.visible = true;
      car.update(frame.car);
      follow(frame.car, frame.car.heading);
      if (onboard) updateWheel(frame, moving, tuning);
      shade.update(frame.car);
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

/** The level a lap last settled at, and the highest that kept up: a machine
 * is the same one from lap to lap. */
let settled = 0,
  ceiling = LEVELS.length - 1;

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
  const lines = racingLines(coach, colors);
  const line = distanceLine(colors[1]);
  scene.add(line.root, lines);
  if (ghost) {
    scene.add(ghost.root);
    stage.unseen.push(ghost.root);
  }
  const tag = new T.Vector3();
  const slowed = slowdown();
  let tuning = false;
  let level = 0,
    width = 0,
    height = 0;
  const pixelRatio = (l: number) =>
    Math.min(
      devicePixelRatio,
      2,
      Math.sqrt(LEVELS[l].pixels / (width * height)),
    );
  function use(next: number) {
    const { rich } = LEVELS[next];
    if (rich !== LEVELS[level].rich) {
      stage.rich = rich;
    }
    const resized = pixelRatio(next) !== pixelRatio(level);
    level = next;
    if (resized) view.resize(width, height);
  }
  const view = {
    /** Sets a level by hand, for side-by-side pictures and timings. */
    use,
    /** `halfWidth` widens the view, for a still that fits any window. */
    resize(w: number, h: number, halfWidth = VIEW_HALF_WIDTH) {
      width = w;
      height = h;
      stage.resize(w, h, pixelRatio(level), halfWidth);
    },
    /**
     * Picks how much this machine can afford by timing a few real frames, so
     * call it while nothing moves, and draw again after. `interval` is the
     * screen's time between frames, in ms.
     */
    tune(frame: CoachFrame, showLines: boolean, interval: number) {
      if (!width || !height) return;
      const gl = renderer.getContext();
      const pixel = new Uint8Array(4);
      /** Draws and waits until the graphics card is done. */
      const time = () => {
        const start = performance.now();
        view.draw(frame, showLines, true);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        return performance.now() - start;
      };
      tuning = true;
      const next = pickLevel(
        settled,
        ceiling,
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
      settled = next;
    },
    /** `moving` while the lap plays, for the blur of the road going by. */
    draw(frame: CoachFrame, showLines: boolean, moving = false) {
      if (!tuning && slowed(performance.now(), moving) && level > 0) {
        ceiling = settled = level - 1;
        use(ceiling);
      }
      const other = frame.ghost;
      if (ghost && other) ghost.update(other);
      const at = frame.marker;
      if (at) line.update(at);
      // Paint racing lines only in the forward view.
      lines.visible = false;
      stage.prepare(frame, moving, true, tuning);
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
