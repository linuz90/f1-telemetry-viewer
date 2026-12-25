/**
 * The circuit as the game builds it: both white lines of the road, plus the
 * furniture a driver steers by (corners, brake boards, zones, the speed
 * trap). The data is Pits n' Giggles' (`assets/track-data`, read from the
 * game's own files, and `assets/track-segments`), brought in by
 * `pnpm generate-track-maps` as one JSON per layout in
 * `src/assets/track-maps/`.
 *
 * A recording's car position (`motion.position.x/z`) is in the same world
 * frame as the road, so a lap can be drawn on it and measured across it: how
 * far from the left line the car ran at every metre of the lap.
 */

export interface TrackMapCorner {
  number: number;
  /** "Variante Tamburello"; absent where the game data names nothing. */
  name?: string;
  startM: number;
  endM: number;
}

export interface TrackMapBrakeBoard {
  corner: number;
  /** The distance printed on the board: 150, 100 or 50. */
  distanceM: number;
  /** Where the board stands, as lap distance. */
  atM: number;
}

/** A stretch of lap distance; `endM` below `startM` crosses the timing line. */
export interface TrackMapZone {
  startM: number;
  endM: number;
}

export interface TrackMapData {
  /** The game's track id, as Pits n' Giggles numbers its files. */
  circuit: number;
  /** F1 game year the road was read from. */
  sourceYear: number;
  trackLengthM: number;
  /**
   * How game world (x, z) became map (x, y): x mirrored when `mirror`, then
   * turned by `rotation` radians, so the layout sits like the official
   * circuit map with y down. A recorded car position needs the same
   * (`toMapFrame`).
   */
  rotation: number;
  mirror: boolean;
  /** Lap fraction of each gate across the road, from 0 at the timing line. */
  frac: number[];
  /** Left and right white line at each gate as x0, y0, x1, y1…, map frame, metres. */
  left: number[];
  right: number[];
  corners: TrackMapCorner[];
  brakeBoards: TrackMapBrakeBoard[];
  /** 2026 cars: where active aero may open, fully or partly. */
  aeroZones: (TrackMapZone & { mode: "full" | "partial" })[];
  /** Earlier cars: DRS detection points and activation stretches. */
  drsZones: { detectionM: number; activation: TrackMapZone[] }[];
  /** 2026 cars: where Overtake Mode is judged and where it unlocks. */
  overtake?: { detectionM: number; activationM: number };
  speedTrapM?: number;
}

/** View box or bounds: x, y, width, height. */
export type MapBox = [x: number, y: number, width: number, height: number];

/**
 * The road as dense points in lap order: a closed loop, index 0 on the
 * timing line. Gates in the data sit about 14 m apart, so each span is
 * smoothed into `POINTS_PER_GATE` points.
 */
export interface TrackMapGeometry {
  data: TrackMapData;
  count: number;
  /** Lap fraction of each point, rising from 0 and staying under 1. */
  frac: Float64Array;
  leftX: Float64Array;
  leftY: Float64Array;
  rightX: Float64Array;
  rightY: Float64Array;
  /** Road width at each point, metres. */
  width: Float64Array;
  bounds: MapBox;
}

/** About 3.5 m between points at the data's gate spacing. */
const POINTS_PER_GATE = 4;
/**
 * A car off the road is matched within this many points either side of where
 * its lap distance says it is: about 55 m, more than the game's distance and
 * the gates' fractions should disagree. A patch the car is inside can be
 * further away, at its cost in `STEP_COST_M`.
 */
const PROJECT_WINDOW_POINTS = 16;
/** A point this far past a white line still counts as inside: room for rounding on the paint. */
const ON_LINE_SLACK_M = 0.01;
/**
 * What each point of distance along the lap costs a match, in metres past
 * the line. Judgement: a patch 10 points (about 35 m) from where the lap
 * distance points must be 5 m nearer the car to be preferred, so a car 3 m
 * wide of its own road is not handed to a road running alongside, while a
 * lap distance 20 m out still finds the patch the car is really on.
 */
const STEP_COST_M = 0.5;
/** A car this many road widths past a white line is still matched to the road. */
const ACROSS_REACH = 3;

/** Closed Catmull-Rom through x, y pairs, `perGate` points per span. */
function smoothClosed(pairs: readonly number[], perGate: number) {
  const n = pairs.length / 2;
  const x = new Float64Array(n * perGate);
  const y = new Float64Array(n * perGate);
  const at = (i: number, axis: 0 | 1) => pairs[2 * (((i % n) + n) % n) + axis];
  const spline = (a: number, b: number, c: number, d: number, t: number) =>
    0.5 *
    (2 * b +
      (-a + c) * t +
      (2 * a - 5 * b + 4 * c - d) * t * t +
      (-a + 3 * b - 3 * c + d) * t * t * t);
  for (let i = 0; i < n; i += 1) {
    for (let k = 0; k < perGate; k += 1) {
      const t = k / perGate;
      x[i * perGate + k] = spline(
        at(i - 1, 0),
        at(i, 0),
        at(i + 1, 0),
        at(i + 2, 0),
        t,
      );
      y[i * perGate + k] = spline(
        at(i - 1, 1),
        at(i, 1),
        at(i + 1, 1),
        at(i + 2, 1),
        t,
      );
    }
  }
  return { x, y };
}

export function buildTrackMapGeometry(data: TrackMapData): TrackMapGeometry {
  const gates = data.frac.length;
  const left = smoothClosed(data.left, POINTS_PER_GATE);
  const right = smoothClosed(data.right, POINTS_PER_GATE);
  const count = gates * POINTS_PER_GATE;
  const frac = new Float64Array(count);
  const width = new Float64Array(count);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < gates; i += 1) {
    const from = data.frac[i];
    // The last span runs on to the line, where the lap closes.
    const to = i + 1 < gates ? data.frac[i + 1] : 1;
    for (let k = 0; k < POINTS_PER_GATE; k += 1) {
      const j = i * POINTS_PER_GATE + k;
      frac[j] = from + ((to - from) * k) / POINTS_PER_GATE;
      width[j] = Math.hypot(right.x[j] - left.x[j], right.y[j] - left.y[j]);
      minX = Math.min(minX, left.x[j], right.x[j]);
      maxX = Math.max(maxX, left.x[j], right.x[j]);
      minY = Math.min(minY, left.y[j], right.y[j]);
      maxY = Math.max(maxY, left.y[j], right.y[j]);
    }
  }
  return {
    data,
    count,
    frac,
    leftX: left.x,
    leftY: left.y,
    rightX: right.x,
    rightY: right.y,
    width,
    bounds: [minX, minY, maxX - minX, maxY - minY],
  };
}

function wrapFraction(fraction: number): number {
  return ((fraction % 1) + 1) % 1;
}

/** Index of the last point at or before a lap fraction, and how far to the next (0–1). */
function locate(
  geometry: TrackMapGeometry,
  fraction: number,
): [index: number, along: number] {
  const { frac, count } = geometry;
  const f = wrapFraction(fraction);
  let lo = 0;
  let hi = count - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (frac[mid] <= f) lo = mid;
    else hi = mid - 1;
  }
  const next = lo + 1 < count ? frac[lo + 1] : 1;
  return [lo, next > frac[lo] ? (f - frac[lo]) / (next - frac[lo]) : 0];
}

export interface RoadSection {
  leftX: number;
  leftY: number;
  rightX: number;
  rightY: number;
  widthM: number;
}

/** Both white lines at a lap fraction (wraps past the line). */
export function roadAt(
  geometry: TrackMapGeometry,
  fraction: number,
): RoadSection {
  const [i, along] = locate(geometry, fraction);
  const j = (i + 1) % geometry.count;
  const mix = (values: Float64Array) =>
    values[i] + (values[j] - values[i]) * along;
  const leftX = mix(geometry.leftX);
  const leftY = mix(geometry.leftY);
  const rightX = mix(geometry.rightX);
  const rightY = mix(geometry.rightY);
  return {
    leftX,
    leftY,
    rightX,
    rightY,
    widthM: Math.hypot(rightX - leftX, rightY - leftY),
  };
}

/**
 * A point on the road: `across` runs from 0 on the left line to 1 on the
 * right, and `offsetM` then moves it that many metres further right, so a
 * label can sit a fixed distance off either edge whatever the road's width.
 */
export function pointOnRoad(
  geometry: TrackMapGeometry,
  fraction: number,
  across: number,
  offsetM = 0,
): [x: number, y: number] {
  const { leftX, leftY, rightX, rightY, widthM } = roadAt(geometry, fraction);
  const t = across + (widthM > 0 ? offsetM / widthM : 0);
  return [leftX + (rightX - leftX) * t, leftY + (rightY - leftY) * t];
}

/** Which way the road bends at a lap fraction: 1 right, -1 left, 0 straight. */
export function bendAt(
  geometry: TrackMapGeometry,
  fraction: number,
  spanFraction = 0.004,
): -1 | 0 | 1 {
  const [ax, ay] = pointOnRoad(geometry, fraction - spanFraction, 0.5);
  const [bx, by] = pointOnRoad(geometry, fraction, 0.5);
  const [cx, cy] = pointOnRoad(geometry, fraction + spanFraction, 0.5);
  // y runs down the screen, so a positive cross product is a right-hand bend.
  const cross = (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
  const scale = Math.hypot(bx - ax, by - ay) * Math.hypot(cx - bx, cy - by);
  if (scale === 0 || Math.abs(cross) / scale < 0.02) return 0;
  return cross > 0 ? 1 : -1;
}

/** An angle series without its jumps at ±π, in place. */
export function unwrapAngles<T extends Float32Array | Float64Array>(
  values: T,
): T {
  for (let i = 1; i < values.length; i += 1) {
    values[i] +=
      2 * Math.PI * Math.round((values[i - 1] - values[i]) / (2 * Math.PI));
  }
  return values;
}

/** Game world (x, z) in the map frame the road is stored in. */
export function toMapFrame(
  data: Pick<TrackMapData, "rotation" | "mirror">,
  worldX: number,
  worldZ: number,
): [x: number, y: number] {
  const x = data.mirror ? -worldX : worldX;
  const cos = Math.cos(data.rotation);
  const sin = Math.sin(data.rotation);
  return [x * cos - worldZ * sin, x * sin + worldZ * cos];
}

/**
 * Where a map-frame point sits across the road: 0 on the left line, 1 on the
 * right, outside that range when the car is past a line.
 *
 * The road between two neighbouring points is a four-sided patch whose ends
 * are cross-sections. The point is on exactly one cross-section of the patch
 * it is in, and its place along that cross-section is the answer; measuring
 * to the nearest centre-line point instead reads metres wrong in tight
 * corners, where cross-sections fan out.
 *
 * Patches are tried outward from `fraction`, the point's own lap fraction,
 * and the likeliest wins: the one the car is least far past the white line
 * of (not at all, when it is inside), with distance along the lap counting
 * against a patch. A car on its road at its lap distance matches at once; a
 * lap distance some metres out still finds the patch the car is in; and a
 * car wide of its road is not handed to a hairpin's other leg or to a road
 * running alongside.
 */
export function acrossRoad(
  geometry: TrackMapGeometry,
  x: number,
  y: number,
  fraction: number,
): { across: number; widthM: number } {
  const { count } = geometry;
  const [centre, along] = locate(geometry, fraction);
  let best: { across: number; widthM: number } | null = null;
  let leastCost = Infinity;
  // Half the lap either way covers every patch once. The search stops once
  // distance along the lap alone costs more than the best match so far.
  for (
    let step = 0;
    step <= count >> 1 && step * STEP_COST_M < leastCost;
    step += 1
  ) {
    for (const offset of step === 0 ? [0] : [step, -step]) {
      const hit = onCrossSection(
        geometry,
        (((centre + offset) % count) + count) % count,
        x,
        y,
      );
      if (!hit) continue;
      const pastM = Math.max(
        0,
        (Math.abs(hit.across - 0.5) - 0.5) * hit.widthM - ON_LINE_SLACK_M,
      );
      // Off the road only patches near the lap distance are candidates.
      if (pastM > 0 && step > PROJECT_WINDOW_POINTS) continue;
      const cost = pastM + step * STEP_COST_M;
      if (cost < leastCost) {
        leastCost = cost;
        best = hit;
      }
    }
  }
  // Further off than any nearby patch reaches: measure along the
  // cross-section at the lap distance itself.
  return best ?? measureAcross(geometry, centre, along, x, y);
}

/** The point's place on cross-section `u` (0 to 1) of the patch starting at point `i`. */
function measureAcross(
  geometry: TrackMapGeometry,
  i: number,
  u: number,
  x: number,
  y: number,
): { across: number; widthM: number } {
  const { count, leftX, leftY, rightX, rightY } = geometry;
  const j = (i + 1) % count;
  const lx = leftX[i] + (leftX[j] - leftX[i]) * u;
  const ly = leftY[i] + (leftY[j] - leftY[i]) * u;
  const wx = rightX[i] + (rightX[j] - rightX[i]) * u - lx;
  const wy = rightY[i] + (rightY[j] - rightY[i]) * u - ly;
  const width2 = wx * wx + wy * wy;
  return {
    across: width2 > 0 ? ((x - lx) * wx + (y - ly) * wy) / width2 : 0.5,
    widthM: Math.sqrt(width2),
  };
}

/**
 * The cross-section of the patch starting at point `i` that passes through
 * (x, y), if one does within reach of the road. With L(u) the left line and
 * W(u) the vector across at `u`, the point is on the cross-section where
 * W(u) × (P − L(u)) = 0: a quadratic in `u`.
 */
function onCrossSection(
  geometry: TrackMapGeometry,
  i: number,
  x: number,
  y: number,
): { across: number; widthM: number } | null {
  const { count, leftX, leftY, rightX, rightY } = geometry;
  const j = (i + 1) % count;
  const bx = leftX[j] - leftX[i];
  const by = leftY[j] - leftY[i];
  const cx = rightX[i] - leftX[i];
  const cy = rightY[i] - leftY[i];
  const dx = rightX[j] - leftX[j] - cx;
  const dy = rightY[j] - leftY[j] - cy;
  const qx = x - leftX[i];
  const qy = y - leftY[i];
  const a = -(dx * by - dy * bx);
  const b = dx * qy - dy * qx - (cx * by - cy * bx);
  const c = cx * qy - cy * qx;
  const roots: number[] = [];
  if (Math.abs(a) < 1e-9) {
    if (Math.abs(b) > 1e-12) roots.push(-c / b);
  } else {
    const discriminant = b * b - 4 * a * c;
    if (discriminant >= 0) {
      const root = Math.sqrt(discriminant);
      roots.push((-b + root) / (2 * a), (-b - root) / (2 * a));
    }
  }
  let best: { across: number; widthM: number } | null = null;
  for (const u of roots) {
    if (u < -1e-6 || u > 1 + 1e-6) continue;
    const hit = measureAcross(geometry, i, Math.min(1, Math.max(0, u)), x, y);
    if (
      Math.abs(hit.across - 0.5) <= ACROSS_REACH + 0.5 &&
      (!best || Math.abs(hit.across - 0.5) < Math.abs(best.across - 0.5))
    )
      best = hit;
  }
  return best;
}

/**
 * One lap drawn on the road, on the series grid. `recorded` laps follow the
 * car's own position; the rest run down the middle of the road, which still
 * shows where on the circuit something happened but says nothing about the
 * line driven.
 */
export interface LapLine {
  recorded: boolean;
  /**
   * The line is another lap's, lent to one saved without a position so the
   * Onboard can show it. Nothing else may draw it as that lap's own.
   */
  borrowed?: boolean;
  /** Map-frame position at each grid point. */
  x: Float32Array;
  y: Float32Array;
  /** 0 on the left white line, 1 on the right; outside that, past a line. */
  across: Float32Array;
  /** Road width at each grid point, metres. */
  widthM: Float32Array;
  /**
   * Where the car pointed at each grid point, as a map-frame angle (radians
   * from +x towards +y, which runs down), unwrapped. Only for a recorded
   * line, from a recorded yaw that agrees with it; the angle between the two
   * is the car's slip.
   */
  heading?: Float32Array;
}

/**
 * Below this mean cosine between yaw and the line's own direction, the yaw
 * is not trusted: real slip is a few degrees, so this only trips on a
 * channel that holds something else. Judgement.
 */
const HEADING_MIN_AGREEMENT = 0.9;
/**
 * A line that moves less than this between a grid point's neighbours (4 m
 * apart) has a held position there, from a gap in the recording, and no
 * direction to compare the yaw with.
 */
const HEADING_MIN_STEP_M = 1;

/**
 * Put a lap on the road. `position` is the car's world x and z at each grid
 * point; without it the lap runs down the middle of the road. `yaw` turns
 * into `heading` on a recorded line, the only one slip can be read against.
 */
export function buildLapLine(
  geometry: TrackMapGeometry,
  grid: Float64Array,
  trackLengthM: number,
  position: { x: Float32Array; z: Float32Array } | undefined,
  yaw?: Float32Array,
): LapLine {
  const n = grid.length;
  const line: LapLine = {
    recorded: !!position,
    x: new Float32Array(n),
    y: new Float32Array(n),
    across: new Float32Array(n),
    widthM: new Float32Array(n),
  };
  for (let i = 0; i < n; i += 1) {
    const fraction = grid[i] / trackLengthM;
    if (position) {
      const [x, y] = toMapFrame(geometry.data, position.x[i], position.z[i]);
      const { across, widthM } = acrossRoad(geometry, x, y, fraction);
      line.x[i] = x;
      line.y[i] = y;
      line.across[i] = across;
      line.widthM[i] = widthM;
    } else {
      const section = roadAt(geometry, fraction);
      line.x[i] = (section.leftX + section.rightX) / 2;
      line.y[i] = (section.leftY + section.rightY) / 2;
      line.across[i] = 0.5;
      line.widthM[i] = section.widthM;
    }
  }
  if (position && yaw) line.heading = headingOnMap(geometry, line, yaw);
  return line;
}

/**
 * A recorded yaw as a map-frame angle, or undefined when it disagrees with
 * the direction the line runs. The world frame is Pits n' Giggles' track
 * radar's: at yaw ψ a car points along world (x, z) = (sin ψ, cos ψ).
 * `toMapFrame` is linear, so it turns that direction as it turns a position,
 * mirror included.
 */
function headingOnMap(
  geometry: TrackMapGeometry,
  line: Pick<LapLine, "x" | "y">,
  yaw: Float32Array,
): Float32Array | undefined {
  const n = yaw.length;
  const heading = new Float32Array(n);
  let agreement = 0;
  let compared = 0;
  for (let i = 0; i < n; i += 1) {
    const [dx, dy] = toMapFrame(
      geometry.data,
      Math.sin(yaw[i]),
      Math.cos(yaw[i]),
    );
    heading[i] = Math.atan2(dy, dx);
    const before = Math.max(0, i - 1);
    const after = Math.min(n - 1, i + 1);
    const stepX = line.x[after] - line.x[before];
    const stepY = line.y[after] - line.y[before];
    if (Math.hypot(stepX, stepY) < HEADING_MIN_STEP_M) continue;
    agreement += Math.cos(heading[i] - Math.atan2(stepY, stepX));
    compared += 1;
  }
  return compared > 0 && agreement / compared >= HEADING_MIN_AGREEMENT
    ? unwrapAngles(heading)
    : undefined;
}

/** A zone as plain stretches, split where it crosses the timing line. */
export function splitZone(
  zone: TrackMapZone,
  trackLengthM: number,
): TrackMapZone[] {
  return zone.endM >= zone.startM
    ? [{ startM: zone.startM, endM: zone.endM }]
    : [
        { startM: zone.startM, endM: trackLengthM },
        { startM: 0, endM: zone.endM },
      ];
}

export interface TrackMarkerPoint {
  atM: number;
  kind: "speed-trap" | "detection" | "activation";
  label: string;
}

/** What the traces and the map draw for one layout, limited to what the car has. */
export interface TrackMarkers {
  corners: TrackMapCorner[];
  brakeBoards: TrackMapBrakeBoard[];
  /** Where the wing may open: active aero in full mode on 2026 cars, DRS before. */
  wingZones: TrackMapZone[];
  wingLabel: "Active aero" | "DRS";
  points: TrackMarkerPoint[];
}

/**
 * A layout's furniture for one recording. 2026 cars carry active aero and
 * Overtake Mode; every earlier car has DRS. Only full-mode aero zones are
 * drawn: the partial ones start a few metres later on the same straights and
 * would double every band.
 *
 * Distances come out on the recording's own lap length, which can differ from
 * the data's by a few metres, so the traces and the map place every mark by
 * the same lap fraction.
 */
export function buildTrackMarkers(
  data: TrackMapData,
  is2026: boolean,
  trackLengthM: number,
): TrackMarkers {
  const scale = trackLengthM / data.trackLengthM;
  const at = (distanceM: number) => distanceM * scale;
  const points: TrackMarkerPoint[] = [];
  if (is2026 && data.overtake) {
    points.push(
      {
        atM: at(data.overtake.detectionM),
        kind: "detection",
        label: "Overtake detection",
      },
      {
        atM: at(data.overtake.activationM),
        kind: "activation",
        label: "Overtake activation",
      },
    );
  }
  if (!is2026) {
    for (const zone of data.drsZones) {
      points.push({
        atM: at(zone.detectionM),
        kind: "detection",
        label: "DRS detection",
      });
    }
  }
  if (data.speedTrapM !== undefined) {
    points.push({
      atM: at(data.speedTrapM),
      kind: "speed-trap",
      label: "Speed trap",
    });
  }
  const zones: TrackMapZone[] = is2026
    ? data.aeroZones.filter((zone) => zone.mode === "full")
    : data.drsZones.flatMap((zone) => zone.activation);
  return {
    corners: data.corners.map((corner) => ({
      ...corner,
      startM: at(corner.startM),
      endM: at(corner.endM),
    })),
    brakeBoards: data.brakeBoards.map((board) => ({
      ...board,
      atM: at(board.atM),
    })),
    wingZones: zones.flatMap((zone) =>
      splitZone({ startM: at(zone.startM), endM: at(zone.endM) }, trackLengthM),
    ),
    wingLabel: is2026 ? "Active aero" : "DRS",
    points: points.sort((a, b) => a.atM - b.atM),
  };
}

/** The view box that frames a stretch of road, padded by `padM` on every side. */
export function stretchBox(
  geometry: TrackMapGeometry,
  fromFraction: number,
  toFraction: number,
  padM: number,
): MapBox {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const steps = Math.max(8, Math.ceil((toFraction - fromFraction) * 800));
  for (let s = 0; s <= steps; s += 1) {
    const section = roadAt(
      geometry,
      fromFraction + ((toFraction - fromFraction) * s) / steps,
    );
    for (const [x, y] of [
      [section.leftX, section.leftY],
      [section.rightX, section.rightY],
    ]) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
  }
  return [
    minX - padM,
    minY - padM,
    maxX - minX + 2 * padM,
    maxY - minY + 2 * padM,
  ];
}
