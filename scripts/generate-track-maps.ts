/**
 * Regenerates src/assets/track-maps/ from a Pits n' Giggles checkout: the
 * road's two white lines as the game builds them (`assets/track-data`, read
 * from the game files by PnG's `apps/dev_tools/extract_track_data.py`) and
 * the corners, brake boards and zones in `assets/track-segments`.
 *
 *   pnpm generate-track-maps <path to a pits-n-giggles checkout>
 *
 * The track data lives on PnG's `feat/telemetry-analysis-base` branch until
 * 5.0 is released, so check that branch out (or `git archive` its `assets/`
 * folder somewhere) first.
 *
 * Each layout is turned to sit like the official circuit map, by fitting its
 * centre line to the reference lap in `trackGeometry.ts`. Layouts without one
 * (short, reverse, Madring) take their base layout's turn, or none.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import type { TrackMapData } from "../src/analysis/trackMap";
import { TRACK_GEOMETRY } from "../src/constants/trackGeometry";
import { TRACK_DEFINITIONS } from "../src/constants/tracks";
import { readNpy } from "../src/utils/lapRecording/npz";
import { getTrackId } from "../src/utils/tracks";

/** Format version `extract_track_data.py` writes; another one is rejected. */
const GEOMETRY_VERSION = 1;
/** Points compared when fitting a layout to its reference lap. */
const FIT_POINTS = 400;
/**
 * A fit worse than this is not trusted. Points are paired by lap fraction, and
 * the two sources place the line and measure the lap a little differently, so
 * a right fit still leaves 2 to 40 m (mean, all 24 layouts); the mirrored
 * picture leaves 180 m or more.
 */
const FIT_MAX_ERROR_M = 60;

interface RawBoard {
  distance_m: number;
  at_m: number;
}

interface RawCorner {
  corner_number: number;
  name?: string;
  start_m: number;
  end_m: number;
  brake_boards?: RawBoard[];
}

interface SegmentsFile {
  circuit_name: string;
  circuit_number: number;
  track_length: number;
  speed_trap_m?: number;
  drs_zones?: {
    detection_m: number;
    activation: { start_m: number; end_m: number }[];
  }[];
  overtake_dist?: { detection_m: number; activation_m: number };
  active_aero_zones?: {
    mode: "full" | "partial";
    start_m: number;
    end_m: number;
  }[];
  segments: (Partial<RawCorner> & {
    type: string;
    name?: string;
    corners?: RawCorner[];
  })[];
}

const source =
  process.argv.slice(2).find((arg) => !arg.startsWith("--")) ??
  process.env.PNG_REPO;
if (!source) {
  console.error(
    "Usage: pnpm generate-track-maps <path to a pits-n-giggles checkout>",
  );
  process.exit(1);
}
const segmentsDir = join(source, "assets", "track-segments");
const dataDir = join(source, "assets", "track-data");
const outDir = fileURLToPath(
  new URL("../src/assets/track-maps/", import.meta.url),
);

const knownIds = new Set<string>(TRACK_DEFINITIONS.map((track) => track.id));

/** PnG names two circuits by place and country at once; sessions never do. */
const PNG_NAMES: Record<string, string> = {
  Baku_Azerbaijan: "Baku",
  Sakhir_Bahrain: "Sakhir",
};

/** Our track id for a PnG segments file, e.g. "Austria_Reverse" -> "spielberg-reverse". */
function trackIdFor(circuitName: string): string {
  const id = getTrackId(
    (PNG_NAMES[circuitName] ?? circuitName).replaceAll("_", " "),
  );
  if (!knownIds.has(id.replace(/-(short|reverse)$/, ""))) {
    throw new Error(
      `No track definition for "${circuitName}" (resolved to "${id}"); add an alias in src/constants/tracks.ts`,
    );
  }
  return id;
}

async function readGates(circuit: number) {
  const zip = await JSZip.loadAsync(
    readFileSync(join(dataDir, `c${circuit}.npz`)),
  );
  const array = async (name: string) => {
    const entry = zip.file(`${name}.npy`);
    if (!entry) throw new Error(`c${circuit}.npz has no ${name}`);
    return readNpy(await entry.async("uint8array"));
  };
  const version = (await array("version")).data[0];
  if (version !== GEOMETRY_VERSION) {
    throw new Error(
      `c${circuit}.npz is format version ${version}, expected ${GEOMETRY_VERSION}`,
    );
  }
  const edges = await array("edges");
  const frac = await array("frac");
  const gates = frac.data.length;
  if (edges.shape[0] !== gates || edges.shape[1] !== 6) {
    throw new Error(`c${circuit}.npz edges are ${edges.shape.join("x")}`);
  }
  return {
    frac: frac.data,
    // Edges are left xyz then right xyz per gate; y is height.
    left: Array.from({ length: gates }, (_, i): [number, number] => [
      edges.data[i * 6],
      edges.data[i * 6 + 2],
    ]),
    right: Array.from({ length: gates }, (_, i): [number, number] => [
      edges.data[i * 6 + 3],
      edges.data[i * 6 + 5],
    ]),
    sourceYear: (await array("source_year")).data[0],
  };
}

type Point = [number, number];

/** Points evenly spaced by lap fraction along the gates' centre line. */
function centreByFraction(
  gates: { frac: Float32Array; left: Point[]; right: Point[] },
  mirror: boolean,
): Point[] {
  const n = gates.frac.length;
  const out: Point[] = [];
  let j = 0;
  for (let i = 0; i < FIT_POINTS; i += 1) {
    const f = i / FIT_POINTS;
    while (j + 1 < n && gates.frac[j + 1] <= f) j += 1;
    const next = (j + 1) % n;
    const f0 = gates.frac[j];
    const f1 = j + 1 < n ? gates.frac[j + 1] : 1;
    const along = f1 > f0 ? (f - f0) / (f1 - f0) : 0;
    const centre = (k: number): Point => [
      (gates.left[k][0] + gates.right[k][0]) / 2,
      (gates.left[k][1] + gates.right[k][1]) / 2,
    ];
    const a = centre(j);
    const b = centre(next);
    const x = a[0] + (b[0] - a[0]) * along;
    out.push([mirror ? -x : x, a[1] + (b[1] - a[1]) * along]);
  }
  return out;
}

/** The reference lap as points evenly spaced along its length, in metres. */
function referenceByFraction(
  path: readonly number[],
  trackLengthM: number,
): Point[] {
  const vertices = path.length / 2;
  const at = (i: number): Point => [
    path[2 * (i % vertices)],
    path[2 * (i % vertices) + 1],
  ];
  const travelled = [0];
  for (let i = 0; i < vertices; i += 1) {
    const a = at(i);
    const b = at(i + 1);
    travelled.push(travelled[i] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const total = travelled[vertices];
  const scale = trackLengthM / total;
  const out: Point[] = [];
  let segment = 0;
  for (let i = 0; i < FIT_POINTS; i += 1) {
    const target = (i / FIT_POINTS) * total;
    while (travelled[segment + 1] < target) segment += 1;
    const length = travelled[segment + 1] - travelled[segment];
    const along = length > 0 ? (target - travelled[segment]) / length : 0;
    const a = at(segment);
    const b = at(segment + 1);
    out.push([
      (a[0] + (b[0] - a[0]) * along) * scale,
      (a[1] + (b[1] - a[1]) * along) * scale,
    ]);
  }
  return out;
}

/** Best rotation of `points` onto `target` (both centred first) and the mean error left. */
function fitRotation(points: Point[], target: Point[]) {
  const mean = (values: Point[]): Point => [
    values.reduce((sum, p) => sum + p[0], 0) / values.length,
    values.reduce((sum, p) => sum + p[1], 0) / values.length,
  ];
  const pm = mean(points);
  const tm = mean(target);
  let dot = 0;
  let cross = 0;
  for (let i = 0; i < points.length; i += 1) {
    const px = points[i][0] - pm[0];
    const py = points[i][1] - pm[1];
    const tx = target[i][0] - tm[0];
    const ty = target[i][1] - tm[1];
    dot += px * tx + py * ty;
    cross += px * ty - py * tx;
  }
  const rotation = Math.atan2(cross, dot);
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  let error = 0;
  for (let i = 0; i < points.length; i += 1) {
    const px = points[i][0] - pm[0];
    const py = points[i][1] - pm[1];
    error += Math.hypot(
      px * cos - py * sin - (target[i][0] - tm[0]),
      px * sin + py * cos - (target[i][1] - tm[1]),
    );
  }
  return { rotation, error: error / points.length };
}

const round = (value: number, places: number) => {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
};

const files = readdirSync(segmentsDir)
  .filter((file) => file.endsWith(".json"))
  .sort();
const layouts = await Promise.all(
  files.map(async (file) => {
    const segments = JSON.parse(
      readFileSync(join(segmentsDir, file), "utf8"),
    ) as SegmentsFile;
    return {
      id: trackIdFor(segments.circuit_name),
      segments,
      gates: await readGates(segments.circuit_number),
    };
  }),
);

// Base layouts first, so a reverse or short layout can take its base's turn.
const turns = new Map<string, { rotation: number; mirror: boolean }>();
for (const { id, segments, gates } of layouts) {
  const path = TRACK_GEOMETRY[id]?.path;
  if (!path) continue;
  const reference = referenceByFraction(path, segments.track_length);
  const fits = [false, true].map((mirror) => ({
    mirror,
    ...fitRotation(centreByFraction(gates, mirror), reference),
  }));
  const best = fits[0].error <= fits[1].error ? fits[0] : fits[1];
  const other = best === fits[0] ? fits[1] : fits[0];
  if (best.error > FIT_MAX_ERROR_M || other.error < best.error * 3) {
    throw new Error(
      `${id}: the road is ${best.error.toFixed(0)} m off its reference lap on average (${other.error.toFixed(0)} m the other way round); check the layout`,
    );
  }
  turns.set(id, { rotation: best.rotation, mirror: best.mirror });
}
const mirrors = new Set([...turns.values()].map((turn) => turn.mirror));
if (mirrors.size !== 1) {
  throw new Error("Layouts disagree on whether the game's x axis is mirrored");
}
const [mirror] = mirrors;

// Every layout is built and checked before the old files are replaced, so a
// bad layout cannot leave the app with half its maps.
const outputs: { id: string; json: string; summary: string }[] = [];
for (const { id, segments, gates } of layouts) {
  const turn = turns.get(id) ??
    turns.get(id.replace(/-(short|reverse)$/, "")) ?? { rotation: 0, mirror };
  const cos = Math.cos(turn.rotation);
  const sin = Math.sin(turn.rotation);
  const flat = (points: Point[]) =>
    points.flatMap(([worldX, worldZ]) => {
      const x = turn.mirror ? -worldX : worldX;
      return [
        round(x * cos - worldZ * sin, 1),
        round(x * sin + worldZ * cos, 1),
      ];
    });
  const left = flat(gates.left);
  const right = flat(gates.right);

  // With y down, the driver's left is the side `(dy, -dx)` points to. The
  // edges are only "left" and "right" if the picture is not mirrored.
  let onLeft = 0;
  const n = gates.frac.length;
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;
    const dx = (left[2 * j] + right[2 * j] - left[2 * i] - right[2 * i]) / 2;
    const dy =
      (left[2 * j + 1] +
        right[2 * j + 1] -
        left[2 * i + 1] -
        right[2 * i + 1]) /
      2;
    const acrossX = left[2 * i] - right[2 * i];
    const acrossY = left[2 * i + 1] - right[2 * i + 1];
    if (acrossX * dy - acrossY * dx > 0) onLeft += 1;
  }
  if (onLeft < n * 0.95) {
    throw new Error(
      `${id}: the left edge is on the driver's left at only ${onLeft} of ${n} gates`,
    );
  }

  const corners = segments.segments.flatMap((segment) =>
    segment.corners
      ? segment.corners.map((corner) => ({
          ...corner,
          name: corner.name ?? segment.name,
        }))
      : segment.corner_number !== undefined
        ? [segment as RawCorner]
        : [],
  );
  const data: TrackMapData = {
    circuit: segments.circuit_number,
    sourceYear: gates.sourceYear,
    trackLengthM: segments.track_length,
    rotation: round(turn.rotation, 5),
    mirror: turn.mirror,
    frac: Array.from(gates.frac, (value) => round(value, 5)),
    left,
    right,
    corners: corners.map((corner) => ({
      number: corner.corner_number,
      ...(corner.name ? { name: corner.name } : {}),
      startM: corner.start_m,
      endM: corner.end_m,
    })),
    brakeBoards: corners.flatMap((corner) =>
      (corner.brake_boards ?? []).map((board) => ({
        corner: corner.corner_number,
        distanceM: board.distance_m,
        atM: board.at_m,
      })),
    ),
    aeroZones: (segments.active_aero_zones ?? []).map((zone) => ({
      mode: zone.mode,
      startM: zone.start_m,
      endM: zone.end_m,
    })),
    drsZones: (segments.drs_zones ?? []).map((zone) => ({
      detectionM: zone.detection_m,
      activation: zone.activation.map((stretch) => ({
        startM: stretch.start_m,
        endM: stretch.end_m,
      })),
    })),
    ...(segments.overtake_dist
      ? {
          overtake: {
            detectionM: segments.overtake_dist.detection_m,
            activationM: segments.overtake_dist.activation_m,
          },
        }
      : {}),
    ...(segments.speed_trap_m !== undefined
      ? { speedTrapM: segments.speed_trap_m }
      : {}),
  };
  outputs.push({
    id,
    json: `${JSON.stringify(data)}\n`,
    summary: `${id}: ${n} gates, ${data.corners.length} corners, turned ${((turn.rotation * 180) / Math.PI).toFixed(0)}°${turns.has(id) ? "" : " (no reference lap)"}`,
  });
}

const ids = outputs.map((output) => output.id);
const repeated = ids.filter((id, index) => ids.indexOf(id) !== index);
if (repeated.length > 0) {
  throw new Error(`Two layouts resolve to the same id: ${repeated.join(", ")}`);
}
// A partial source must not quietly shrink the bundle to what it happens to hold.
const dropped = existsSync(outDir)
  ? readdirSync(outDir)
      .filter((file) => file.endsWith(".json"))
      .map((file) => file.replace(/\.json$/, ""))
      .filter((id) => !ids.includes(id))
  : [];
if (dropped.length > 0 && !process.argv.includes("--prune")) {
  throw new Error(
    `This source has no data for ${dropped.join(", ")}, which the app bundles now. Pass --prune to drop them.`,
  );
}

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
for (const { id, json, summary } of outputs) {
  writeFileSync(join(outDir, `${id}.json`), json);
  console.log(summary);
}
