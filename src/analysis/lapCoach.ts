import { LAP_START_M, startsInPits } from "./pitExit";
import { tyreLoad, type RubberPass } from "./rubber";
import {
  buildTipGapAt,
  type LapTip,
  lowerBound,
  valueAt,
  type LapSeriesSet,
  type LapComparison,
} from "./lapTelemetryAnalysis";
import { getFormulaKey, hasErs } from "../utils/sessionTypes";
import { curveThrough, eased } from "./carMotion";
import { unwrapAngles, type LapLine } from "./trackMap";

/** Which laps drove the line they have. */
export const tracedLaps = (lines: readonly LapLine[]) =>
  lines.flatMap((line, i) => (line.recorded && !line.borrowed ? [i] : []));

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

/** Closer than this, two gear numbers under a pedal trace would touch. */
const SHIFT_LABEL_M = 12;

/**
 * Where a lap changed gear, to number a trace of it. Of two shifts too close
 * to label, the later one stays: the gear the corner is taken in. Worked out
 * once for the lap, so numbers never come and go as the trace scrolls.
 */
export function gearShifts(grid: ArrayLike<number>, gears: ArrayLike<number>) {
  const shifts: { distance: number; gear: number }[] = [];
  let last = gears[0];
  for (let i = 1; i < grid.length; i++) {
    const gear = gears[i];
    // The game passes through neutral on the way to the next gear.
    if (gear <= 0 || gear === last) continue;
    last = gear;
    const distance = grid[i];
    if (distance - (shifts.at(-1)?.distance ?? -Infinity) < SHIFT_LABEL_M)
      shifts.pop();
    shifts.push({ distance, gear });
  }
  return shifts;
}

/** Tyre centres in metres right and ahead of the eye, shared by road contact,
 * suspension and both cars. The Dallara keeps the rear axle, shortening the
 * wheelbase from 3.55 m to 3.135 m. The shift lights are all lit just before
 * the usual upshift: at 12,000 to 12,900 rpm in F1, and 8,100 to 8,500 in F2,
 * whose engine stops at 8,750. */
export function carSpec(formula: string | undefined) {
  const spec =
    getFormulaKey(formula) === "f2"
      ? {
          model: "dallara" as const,
          length: 5.285,
          front: 2.035,
          frontTrack: 1.59,
          rearTrack: 1.54,
          frontWidth: 0.305,
          rearWidth: 0.36,
          shiftLights: { first: 6000, all: 8000 },
        }
      : {
          model: "f1" as const,
          length: 5.4,
          front: 2.45,
          frontTrack: 1.59,
          rearTrack: 1.52,
          frontWidth: 0.332,
          rearWidth: 0.39,
          shiftLights: { first: 9000, all: 12000 },
        };
  const tyres = [
    [-spec.frontTrack / 2, spec.front],
    [spec.frontTrack / 2, spec.front],
    [-spec.rearTrack / 2, -1.1],
    [spec.rearTrack / 2, -1.1],
  ] as const;
  return { ...spec, width: 1.9, tyres };
}
export type CarSpec = ReturnType<typeof carSpec>;

/** Of 15 shift lights, how many are lit; null when revs weren't recorded. */
export function litLights(
  { shiftLights: { first, all } }: CarSpec,
  rpm: number | undefined,
) {
  if (!rpm || !(rpm > 0)) return null;
  return clamp(Math.round(((rpm - first) / (all - first)) * 15), 0, 15);
}

/**
 * What a lap may take back into the battery, and spend from it, MJ: the full
 * length of the two bars on the wheel's screen. The 2026 limit is the
 * regulations' and fits the bars in onboard footage of the game; before it, a
 * lap could spend one battery.
 */
export const lapEnergyMj = (is2026: boolean) => (is2026 ? 8.5 : 4);
/** The ghost starts to fade this share of a car away from yours. */
const FADE_OVERLAP = 0.4;
/** Eases a car's rattle over kerbs, and keeps every steering move. */
const RATTLE_EASE_S = 0.06;

/** The road's crossfall runs this far past the white line. */
export const SHOULDER_M = 2;
/** Where it runs on into the run-off, up to the barrier. */
export type BankedSpan = [side: "L" | "R", from: number, to: number];

/** How much of the crossfall is left out there, 0 to 1. */
export function slopeOn(
  banked: BankedSpan[] | undefined,
  side: "L" | "R",
  m: number,
) {
  let slope = 0;
  for (const [s, from, to] of banked ?? [])
    if (s === side && m > from && m < to)
      slope += Math.min(1, (m - from) / 20, (to - m) / 20);
  return slope;
}

/** The drawn road under a map point, searched from a nearby gate. */
function roadUnder(
  edges: RoadEdges,
  x: number,
  z: number,
  station: number,
  banked?: BankedSpan[],
) {
  let road = roadSection(edges, station);
  // Distance and gate fraction can disagree by several metres. Project along
  // the local tangent before sampling bank, especially on the steep climb.
  for (let k = 0; k < 2; k++) {
    station += (z - road.z) * road.nx - (x - road.x) * road.nz;
    road = roadSection(edges, station);
  }
  const offset = (x - road.x) * road.nx + (z - road.z) * road.nz;
  // The drawn ground is level past the shoulder, or slopes on in some corners.
  const over = Math.abs(offset) - road.width / 2 - SHOULDER_M;
  const at = ((station % edges.length) + edges.length) % edges.length;
  const slope = over > -1 ? slopeOn(banked, offset > 0 ? "L" : "R", at) : 1;
  const level = Math.max(0, over) * (1 - slope) * Math.sign(offset);
  const y = road.y + (offset - level) * road.bank;
  // A car leans less as its wheels come off the shoulder one by one.
  const lean = 1 - (1 - slope) * clamp((over + 1) / 2, 0, 1);
  return { ...road, bank: road.bank * lean, x, y, z, offset, station };
}

/** The road is sampled this finely for its rubber, metres. */
const PASS_STEP_M = 4;

/** A lap as the rubber it leaves: where on the drawn road, and how hard. */
export function rubberPass(
  edges: RoadEdges,
  trackLengthM: number,
  lap: {
    /** Lap distance, never falling. */
    d: ArrayLike<number>;
    x: ArrayLike<number>;
    z: ArrayLike<number>;
    speed: ArrayLike<number>;
    /** 0 to 100. */
    throttle: ArrayLike<number>;
    brake: ArrayLike<number>;
  },
): RubberPass {
  const station: number[] = [],
    offset: number[] = [],
    load: number[] = [],
    braking: number[] = [];
  let next = -Infinity;
  for (let i = 0; i < lap.d.length; i++) {
    const d = lap.d[i];
    if (!(d >= next) || !Number.isFinite(lap.x[i] + lap.z[i])) continue;
    next = d + PASS_STEP_M;
    const road = roadUnder(
      edges,
      lap.x[i],
      lap.z[i],
      (d * edges.length) / trackLengthM,
    );
    // Off the road there is nothing to lay it on.
    if (Math.abs(road.offset) > road.width / 2 + 2) continue;
    const before = roadSection(edges, road.station - 7),
      after = roadSection(edges, road.station + 7);
    const bend = Math.hypot(after.nx - before.nx, after.nz - before.nz) / 14;
    const throttle = (lap.throttle[i] || 0) / 100,
      brake = (lap.brake[i] || 0) / 100;
    if (station.length && road.station <= station[station.length - 1]) continue;
    station.push(road.station);
    offset.push(road.offset);
    load.push(tyreLoad(lap.speed[i] || 0, throttle, brake, bend));
    braking.push(brake);
  }
  return { station, offset, load, braking };
}

/** Session cars can be sideways or facing backwards. Turn the road's grade
 * and bank into the car's own frame, even when it stops during a spin. */
export function carOnRoad(
  edges: RoadEdges,
  trackLengthM: number,
  car: Pick<CoachFrame["car"], "x" | "z" | "heading" | "steer" | "speed"> & {
    d: number;
  },
  banked?: BankedSpan[],
) {
  const { x, z, heading, steer, speed } = car;
  const road = roadUnder(
    edges,
    x,
    z,
    (car.d * edges.length) / trackLengthM,
    banked,
  );
  const grade =
    (roadSection(edges, road.station + 3).y -
      roadSection(edges, road.station - 3).y) /
    6;
  const cos = Math.cos(heading),
    sin = Math.sin(heading);
  const along = -road.nz * cos + road.nx * sin;
  const across = road.nx * cos + road.nz * sin;
  return {
    x,
    y: road.y,
    z,
    heading,
    steer: Number.isFinite(steer) ? steer : 0,
    speed,
    roadHeading: Math.atan2(road.nx, -road.nz),
    pitch: Math.atan(grade * along + road.bank * across),
    bank: road.bank * along - grade * across,
  };
}

/**
 * The replay of lap A, along its own recorded position or a borrowed line
 * (`LapLine.borrowed`). Lap B is a car only with its own; without one it is a
 * distance along the lap (`marker`), never a place on the road.
 */
export function buildLapCoach(
  series: LapSeriesSet,
  lines: LapLine[],
  edges: RoadEdges,
  batteryMj: number,
  energyMj = lapEnergyMj(true),
  banked?: BankedSpan[],
) {
  const { grid, laps, trackLengthM, gaps } = series;
  const [a, b] = laps;
  const spec = carSpec(a.formula);
  const scale = edges.length / trackLengthM;
  /** Where a lap's car was at `d`, on the surface of the drawn road. */
  const point = (index: number, d: number) =>
    roadUnder(
      edges,
      valueAt(grid, lines[index].x, d),
      valueAt(grid, lines[index].y, d),
      d * scale,
      banked,
    );
  /** Which way a lap's car points at `d`, from the direction it moves in. */
  function direction(index: number, d: number) {
    const speed = valueAt(grid, laps[index].channels.speed, d);
    // Equivalent rear slip look-ahead fitted to the Austria onboard.
    const ahead = d + clamp(0.003 * (speed / 3.6) ** 2 - 1.6, 0, 6);
    const aim = clamp(ahead, 3, trackLengthM - 3);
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
    if (!recorded) return null;
    const points = Array.from(grid, (d) => point(index, d));
    const heights = points.map((p) => p.y);
    const calm = (values: ArrayLike<number>) =>
      eased(values, clock, RATTLE_EASE_S);
    const ease = (values: ArrayLike<number>) =>
      curveThrough(clock, calm(values));
    const bank = calm(points.map((p) => p.bank));
    const facing = calm(
      heading ??
        unwrapAngles(Float64Array.from(grid, (d) => direction(index, d))),
    );
    const pitch = calm(
      Array.from(grid, (d) => {
        const lo = Math.max(0, d - 10),
          hi = Math.min(trackLengthM, d + 10);
        return Math.atan2(
          valueAt(grid, heights, hi) - valueAt(grid, heights, lo),
          hi - lo,
        );
      }),
    );
    // The car rests on the drawn road by whichever tyre meets it first, so
    // none sinks into a dip. The recorded height can't place it: the game's
    // gates float up to 20 cm over its own asphalt.
    const resting = points.map((p, i) => {
      const cos = Math.cos(facing[i]),
        sin = Math.sin(facing[i]);
      const roll = Math.atan(bank[i]);
      return Math.max(
        ...spec.tyres.map(([right, ahead]) => {
          const across = right * Math.cos(roll),
            along = ahead * Math.cos(pitch[i]);
          const under = roadUnder(
            edges,
            p.x + along * cos - across * sin,
            p.z + along * sin + across * cos,
            p.station + along,
            banked,
          );
          return (
            under.y -
            ahead * Math.sin(pitch[i]) +
            right * Math.sin(roll) * Math.cos(pitch[i])
          );
        }),
      );
    });
    return {
      x: ease(points.map((p) => p.x)),
      y: ease(resting),
      z: ease(points.map((p) => p.z)),
      bank: curveThrough(clock, bank),
      heading: curveThrough(clock, facing),
      pitch: curveThrough(clock, pitch),
      steer: ease(channels.steering.map((v) => v / 100)),
    };
  });
  function pose(index: number, d: number) {
    const { clock, channels } = laps[index];
    const motion = motions[index]!;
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
  // F2 records both ERS channels too, as zeros.
  const ers = hasErs(a.formula);
  // A car without ERS records a flat zero store.
  const hasBattery =
    a.ersRecorded.store && a.channels.ersMj.some((mj) => mj > 0);
  // What the battery has taken back and given up since the line.
  const recovered = new Float32Array(grid.length),
    spent = new Float32Array(grid.length);
  for (let i = 1; i < grid.length; i++) {
    const change = a.channels.ersMj[i] - a.channels.ersMj[i - 1];
    recovered[i] = recovered[i - 1] + Math.max(0, change);
    spent[i] = spent[i - 1] + Math.max(0, -change);
  }
  function sample(d: number, lead: number) {
    const car = pose(0, d);
    const time = valueAt(grid, a.clock, d);
    const duration = b?.clock.at(-1) ?? 0;
    const ghostD =
      duration > 0 ? valueAt(b.clock, grid, (time + lead) % duration) : null;
    const other = ghostD === null || !motions[1] ? null : pose(1, ghostD);
    // Without a position B is only a distance: the cross-section of the road
    // where your own car is at that lap distance.
    const gate =
      ghostD === null || motions[1] ? null : point(0, ghostD).station;
    const gapM = gate === null ? 0 : gate - point(0, d).station;
    // The ghost's place in your car's frame. It fades only once most of the
    // two cars overlaps, and goes only where they coincide.
    const dx = other ? other.x - car.x : 0,
      dz = other ? other.z - car.z : 0;
    const cos = Math.cos(car.heading),
      sin = Math.sin(car.heading);
    const ahead = dx * cos + dz * sin,
      aside = dz * cos - dx * sin;
    const apart = clamp(
      Math.max(Math.abs(ahead) / spec.length, Math.abs(aside) / spec.width) /
        FADE_OVERLAP,
      0,
      1,
    );
    // Later than you and clear of your car; until then its nose is in view.
    // Far off, only the clock tells: the track may double back past you.
    const behind =
      !!b &&
      time + lead < valueAt(grid, b.clock, d) - 0.005 &&
      (ahead < -spec.length / 2 || Math.hypot(dx, dz) > spec.length);
    const i = Math.min(lowerBound(grid, d), grid.length - 1);
    const rpm = valueAt(grid, a.channels.rpm, d);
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
      marker:
        gate === null
          ? null
          : {
              ...roadSection(edges, gate),
              aheadM: gapM - Math.round(gapM / edges.length) * edges.length,
            },
      time,
      rpm,
      lights: litLights(spec, rpm),
      gear: a.channels.gear[i],
      /** Null for a car without one. */
      battery:
        ers && a.ersRecorded.store
          ? clamp(valueAt(grid, a.channels.ersMj, d) / batteryMj, 0, 1)
          : null,
      /** Shares of a lap's energy: taken back so far, and left to spend. */
      energy: hasBattery
        ? {
            recovered: clamp(valueAt(grid, recovered, d) / energyMj, 0, 1),
            left: clamp(1 - valueAt(grid, spent, d) / energyMj, 0, 1),
          }
        : null,
      /** The recorded deploy mode, null without one or without ERS. What draws it wants
       * `shownErsMode()`, which knows Overtake Mode. */
      ersMode: ers && a.ersRecorded.mode ? a.channels.ersMode[i] : null,
      pedals: pedals(a),
      reference: b ? pedals(b) : null,
      delta: gaps[0] ? valueAt(grid, gaps[0].gapS, d) : null,
    };
  }
  // Bake a faint pair of tyre tracks into the road around the available
  // driven lines. Pressure averaged over 30 m, heading change over 14 m.
  const wear = lines.flatMap(({ recorded, x, y: z }, i) =>
    recorded
      ? [
          rubberPass(edges, trackLengthM, {
            d: grid,
            x,
            z,
            ...laps[i].channels,
          }),
        ]
      : [],
  );
  return {
    spec,
    recorded: a.recorded,
    pitOut: laps.map((lap, i) => {
      if (!lines[i]?.recorded || lines[i].borrowed) return false;
      const outside = Array.from({ length: LAP_START_M / 10 }, (_, k) => {
        const { offset, width } = point(i, k * 10);
        return Math.abs(offset) - width / 2;
      });
      return !!lap.pitOutLap || startsInPits(outside);
    }),
    sample,
    wear,
    trackLengthM,
    /** Laps whose own driven line can be painted; a borrowed one is not theirs. */
    traced: tracedLaps(lines),
    trace: point,
  };
}
export type CoachModel = ReturnType<typeof buildLapCoach>;
export type CoachFrame = ReturnType<CoachModel["sample"]>;
