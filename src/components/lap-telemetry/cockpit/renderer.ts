import * as T from "three";
import { buildCircuit, type Circuit } from "./circuit";
import { addWheel } from "./wheel";
import { addMirrors } from "./mirrors";
import { makeCar } from "./car";
import { fitOut, surroundings, weld } from "./finish";
import { addLens } from "./lens";
import { bakeOpenness, carShade } from "./shade";
import { racingLines } from "./lines";
import { distanceLine } from "./marker";
import { lightingFor } from "./lighting";
import { freeGrain, sunlight } from "./world";
import { COMPOUND_COLORS } from "../../../constants/colors";
import type { CoachFrame, CoachModel } from "../../../analysis/lapCoach";

export function createRenderer(
  canvas: HTMLCanvasElement,
  track: Circuit,
  coach: CoachModel,
  session: {
    layout: string;
    timeOfDay?: number;
    weather?: string;
    compound?: string;
  },
) {
  const light = lightingFor(session.layout, session.timeOfDay, session.weather);
  const renderer = new T.WebGLRenderer({ canvas, alpha: false });
  const scene = new T.Scene();
  scene.fog = new T.FogExp2(light.fog, light.fogDensity);
  const camera = new T.PerspectiveCamera(38.5, 16 / 9, 0.11, 9000);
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
  const car = makeCar(false, brand, compound && css(compound));
  const mirrors = addMirrors(car.root);
  const updateWheel = addWheel(car.root, brand);
  weld(car.root);
  bakeOpenness(renderer, car.root);
  const shade = carShade(renderer, car.root, light);
  const reflections = surroundings(renderer, light, !track.style?.trees);
  const paint = fitOut(car.root, reflections.texture, shade.uniforms, sun);
  car.root.traverse((part) => (part.receiveShadow = true));
  const freeCircuit = buildCircuit(
    renderer,
    scene,
    track,
    coach,
    light,
    session.layout,
    shade.uniforms,
  );
  const ghost = makeCar(true, colors[1]);
  const lines = racingLines(coach, colors);
  const line = distanceLine(colors[1]);
  scene.add(car.root, ghost.root, line.root, lines);
  camera.position.set(0, 1.15, 0);
  camera.rotation.x = -T.MathUtils.degToRad(6.4);
  car.root.add(camera);
  const lens = addLens(renderer, light);
  const tag = new T.Vector3();
  return {
    resize(w: number, h: number) {
      const ratio = Math.min(devicePixelRatio, 2, Math.sqrt(3000000 / (w * h)));
      const width = Math.round(w * ratio),
        height = Math.round(h * ratio);
      renderer.setSize(width, height, false);
      lens.resize(width, height);
      camera.aspect = w / h;
      // Preserve the onboard field of view on wide screens. On narrow ones,
      // keep both mirror tips in frame (about 0.60 m out per metre ahead).
      camera.fov = Math.max(
        38.5,
        T.MathUtils.radToDeg(2 * Math.atan(0.62 / camera.aspect)),
      );
      camera.updateProjectionMatrix();
    },
    /** `moving` while the lap plays, for the blur of the road going by. */
    draw(frame: CoachFrame, showLines: boolean, moving = false) {
      car.update(frame.car);
      follow(frame.car, frame.car.heading);
      updateWheel(frame);
      shade.update(frame.car);
      const other = frame.ghost;
      if (other) ghost.update(other, other.opacity);
      else ghost.root.visible = false;
      const at = frame.marker;
      if (at) line.update(at);
      // Paint racing lines only in the forward view.
      lines.visible = false;
      mirrors.draw(renderer, scene);
      paint.update();
      lines.visible = showLines;
      if (other?.behind) ghost.root.visible = false;
      lens.render(scene, camera, moving);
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
      freeCircuit();
      shade.dispose();
      reflections.dispose();
      freeGrain();
      lens.dispose();
      renderer.dispose();
    },
  };
}
