import * as T from "three";
import { weld } from "./finish";
import { bakeOpenness } from "./shade";

/** The shell is made of regular grids. Take fewer rows and columns as it
 * recedes, keeping both ends, creases, and the same samples of baked light.
 * Store relative offsets so the indices survive welding and mirroring. */
function mark(g: T.BufferGeometry) {
  const n = g.attributes.position.count;
  const offsets = new Float32Array(n * 2);
  g.computeBoundingSphere();
  const diameter = 2 * g.boundingSphere!.radius;
  const lamp = g.attributes.finish.getX(0) > 1;
  let grid: [number, number] | undefined = g.userData.grid;
  if (g instanceof T.LatheGeometry)
    grid = [g.parameters.segments, g.parameters.points.length - 1];
  if (g instanceof T.RingGeometry)
    grid = [g.parameters.phiSegments, g.parameters.thetaSegments];
  if (g instanceof T.SphereGeometry)
    grid = [g.parameters.heightSegments, g.parameters.widthSegments];
  if (g instanceof T.TubeGeometry)
    grid = [g.parameters.tubularSegments, g.parameters.radialSegments];
  for (let level = 0; level < 2; level++) {
    const step = level ? 6 : 3;
    const round = level ? 16 : 24;
    if (!lamp && diameter < (level ? 0.235 : 0.125)) {
      for (let i = 0; i < n; i++) offsets[i * 2 + level] = -i;
    } else if (grid) {
      const [rows, cols] = grid;
      const snap = (x: number, total: number, segments: number) =>
        Math.round((Math.round((x * segments) / total) * total) / segments);
      const along =
        g instanceof T.LatheGeometry
          ? Math.min(rows, round)
          : Math.max(Math.min(rows, 3), Math.round(rows / step));
      const across =
        g instanceof T.RingGeometry
          ? Math.min(cols, round)
          : Math.max(Math.min(cols, 4), Math.round(cols / step));
      for (let i = 0; i < n; i++) {
        const a = snap(Math.floor(i / (cols + 1)), rows, along);
        const b = snap(i % (cols + 1), cols, across);
        // Flat end caps follow the last row in the vertex buffer.
        offsets[i * 2 + level] =
          (i < (cols + 1) * (rows + 1) ? a * (cols + 1) + b : 0) - i;
      }
    } else if (g.type === "RoundedBoxGeometry") {
      // Six subdivided faces, each a row-major grid of pairs of triangles.
      // Keep just the broad flat centre of each face beyond the first car.
      const count = n / 6;
      for (let i = 0; i < n; i++) {
        if (Math.floor((i % count) / 6) !== Math.floor(count / 12))
          offsets[i * 2 + level] = -i;
      }
    }
  }
  g.setAttribute("detail", new T.BufferAttribute(offsets, 2));
}

function reduced(g: T.BufferGeometry, level: number) {
  const { detail } = g.attributes;
  const to = (i: number) => i + detail.getComponent(i, level);
  const index: number[] = [];
  const from = g.index!.array;
  for (let i = 0; i < from.length; i += 3) {
    const a = to(from[i]),
      b = to(from[i + 1]),
      c = to(from[i + 2]);
    if (a !== b && b !== c && c !== a) index.push(a, b, c);
  }
  const result = new T.BufferGeometry();
  for (const name in g.attributes)
    if (name !== "detail") result.setAttribute(name, g.attributes[name]);
  result.setIndex(index);
  return result;
}

/** All levels share one bake and the same vertex buffers across the grid.
 * Hysteresis keeps cars running at a threshold from flickering. */
export function carDetail(renderer: T.WebGLRenderer, shell: T.Group) {
  shell.traverse((mesh) => {
    if (mesh instanceof T.Mesh) mark(mesh.geometry);
  });
  weld(shell);
  bakeOpenness(renderer, shell, new T.Vector3(0, 0.5, -0.82), 2.75);
  const lod = new T.LOD();
  lod.addLevel(shell, 0);
  for (const [level, distance] of [13, 36].entries()) {
    const copy = shell.clone();
    copy.traverse((mesh) => {
      if (mesh instanceof T.Mesh) mesh.geometry = reduced(mesh.geometry, level);
    });
    copy.visible = false;
    lod.addLevel(copy, distance, 0.13);
  }
  shell.traverse((mesh) => {
    if (mesh instanceof T.Mesh) mesh.geometry.deleteAttribute("detail");
  });
  return lod;
}
