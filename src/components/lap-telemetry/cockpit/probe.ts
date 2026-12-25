import * as T from "three";

/** Pixels along a side of each of the six pictures. */
const FACE_PX = 128;
/** Further than this between frames, in metres, and every side is stale. */
const CUT_M = 12;

/**
 * What the car's paint really drives past: the circuit seen from the cockpit
 * all the way round, one side a frame, so a full turn costs a sixth of a
 * small picture each time. Nothing here is sharp enough to show its age.
 */
export function liveSurroundings() {
  const target = new T.WebGLCubeRenderTarget(FACE_PX, {
    type: T.HalfFloatType,
    generateMipmaps: true,
    minFilter: T.LinearMipmapLinearFilter,
  });
  const cube = new T.CubeCamera(0.4, 1500, target);
  const at = new T.Vector3(Infinity, 0, 0);
  const shown: boolean[] = [];
  let side = 0;
  const uniforms = {
    liveMap: { value: target.texture },
    live: { value: 0 },
  };
  return {
    uniforms,
    set on(on: boolean) {
      uniforms.live.value = on ? 1 : 0;
      at.x = Infinity;
    },
    /** `hidden` is whatever must stay out of the picture, the car first. */
    update(
      renderer: T.WebGLRenderer,
      scene: T.Scene,
      place: T.Vector3,
      hidden: T.Object3D[],
      /** Draws a side even with nothing moving, to time what driving costs. */
      timing: boolean,
    ) {
      if (!uniforms.live.value) return;
      const moved = place.distanceTo(at);
      if (moved < 0.01 && !timing) return;
      if (cube.coordinateSystem !== renderer.coordinateSystem) {
        cube.coordinateSystem = renderer.coordinateSystem;
        cube.updateCoordinateSystem();
      }
      at.copy(place);
      cube.position.set(place.x, place.y + 0.9, place.z);
      cube.updateMatrixWorld();
      hidden.forEach((object, i) => {
        shown[i] = object.visible;
        object.visible = false;
      });
      const previous = renderer.getRenderTarget();
      // Mipmaps wait for the last side drawn.
      const sides = moved > CUT_M ? 6 : 1;
      for (let i = 0; i < sides; i++) {
        side = (side + 1) % 6;
        target.texture.generateMipmaps = i === sides - 1;
        renderer.setRenderTarget(target, side);
        renderer.render(scene, cube.children[side] as T.Camera);
      }
      renderer.setRenderTarget(previous);
      hidden.forEach((object, i) => (object.visible = shown[i]));
    },
    dispose: () => target.dispose(),
  };
}

export type LiveSurroundings = ReturnType<typeof liveSurroundings>["uniforms"];
