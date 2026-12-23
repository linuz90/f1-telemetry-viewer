import * as T from "three";
import type { CoachFrame } from "../../../analysis/lapCoach";

/**
 * A comparison lap without a recorded position: a line across the whole road
 * at the distance it had reached, like the record line in a swimming final.
 * It runs from white line to white line because where the car was between
 * them is not known.
 */
export function distanceLine(color: string) {
  // Alpha 0 keeps the lens from smearing what travels with the car.
  const ink = new T.MeshBasicMaterial({
    color: new T.Color(color).multiplyScalar(1.6),
    fog: false,
    transparent: true,
    blending: T.CustomBlending,
    blendSrc: T.SrcAlphaFactor,
    blendDst: T.OneMinusSrcAlphaFactor,
    blendSrcAlpha: T.ZeroFactor,
    blendDstAlpha: T.OneMinusSrcAlphaFactor,
  });
  const root = new T.Group();
  root.visible = false;
  root.matrixAutoUpdate = false;
  const bar = (x: number) => {
    const mesh = new T.Mesh(new T.BoxGeometry(1, 1, 1), ink);
    mesh.position.x = x;
    root.add(mesh);
    return mesh;
  };
  const line = bar(0),
    posts = [bar(-0.5), bar(0.5)];
  const across = new T.Vector3(),
    up = new T.Vector3(),
    along = new T.Vector3();
  return {
    root,
    update(at: NonNullable<CoachFrame["marker"]>) {
      across.set(at.nx, at.bank, at.nz).normalize();
      along.set(at.nz, 0, -at.nx);
      up.crossVectors(along, across).normalize();
      if (up.y < 0) up.negate();
      root.matrix.makeBasis(across.multiplyScalar(at.width), up, along);
      root.matrix.setPosition(at.x, at.y, at.z);
      // About as thick on screen near as far, so it reads at any gap and
      // never walls off the road.
      const thick = T.MathUtils.clamp(at.aheadM * 0.0045, 0.03, 0.5);
      line.scale.set(1, thick, 0.12);
      line.position.y = thick / 2 + 0.02;
      const tall = T.MathUtils.clamp(at.aheadM * 0.035, 0.35, 1.6);
      for (const post of posts) {
        post.scale.set((thick * 0.9) / at.width, tall, 0.06);
        post.position.y = tall / 2;
      }
      // Under your own nose it gives way to the road.
      ink.opacity = 0.95 * T.MathUtils.smoothstep(at.aheadM, 1.5, 5);
      root.visible = ink.opacity > 0;
    },
  };
}
