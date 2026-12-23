import {
  buildTipGapAt,
  type LapTip,
  lowerBound,
  valueAt,
  type LapSeriesSet,
  type LapComparison,
} from "./lapTelemetryAnalysis";
import { curveThrough, eased, likelyLine } from "./carMotion";
import { unwrapAngles, type LapLine } from "./trackMap";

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

export function tipDistance(tip: LapTip, units: LapComparison["units"]) {
  const unit = units.find((u) => u.index === tip.unitIndex);
  return unit?.kind === "corner" ? unit.apexD : (tip.from + tip.to) / 2;
}

export function coachStops(comparison: LapComparison | null) {
  if (!comparison) return [];
  return [...comparison.tips]
    .sort(
      (a, b) =>
        Number(a.strength === "observation") -
          Number(b.strength === "observation") ||
        Math.abs(b.timeS) - Math.abs(a.timeS),
    )
    .slice(0, 3)
    .map((tip) => ({ tip, distance: tipDistance(tip, comparison.units) }))
    .sort((a, b) => a.distance - b.distance);
}

export interface CoachCheck {
  label: string;
  /** Target minus the running gap change, in the label's own frame: positive
   * is time in hand, negative is how much the gain still falls short. */
  marginS: number;
  met: boolean;
  complete: boolean;
}

/** Checks use every actionable stretch, including those outside the three
 * stops. Reading in lap order gives the closing stretch its final sample
 * when two checks share a gate. Recompute on seek, never latch an early gain. */
export function buildCoachChecks(
  series: LapSeriesSet,
  tips: readonly LapTip[],
) {
  const checks = tips.flatMap((tip) => (tip.check ? [tip.check] : []));
  if (!series.gaps.length || !checks.length)
    return { ends: [], at: () => null };
  const gapAt = buildTipGapAt(series);
  function at(distance: number): CoachCheck | null {
    const check = checks.find((c) => distance >= c.fromM && distance <= c.toM);
    if (!check) return null;
    const marginS = check.value - (gapAt(distance) - gapAt(check.fromM));
    return {
      label: check.label,
      marginS,
      met: marginS >= 0,
      complete: distance === check.toM,
    };
  }
  return { ends: checks.map((check) => check.toM), at };
}

// The game reports the chassis reference point above the pavement.
const CHASSIS_HEIGHT_M = 0.138;
const CAR_LENGTH_M = 5.4;
const CAR_WIDTH_M = 1.9;
/** The ghost starts to fade this share of a car away from yours. */
const FADE_OVERLAP = 0.4;
/** Eases a car's rattle over kerbs, and keeps every steering move. */
const RATTLE_EASE_S = 0.06;
/**
 * Turns a likely line as progressively as a driver does. Fitted to recorded
 * laps at three circuits: the sharpest turning in a lap then matches theirs.
 */
const LIKELY_TURN_EASE_S = 0.4;

export function buildLapCoach(
  series: LapSeriesSet,
  lines: LapLine[],
  edges: RoadEdges,
  batteryMj: number,
) {
  const { grid, laps, trackLengthM, gaps } = series;
  const [a, b] = laps;
  const scale = edges.length / trackLengthM;
  const likely = lines.every((line) => line.recorded)
    ? null
    : likelyLine(edges.length, (gate) => roadSection(edges, gate));
  function point(index: number, d: number) {
    const line = lines[index];
    let station = d * scale;
    let road = roadSection(edges, station);
    if (!line.recorded) {
      const offset = likely!(station);
      const ground = road.y + offset * road.bank;
      return {
        ...road,
        x: road.x + road.nx * offset,
        y: ground,
        z: road.z + road.nz * offset,
        ground,
        offset,
      };
    }
    const x = valueAt(grid, line.x, d),
      z = valueAt(grid, line.y, d);
    // Distance and gate fraction can disagree by several metres. Project along
    // the local tangent before sampling bank, especially on the steep climb.
    for (let k = 0; k < 2; k++) {
      station += (z - road.z) * road.nx - (x - road.x) * road.nz;
      road = roadSection(edges, station);
    }
    const offset = (x - road.x) * road.nx + (z - road.z) * road.nz;
    // The rendered road's surface under the car, for paint on the asphalt.
    const ground = road.y + offset * road.bank;
    const height = laps[index].position?.y;
    const y = height ? valueAt(grid, height, d) - CHASSIS_HEIGHT_M : ground;
    return { ...road, x, y, z, ground, offset };
  }
  /** Which way a lap's car points at `d`, from the direction it moves in. */
  function direction(index: number, d: number) {
    const speed = valueAt(grid, laps[index].channels.speed, d);
    // Equivalent rear slip look-ahead fitted to the Austria onboard.
    const ahead = d + clamp(0.003 * (speed / 3.6) ** 2 - 1.6, 0, 6);
    // A recording stops at the line. A likely line carries on round.
    const aim = lines[index].recorded
      ? clamp(ahead, 3, trackLengthM - 3)
      : ahead;
    const prev = point(index, aim - 3),
      next = point(index, aim + 3);
    if (Math.hypot(next.z - prev.z, next.x - prev.x) > 1)
      return Math.atan2(next.z - prev.z, next.x - prev.x);
    const p = point(index, d);
    return Math.atan2(p.nx, -p.nz);
  }
  // Each car's whole lap, eased over time on its own clock.
  const motions = laps.map(({ clock, channels }, index) => {
    const { recorded, heading } = lines[index];
    const points = Array.from(grid, (d) => point(index, d));
    const heights = points.map((p) => p.y);
    const ease = (values: ArrayLike<number>, over = RATTLE_EASE_S) =>
      curveThrough(clock, eased(values, clock, over));
    return {
      x: ease(points.map((p) => p.x)),
      y: ease(heights),
      z: ease(points.map((p) => p.z)),
      bank: ease(points.map((p) => p.bank)),
      heading: ease(
        heading ??
          unwrapAngles(Float64Array.from(grid, (d) => direction(index, d))),
        recorded ? RATTLE_EASE_S : LIKELY_TURN_EASE_S,
      ),
      pitch: ease(
        Array.from(grid, (d) => {
          const lo = Math.max(0, d - 10),
            hi = Math.min(trackLengthM, d + 10);
          return Math.atan2(
            valueAt(grid, heights, hi) - valueAt(grid, heights, lo),
            hi - lo,
          );
        }),
      ),
      steer: ease(channels.steering.map((v) => v / 100)),
    };
  });
  function pose(index: number, d: number) {
    const { clock, channels } = laps[index];
    const motion = motions[index];
    const t = valueAt(grid, clock, d);
    return {
      x: motion.x(t),
      y: motion.y(t),
      z: motion.z(t),
      bank: motion.bank(t),
      heading: motion.heading(t),
      pitch: motion.pitch(t),
      speed: valueAt(grid, channels.speed, d),
      steer: motion.steer(t),
    };
  }
  function sample(d: number, lead: number) {
    const car = pose(0, d);
    const time = valueAt(grid, a.clock, d);
    const duration = b?.clock.at(-1) ?? 0;
    const ghostD =
      duration > 0 ? valueAt(b.clock, grid, (time + lead) % duration) : null;
    const other = ghostD === null ? null : pose(1, ghostD);
    // The ghost's place in your car's frame. It fades only once most of the
    // two cars overlaps, and goes only where they coincide.
    const dx = other ? other.x - car.x : 0,
      dz = other ? other.z - car.z : 0;
    const cos = Math.cos(car.heading),
      sin = Math.sin(car.heading);
    const ahead = dx * cos + dz * sin,
      aside = dz * cos - dx * sin;
    const apart = clamp(
      Math.max(Math.abs(ahead) / CAR_LENGTH_M, Math.abs(aside) / CAR_WIDTH_M) /
        FADE_OVERLAP,
      0,
      1,
    );
    // Later than you and clear of your car; until then its nose is in view.
    // Far off, only the clock tells: the track may double back past you.
    const behind =
      !!b &&
      time + lead < valueAt(grid, b.clock, d) - 0.005 &&
      (ahead < -CAR_LENGTH_M / 2 || Math.hypot(dx, dz) > CAR_LENGTH_M);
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
        opacity: apart * apart * (3 - 2 * apart),
      },
      time,
      rpm: valueAt(grid, a.channels.rpm, d),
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
  // driven lines, or the likely one. Pressure averaged over 30 m, heading
  // change over 14 m.
  function wear(m: number) {
    const d = m / scale;
    const recorded = lines.flatMap((line, i) =>
      line.recorded ? [point(i, d).offset] : [],
    );
    const offset = recorded.length
      ? recorded.reduce((sum, v) => sum + v, 0) / recorded.length
      : (likely?.(m) ?? 0);
    const first = roadSection(edges, m - 7),
      last = roadSection(edges, m + 7);
    const curve = Math.hypot(last.nx - first.nx, last.nz - first.nz);
    let pressure = 0;
    for (const lap of laps)
      for (let k = -15; k <= 15; k += 5)
        pressure += valueAt(
          grid,
          lap.channels.brake,
          (d + k + trackLengthM) % trackLengthM,
        );
    return {
      offset,
      strength: Math.min(
        1,
        (pressure / (700 * laps.length)) * 1.25 + curve * 3.4,
      ),
    };
  }
  return {
    sample,
    wear,
    trackLengthM,
    /** Laps with a recorded position, whose driven line can be painted. */
    traced: lines.flatMap((line, i) => (line.recorded ? [i] : [])),
    /** Where a lap's car ran at `d`, on the road surface. */
    trace: point,
  };
}
export type CoachModel = ReturnType<typeof buildLapCoach>;
export type CoachFrame = ReturnType<CoachModel["sample"]>;
