import {
  lowerBound,
  valueAt,
  type LapSeriesSet,
  type LapComparison,
} from "./lapTelemetryAnalysis";
import type { LapLine } from "./trackMap";

export type RoadEdges = readonly (readonly number[])[];
const clamp = (v: number, min: number, max: number) =>
  Math.max(min, Math.min(max, v));

/** One gate per official metre. World axes here are map x, elevation, map y. */
export function roadSection(edges: RoadEdges, m: number) {
  const n = edges.length;
  const d = ((m % n) + n) % n,
    i = Math.floor(d);
  const a = edges[i],
    b = edges[(i + 1) % n];
  const [lx, ly, lz, rx, ry, rz] = a.map(
    (v, k) => (v + (b[k] - v) * (d - i)) / 1000,
  );
  const width = Math.hypot(lx - rx, lz - rz);
  return {
    x: (lx + rx) / 2,
    y: (ly + ry) / 2,
    z: (lz + rz) / 2,
    nx: (lx - rx) / width,
    nz: (lz - rz) / width,
    bank: (ly - ry) / width,
    width,
  };
}

export function coachStops(comparison: LapComparison | null) {
  if (!comparison) return [];
  return comparison.tips
    .filter((t) => t.kind !== "note")
    .sort((a, b) => Math.abs(b.timeS) - Math.abs(a.timeS))
    .slice(0, 3)
    .map((tip) => {
      const unit = comparison.units.find((u) => u.index === tip.unitIndex);
      return {
        tip,
        distance:
          unit?.kind === "corner" ? unit.apexD : (tip.from + tip.to) / 2,
      };
    })
    .sort((a, b) => a.distance - b.distance);
}

// The game reports the chassis reference point above the pavement.
const CHASSIS_HEIGHT_M = 0.138;

export function buildLapCoach(
  series: LapSeriesSet,
  lines: LapLine[],
  edges: RoadEdges,
  batteryMj: number,
) {
  const { grid, laps, trackLengthM, gaps } = series;
  const [a, b] = laps;
  const scale = edges.length / trackLengthM;
  function point(index: number, d: number) {
    const line = lines[index];
    let station = d * scale;
    let road = roadSection(edges, station);
    if (!line.recorded) return { ...road, offset: 0 };
    const x = valueAt(grid, line.x, d),
      z = valueAt(grid, line.y, d);
    // Distance and gate fraction can disagree by several metres. Project along
    // the local tangent before sampling bank, especially on the steep climb.
    for (let k = 0; k < 2; k++) {
      station += (z - road.z) * road.nx - (x - road.x) * road.nz;
      road = roadSection(edges, station);
    }
    const offset = (x - road.x) * road.nx + (z - road.z) * road.nz;
    const height = laps[index].position?.y;
    const y = height
      ? valueAt(grid, height, d) - CHASSIS_HEIGHT_M
      : road.y + offset * road.bank;
    return { ...road, x, y, z, offset };
  }
  function pose(index: number, d: number) {
    const p = point(index, d);
    const { channels } = laps[index];
    const speed = valueAt(grid, channels.speed, d);
    const yaw = lines[index].heading;
    let heading: number;
    if (yaw) heading = valueAt(grid, yaw, d);
    else {
      // Equivalent rear slip look-ahead fitted to the Austria onboard.
      const aim = clamp(
        d + clamp(0.003 * (speed / 3.6) ** 2 - 1.6, 0, 6),
        3,
        trackLengthM - 3,
      );
      const prev = point(index, aim - 3),
        next = point(index, aim + 3);
      heading =
        Math.hypot(next.z - prev.z, next.x - prev.x) > 1
          ? Math.atan2(next.z - prev.z, next.x - prev.x)
          : Math.atan2(p.nx, -p.nz);
    }
    const lo = Math.max(0, d - 10),
      hi = Math.min(trackLengthM, d + 10);
    const pitch = Math.atan2(point(index, hi).y - point(index, lo).y, hi - lo);
    return {
      ...p,
      heading,
      pitch,
      speed,
      steer: valueAt(grid, channels.steering, d) / 100,
    };
  }
  function sample(d: number, lead: number) {
    const car = pose(0, d);
    const time = valueAt(grid, a.time, d);
    const duration = b?.time.at(-1) ?? 0;
    const ghostD =
      duration > 0 ? valueAt(b.time, grid, (time + lead) % duration) : null;
    const other = ghostD === null ? null : pose(1, ghostD);
    const behind = !!b && time + lead < valueAt(grid, b.time, d) - 0.005;
    const separation = other ? Math.hypot(other.x - car.x, other.z - car.z) : 0;
    const fade = clamp((separation - 4.5) / (13 - 4.5), 0, 1);
    const i = lowerBound(grid, d);
    const pedals = (lap: typeof a) => ({
      throttle: valueAt(grid, lap.channels.throttle, d) / 100,
      brake: valueAt(grid, lap.channels.brake, d) / 100,
    });
    return {
      car,
      ghost: other && {
        ...other,
        behind,
        opacity: fade * fade * (3 - 2 * fade),
      },
      time,
      gear: a.channels.gear[Math.min(i, grid.length - 1)],
      battery: a.ersRecorded.store
        ? clamp(valueAt(grid, a.channels.ersMj, d) / batteryMj, 0, 1)
        : null,
      pedals: pedals(a),
      reference: b ? pedals(b) : null,
      delta: gaps[0] ? valueAt(grid, gaps[0].gapS, d) : null,
    };
  }
  // Bake a faint pair of tyre tracks into the road around the available
  // driven lines. Pressure averaged over 30 m, heading change over 14 m.
  function wear(m: number) {
    const d = m / scale;
    const recorded = lines.flatMap((line, i) =>
      line.recorded ? [point(i, d).offset] : [],
    );
    const offset =
      recorded.reduce((sum, v) => sum + v, 0) / Math.max(recorded.length, 1);
    const first = roadSection(edges, m - 7),
      last = roadSection(edges, m + 7);
    const curve = Math.hypot(last.nx - first.nx, last.nz - first.nz);
    let pressure = 0;
    for (const lap of laps)
      for (let k = -15; k <= 15; k += 5)
        pressure += valueAt(grid, lap.channels.brake, d + k);
    return {
      offset,
      strength: Math.min(
        1,
        (pressure / (700 * laps.length)) * 1.25 + curve * 3.4,
      ),
    };
  }
  return { sample, wear };
}
export type CoachModel = ReturnType<typeof buildLapCoach>;
export type CoachFrame = ReturnType<CoachModel["sample"]>;
