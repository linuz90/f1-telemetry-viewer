import * as T from "three";
import type { laneFloor } from "./pitLane";
import { OVERLAY } from "./world";
import type { CoachModel } from "../../../analysis/lapCoach";

const STEP_M = 2;

/**
 * Each recorded lap's driven line painted on the asphalt in its lap colour.
 * The comparison's strip is wider and lies underneath, so where both laps take
 * the same line it reads as your colour edged in theirs, and any gap between
 * the two shows where the lines part.
 */
export function racingLines(
  coach: CoachModel,
  colors: string[],
  settle?: ReturnType<typeof laneFloor>,
) {
  const group = new T.Group();
  for (const index of coach.traced) {
    const width = index ? 0.36 : 0.18,
      lift = index ? 0.03 : 0.045;
    const positions: number[] = [],
      indices: number[] = [];
    const count = Math.floor(coach.trackLengthM / STEP_M);
    for (let k = 0; k <= count; k++) {
      const at = coach.trace(index, Math.min(k * STEP_M, coach.trackLengthM));
      // A pit exit trace on the road above would hang in front of the driver.
      const p =
        settle && coach.pitOut[index]
          ? settle(
              { ...at, heading: Math.atan2(at.nx, -at.nz), pitch: 0 },
              true,
            )
          : at;
      for (const s of [width / 2, -width / 2])
        positions.push(p.x + p.nx * s, p.y + p.bank * s + lift, p.z + p.nz * s);
      const j = k * 2;
      if (k) indices.push(j - 2, j - 1, j, j, j - 1, j + 1);
    }
    const geometry = new T.BufferGeometry();
    geometry.setAttribute(
      "position",
      new T.Float32BufferAttribute(positions, 3),
    );
    geometry.setIndex(indices);
    const material = new T.MeshBasicMaterial({
      color: colors[index],
      ...OVERLAY,
      opacity: index ? 0.5 : 0.8,
      side: T.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    // Fade in ahead of the nose, so the line leads the eye instead of
    // filling the bottom of the view.
    material.onBeforeCompile = (shader) => {
      shader.vertexShader =
        "varying float vAhead;\n" +
        shader.vertexShader.replace(
          "#include <project_vertex>",
          "#include <project_vertex>\nvAhead=-mvPosition.z;",
        );
      shader.fragmentShader =
        "varying float vAhead;\n" +
        shader.fragmentShader.replace(
          "#include <color_fragment>",
          "#include <color_fragment>\ndiffuseColor.a*=smoothstep(4.,16.,vAhead);",
        );
    };
    const mesh = new T.Mesh(geometry, material);
    mesh.renderOrder = index ? 1 : 2;
    group.add(mesh);
  }
  return group;
}
