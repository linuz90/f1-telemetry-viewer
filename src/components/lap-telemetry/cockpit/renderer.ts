import * as T from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { buildCircuit, type Circuit } from "./circuit";
import { addWheel } from "./wheel";
import { addMirrors } from "./mirrors";
import { makeCar } from "./car";
import { racingLines } from "./lines";
import { lightingFor } from "./lighting";
import { sunlight } from "./world";
import type { CoachFrame, CoachModel } from "../../../analysis/lapCoach";

export function createRenderer(
  canvas: HTMLCanvasElement,
  track: Circuit,
  coach: CoachModel,
  session: { layout: string; timeOfDay?: number; weather?: string },
) {
  const light = lightingFor(session.layout, session.timeOfDay, session.weather);
  const renderer = new T.WebGLRenderer({ canvas, alpha: false });
  const scene = new T.Scene();
  scene.fog = new T.FogExp2(light.fog, light.fogDensity);
  const camera = new T.PerspectiveCamera(38.5, 16 / 9, 0.11, 9000);
  const { sun, follow } = sunlight(renderer, light);
  scene.add(sun, sun.target, new T.HemisphereLight(...light.hemi));
  buildCircuit(scene, track, coach, light, session.layout);
  const style = getComputedStyle(canvas);
  const colors = ["--color-chart-you", "--color-chart-compare"].map((name) =>
    style.getPropertyValue(name).trim(),
  );
  // Reserve the lap colours for the traces, HUD and comparison ghost.
  const brand = style.getPropertyValue("--color-brand").trim();
  const car = makeCar(false, brand);
  const mirrors = addMirrors(car.root);
  const updateWheel = addWheel(car.root, brand);
  car.root.traverse((part) => (part.receiveShadow = true));
  const ghost = makeCar(true, colors[1]);
  const lines = racingLines(coach, colors);
  scene.add(car.root, ghost.root, lines);
  camera.position.set(0, 1.15, 0);
  camera.rotation.x = -T.MathUtils.degToRad(6.4);
  car.root.add(camera);
  const composer = new EffectComposer(
    renderer,
    new T.WebGLRenderTarget(1, 1, { type: T.HalfFloatType, samples: 4 }),
  );
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(
    new UnrealBloomPass(
      new T.Vector2(1, 1),
      light.bloom[0],
      0.3,
      light.bloom[1],
    ),
  );
  composer.addPass(new OutputPass());
  const tag = new T.Vector3();
  return {
    resize(w: number, h: number) {
      const ratio = Math.min(devicePixelRatio, 2, Math.sqrt(3000000 / (w * h)));
      const width = Math.round(w * ratio),
        height = Math.round(h * ratio);
      renderer.setSize(width, height, false);
      composer.setSize(width, height);
      camera.aspect = w / h;
      // Preserve the onboard field of view on wide screens. On narrow ones,
      // keep both mirror tips in frame (about 0.60 m out per metre ahead).
      camera.fov = Math.max(
        38.5,
        T.MathUtils.radToDeg(2 * Math.atan(0.62 / camera.aspect)),
      );
      camera.updateProjectionMatrix();
    },
    draw(frame: CoachFrame, showLines: boolean) {
      car.update(frame.car);
      follow(frame.car, frame.car.heading);
      updateWheel(frame);
      const other = frame.ghost;
      if (other) ghost.update(other, other.opacity);
      else ghost.root.visible = false;
      // Paint racing lines only in the forward view.
      lines.visible = false;
      mirrors.draw(renderer, scene);
      lines.visible = showLines;
      if (other?.behind) ghost.root.visible = false;
      composer.render();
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
          if (obj instanceof T.InstancedMesh) obj.dispose();
          if (!obj.material.map?.isRenderTargetTexture)
            obj.material.map?.dispose();
          obj.material.dispose();
        }
      });
      sun.dispose();
      for (const pass of composer.passes) pass.dispose();
      mirrors.dispose();
      composer.dispose();
      renderer.dispose();
    },
  };
}
