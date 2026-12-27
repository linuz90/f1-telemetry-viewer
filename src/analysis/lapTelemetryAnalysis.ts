import {
  COMPLETE_LAP_TOLERANCE_M,
  isStandingStart,
} from "../utils/lapRecording/reader";
import type { LapTrace } from "../utils/lapRecording/types";
import { F1_26_COMPARISON_KEY } from "../constants/formulas";
import { titleCaseName } from "../utils/format";
import {
  getFormulaComparisonKey,
  hasErs,
  isQualifyingSessionType,
  isTimeTrialSessionType,
  isRaceSessionType,
} from "../utils/sessionTypes";
import type { TrackCorner } from "../utils/tracks";
import { BOOST_MODE, ersModeLabel, shownErsMode } from "./lapEnergy";
import { overtakeAlwaysOn } from "./overtakeMode";
import { unwrapAngles, type TrackMapZone } from "./trackMap";

/**
 * Lap-against-lap analysis for Pits n' Giggles lap recordings.
 *
 * How a comparison is built, in the order of this file:
 * 1. `prepareLap` cleans one recording: samples before the line are dropped
 *    and the clock is repaired and pinned to the official lap time.
 * 2. `buildLapSeries` puts laps on one distance grid. The gap is A's elapsed
 *    time minus the comparison's at the same distance, so positive means A is
 *    behind.
 * 3. `detectCornerUnits` splits the lap into units that run from where either
 *    lap first lifts or brakes to the next unit's start, so the straight after
 *    a corner belongs to that corner's exit.
 * 4. `compareLaps` measures each unit as the gap change across it, split for
 *    corners into three phases (way in, way out, run to the next unit). Units
 *    telescope, so they always add up to the official lap-time difference.
 * 5. Linked units share a verdict. Only repeat wins against the same reference earn a keep.
 */

// ---------------------------------------------------------------------------
// Tuning
//
// Every threshold the analysis applies is a constant in this section, with
// what it gates and what it rests on. The evidence so far is one circuit and
// one car: Melbourne in F1 26, two dry qualifying runs and one wet race (49
// laps). Expect to revisit corner detection on circuits with tighter chicanes,
// and the battery rules for cars without the F1 26 battery.
//
// `pnpm check:lap-telemetry` re-measures the clock accuracy on every recording
// in TELEMETRY_DIR and counts tips by kind and category. Run it before and
// after changing a constant: a change shows up as tips moving between rows.
// "Judgement" marks a value picked by reading traces, not measured.
// ---------------------------------------------------------------------------

// --- Measurement -----------------------------------------------------------

/**
 * Analysis and display grid spacing. Recordings sample every 1–2 m at racing
 * speed (30–60 Hz), so a finer grid would only interpolate.
 */
export const GRID_STEP_M = 2;
/**
 * Smallest net time change that gets a tip. The recording's clock ticks at
 * 60 Hz and lags the distance channel by up to a tick. Against official sector
 * times one lap's clock is off by 10 ms RMS (worst 21 ms) and the gap between
 * two laps by 6 ms RMS (worst 20 ms). A stretch's time is the difference of
 * two gap readings, about 9 ms RMS, so the floor is a little over three times
 * that. Lower it only if the check shows a better clock.
 */
export const TIP_FLOOR_S = 0.03;
/**
 * A corner that nets under the tip floor still gets a note when one phase
 * moved this much: time won on the brakes and handed back on the exit is real
 * and worth seeing, and a net-only floor would hide it. Higher than the tip
 * floor because phase boundaries (slowest point, back to flat) sit where the
 * gap moves fastest, so a phase is read less exactly than a whole unit.
 */
const WASH_PHASE_FLOOR_S = 0.05;
/** Half-width of the moving average applied to the charted gap. */
const GAP_SMOOTHING_HALF_WINDOW_M = 50;
/**
 * Tighter average for reading the gap at unit and phase boundaries, which sit
 * in braking zones where the gap moves fastest: ±50 m there shifted about
 * 0.01 s into the neighbouring stretch. Against official sector times the gap
 * is as accurate at ±20 m as at ±50 m (6 ms RMS); unaveraged it is 10 ms.
 */
const UNIT_GAP_HALF_WINDOW_M = 20;

// --- Clock -----------------------------------------------------------------
// Online, another car's lap clock is the game's local estimate, not the
// server's timing: it resets to 0 when the lap start arrives, 8–30 m past
// the line (up to 0.9 s late on a laggy connection), and one network update
// after each sector line it jumps to the official split. Between corrections
// it ticks at the right rate. The player's own clock and offline AI cars are
// exact. Measured on Bahrain, Oct 2026: 354 laps of 18 online rivals.
//
// The game can also set that clock back by 2–10 s mid-lap, for most of the
// field at once around a full safety car, and gives the time back in one step
// after a later line. Pits n' Giggles up to 5.0.0-beta.5 drops every sample
// until the clock has caught up, so the next one is hundreds of metres on and
// no time later. Seen in 3 of 33 races, on up to 104 laps of one (Imola, Nov
// 2026).

/**
 * Corrections land within this distance after the line or a sector start
 * (47 m the furthest seen), so only clock steps there are checked.
 */
const CLOCK_RESYNC_WINDOW_M = 80;
/**
 * Faster than any car (360 km/h): a lap recorded from mid-lap whose clock
 * says it got there sooner was reset on the way (one lap in 628 of two real
 * races), so it is timed from the line instead.
 */
const FASTEST_MPS = 100;
/**
 * A clock step that disagrees with distance over speed by more than this,
 * within the window, is a correction. Steady steps agree to a few ms;
 * corrections are 40–350 ms. Outside the window lap distance can run up to
 * 0.1 s per sample ahead of speed in hairpins (it follows the track's
 * reference line, not the car's), so steps there are trusted.
 */
const CLOCK_RESYNC_TOLERANCE_S = 0.04;
/**
 * A longer step is the car standing, in its pit box or after a spin, which the
 * clock times right. Unless the car was moving at both ends of it: then a
 * clock that had been set back caught up, up to 1.3 km past the line. Cars standing
 * read under 30 km/h there and moving ones over 60, in 9,135 laps.
 */
const CLOCK_RESYNC_MAX_S = 0.5;
const STANDING_KMH = 30;
/** Lap distance grows by under 2 m a sample. A longer step is a leap. */
const LEAP_M = 10;
/**
 * A lap whose rebuilt clock misses its official lap time by more than this
 * is flagged: its trace is not the lap that was timed, or the car warped.
 * Repaired laps land within 0.03 s; the PnG 5.0.0-beta.1 online qualifying
 * laps that ran 1–19 s long, and laps with a network warp, do not.
 */
export const CLOCK_DRIFT_LIMIT_S = 0.3;

// --- Corner detection ------------------------------------------------------

/**
 * A slowest point is the lowest speed within this distance either side, which
 * also makes it the closest two corners can sit and still be two units.
 * Melbourne's Turns 9 and 10 are about 100 m apart: they split when a lap
 * shows two speed dips there and merge into "Turns 9–10" when it shows one.
 */
const APEX_WINDOW_M = 80;
/**
 * A slowest point must also sit this far below the top speed within
 * `APEX_CONTEXT_M` before and after it. 20 km/h keeps Melbourne's fast Turn 6
 * and Turns 9–10 (60 km/h and more) and ignores Turn 12 in the dry (6 km/h),
 * which is a kink. In the wet Turn 12 drops enough to become a corner.
 */
const APEX_MIN_DROP_KMH = 20;
const APEX_CONTEXT_M = 300;
/**
 * How far before the slowest point a lift can start and still open the
 * corner. Melbourne's longest is Turns 9–10: the lift comes 246 m before the
 * slowest point, because the car scrubs speed through both turns at full
 * throttle.
 */
const ONSET_LOOKBACK_M = 400;
/**
 * A lap counts as off the throttle below this, or with the brake above
 * `BRAKE_NOISE_PCT`. This decides where a corner unit starts and whether a
 * lap "stayed flat". Judgement: both pedals read a clean 0 or 100 at rest in
 * the recordings checked, so the margins only absorb interpolation.
 */
const OFF_THROTTLE_PCT = 95;
const BRAKE_NOISE_PCT = 2;
/** Throttle at or above this is full throttle. Judgement, as above. */
const FULL_THROTTLE_PCT = 98;
/**
 * A run of full throttle has to last this long to count as "flat". Between
 * Melbourne's Turns 3 and 4 both laps are flat for about 40 m before lifting
 * again; that stab must not end the corner.
 */
const SUSTAINED_THROTTLE_M = 50;
/**
 * Official turn markers come from real reference laps, not the game: on the
 * Melbourne corners checked they sat 9–47 m before the game's slowest point,
 * moving about 20 m with the driver's line. A marker this far past the
 * slowest point still belongs to the corner; the next turn of a chicane
 * (Melbourne's Turn 2, 46 m or more past) does not, unless the laps are still
 * off the throttle there.
 */
const TURN_APEX_SLACK_M = 30;
/** Furthest a marker can sit from a stretch and still name it. Judgement. */
const TURN_NEAREST_MAX_M = 120;

// --- Driver inputs ---------------------------------------------------------
// Where a lap lifts, brakes and gets back to full throttle, and how far two
// laps must differ before a tip says they did. All judgement so far: there
// are too few laps to measure how much one driver varies lap to lap. More
// same-driver laps on one tyre would let these be set from that spread.

/**
 * Pedal levels for the points quoted in evidence ("came off the throttle 7 m
 * later", "braked 5 m later"). Stricter than `OFF_THROTTLE_PCT` and
 * `BRAKE_NOISE_PCT` so the distance is where the pedal clearly moved, not
 * where it first wavered.
 */
const LIFT_PCT = 90;
const BRAKING_PCT = 10;
/**
 * Lift, braking and slowest points this far apart count as different. Samples
 * are 1–2 m apart, so each lap's point is good to about 2 m.
 */
const BRAKE_POINT_DIFF_M = 5;
/**
 * Full-throttle points this far apart count as different. Looser than the
 * braking point because the pedal ramps up over tens of metres and the
 * `FULL_THROTTLE_PCT` crossing moves with the ramp.
 */
const THROTTLE_POINT_DIFF_M = 10;
/**
 * Speeds this far apart count as different: slowest point, exit speed, entry
 * to a straight, and the largest difference along a stretch. Speed is recorded
 * in whole km/h, so 1–2 km/h between two laps can be rounding alone.
 */
const SPEED_DIFF_KMH = 3;
// These are trial thresholds, not a model of the car. Compare on distance
// for landmarks and on each driver's own clock for pedal and shift durations.
const BRAKE_HOLD_M = 6; // Reject a single tick on the brake.
const BOUNDARY_TEST_M = 10; // Moving the gates this far must preserve the verdict.
const RESET_M = 40; // Matched speed and gap this long end a cancelled move.
const RESET_GAP_S = 0.01; // About one stretch's clock uncertainty.
const RESET_KMH = 2; // Integer speed channels can differ by rounding.
const KEEP_WINS = 3; // Independent successful attempts against one comparison lap.
const STEER_ON = 0.2; // Fraction of local peak for turn-in and settled running.
const UNWOUND = 0.5; // Half steering lock on the way out.
const RELEASE_PCT = 5; // Below this both pedals count as released.
const RELEASE_FROM_PCT = 50; // Time the last half of the brake release.
const TAIL_S = 0.1; // Excess brake overlap or an abrupt taper.
const COAST_S = 0.15; // Extra time on neither pedal worth testing.
const PICKUP_PCT = 20; // First sustained power after the throttle trough.
const PICKUP_HOLD_M = 10; // Ignore a balancing tap.
const BUILD_S = 0.15; // Extra time from initial pickup to 90%.
const CORRECTION_PCT = 15; // A second lift during the build, in pedal points.
const CORRECTION_S = 0.1; // Require a sustained lift with opposite lock.
const EXIT_SAMPLE_M = 60; // Check acceleration beyond the shared minimum.
const GEAR_WINDOW_M = 20; // Each side of the driver's first minimum.
const GEAR_SHARE = 0.8; // Minimum occupancy to call a gear held.
const GEAR_DWELL_M = 10; // Shorter gear changes may be a transient.
const LINE_DIFF_M = 2; // Roughly a car width laterally, ignoring along-track drift.
const PATH_TANGENT_M = 20; // Chord length for direction from sampled positions.
const TURN_PROGRESS = 0.8; // Compare late direction change on simple bends.
const RPM_EXCESS = 0.06; // Above the lap's clean straight RPM/speed ratio.
const RPM_HOLD_S = 0.15; // Excess must persist through a throttle build.
const SHIFT_MARGIN_S = 0.2; // Ignore rev transients around shifts.

// --- Battery ---------------------------------------------------------------
// Stored energy is exact in the recording (joules, or a float percentage of
// the store in 5.0.0-beta.2), so these are about what is worth saying, not
// about measurement. For scale, the F1 26 qualifying laps checked cross the
// line with about 3 MJ and finish empty.

const MJ = 1_000_000;
/** Store size when no paired session reports `ers-max-capacity`: 4 MJ in F1 25 and F1 26. */
const DEFAULT_ERS_CAPACITY_J = 4 * MJ;

/** The battery's size for a lap, joules. */
export function ersCapacityJ(context: Pick<LapContext, "ersMaxCapacityJ">) {
  return context.ersMaxCapacityJ ?? DEFAULT_ERS_CAPACITY_J;
}
/**
 * Battery counts as empty below this. The store settles at a few kJ rather
 * than zero once deployment stops (0.00–0.01 MJ in the Melbourne traces).
 */
const BATTERY_EMPTY_J = 20_000;
/**
 * Battery is only blamed on a full-throttle stretch at least this long, with
 * both laps flat for `FLAT_STRETCH_MIN_SHARE` of it. Shorter, or with a lift
 * in it, and throttle explains the speed better than deployment does.
 */
const BATTERY_STRETCH_MIN_M = 100;
const FLAT_STRETCH_MIN_SHARE = 0.9;
/** One lap ran dry "sooner" when it emptied at least this far before the other. */
const RAN_DRY_DIFF_M = 20;
/** Time before a battery split that its summary leaves out, too little to miss. */
const SPLIT_SHOWN_S = 0.01;
/** Boost used this much more or less leads a summary over the charge it cost. */
const BOOST_SHOWN_M = 50;
const ENERGY_DIFF_J = 0.1 * MJ; // Material extra draw or recovery.
const ENERGY_MATCH_J = 0.05 * MJ; // Starting/finishing charge tolerance and draw signal over 100 m.
const MODE_HOLD_M = 10; // A sustained mode difference, as in lapEnergy.
const POWER_SPEED_M = 30; // Speed separation must last beyond a sample or shift.

// --- Comparability chips ---------------------------------------------------

/** Tyres count as the same up to this many points of worst-wheel wear apart. Judgement. */
const TYRE_WEAR_SAME_PCT = 5;
/**
 * Battery counts as the same when both the store at the line and the energy
 * used over the lap are within this, about 10% of a lap's use. Judgement.
 */
const BATTERY_SAME_J = 0.3 * MJ;

export interface LapContext {
  key: string;
  driverName: string;
  team?: string;
  isPlayer: boolean;
  sessionType: string;
  /** The recording the lap is from: two race laps from different races. */
  recordingSlug?: string;
  /** Same lap in separate saves counts once. */
  attemptId?: string;
  trackName?: string;
  formula?: string;
  valid?: boolean;
  pitInLap?: boolean;
  pitOutLap?: boolean;
  restricted?: boolean;
  setupId?: string;
  traffic?: boolean;
  lapNumber: number;
  /** Started on the grid, as recorded; a race's lap 1 counts either way. */
  standingStart?: boolean;
  lapTimeMs: number;
  /**
   * No official lap time: a crash or the save's end cut the lap short. Its
   * rebuilt clock is kept as recorded rather than stretched onto
   * `lapTimeMs`, which then only bounds the standing-start clock.
   */
  untimed?: boolean;
  /** Official elapsed time at the ends of sectors 1 and 2, from the paired session JSON. */
  sectorEndsMs?: [number, number];
  compound?: string;
  /** The lap's weather, or undefined where the recording can't tell. */
  weather?: string;
  /** The game's clock when the lap began, minutes since midnight. */
  timeOfDay?: number;
  /** The recorded clock by lap distance, in order, from where the lap began. */
  clockMarks?: { distance: number; timeOfDay: number }[];
  /** Battery store size from the paired session JSON, joules. */
  ersMaxCapacityJ?: number;
}

type Stretch = [from: number, to: number];

export interface PreparedLap {
  context: LapContext;
  /** Availability before gap filling, including coverage at the timing lines. */
  recorded?: {
    inputs: boolean;
    speed: boolean;
    /** Stretches without pedals or speed, long enough to move a mark. */
    inputGaps: Stretch[];
    steeringGaps: Stretch[];
    /** Without the battery's deploy mode, so without knowing about Boost. */
    modeGaps: Stretch[];
    gear: boolean;
    rpm: boolean;
    steering: boolean;
  };
  trackLengthM: number;
  /** Strictly increasing distance, 0 at the line, track length at the end. */
  d: Float64Array;
  /** Seconds since the line, pinned to the official lap time at the end. */
  t: Float64Array;
  /** `t` steadied for replays (`replayClock`); gaps and tips read `t`. */
  clock: Float64Array;
  /**
   * The rebuilt clock's lap time minus the official one, before pinning.
   * Undefined when the trace has no clock and time comes from speed.
   */
  clockDriftS?: number;
  speed: Float64Array;
  /** Replay must not graph the clock reconstruction's filled-in values. */
  missingSpeed?: Uint8Array;
  throttle: Float64Array;
  brake: Float64Array;
  steering: Float64Array;
  gear: Float64Array;
  rpm: Float64Array;
  /** Stored battery energy, joules. */
  ersJ: Float64Array;
  /** Game ERS deploy mode (UDP enum, 0-3); see `ersModeLabel` in lapEnergy.ts. */
  ersMode: Float64Array;
  /**
   * Which ERS sensors the recording had on. A missing one still fills its
   * array with zeros, which must not be read as an empty store or as None.
   */
  ersRecorded: { store: boolean; mode: boolean };
  /** Worst-wheel tyre wear at the line, percent. */
  wearStartPct?: number;
  /**
   * The car's position in the game's world frame, metres, when the recording
   * has it (`motion.position.x/z`). The road in `trackMap.ts` is in the same
   * frame. The height (`y`) is left out: the road is drawn from the game's
   * gates, and a car placed by its own height would float or sink.
   */
  position?: { x: Float64Array; z: Float64Array };
  /**
   * Where the car pointed, radians in the same world frame, when recorded
   * (`motion.yaw`, part of the same Position preset). Unwrapped, so it runs
   * on past ±π instead of jumping and can be interpolated.
   */
  yaw?: Float64Array;
  /**
   * What the wheels were on, when recorded (`surface_type.*`): 0 all four on
   * the road, 1 at least one on a kerb, 2 at least one off it.
   */
  surface?: Float64Array;
}

/** First index whose value is at or above `target` in a sorted array. */
export function lowerBound(values: ArrayLike<number>, target: number): number {
  let lo = 0;
  let hi = values.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (values[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Linear interpolation of `values` (sampled at `d`) at distance `x`. */
export function valueAt(
  d: ArrayLike<number>,
  values: ArrayLike<number>,
  x: number,
): number {
  const n = d.length;
  if (n === 0) return Number.NaN;
  if (x <= d[0]) return values[0];
  if (x >= d[n - 1]) return values[n - 1];
  const j = lowerBound(d, x);
  const d0 = d[j - 1];
  const d1 = d[j];
  const w = d1 === d0 ? 0 : (x - d0) / (d1 - d0);
  return values[j - 1] + (values[j] - values[j - 1]) * w;
}

/** Forward-fill NaNs; leading NaNs take the first finite value. */
export function fillGaps(values: Float64Array): void {
  let last = 0;
  for (const value of values) {
    if (Number.isFinite(value)) {
      last = value;
      break;
    }
  }
  for (let i = 0; i < values.length; i += 1) {
    if (Number.isFinite(values[i])) last = values[i];
    else values[i] = last;
  }
}

/**
 * Elapsed seconds at every sample of a prepared lap (`d` runs from 0 to the
 * track length; `clock` holds the recorded clock of samples 1 to n - 2),
 * pinned to 0 at the line and the official lap time at the end.
 *
 * The clock is rebuilt from its own steps, so another car's late reset and
 * line corrections (see Clock in Tuning) never become time: the first sample
 * is reached from the line at its own speed, and a step near a timing line
 * that disagrees with distance over speed is replaced by it. Without a clock,
 * time comes from speed. The official sector splits, when known, then anchor
 * either at the sector starts. Where samples are lost and the clock can't say
 * for how long, `travel` only estimates it, so that leap takes whatever its
 * sector is out by.
 */
function lapClock(
  d: Float64Array,
  travel: Float64Array,
  /** Only a recording with both can tell a clock that was set back. */
  car: { driven: Float64Array; speed: Float64Array } | undefined,
  clock: readonly number[],
  context: LapContext,
  sectorStartsM: readonly [number, number] | undefined,
): { t: Float64Array; clockDriftS?: number } {
  const n = d.length;
  const trackLengthM = d[n - 1];
  const lapTimeS = context.lapTimeMs / 1000;
  const sectors =
    sectorStartsM &&
    sectorStartsM[0] > 0 &&
    sectorStartsM[0] < sectorStartsM[1] &&
    sectorStartsM[1] < trackLengthM
      ? sectorStartsM
      : undefined;
  // The official times along the lap: the line, the sector starts when the
  // splits are known, and the lap time.
  const ends = context.sectorEndsMs;
  const lapAnchors: [number, number][] =
    sectors &&
    ends &&
    0 < ends[0] &&
    ends[0] < ends[1] &&
    ends[1] < context.lapTimeMs
      ? [
          [0, 0],
          [sectors[0], ends[0] / 1000],
          [sectors[1], ends[1] / 1000],
          [trackLengthM, lapTimeS],
        ]
      : [
          [0, 0],
          [trackLengthM, lapTimeS],
        ];
  // The exporter repeats the previous clock value on alternate samples, so
  // only samples where it moved count; a clock frozen at one value is none.
  let moved = 0;
  for (let i = 1; i < clock.length; i += 1) {
    if (clock[i] > clock[i - 1]) moved += 1;
  }
  let t: Float64Array;
  let clockDriftS: number | undefined;
  // Where and when the recording began, for a lap recorded from mid-lap.
  let recordedFrom: [number, number] | undefined;
  /** Samples whose time from the one before is only an estimate. */
  const leapt: number[] = [];
  const moving = (i: number) => !!car && car.speed[i] > STANDING_KMH;
  const leapM = (i: number) => (car ? car.driven[i] - car.driven[i - 1] : 0);
  if (moved < clock.length / 4) {
    t = Float64Array.from(travel);
  } else {
    const lines = [0, ...(sectors ?? [])];
    const nearLine = (x: number) =>
      x > trackLengthM - CLOCK_RESYNC_WINDOW_M ||
      lines.some((line) => x >= line && x <= line + CLOCK_RESYNC_WINDOW_M);
    t = new Float64Array(n).fill(Number.NaN);
    t[0] = 0;
    t[1] = travel[1];
    // A standing start begins on the grid, the clock running from lights
    // out, so past the line it already holds that time. Read it after the
    // last reset near the line: another car's clock can be stale at first.
    const standingStart = isStandingStart(context, context.sessionType);
    if (standingStart) {
      let start = 1;
      for (let i = 2; i < n - 1 && d[i] <= CLOCK_RESYNC_WINDOW_M; i += 1) {
        if (clock[i - 1] < clock[i - 2]) start = i;
      }
      const gridClock = clock[start - 1] - (travel[start] - travel[1]);
      if (gridClock >= 0 && gridClock < lapTimeS) t[1] = gridClock;
    }
    // A lap recorded from mid-lap (a save that began there) starts at its
    // own clock, not the time to drive there from the line, when that clock
    // fits: no faster than any car, and before the next official time.
    const nextOfficialS = lapAnchors.find(([x]) => x > d[1])?.[1] ?? lapTimeS;
    if (
      d[1] > CLOCK_RESYNC_WINDOW_M &&
      clock[0] >= d[1] / FASTEST_MPS &&
      clock[0] < nextOfficialS
    ) {
      t[1] = clock[0];
      recordedFrom = [d[1], clock[0]];
    } else if (
      car &&
      !standingStart &&
      // Lost before the first sample, or braking into its pit box there.
      (d[1] > CLOCK_RESYNC_WINDOW_M || !moving(1))
    )
      leapt.push(1);
    let last = 1;
    for (let i = 2; i < n - 1; i += 1) {
      if (
        leapM(i) > LEAP_M &&
        leapM(i) > (clock[i - 1] - clock[i - 2]) * FASTEST_MPS
      ) {
        t[i - 1] = t[last] + travel[i - 1] - travel[last];
        t[i] = t[i - 1] + travel[i] - travel[i - 1];
        leapt.push(i);
        last = i;
        continue;
      }
      // A repeated or missing value is filled in by distance below.
      if (!Number.isFinite(clock[i - 1]) || clock[i - 1] === clock[last - 1])
        continue;
      // Negative for a reset, a flashback, or the previous lap's clock still
      // running past the line.
      const step = clock[i - 1] - clock[last - 1];
      const expected = travel[i] - travel[last];
      const correction =
        step < CLOCK_RESYNC_MAX_S
          ? nearLine(d[i]) &&
            Math.abs(step - expected) > CLOCK_RESYNC_TOLERANCE_S
          : d[i] - d[last] < LEAP_M && moving(last) && moving(i);
      t[i] = t[last] + (step >= 0 && !correction ? step : expected);
      last = i;
    }
    t[n - 1] = t[last] + travel[n - 1] - travel[last];
    if (car && trackLengthM - d[last] > CLOCK_RESYNC_WINDOW_M)
      leapt.push(n - 1);
    let previous = 0;
    for (let i = 1; i < n; i += 1) {
      if (Number.isNaN(t[i])) continue;
      for (let j = previous + 1; j < i; j += 1) {
        t[j] =
          t[previous] +
          ((t[i] - t[previous]) * (d[j] - d[previous])) / (d[i] - d[previous]);
      }
      previous = i;
    }
    clockDriftS = t[n - 1] - lapTimeS;
  }
  if (context.untimed) return { t };

  // Stretch each stretch between anchors onto the official time. A lap
  // recorded from mid-lap keeps its own start: the anchors behind it have
  // no samples to stretch.
  const start = recordedFrom;
  // A split inside a leap can't say where in it the car was.
  const anchors = (
    start ? [start, ...lapAnchors.filter(([x]) => x > start[0])] : lapAnchors
  ).filter(([x]) => !leapt.some((i) => d[i - 1] < x && x < d[i]));
  // Between two official times only the leaps are estimates, so they take up
  // what is out, each by its share, and the driving recorded stays as it was.
  for (let k = 1; k < anchors.length; k += 1) {
    const [[x0, official0], [x1, official1]] = anchors.slice(k - 1);
    const leaps = leapt.filter((i) => d[i] > x0 && d[i] <= x1);
    const owedS =
      official1 - official0 - (valueAt(d, t, x1) - valueAt(d, t, x0));
    const estimatedS = leaps.reduce((sum, i) => sum + t[i] - t[i - 1], 0);
    for (const i of leaps) {
      const stepS = t[i] - t[i - 1];
      const lateS = Math.max(
        (owedS * stepS) / estimatedS,
        leapM(i) / FASTEST_MPS - stepS,
      );
      for (let j = i; j < n; j += 1) t[j] += lateS;
    }
  }
  const from = anchors.map(([x]) => valueAt(d, t, x));
  const rebuilt = Float64Array.from(t);
  let k = 0;
  for (let i = 1; i < n; i += 1) {
    while (k < anchors.length - 2 && d[i] > anchors[k + 1][0]) k += 1;
    const [, to0] = anchors[k];
    const [, to1] = anchors[k + 1];
    t[i] =
      to0 + ((rebuilt[i] - from[k]) * (to1 - to0)) / (from[k + 1] - from[k]);
  }
  t[n - 1] = lapTimeS;
  return { t, clockDriftS };
}

/**
 * Half-width of the average that steadies a replay, applied twice: long
 * enough to cover runs of late samples, short enough to follow a hairpin.
 */
const STEADY_HALF_WINDOW_S = 0.25;

/** The first and last samples of a flying lap sit a frame or two from the line, never this far. */
const LINE_REACH_M = 10;
/** Nor this long at the car's own speed: on the front row the grid is closer than that. */
const LINE_REACH_S = 0.25;

/**
 * The samples a replay is steadied between. The line itself (index 0 and
 * n - 1) is left out when the recording starts or ends away from it: a race's
 * first lap starts on the grid, up to hundreds of metres on but no time
 * later, and averaging the two would freeze the clock.
 */
function steadyEnds(
  d: Float64Array,
  speed: Float64Array,
): [first: number, last: number] {
  const n = d.length;
  const away = (gap: number, kmh: number) =>
    gap > LINE_REACH_M || gap > (LINE_REACH_S * kmh) / 3.6;
  return [
    away(d[1] - d[0], speed[1]) ? 1 : 0,
    away(d[n - 1] - d[n - 2], speed[n - 2]) ? n - 2 : n - 1,
  ];
}

/**
 * A recorded sample can mix two game frames: the clock or the car's position
 * is often one frame (17 ms) late against the distance, over a metre at
 * speed. Played back, the car stalls and leaps. Moving average over time,
 * shrinking symmetrically at the ends, so the end values stay exact.
 */
function steady(
  [first, last]: readonly [number, number],
  values: Float64Array,
  t: Float64Array,
): Float64Array {
  const pass = (source: Float64Array) => {
    const out = Float64Array.from(source);
    let lo = first;
    let hi = first;
    let sum = 0;
    for (let i = first; i <= last; i += 1) {
      const half = Math.min(
        STEADY_HALF_WINDOW_S,
        t[i] - t[first],
        t[last] - t[i],
      );
      while (hi <= last && (hi <= i || t[hi] <= t[i] + half))
        sum += source[hi++];
      while (lo < i && t[lo] < t[i] - half) sum -= source[lo++];
      out[i] = sum / (hi - lo);
    }
    out[first] = source[first];
    out[last] = source[last];
    return out;
  };
  return pass(pass(values));
}

/** Samples the direction to the line is read over, past any late one. */
const LINE_REACH_SAMPLES = 8;

/** Carries a position on to the line at both ends, where it would stand still. */
function reachLine(
  d: Float64Array,
  [first, last]: readonly [number, number],
  values: Float64Array,
): Float64Array {
  const n = d.length;
  if (n <= LINE_REACH_SAMPLES + 2) return values;
  for (const [end, near, far] of [
    [0, 1, 1 + LINE_REACH_SAMPLES],
    [n - 1, n - 2, n - 2 - LINE_REACH_SAMPLES],
  ]) {
    if (end < first || end > last) continue;
    values[end] =
      values[near] +
      ((values[near] - values[far]) * (d[end] - d[near])) / (d[near] - d[far]);
  }
  return values;
}

/** The lap's clock without its frame jitter: only its drift from the recorded speed is averaged. */
function replayClock(
  travel: Float64Array,
  t: Float64Array,
  ends: readonly [number, number],
): Float64Array {
  const drift = steady(
    ends,
    t.map((value, i) => value - travel[i]),
    t,
  );
  const clock = travel.map((value, i) => value + drift[i]);
  const end = t[t.length - 1];
  for (let i = 1; i < clock.length; i += 1)
    clock[i] = Math.min(end, Math.max(clock[i], clock[i - 1]));
  clock[clock.length - 1] = end;
  return clock;
}

/**
 * Lap distance as the car drove it. Turning into the pits the game measures
 * from the pit lane instead, and lap distance leaps some 27 m at once at
 * Spielberg while the car moves one. Read as driving, that put half a second
 * between two samples a frame apart. A leap no car could make in its clock
 * step is only believed when the position made it too.
 */
function drivenDistance(
  d: Float64Array,
  speed: Float64Array,
  clock: readonly number[],
  { x, z }: { x: Float64Array; z: Float64Array },
): Float64Array {
  const driven = Float64Array.from(d);
  let remeasured = 0;
  for (let i = 2; i < d.length - 1; i += 1) {
    const leap = d[i] - d[i - 1];
    const stepS = clock[i - 1] - clock[i - 2];
    if (leap > LEAP_M && stepS >= 0 && leap > stepS * FASTEST_MPS) {
      // Two samples on, past a position that is a frame late.
      const j = Math.min(i + 2, d.length - 2);
      if (Math.hypot(x[j] - x[i - 1], z[j] - z[i - 1]) < LEAP_M)
        remeasured += leap - Math.min(leap, (speed[i] / 3.6) * stepS);
    }
    driven[i] -= remeasured;
  }
  driven[d.length - 1] -= remeasured;
  return driven;
}

/**
 * Moves late positions up the car's own path to where it was at each sample's
 * distance. The path stays as recorded: only how far along it the car sits is
 * averaged. Returns the resampler for every channel read with the position.
 */
function alongPath(
  d: Float64Array,
  t: Float64Array,
  x: Float64Array,
  z: Float64Array,
  ends: readonly [number, number],
): (values: Float64Array) => Float64Array {
  const path = new Float64Array(d.length);
  for (let i = 1; i < d.length; i += 1)
    path[i] = path[i - 1] + Math.hypot(x[i] - x[i - 1], z[i] - z[i - 1]);
  const ahead = steady(
    ends,
    path.map((value, i) => value - d[i]),
    t,
  );
  const along = ahead.map((value, i) => d[i] + value);
  // Averaging past lost positions could otherwise back the car up.
  for (let i = 1; i < along.length; i += 1)
    along[i] = Math.max(along[i], along[i - 1]);
  return (values) => along.map((value) => valueAt(path, values, value));
}

/** Share of a lap's samples a channel needs a value on to count as recorded. Judgement. */
export const RECORDED_MIN_SHARE = 0.9;

const SURFACE_CHANNELS = [
  "surface_type.fl",
  "surface_type.fr",
  "surface_type.rl",
  "surface_type.rr",
];

/**
 * The game's surface enum (UDP `surfaceType`) as road, kerb or off: 0 is
 * tarmac, 1 a rumble strip and 11 a ridged kerb; the rest (concrete, rock,
 * gravel, mud, sand, grass, water, cobblestone, metal) are off the road.
 * Asphalt run-off also reports tarmac, so being past the white line is read
 * from the car's position, not from here.
 */
function surfaceClass(type: number): 0 | 1 | 2 {
  if (!Number.isFinite(type)) return 0;
  const value = Math.round(type);
  return value === 0 ? 0 : value === 1 || value === 11 ? 1 : 2;
}

/**
 * Clean one recorded lap: drop samples before the line, fill NaNs, rebuild
 * the clock (`lapClock`) and pin it to 0 at the line and the official lap
 * time at the track length. `sectorStartsM` lets the rebuild find another
 * car's clock corrections at the sector lines and anchor the official splits.
 */
export function prepareLap(
  trace: LapTrace,
  context: LapContext,
  trackLengthM: number,
  sectorStartsM?: readonly [number, number],
): PreparedLap {
  const rawDistance = trace.lap_distance;
  if (!rawDistance) throw new Error("Lap trace has no distance channel");

  const keep: number[] = [];
  let lastDistance = 0;
  for (let i = 0; i < rawDistance.length; i += 1) {
    const value = rawDistance[i];
    // Before the line distance is negative; repeated or backward samples and
    // anything at or past the line would break distance alignment.
    if (!(value > lastDistance) || value >= trackLengthM) continue;
    keep.push(i);
    lastDistance = value;
  }
  if (keep.length < 2) throw new Error("Lap trace has too few samples");

  // Index 0 is the line (d = 0) and n - 1 the next line (d = track length).
  const n = keep.length + 2;
  const d = new Float64Array(n);
  d[n - 1] = trackLengthM;
  keep.forEach((sourceIndex, i) => {
    d[i + 1] = rawDistance[sourceIndex];
  });

  const channel = (
    name: string,
    /** Samples to treat as missing whatever the channel holds there. */
    usable?: (sourceIndex: number) => boolean,
  ): Float64Array => {
    const source = trace[name];
    const out = new Float64Array(n).fill(Number.NaN);
    if (source) {
      keep.forEach((sourceIndex, i) => {
        if (!usable || usable(sourceIndex)) out[i + 1] = source[sourceIndex];
      });
    }
    fillGaps(out);
    out[0] = out[1];
    out[n - 1] = out[n - 2];
    return out;
  };

  // A channel counts as recorded when nearly every sample the lap keeps has a
  // value. A sensor left on but never fed records only NaN, and filling the
  // gaps of a mostly empty channel would draw data that was never measured.
  const recorded = (name: string) => {
    const source = trace[name];
    if (!source) return false;
    let finite = 0;
    for (const sourceIndex of keep) {
      if (Number.isFinite(source[sourceIndex])) finite += 1;
    }
    return finite >= keep.length * RECORDED_MIN_SHARE;
  };

  const speed = channel("speed");
  // The clock fills its gaps from speed; without one, from the lap's average.
  const hasSpeed = recorded("speed");
  const pace = hasSpeed
    ? speed
    : new Float64Array(n).fill((trackLengthM / context.lapTimeMs) * 3600);
  const ends = steadyEnds(d, pace);

  const wear = ["tyre_wear.fl", "tyre_wear.fr", "tyre_wear.rl", "tyre_wear.rr"]
    .filter((name) => trace[name])
    .map((name) => channel(name)[0])
    .filter(Number.isFinite);

  // A position is both axes at once: a sample missing one has neither, so a
  // gap is filled on x and z together and never mixes a real x with a guess.
  const positionX = trace["motion.position.x"];
  const positionZ = trace["motion.position.z"];
  const hasPosition = (sourceIndex: number) =>
    Number.isFinite(positionX?.[sourceIndex]) &&
    Number.isFinite(positionZ?.[sourceIndex]);
  const raw =
    keep.filter(hasPosition).length >= keep.length * RECORDED_MIN_SHARE
      ? {
          x: reachLine(d, ends, channel("motion.position.x", hasPosition)),
          z: reachLine(d, ends, channel("motion.position.z", hasPosition)),
        }
      : undefined;
  const recordedClock = keep.map(
    (sourceIndex) => (trace.lap_time_ms?.[sourceIndex] ?? NaN) / 1000,
  );
  const car =
    raw && hasSpeed
      ? { driven: drivenDistance(d, speed, recordedClock, raw), speed }
      : undefined;
  const metres = car?.driven ?? d;
  // Seconds from the line to each sample at the speeds between: the time when
  // there is no clock, and the yardstick for clock steps when there is.
  const travel = new Float64Array(n);
  for (let i = 1; i < n; i += 1) {
    travel[i] =
      travel[i - 1] +
      (metres[i] - metres[i - 1]) / Math.max((pace[i] + pace[i - 1]) / 7.2, 1);
  }
  const { t, clockDriftS } = lapClock(
    d,
    travel,
    car,
    recordedClock,
    context,
    sectorStartsM,
  );
  const steadied = raw && alongPath(metres, t, raw.x, raw.z, ends);
  const position = raw &&
    steadied && {
      x: steadied(raw.x),
      z: steadied(raw.z),
    };
  // Unwrapped after the gaps are held, so a gap that spans the wrap at ±π
  // is never blended through the opposite heading.
  const rawYaw = recorded("motion.yaw")
    ? unwrapAngles(channel("motion.yaw"))
    : undefined;
  const yaw = rawYaw && steadied ? steadied(rawYaw) : rawYaw;
  // Surface types are categories: a missing sample is unknown, drawn as
  // road, never a value interpolated between two kinds of ground.
  const wheels = SURFACE_CHANNELS.filter(recorded).map((name) => trace[name]!);
  let surface: Float64Array | undefined;
  if (wheels.length > 0) {
    surface = new Float64Array(n);
    keep.forEach((sourceIndex, i) => {
      surface![i + 1] = Math.max(
        ...wheels.map((wheel) => surfaceClass(wheel[sourceIndex])),
      );
    });
    surface[0] = surface[1];
    surface[n - 1] = surface[n - 2];
  }

  const inputs = ["speed", "throttle", "brake"];
  const gapsIn = (names: string[]) => {
    const gaps: Stretch[] = [];
    let measuredTo = 0;
    const measuredAt = (x: number) => {
      if (x - measuredTo > BOUNDARY_TEST_M) gaps.push([measuredTo, x]);
      measuredTo = x;
    };
    keep.forEach((sourceIndex, i) => {
      if (names.every((name) => Number.isFinite(trace[name]?.[sourceIndex])))
        measuredAt(d[i + 1]);
    });
    measuredAt(trackLengthM);
    return gaps;
  };
  const inputGaps = gapsIn(inputs);

  // 5.0.0-beta.2 records the store only as a percentage of its capacity.
  const capacityJ = ersCapacityJ(context);
  const storeInJoules = recorded("ers.store_energy_j");
  const ersJ = storeInJoules
    ? channel("ers.store_energy_j")
    : channel("ers.store_energy").map((percent) => (percent / 100) * capacityJ);

  return {
    context,
    recorded: {
      speed: hasSpeed,
      inputs:
        inputs.every(recorded) &&
        inputGaps.every(([from, to]) => to - from <= COMPLETE_LAP_TOLERANCE_M),
      inputGaps,
      steeringGaps: gapsIn(["steering"]),
      modeGaps: gapsIn(["ers.deploy_mode"]),
      gear: recorded("gear"),
      rpm: recorded("engine_rpm"),
      steering: recorded("steering"),
    },
    trackLengthM,
    d,
    t,
    clock: replayClock(travel, t, ends),
    clockDriftS,
    speed,
    missingSpeed:
      trace.speed?.length === rawDistance.length &&
      trace.speed.every(Number.isFinite)
        ? undefined
        : Uint8Array.from(d, (_, i) =>
            Number(!Number.isFinite(trace.speed?.[keep[i - 1]])),
          ),
    throttle: channel("throttle"),
    brake: channel("brake"),
    steering: channel("steering"),
    gear: channel("gear"),
    rpm: channel("engine_rpm"),
    ersJ,
    ersMode: channel("ers.deploy_mode"),
    ersRecorded: {
      store: storeInJoules || recorded("ers.store_energy"),
      mode: recorded("ers.deploy_mode"),
    },
    wearStartPct: wear.length > 0 ? Math.max(...wear) : undefined,
    position,
    yaw,
    surface,
  };
}

// ---------------------------------------------------------------------------
// Grid series for charts
// ---------------------------------------------------------------------------

export type LapSeriesChannel =
  | "speed"
  | "throttle"
  | "brake"
  | "gear"
  | "steering"
  | "rpm"
  | "ersMj"
  | "ersMode";

export interface LapSeries {
  key: string;
  pitOutLap?: boolean;
  channels: Record<LapSeriesChannel, Float32Array>;
  /** Elapsed seconds at each grid point. */
  time: Float32Array;
  /** The steadied `PreparedLap.clock`: what moves a car in a replay. */
  clock: Float32Array;
  formula?: string;
  recorded?: Pick<NonNullable<PreparedLap["recorded"]>, "speed" | "gear">;
  /** See `PreparedLap.ersRecorded`. */
  ersRecorded: { store: boolean; mode: boolean };
  /** World position at each grid point; see `PreparedLap.position`. */
  position?: { x: Float32Array; z: Float32Array };
  /** Where the car pointed at each grid point; see `PreparedLap.yaw`. */
  yaw?: Float32Array;
  /** Road, kerb or off at each grid point; see `PreparedLap.surface`. */
  surface?: Float32Array;
}

export interface LapSeriesSet {
  /** Common distance grid, metres. */
  grid: Float64Array;
  trackLengthM: number;
  laps: LapSeries[];
  /** A minus each comparison (seconds), smoothed; positive = A behind. */
  gaps: { key: string; gapS: Float32Array; totalS: number }[];
}

export function buildGrid(
  trackLengthM: number,
  step = GRID_STEP_M,
): Float64Array {
  const count = Math.floor(trackLengthM / step);
  const grid = new Float64Array(count + 2);
  for (let i = 0; i <= count; i += 1) grid[i] = i * step;
  grid[count + 1] = trackLengthM;
  // The last two points coincide when the length is a multiple of the step.
  return grid[count] === trackLengthM ? grid.subarray(0, count + 1) : grid;
}

function resample(
  lap: PreparedLap,
  values: Float64Array,
  grid: Float64Array,
  mode: "linear" | "step" = "linear",
): Float32Array {
  const out = new Float32Array(grid.length);
  let j = 1;
  for (let i = 0; i < grid.length; i += 1) {
    const x = grid[i];
    while (j < lap.d.length - 1 && lap.d[j] < x) j += 1;
    const d0 = lap.d[j - 1];
    const d1 = lap.d[j];
    const w = d1 === d0 ? 0 : Math.min(Math.max((x - d0) / (d1 - d0), 0), 1);
    out[i] =
      mode === "step"
        ? w < 1
          ? values[j - 1]
          : values[j]
        : values[j - 1] + (values[j] - values[j - 1]) * w;
  }
  return out;
}

/** Centered moving average that shrinks symmetrically at the ends, so the end values stay exact. */
function smooth(values: Float64Array, halfWindow: number): Float32Array {
  const n = values.length;
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i += 1) prefix[i + 1] = prefix[i] + values[i];
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const half = Math.min(halfWindow, i, n - 1 - i);
    out[i] = (prefix[i + half + 1] - prefix[i - half]) / (2 * half + 1);
  }
  return out;
}

function gapSeries(
  a: Float32Array,
  b: Float32Array,
  step: number,
  halfWindowM = GAP_SMOOTHING_HALF_WINDOW_M,
): Float32Array {
  const raw = new Float64Array(a.length);
  for (let i = 0; i < a.length; i += 1) raw[i] = a[i] - b[i];
  return smooth(raw, Math.round(halfWindowM / step));
}

/** Resample laps onto one distance grid; the first lap is A. */
/** A lap's world position at each grid point, when it recorded one. */
export function positionOn(
  lap: PreparedLap,
  grid: Float64Array,
): LapSeries["position"] {
  return (
    lap.position && {
      x: resample(lap, lap.position.x, grid),
      z: resample(lap, lap.position.z, grid),
    }
  );
}

export function buildLapSeries(laps: readonly PreparedLap[]): LapSeriesSet {
  const trackLengthM = Math.min(...laps.map((lap) => lap.trackLengthM));
  const grid = buildGrid(trackLengthM);
  const series = laps.map((lap): LapSeries => {
    const ersMj = resample(lap, lap.ersJ, grid);
    for (let i = 0; i < ersMj.length; i += 1) ersMj[i] /= MJ;
    return {
      key: lap.context.key,
      pitOutLap: lap.context.pitOutLap,
      formula: lap.context.formula,
      recorded: lap.recorded && {
        speed: lap.recorded.speed,
        gear: lap.recorded.gear,
      },
      time: resample(lap, lap.t, grid),
      clock: resample(lap, lap.clock, grid),
      channels: {
        speed: resample(lap, lap.speed, grid),
        throttle: resample(lap, lap.throttle, grid),
        brake: resample(lap, lap.brake, grid),
        gear: resample(lap, lap.gear, grid, "step"),
        steering: resample(lap, lap.steering, grid),
        rpm: resample(lap, lap.rpm, grid),
        ersMj,
        ersMode: resample(lap, lap.ersMode, grid, "step"),
      },
      ersRecorded: lap.ersRecorded,
      position: positionOn(lap, grid),
      yaw: lap.yaw && resample(lap, lap.yaw, grid),
      surface: lap.surface && resample(lap, lap.surface, grid, "step"),
    };
  });
  const [reference, ...comparisons] = series;
  return {
    grid,
    trackLengthM,
    laps: series,
    gaps: reference
      ? comparisons.map((comparison, i) => ({
          key: comparison.key,
          gapS: gapSeries(reference.time, comparison.time, GRID_STEP_M),
          totalS:
            (laps[0].context.lapTimeMs - laps[i + 1].context.lapTimeMs) / 1000,
        }))
      : [],
  };
}

/**
 * Time A lost (+) or gained (−) in each sector against every comparison lap,
 * in seconds. Read off the unsmoothed clocks so the three deltas sum to the
 * official lap-time gap. They come from the recording, not the exported
 * sector times, which are missing for rival and cross-session laps.
 */
export function sectorGaps(
  series: LapSeriesSet,
  sectorStarts: [number, number],
): { key: string; deltasS: [number, number, number] }[] {
  const [reference, ...comparisons] = series.laps;
  if (!reference) return [];
  const bounds = [0, ...sectorStarts, series.trackLengthM];
  return comparisons.map((comparison) => {
    const gapAt = (x: number) =>
      valueAt(series.grid, reference.time, x) -
      valueAt(series.grid, comparison.time, x);
    const gaps = bounds.map(gapAt);
    return {
      key: comparison.key,
      deltasS: [gaps[1] - gaps[0], gaps[2] - gaps[1], gaps[3] - gaps[2]],
    };
  });
}

// ---------------------------------------------------------------------------
// Corner units
// ---------------------------------------------------------------------------

export type UnitKind = "lead" | "corner" | "straight";

export interface CornerUnit {
  index: number;
  kind: UnitKind;
  from: number;
  to: number;
  /** Slowest point of the reference speed (corners); `from` for straights. */
  apexD: number;
  /** Where both laps are flat again (sustained full throttle). */
  flatD: number;
  /** Gap change, seconds (A − B): way in, way out, run to the next unit. */
  phases: { in: number; out: number; run: number };
  net: number;
  sector?: 1 | 2 | 3;
  /**
   * "Turn 13", "the straight from Turn 10 to Turn 11"; by lap distance where
   * the layout has no turn markers ("the 4.66 km corner").
   */
  name: string;
  /**
   * The name shortened for the track map and the tip list: "T13", "T6–7",
   * "→T11" for the run into Turn 11; empty where no turn is known. Never a
   * running count, which reads as a turn number on a circuit map.
   */
  marker: string;
}

type DetectedUnit = Omit<
  CornerUnit,
  "phases" | "net" | "flatD" | "name" | "marker"
>;

function km(distance: number): string {
  return (distance / 1000).toFixed(2);
}

function sectorAt(
  distance: number,
  sectorStarts: [number, number] | undefined,
): 1 | 2 | 3 | undefined {
  if (!sectorStarts) return undefined;
  return distance < sectorStarts[0] ? 1 : distance < sectorStarts[1] ? 2 : 3;
}

/** Local speed minima that are real corners, on the shared grid. */
function detectApexes(speed: Float32Array, step: number): number[] {
  const window = Math.round(APEX_WINDOW_M / step);
  const context = Math.round(APEX_CONTEXT_M / step);
  const apexes: number[] = [];
  for (let i = window; i < speed.length - window; i += 1) {
    let isMin = true;
    for (let j = i - window; j <= i + window; j += 1) {
      if (speed[j] < speed[i] || (speed[j] === speed[i] && j < i)) {
        isMin = false;
        break;
      }
    }
    if (!isMin) continue;
    let before = speed[i];
    let after = speed[i];
    for (let j = Math.max(0, i - context); j < i; j += 1)
      before = Math.max(before, speed[j]);
    for (let j = i; j < Math.min(speed.length, i + context); j += 1)
      after = Math.max(after, speed[j]);
    if (Math.min(before, after) - speed[i] < APEX_MIN_DROP_KMH) continue;
    if (apexes.length > 0 && i - apexes[apexes.length - 1] <= window) continue;
    apexes.push(i);
  }
  return apexes;
}

function isOffThrottle(lap: LapSeries, i: number): boolean {
  return (
    lap.channels.throttle[i] < OFF_THROTTLE_PCT ||
    lap.channels.brake[i] > BRAKE_NOISE_PCT
  );
}

function nearestTurn(
  corners: Iterable<TrackCorner>,
  distance: number,
): TrackCorner | undefined {
  let best: TrackCorner | undefined;
  let bestGap = TURN_NEAREST_MAX_M;
  for (const corner of corners) {
    const gap = Math.abs(corner.distanceM - distance);
    if (gap <= bestGap) {
      best = corner;
      bestGap = gap;
    }
  }
  return best;
}

/**
 * Name each unit after the official turns it covers. A corner takes the turns
 * from where the driver comes off the throttle to where both laps are flat
 * again (or just past the slowest point), so a complex reads "Turns 3–4" when
 * the time went on the second turn's exit; turns taken flat on the run to the
 * next corner name nothing. Without markers, names fall back to lap distance.
 */
function nameUnits(
  units: readonly (DetectedUnit & { flatD: number })[],
  corners: readonly TrackCorner[],
): { names: string[]; markers: string[] } {
  const covered: TrackCorner[][] = units.map(() => []);
  const unclaimed = new Set(corners);
  for (const corner of corners) {
    let owner = -1;
    units.forEach((unit, i) => {
      if (
        unit.kind !== "corner" ||
        corner.distanceM < unit.from ||
        corner.distanceM > Math.max(unit.apexD + TURN_APEX_SLACK_M, unit.flatD)
      )
        return;
      // Only the slack past one apex can overlap the next corner's approach.
      if (
        owner < 0 ||
        Math.abs(corner.distanceM - unit.apexD) <
          Math.abs(corner.distanceM - units[owner].apexD)
      )
        owner = i;
    });
    if (owner >= 0) {
      covered[owner].push(corner);
      unclaimed.delete(corner);
    }
  }
  units.forEach((unit, i) => {
    if (unit.kind !== "corner" || covered[i].length > 0) return;
    const nearest = nearestTurn(unclaimed, unit.apexD);
    if (!nearest) return;
    covered[i].push(nearest);
    unclaimed.delete(nearest);
  });

  // The turn a stretch running into each unit arrives at. A flat-out stretch
  // starts at a speed dip with no lift, which is a turn taken flat.
  const entry = units.map((unit, i) =>
    unit.kind === "corner"
      ? covered[i][0]
      : unit.kind === "straight"
        ? nearestTurn(corners, unit.from)
        : undefined,
  );

  const markers = units.map((unit, i) => {
    if (unit.kind === "corner") {
      const turns = covered[i];
      if (turns.length === 0) return "";
      const first = turns[0].number;
      const last = turns[turns.length - 1].number;
      return first === last ? `T${first}` : `T${first}–${last}`;
    }
    const end = entry[i + 1]?.number;
    if (end) return `→T${end}`;
    const start = entry[i]?.number;
    return start ? `T${start}→` : "";
  });
  const names = units.map((unit, i) => {
    if (unit.kind === "corner") {
      const turns = covered[i];
      if (turns.length === 0) return `the ${km(unit.apexD)} km corner`;
      const first = turns[0].number;
      const last = turns[turns.length - 1].number;
      return first === last ? `Turn ${first}` : `Turns ${first}–${last}`;
    }
    if (unit.kind === "lead") return "";
    const start = entry[i]?.number;
    const end = entry[i + 1]?.number;
    if (start && end && end > start) {
      return `the ${end === start + 1 ? "straight" : "run"} from Turn ${start} to Turn ${end}`;
    }
    if (end) return `the straight before Turn ${end}`;
    if (start) {
      return i === units.length - 1
        ? `the run from Turn ${start} to the line`
        : `the straight after Turn ${start}`;
    }
    return `the ${km(unit.from)}–${km(unit.to)} km straight`;
  });
  // The lead stretch reads best named after the corner it runs into.
  if (units[0]?.kind === "lead") {
    names[0] = entry[1]
      ? `the run to Turn ${entry[1].number}`
      : units[1]
        ? `the run to ${names[1]}`
        : `the run from the line to ${km(units[0].to)} km`;
  }
  return { names, markers };
}

/**
 * Split the lap into units for two laps on the same grid. Units start where
 * either lap first lifts or brakes before a corner's slowest point.
 */
function detectCornerUnits(
  set: LapSeriesSet,
  sectorStarts?: [number, number],
): DetectedUnit[] {
  const [a, b] = set.laps;
  if (!a || !b) return [];
  const step = GRID_STEP_M;
  const reference = new Float32Array(set.grid.length);
  for (let i = 0; i < reference.length; i += 1) {
    reference[i] = (a.channels.speed[i] + b.channels.speed[i]) / 2;
  }
  const apexes = detectApexes(reference, step);
  const lookback = Math.round(ONSET_LOOKBACK_M / step);
  const lifted: boolean[] = [];
  const onsets = apexes.map((apex, k) => {
    const floor = k > 0 ? apexes[k - 1] + 1 : 0;
    const limit = Math.max(floor, apex - lookback);
    // A fast corner is back on full throttle before its slowest point (the
    // car keeps scrubbing speed through it), so the lift is searched for from
    // the approach's top speed onwards, not only at the slowest point. Without
    // this Melbourne's Turn 6 and Turns 9–10 read as flat-out straights and
    // their braking was charged to the corner before.
    let peak = apex;
    for (let j = apex; j >= limit; j -= 1) {
      if (reference[j] > reference[peak]) peak = j;
    }
    let onset = apex;
    let anyLift = false;
    for (const lap of [a, b]) {
      let j = apex;
      while (j >= peak && !isOffThrottle(lap, j)) j -= 1;
      if (j < peak) continue;
      while (j > limit && isOffThrottle(lap, j - 1)) j -= 1;
      onset = Math.min(onset, j);
      anyLift = true;
    }
    lifted.push(anyLift);
    return onset;
  });

  const units: DetectedUnit[] = [];
  const lastIndex = set.grid.length - 1;
  if (onsets.length === 0 || onsets[0] > 0) {
    const to = onsets[0] ?? lastIndex;
    units.push({
      index: 0,
      kind: "lead",
      from: 0,
      to: set.grid[to],
      apexD: 0,
      sector: sectorAt(0, sectorStarts),
    });
  }
  apexes.forEach((apex, k) => {
    const from = set.grid[onsets[k]];
    const to = set.grid[k + 1 < onsets.length ? onsets[k + 1] : lastIndex];
    const isStraight = !lifted[k];
    const apexD = set.grid[apex];
    units.push({
      index: units.length,
      kind: isStraight ? "straight" : "corner",
      from,
      to,
      apexD: isStraight ? from : apexD,
      sector: sectorAt(isStraight ? from : apexD, sectorStarts),
    });
  });
  return units;
}

// ---------------------------------------------------------------------------
// Per-unit evidence from raw samples
// ---------------------------------------------------------------------------

interface UnitLapEvidence {
  liftD: number | null;
  brakeD: number | null;

  minSpeed: number;
  minSpeedD: number;
  /**
   * Where the driver is back on sustained full throttle: after the slowest
   * point in a slow corner, before it in a fast one.
   */
  fullThrottleD: number | null;
}

function scan(
  lap: PreparedLap,
  from: number,
  to: number,
  visit: (i: number) => boolean | void,
): void {
  for (
    let i = lowerBound(lap.d, from);
    i < lap.d.length && lap.d[i] <= to;
    i += 1
  ) {
    if (visit(i) === true) return;
  }
}

function unitEvidence(
  lap: PreparedLap,
  unit: Pick<CornerUnit, "from" | "to" | "apexD">,
): UnitLapEvidence {
  let liftD: number | null = null;
  let brakeD: number | null = null;
  scan(lap, unit.from - BRAKE_POINT_DIFF_M, unit.apexD, (i) => {
    if (lap.throttle[i] < LIFT_PCT) {
      liftD = lap.d[i];
      return true;
    }
  });
  let start: number | null = null;
  scan(
    lap,
    unit.from - BRAKE_POINT_DIFF_M,
    Math.min(unit.to, unit.apexD + BRAKE_HOLD_M),
    (i) => {
      if (lap.brake[i] <= BRAKING_PCT) start = null;
      else {
        start ??= lap.d[i];
        if (lap.d[i] - start >= BRAKE_HOLD_M) {
          brakeD = start;
          return true;
        }
      }
    },
  );
  let minSpeed = Infinity;
  let minSpeedD = unit.apexD;
  scan(lap, unit.from, Math.min(unit.apexD + 120, unit.to), (i) => {
    if (lap.speed[i] < minSpeed) {
      minSpeed = lap.speed[i];
      minSpeedD = lap.d[i];
    }
  });
  // In a fast corner the throttle is already flat at the slowest point; the
  // run in progress there began where the driver picked it back up.
  let throttleFrom = lowerBound(lap.d, minSpeedD);
  if (
    throttleFrom < lap.d.length &&
    lap.throttle[throttleFrom] >= FULL_THROTTLE_PCT
  ) {
    while (
      throttleFrom > 0 &&
      lap.d[throttleFrom - 1] >= unit.from &&
      lap.throttle[throttleFrom - 1] >= FULL_THROTTLE_PCT
    )
      throttleFrom -= 1;
  }
  // A brief full-throttle stab followed by another lift is not "flat": take
  // the start of a run that lasts SUSTAINED_THROTTLE_M or reaches the unit end.
  let fullThrottleD: number | null = null;
  let runStart: number | null = null;
  scan(lap, lap.d[throttleFrom] ?? minSpeedD, unit.to, (i) => {
    if (lap.throttle[i] >= FULL_THROTTLE_PCT) {
      runStart ??= lap.d[i];
      if (lap.d[i] - runStart >= SUSTAINED_THROTTLE_M) {
        fullThrottleD = runStart;
        return true;
      }
    } else {
      runStart = null;
    }
  });
  fullThrottleD ??= runStart;
  return {
    liftD,
    brakeD,

    minSpeed: Number.isFinite(minSpeed)
      ? minSpeed
      : valueAt(lap.d, lap.speed, unit.apexD),
    minSpeedD,
    fullThrottleD,
  };
}

function storeAt(lap: PreparedLap, x: number): number {
  return valueAt(lap.d, lap.ersJ, x);
}

function firstEmpty(lap: PreparedLap, from: number, to: number): number | null {
  let found: number | null = null;
  scan(lap, from, to, (i) => {
    if (lap.ersJ[i] <= BATTERY_EMPTY_J) {
      found = lap.d[i];
      return true;
    }
  });
  return found;
}

function flatShare(lap: PreparedLap, from: number, to: number): number {
  let flat = 0;
  let total = 0;
  scan(lap, from, to, (i) => {
    total += 1;
    if (lap.throttle[i] >= FULL_THROTTLE_PCT) flat += 1;
  });
  return total === 0 ? 1 : flat / total;
}

// ---------------------------------------------------------------------------
// Tips
// ---------------------------------------------------------------------------

export type TipCategory =
  | "Battery"
  | "Braking"
  | "Mid-corner"
  | "Exit"
  | "Straight";

/** Gap change against B over [fromM, toM], in seconds. Positive loses time. */
export interface LapTipCheck {
  channel: "gapChange";
  fromM: number;
  toM: number;
  compare: "atMost";
  value: number;
  unit: "s";
  label: string;
}

type TipAction =
  | { strength: "observation"; kind: "note"; advice?: never; check?: never }
  | { strength: "experiment"; kind: "tip"; advice: string; check: LapTipCheck }
  | { strength: "keep"; kind: "keep"; advice: string; check: LapTipCheck };

export type LapTip = TipAction & {
  id: string;
  category: TipCategory;
  /** Signed seconds across the entire stretch: positive = A lost time. */
  timeS: number;
  /** Where on the lap, for list titles: "Turn 1 exit", "Run to Turn 1". */
  title: string;
  /** Its unit's `marker`, shown on the track map and beside the title. */
  marker: string;
  /**
   * What lap A did differently, readable with only the title and `timeS`
   * beside it: "You used Boost for 120 m more and gained 0.232 s". It names
   * its driver, since the onboard shows it without the list around it.
   */
  summary: string;

  /** Location followed by the advice or the observed difference. */
  headline: string;
  evidence: string;
  /** First ledger unit of the stretch. */
  unitIndex: number;
  /** Stretch the chart zooms to. */
  from: number;
  to: number;
  sector?: 1 | 2 | 3;
};

export type ComparabilityTone = "same" | "differs";

export interface ComparabilityItem {
  id: "car" | "tyres" | "battery" | "weather" | "start" | "traffic" | "clock";
  label: string;
  tone: ComparabilityTone;
}

export interface LapComparison {
  totalS: number;
  units: CornerUnit[];
  tips: LapTip[];
  /** Time in units below the tip floor, and how many there are. */
  remainderS: number;
  remainderCount: number;
  comparability: ComparabilityItem[];
  /** Imperative advice only when A is the player's own lap. */
  advice: boolean;
}

const fmtS = (value: number) => `${Math.abs(value).toFixed(3)} s`;
const fmtM = (value: number) => `${Math.round(Math.abs(value))} m`;
const fmtKmh = (value: number) => `${Math.round(Math.abs(value))} km/h`;
/**
 * Energy as a share of the battery, "18%", the way the game's own gauge reads:
 * megajoules mean little to most drivers.
 */
const fmtBattery = (joules: number, voice: Voice) =>
  `${Math.round((Math.abs(joules) / voice.batteryJ) * 100)}%`;

interface Voice {
  /** Sentence-initial subject for A: "You" or the driver's name. */
  subject: string;
  /** A's battery size, joules, which energy is written as a share of. */
  batteryJ: number;
}

function voiceFor(a: LapContext): Voice {
  return {
    subject: a.isPlayer ? "You" : titleCaseName(a.driverName),
    batteryJ: ersCapacityJ(a),
  };
}

type Phase = keyof CornerUnit["phases"];
const PHASE_ORDER: Phase[] = ["in", "out", "run"];
const PHASE_WORDS: Record<Phase, string> = {
  in: "on the way in",
  out: "on the way out",
  run: "on the straight after",
};

/** Whether a time is more than "0.000 s" once written. */
const shows = (seconds: number) => Number(Math.abs(seconds).toFixed(3)) > 0;

function lostOrGained(value: number): "lost" | "gained" {
  return value > 0 ? "lost" : "gained";
}

/** Where a phase's time went; a straight has only the one. */
function phaseWords(unit: Pick<CornerUnit, "kind">, phase: Phase): string {
  return unit.kind === "corner" ? PHASE_WORDS[phase] : "on this straight";
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

type Fact = string | false | null | undefined;

/** Whole sentences, skipping empty ones. */
function sentences(parts: readonly Fact[]): string {
  return parts.filter(Boolean).join(" ");
}

/**
 * What one lap did, as past-tense facts after its name: "You braked 17 m
 * later · carried 8 km/h less minimum speed". Empty without a fact.
 */
function factLine(subject: string, parts: readonly Fact[]): string {
  const facts = parts.filter(Boolean).join(" · ");
  return facts && `${subject} ${facts}`;
}

/** Name for the full-throttle stretch of a unit. */
function stretchName(unit: CornerUnit): string {
  return unit.kind === "corner"
    ? `the straight out of ${unit.name}`
    : unit.name;
}

/**
 * Where a tip happened, for list titles: "Turn 1 exit", "Turns 3–4 entry",
 * "Straight out of Turn 6", "Run to Turn 1". Corner categories name the part
 * of the corner; full-throttle categories name the stretch.
 */
function tipTitle(unit: CornerUnit, category: TipCategory): string {
  const place = (name: string) => capitalize(name.replace(/^the /, ""));
  if (
    unit.kind !== "corner" ||
    category === "Straight" ||
    category === "Battery"
  ) {
    return place(stretchName(unit));
  }
  const part =
    category === "Braking"
      ? "entry"
      : category === "Mid-corner"
        ? "mid-corner"
        : "exit";
  return `${place(unit.name)} ${part}`;
}

function eligible(a: PreparedLap, b: PreparedLap) {
  const x = a.context,
    y = b.context;
  return (
    x.isPlayer &&
    a.trackLengthM === b.trackLengthM &&
    x.trackName === y.trackName &&
    x.formula === y.formula &&
    x.sessionType === y.sessionType &&
    x.team === y.team &&
    x.weather === y.weather &&
    x.compound === y.compound &&
    (!x.setupId || !y.setupId || x.setupId === y.setupId) &&
    (a.wearStartPct === undefined ||
      b.wearStartPct === undefined ||
      Math.abs(a.wearStartPct - b.wearStartPct) <= TYRE_WEAR_SAME_PCT) &&
    [a, b].every((lap) => {
      const c = lap.context;
      return (
        c.valid &&
        !c.untimed &&
        c.lapTimeMs > 0 &&
        !c.pitInLap &&
        !c.pitOutLap &&
        !c.restricted &&
        !c.traffic &&
        !isStandingStart(c, c.sessionType) &&
        (isQualifyingSessionType(c.sessionType) ||
          isTimeTrialSessionType(c.sessionType)) &&
        [c.team, c.formula, c.compound, c.weather].every(
          (v) => v && v !== "Unknown",
        ) &&
        lap.recorded?.inputs &&
        lap.clockDriftS !== undefined &&
        Math.abs(lap.clockDriftS) <= CLOCK_DRIFT_LIMIT_S
      );
    })
  );
}

/** Every mark in the corner was measured, not drawn across a gap. */
function measuredThrough(
  lap: PreparedLap,
  u: CornerUnit,
  gaps: "inputGaps" | "steeringGaps" | "modeGaps" = "inputGaps",
  end = Math.max(u.flatD, u.apexD),
) {
  return !lap.recorded?.[gaps].some(([from, to]) => to > u.from && from < end);
}

type GapAt = (x: number) => number;
function speedAt(lap: PreparedLap, d: number) {
  return valueAt(lap.d, lap.speed, d);
}

// A kink taken flat doesn't start an independent corner. Two successive
// lifts belong together if neither car had a settled stretch in between.
function settled(lap: PreparedLap, unit: CornerUnit) {
  let peak = 0;
  scan(lap, unit.from, unit.to, (i) => {
    peak = Math.max(peak, Math.abs(lap.steering[i]));
  });
  let start: number | undefined;
  let found = false;
  scan(lap, unit.apexD, unit.to, (i) => {
    if (
      lap.throttle[i] < FULL_THROTTLE_PCT ||
      Math.abs(lap.steering[i]) > STEER_ON * peak
    )
      start = undefined;
    else {
      start ??= lap.d[i];
      if (lap.d[i] - start >= SUSTAINED_THROTTLE_M) return (found = true);
    }
  });
  return found;
}

function stretches(units: CornerUnit[], a: PreparedLap, b: PreparedLap) {
  const groups: CornerUnit[][] = [];
  for (const unit of units) {
    const group = groups.at(-1),
      prev = group?.at(-1);
    if (
      group &&
      prev &&
      (unit.kind === "straight" ||
        (prev.kind === "corner" && !settled(a, prev) && !settled(b, prev)))
    )
      group.push(unit);
    else groups.push([unit]);
  }
  return groups;
}

function gearName(gear: number) {
  return (
    [
      "neutral",
      "first",
      "second",
      "third",
      "fourth",
      "fifth",
      "sixth",
      "seventh",
      "eighth",
    ][gear] ?? `gear ${gear}`
  );
}

function throughMinimum(lap: PreparedLap, e: UnitLapEvidence) {
  if (!lap.recorded?.gear) return;
  const from = Math.max(0, e.minSpeedD - GEAR_WINDOW_M),
    to = Math.min(lap.trackLengthM, e.minSpeedD + GEAR_WINDOW_M);
  const gears = new Map<number, number>();
  const sequence: number[] = [];
  scan(lap, from, to, (i) => {
    const g = lap.gear[i];
    if (g <= 0 || i + 1 >= lap.d.length) return;
    if (g !== sequence.at(-1)) sequence.push(g);
    gears.set(
      g,
      (gears.get(g) ?? 0) + Math.min(to - lap.d[i], lap.d[i + 1] - lap.d[i]),
    );
  });
  const held = [...gears].find(([, m]) => m >= GEAR_SHARE * (to - from))?.[0];
  const sustained = sequence.filter((g) => (gears.get(g) ?? 0) >= GEAR_DWELL_M);
  if (!held && sustained.length !== 2) return;
  const rpm = lap.recorded.rpm
    ? Math.round(valueAt(lap.d, lap.rpm, e.minSpeedD))
    : undefined;
  return { held, first: held ?? sustained[0], last: held ?? sustained[1], rpm };
}

// Compare RPM with this car's own straight pulls. Neither a shift nor high
// revs in a shorter gear establish traction loss.
function revFlare(lap: PreparedLap, unit: CornerUnit) {
  if (!lap.recorded?.rpm || !lap.recorded.gear) return false;
  const pulls = new Map<number, number[]>();
  const shifts: number[] = [];
  for (let i = 1; i < lap.d.length; i++)
    if (lap.gear[i] !== lap.gear[i - 1]) shifts.push(lap.t[i]);
  const clean = (i: number) =>
    !lap.surface?.[i] &&
    lap.speed[i] > 0 &&
    (shifts[lowerBound(shifts, lap.t[i] - SHIFT_MARGIN_S)] ?? Infinity) >
      lap.t[i] + SHIFT_MARGIN_S;
  scan(lap, 0, lap.trackLengthM, (i) => {
    if (lap.throttle[i] < FULL_THROTTLE_PCT || !clean(i)) return;
    const g = lap.gear[i],
      values = pulls.get(g) ?? [];
    values.push(lap.rpm[i] / lap.speed[i]);
    pulls.set(g, values);
  });
  const baseline = new Map(
    [...pulls].map(([g, values]) => [
      g,
      values.sort((a, b) => a - b)[Math.floor(values.length / 2)],
    ]),
  );
  let start: number | undefined,
    found = false;
  scan(lap, unit.apexD, unit.flatD, (i) => {
    const ratio = baseline.get(lap.gear[i]);
    if (
      !ratio ||
      !clean(i) ||
      lap.rpm[i] / lap.speed[i] <= ratio * (1 + RPM_EXCESS)
    )
      start = undefined;
    else {
      start ??= i;
      if (
        lap.t[i] - lap.t[start] >= RPM_HOLD_S &&
        lap.throttle[i] > lap.throttle[start] &&
        lap.speed[i] - lap.speed[start] < SPEED_DIFF_KMH
      )
        return (found = true);
    }
  });
  return found;
}

function pedalEvidence(lap: PreparedLap, u: CornerUnit, e: UnitLapEvidence) {
  const end = Math.min(u.to, Math.max(u.flatD, u.apexD) + EXIT_SAMPLE_M);
  const steered = measuredThrough(lap, u, "steeringGaps", end);
  let peak = 0,
    trough = lowerBound(lap.d, u.from),
    peakIndex = trough;
  scan(lap, u.from, end, (i) => {
    if (Math.abs(lap.steering[i]) > peak) {
      peak = Math.abs(lap.steering[i]);
      peakIndex = i;
    }
    if (lap.throttle[i] < lap.throttle[trough]) trough = i;
  });
  let release = u.from,
    // Unknown without steering, so it never counts as less than the other's.
    overlap = steered ? 0 : NaN,
    coast = 0,
    unwind: number | undefined,
    half: number | undefined,
    taper: number | undefined;
  let onset: number | undefined,
    pickup: number | undefined,
    full: number | undefined,
    high: number | undefined;
  let lift: number | undefined,
    correction = false,
    clean = true,
    maxThrottle = 0;
  scan(lap, u.from, end, (i) => {
    const dt = lap.t[i] - lap.t[Math.max(0, i - 1)],
      throttle = lap.throttle[i],
      brake = lap.brake[i];
    if (brake >= RELEASE_PCT) release = lap.d[i];
    if (brake >= RELEASE_FROM_PCT) {
      half = lap.t[i];
      taper = undefined;
    }
    if (brake < RELEASE_PCT && half !== undefined) taper ??= lap.t[i] - half;
    if (brake >= RELEASE_PCT && Math.abs(lap.steering[i]) > peak * STEER_ON)
      overlap += dt;
    if (brake < RELEASE_PCT && throttle < RELEASE_PCT) coast += dt;
    if (i > peakIndex && peak && Math.abs(lap.steering[i]) <= peak * UNWOUND)
      unwind ??= lap.d[i];
    if (i < trough) return;
    if (throttle < PICKUP_PCT) onset = undefined;
    else {
      onset ??= i;
      if (lap.d[i] - lap.d[onset] >= PICKUP_HOLD_M) pickup ??= onset;
    }
    if (throttle < LIFT_PCT) high = undefined;
    else {
      high ??= i;
      if (lap.d[i] - lap.d[high] >= PICKUP_HOLD_M) full ??= high;
    }
    if (pickup === undefined || lap.d[i] > u.flatD) return;
    if (lap.surface?.[i] || lap.gear[i] !== lap.gear[pickup]) clean = false;
    maxThrottle = Math.max(maxThrottle, throttle);
    if (throttle <= maxThrottle - CORRECTION_PCT) {
      lift ??= i;
      if (
        lap.t[i] - lap.t[lift] >= CORRECTION_S &&
        lap.steering[i] * Math.sign(lap.steering[peakIndex]) < -peak * STEER_ON
      )
        correction = true;
    } else lift = undefined;
  });
  return {
    release,
    overlap,
    coast,
    unwind: steered ? unwind : undefined,
    taper,
    correction: steered && clean && correction,
    pickup: pickup === undefined ? e.fullThrottleD : lap.d[pickup],
    build:
      pickup !== undefined && full !== undefined
        ? lap.t[full] - lap.t[pickup]
        : undefined,
  };
}

// Project separation onto the normal to the driven path. An along-track
// offset in the game's distance channel alone is not a different line.
function pathEvidence(lap: PreparedLap, other: PreparedLap, u: CornerUnit) {
  const p = lap.position,
    q = other.position;
  if (!p || !q) return;
  let offset = 0,
    angle = 0,
    previous: number | undefined;
  const turns: { d: number; angle: number }[] = [];
  // Stop a tangent short of the line, where the lap's end would flatten it.
  const end = Math.min(
    u.to,
    lap.trackLengthM - PATH_TANGENT_M,
    Math.max(u.flatD, u.apexD + EXIT_SAMPLE_M),
  );
  for (let d = u.from; d <= end; d += GRID_STEP_M) {
    const dx = valueAt(lap.d, p.x, d + PATH_TANGENT_M) - valueAt(lap.d, p.x, d);
    const dz = valueAt(lap.d, p.z, d + PATH_TANGENT_M) - valueAt(lap.d, p.z, d);
    const length = Math.hypot(dx, dz);
    if (!length) return;
    const x = valueAt(other.d, q.x, d) - valueAt(lap.d, p.x, d);
    const z = valueAt(other.d, q.z, d) - valueAt(lap.d, p.z, d);
    offset = Math.max(offset, Math.abs(x * dz - z * dx) / length);
    const heading = Math.atan2(dx, dz);
    if (previous !== undefined)
      angle += Math.atan2(
        Math.sin(heading - previous),
        Math.cos(heading - previous),
      );
    turns.push({ d, angle });
    previous = heading;
  }
  // A direction change has no single rotation landmark.
  const simple = turns.every(
    (t) => t.angle / angle >= 0 && t.angle / angle <= 1,
  );
  const progress = simple
    ? turns.find((t) => t.angle / angle >= TURN_PROGRESS)?.d
    : undefined;
  return { offset, progress };
}

function storeMovements(lap: PreparedLap, from: number, to: number) {
  let last = storeAt(lap, from),
    draw = 0,
    rise = 0;
  const add = (now: number) => {
    draw += Math.max(0, last - now);
    rise += Math.max(0, now - last);
    last = now;
  };
  scan(lap, from, to, (i) => {
    add(lap.ersJ[i]);
  });
  add(storeAt(lap, to));
  return { draw, rise };
}

// Store movement includes harvesting under power. Never spend the same
// saving twice or assume it could be moved through a full or empty store:
// the only deployment trial offered here uses unused qualifying charge.
function availableBudget(lap: PreparedLap, from: number, cost: number) {
  return (
    isQualifyingSessionType(lap.context.sessionType) &&
    lap.ersJ.at(-1)! > ENERGY_DIFF_J &&
    lap.ersJ.every(
      (j, i) =>
        j >= (lap.d[i] >= from ? cost : 0) && j <= ersCapacityJ(lap.context),
    )
  );
}

interface Verdict {
  category: TipCategory;
  summary: string;
  detail?: string;
  // A repeatable move by the winner. The loser can try it, the winner
  // must demonstrate it on independent laps before being told to keep it.
  move?: string;
  costJ?: number;
  // The battery use differed but doesn't explain the time.
  aside?: boolean;
  // What an observation says instead, when only the move needs this verdict.
  driving?: Verdict;
}

/** What lap A did differently with its battery, after its driver's name. */
interface BatteryFact {
  fact: string;
  /** It should have made lap A the quicker one. */
  helps: boolean;
  /** Lap distance it holds from, metres. It explains no time before that. */
  fromM: number;
}

/**
 * How lap A's deployment differed from B's up to a grid point, given one where
 * their modes are apart: "used Boost for 240 m more".
 */
function modeFact(
  a: Float32Array,
  b: Float32Array,
  apartAt: number,
  /** The tip's own stretch, as grid points. */
  [start, to]: readonly [number, number],
  is2026: boolean,
  boostName: string,
):
  | (Omit<BatteryFact, "fromM"> & {
      /** How far Boost differed, 0 when neither lap was on it there. */
      boostM: number;
      /** The grid point from which it favoured the lap it says it did. */
      since: number;
    })
  | undefined {
  const modes = [a, b].map((lap) => Math.round(lap[apartAt]));
  const boost = modes.includes(BOOST_MODE);
  if (!boost && modes.every((mode) => mode > 0)) {
    const [mine, theirs] = modes.map((mode) => ersModeLabel(mode, is2026));
    return {
      fact: `deployed on ${mine} against lap B’s ${theirs}`,
      helps: modes[0] > modes[1],
      boostM: 0,
      since: apartAt,
    };
  }
  const on = (lap: Float32Array, i: number) =>
    boost ? Math.round(lap[i]) === BOOST_MODE : Math.round(lap[i]) > 0;
  // They may have parted while still squeezing the throttle.
  let from = apartAt;
  while (from > start && on(a, from - 1) !== on(b, from - 1)) from--;
  // Over the whole stretch, so the metres match the Deploy trace's blocks.
  let extraM = 0;
  for (let i = start; i < to; i++)
    extraM += (Number(on(a, i)) - Number(on(b, i))) * GRID_STEP_M;
  // One lap switched first; how much further on did the other follow? Only
  // where both were seen in the same state before it.
  const wasOn = from > 0 && on(a, from - 1);
  const together = from > 0 && on(b, from - 1) === wasOn;
  const first = on(a, from) !== wasOn;
  let followed = from;
  while (followed < to && on(first ? b : a, followed) === wasOn) followed++;
  const laterM = (followed - from) * GRID_STEP_M;
  // Much the same amount, only moved along the road.
  if (together && followed < to && Math.abs(extraM) < laterM / 2) {
    const verb = boost
      ? `switched ${boostName} ${wasOn ? "off" : "on"}`
      : `${wasOn ? "stopped" : "started"} deploying`;
    return {
      fact: `${verb} ${fmtM(laterM)} ${first ? "earlier" : "later"}`,
      helps: first !== wasOn,
      boostM: boost ? laterM : 0,
      since: from,
    };
  }
  if (Math.abs(extraM) < MODE_HOLD_M) return undefined;
  const [more, less] = extraM > 0 ? [a, b] : [b, a];
  let since = start;
  while (!on(more, since) || on(less, since)) since++;
  const verb = boost ? `used ${boostName}` : "deployed";
  return {
    fact: `${verb} for ${fmtM(extraM)} ${extraM > 0 ? "more" : "less"}`,
    helps: extraM > 0,
    boostM: boost ? Math.abs(extraM) : 0,
    since,
  };
}

/**
 * What the manual burst is called on both laps. Overtake Mode comes and goes
 * in a race, so there it goes by the button's own name.
 */
function burstName(a: PreparedLap, b: PreparedLap) {
  const is2026 =
    getFormulaComparisonKey(a.context.formula) === F1_26_COMPARISON_KEY;
  const unlocked =
    is2026 && [a, b].every((lap) => overtakeAlwaysOn(lap.context.sessionType));
  return {
    is2026,
    boostName: ersModeLabel(shownErsMode(BOOST_MODE, unlocked), is2026)!,
  };
}

function energyEvent(
  a: PreparedLap,
  b: PreparedLap,
  u: CornerUnit,
  gap: GapAt,
  set: LapSeriesSet,
  zones: readonly TrackMapZone[],
  voice: Voice,
): Verdict | undefined {
  const { subject } = voice;
  const from = u.flatD,
    to = u.to;
  if (
    !a.ersRecorded.store ||
    !b.ersRecorded.store ||
    to - from < BATTERY_STRETCH_MIN_M ||
    [a, b].some((l) => flatShare(l, from, to) < FLAT_STRETCH_MIN_SHARE)
  )
    return;
  const [x, y] = set.laps.map((l) => l.channels);
  const start = lowerBound(set.grid, from),
    end = lowerBound(set.grid, to);
  const modes = a.ersRecorded.mode && b.ersRecorded.mode;
  let modeStart: number | undefined,
    split: number | undefined,
    drawSplit: number | undefined;
  // Look back a full window from each sample. Locate the first drop in
  // the direction of the excess, not the beginning of a quiet lead-in.
  let left = start,
    diff = 0;
  const drop = (i: number) =>
    Math.max(0, x.ersMj[i] - x.ersMj[i + 1]) -
    Math.max(0, y.ersMj[i] - y.ersMj[i + 1]);
  for (let i = start; i < end; i++) {
    if (modes && x.ersMode[i] !== y.ersMode[i]) {
      modeStart ??= i;
      if (set.grid[i + 1] - set.grid[modeStart] >= MODE_HOLD_M)
        split ??= modeStart;
    } else modeStart = undefined;
    diff += drop(i);
    while (set.grid[i + 1] - set.grid[left] > BATTERY_STRETCH_MIN_M)
      diff -= drop(left++);
    if (drawSplit === undefined && Math.abs(diff) * MJ >= ENERGY_MATCH_J) {
      while (left < i && drop(left) * diff <= 0) diff -= drop(left++);
      drawSplit = left;
    }
  }
  const emptyA = firstEmpty(a, from, to) ?? to,
    emptyB = firstEmpty(b, from, to) ?? to;
  const ranDry = Math.abs(emptyA - emptyB) >= RAN_DRY_DIFF_M;
  const first = Math.min(
    split ?? end,
    drawSplit ?? end,
    ranDry ? lowerBound(set.grid, Math.min(emptyA, emptyB)) : end,
  );
  // A mode is a step, while interpolating the store can place its first
  // drop one grid point earlier. Use the actual switch for the same event.
  const at =
    split !== undefined && set.grid[split] - set.grid[first] <= MODE_HOLD_M
      ? split
      : first;
  if (at === end) {
    const recovery =
      storeMovements(a, from, to).rise - storeMovements(b, from, to).rise;
    if (Math.abs(recovery) >= ENERGY_DIFF_J)
      return {
        category: "Battery",
        summary: "",
        aside: true,
        detail: `${subject} recovered ${fmtBattery(recovery, voice)} ${recovery > 0 ? "more" : "less"} battery at full throttle.`,
      };
    return;
  }
  const d = set.grid[at],
    before = gap(d) - gap(u.from),
    after = gap(to) - gap(d);
  const da = storeMovements(a, d, to),
    db = storeMovements(b, d, to);
  const extra = da.draw - db.draw;
  if (!ranDry && Math.abs(extra) < ENERGY_DIFF_J && split === undefined) return;
  const sign = Math.sign(u.net);
  let speedStart: number | undefined,
    separated = false,
    shift = false;
  for (let i = at; i < end; i++) {
    if ((y.speed[i] - x.speed[i]) * sign >= SPEED_DIFF_KMH) {
      speedStart ??= i;
      if (set.grid[i + 1] - set.grid[speedStart] >= POWER_SPEED_M)
        separated = true;
    } else speedStart = undefined;
    if (x.gear[i] !== y.gear[i]) shift = true;
  }
  // Most mode changes overlap a shift or a speed difference the cars
  // already carried out of the corner. Keep a material draw or depletion
  // visible, but do not let an incidental switch take over the verdict.
  if (
    !ranDry &&
    Math.abs(extra) < ENERGY_DIFF_J &&
    (!separated || Math.abs(after) < TIP_FLOOR_S)
  )
    return;
  const knownMode = split === at;
  const { is2026, boostName } = burstName(a, b);
  const boost =
    knownMode && (x.ersMode[at] === 3 || y.ersMode[at] === 3) && is2026;
  // Samples lost in the stretch leave its modes, and so the split, unknown.
  const modesMeasured = [a, b].every((l) =>
    measuredThrough(l, u, "modeGaps", to),
  );
  const modeChange =
    knownMode && modesMeasured
      ? modeFact(
          x.ersMode,
          y.ersMode,
          at,
          [lowerBound(set.grid, u.from), end],
          is2026,
          boostName,
        )
      : undefined;
  // What differed, clearest first: a good stretch of Boost, a store running
  // dry, a bigger draw, any other mode change.
  const facts: BatteryFact[] = [];
  // From here on, the lap that used more in all was ahead for good.
  let drawnMore = at,
    ahead = 0;
  for (let i = at; i < end; i++) {
    ahead += drop(i) * Math.sign(extra);
    if (ahead <= 0) drawnMore = i + 1;
  }
  const emptyM = Math.min(emptyA, emptyB);
  if (ranDry)
    facts.push({
      fact:
        emptyA < emptyB
          ? `ran out of battery ${fmtM(emptyA - emptyB)} sooner`
          : `had battery left for ${fmtM(emptyA - emptyB)} longer`,
      helps: emptyA > emptyB,
      fromM: emptyM,
    });
  if (Math.abs(extra) >= ENERGY_DIFF_J)
    facts.push({
      fact: `used ${fmtBattery(extra, voice)} ${extra < 0 ? "less" : "more"} battery`,
      helps: extra > 0,
      fromM: set.grid[drawnMore],
    });
  if (modeChange)
    facts[modeChange.boostM >= BOOST_SHOWN_M ? "unshift" : "push"]({
      ...modeChange,
      fromM: set.grid[modeChange.since],
    });
  // The first that agrees with the result and came before most of it: more
  // Boost can cost time when it empties the battery, and a battery that ran
  // dry late can't have lost what was already gone.
  const cause = facts
    .map((entry) => ({
      ...entry,
      before: gap(entry.fromM) - gap(u.from),
      after: gap(to) - gap(entry.fromM),
    }))
    .find(
      (entry) =>
        entry.helps === entry.after < 0 &&
        Math.abs(entry.after) >= Math.abs(entry.before),
    );
  const wing = zones.some((z) =>
    z.startM <= z.endM
      ? z.startM < to && z.endM > d
      : z.startM < to || z.endM > d,
  );
  const bothEmpty = [a, b].every((l) => l.ersJ.at(-1)! <= BATTERY_EMPTY_J);
  const recovery = da.rise - db.rise;
  const use = boost ? boostName : "Battery";
  // Nor can it be told apart where the modes that place the split are lost.
  const placed = !knownMode || modesMeasured;
  const parts = [
    shows(before) && `${lostOrGained(before)} ${fmtS(before)} before that`,
    shows(after) && `${lostOrGained(after)} ${fmtS(after)} after`,
  ]
    .filter(Boolean)
    .join(" and ");
  const detail = sentences([
    placed && `${use} use differed from ${km(d)} km on.`,
    placed && parts && `${subject} ${parts}.`,
    Math.abs(extra) >= ENERGY_DIFF_J &&
      `${subject} used ${fmtBattery(extra, voice)} ${extra < 0 ? "less" : "more"} battery from ${placed ? "there" : `${km(d)} km`}.`,
    ranDry &&
      `${emptyA < emptyB ? subject : "Lap B"} ran out of battery ${fmtM(emptyA - emptyB)} sooner, at ${km(emptyM)} km.`,
    Math.abs(recovery) >= ENERGY_DIFF_J &&
      `${subject} recovered ${fmtBattery(recovery, voice)} ${recovery < 0 ? "less" : "more"} battery.`,
    wing &&
      "This run has a wing zone, and the recording doesn’t say whose wing was open.",
    bothEmpty && "Both laps ended with an empty battery.",
  ]);
  const matched =
    Math.abs(x.speed[at] - y.speed[at]) <= SPEED_DIFF_KMH &&
    Math.abs(a.ersJ[0] - b.ersJ[0]) <= ENERGY_MATCH_J;
  const supports =
    x.ersMode[at] < y.ersMode[at] &&
    matched &&
    separated &&
    !wing &&
    !shift &&
    a.recorded?.gear &&
    b.recorded?.gear &&
    modes &&
    after >= TIP_FLOOR_S &&
    u.net > 0 &&
    (extra <= -ENERGY_DIFF_J || emptyB - emptyA >= RAN_DRY_DIFF_M);
  return {
    category: "Battery",
    // Without a cause `aside` leaves it to the driving facts.
    summary: factLine(
      subject,
      cause
        ? [
            `${cause.fact} and ${lostOrGained(cause.after)} ${fmtS(cause.after)}`,
            // With it the two add up to the time beside the summary.
            Math.abs(cause.before) >= SPLIT_SHOWN_S &&
              `${lostOrGained(cause.before)} ${fmtS(cause.before)} before that`,
          ]
        : [],
    ),
    aside: !cause,
    detail,
    costJ: Math.max(0, -extra),
    move:
      supports && knownMode
        ? `matching lap B’s ${boost ? boostName : "deployment"} timing`
        : undefined,
  };
}

function resetAfter(a: PreparedLap, b: PreparedLap, u: CornerUnit, gap: GapAt) {
  const baseline = gap(u.from);
  let matched: number | undefined,
    diverged = false;
  for (let d = u.apexD; d < u.to; d += GRID_STEP_M) {
    if (
      Math.abs(gap(d) - baseline) > RESET_GAP_S ||
      Math.abs(speedAt(a, d) - speedAt(b, d)) > RESET_KMH
    ) {
      matched = undefined;
      diverged = true;
    } else if (diverged) {
      matched ??= d;
      if (d - matched >= RESET_M) return true;
    }
  }
  return false;
}

function verdict(
  a: PreparedLap,
  b: PreparedLap,
  u: CornerUnit,
  eA: UnitLapEvidence,
  eB: UnitLapEvidence,
  gap: GapAt,
  set: LapSeriesSet,
  zones: readonly TrackMapZone[],
  voice: Voice,
  finish: string,
): Verdict {
  const { subject } = voice;
  const energy = energyEvent(a, b, u, gap, set, zones, voice);
  const min = eA.minSpeed - eB.minSpeed;
  const arrival = speedAt(a, u.from) - speedAt(b, u.from);
  const exit = speedAt(a, u.flatD) - speedAt(b, u.flatD);
  const brake =
    eA.brakeD !== null && eB.brakeD !== null ? eA.brakeD - eB.brakeD : null;
  const full =
    eA.fullThrottleD !== null && eB.fullThrottleD !== null
      ? eA.fullThrottleD - eB.fullThrottleD
      : null;
  const braking = brake !== null && Math.abs(brake) >= BRAKE_POINT_DIFF_M;
  const brakeFact = braking
    ? `braked ${fmtM(brake)} ${brake < 0 ? "earlier" : "later"}`
    : "";
  const run =
    Math.abs(u.phases.run) >
    Math.max(Math.abs(u.phases.in), Math.abs(u.phases.out));
  const speedFact = (verb: string, diff: number) =>
    Math.abs(diff) >= SPEED_DIFF_KMH &&
    `${verb} ${fmtKmh(diff)} ${diff < 0 ? "slower" : "faster"}`;
  const arrived = speedFact("arrived", arrival);
  const facts =
    u.kind !== "corner"
      ? factLine(subject, [
          speedFact("started this straight", arrival),
          speedFact("ended it", speedAt(a, u.to) - speedAt(b, u.to)),
        ])
      : factLine(subject, [
          !run && arrived,
          brakeFact,
          Math.abs(min) >= SPEED_DIFF_KMH &&
            `carried ${fmtKmh(min)} ${min < 0 ? "less" : "more"} minimum speed`,
          full !== null &&
            Math.abs(full) >= THROTTLE_POINT_DIFF_M &&
            `reached full throttle ${fmtM(full)} ${full > 0 ? "later" : "sooner"}`,
          // The straight after is won or lost with this, not the arrival.
          run && speedFact("left the corner", exit),
        ]) || factLine(subject, [arrived]);
  const dominant = PHASE_ORDER.reduce((best, p) =>
    Math.abs(u.phases[p]) > Math.abs(u.phases[best]) ? p : best,
  );
  const timing = `${subject} ${lostOrGained(u.phases[dominant])} ${fmtS(u.phases[dominant])} ${phaseWords(u, dominant)}`;
  const fallback: Verdict = {
    category: run ? "Straight" : braking ? "Braking" : "Mid-corner",
    summary: facts || timing,
    detail:
      run &&
      !energy &&
      hasErs(a.context.formula) &&
      (!a.ersRecorded.store || !b.ersRecorded.store)
        ? "Battery data is incomplete."
        : undefined,
  };
  // Time that came mostly before the battery use differed, or against it, is
  // the driving's: the split stays as context, unless it has a move to try.
  const powerOr = (base: Verdict): Verdict => {
    if (!energy) return base;
    const driving = {
      ...base,
      detail: sentences([base.detail, energy.detail]),
    };
    if (!energy.aside) return energy;
    return energy.move
      ? { ...energy, summary: driving.summary, driving }
      : driving;
  };
  const incomplete: Verdict = {
    category: run ? "Straight" : "Mid-corner",
    summary: `${timing} · pedal or speed data is incomplete here`,
  };
  if (
    !a.recorded?.inputs ||
    !b.recorded?.inputs ||
    a.context.restricted ||
    b.context.restricted
  )
    return incomplete;
  if (u.kind !== "corner") {
    if (
      u.kind === "lead" &&
      [a, b].some((l) => isStandingStart(l.context, l.context.sessionType))
    ) {
      return {
        category: "Straight",
        summary: `${timing}, with a standing start`,
      };
    }
    return powerOr(fallback);
  }
  // A mark drawn across a gap isn't where anyone braked or lifted.
  if (!measuredThrough(a, u) || !measuredThrough(b, u))
    return powerOr(incomplete);
  const approach = Math.abs(arrival) <= SPEED_DIFF_KMH;
  const sign = Math.sign(u.net);
  const [loser, winner] = sign > 0 ? [a, b] : [b, a];
  const [slow, fast] = sign > 0 ? [eA, eB] : [eB, eA];
  const p = pedalEvidence(loser, u, slow),
    q = pedalEvidence(winner, u, fast);
  const pickup =
    p.pickup !== null && q.pickup !== null ? p.pickup - q.pickup : 0;
  const path = pathEvidence(loser, winner, u),
    reference = pathEvidence(winner, loser, u);
  const changedLine = path && path.offset >= LINE_DIFF_M;
  const rotation =
    path?.progress !== undefined && reference?.progress !== undefined
      ? path.progress - reference.progress
      : undefined;
  const unwind =
    p.unwind !== undefined && q.unwind !== undefined ? p.unwind - q.unwind : 0;
  const delayed = (rotation ?? unwind) >= THROTTLE_POINT_DIFF_M;
  const powerReversal =
    energy && sign * (gap(u.flatD) - gap(u.from)) <= -TIP_FLOOR_S;
  const cancelled = resetAfter(a, b, u, gap);
  const sameMark = brake !== null && Math.abs(brake) < BRAKE_POINT_DIFF_M;
  const exitLoss = -sign * exit >= SPEED_DIFF_KMH;
  const minLoss = -sign * min >= SPEED_DIFF_KMH;
  const delayedPickup =
    pickup >= THROTTLE_POINT_DIFF_M ||
    (full ?? 0) * sign >= THROTTLE_POINT_DIFF_M;
  if (changedLine)
    fallback.detail = `The recorded lines were up to ${path.offset.toFixed(1)} m apart through the corner.`;
  if (!approach || powerReversal) return powerOr(fallback);

  // Orient the entire test to the later braker, before looking at which
  // phase was biggest. A lost exit can dominate hundreds of metres later.
  if (braking && !cancelled) {
    const direction = Math.sign(brake);
    const laterLost = direction === sign;
    const compromised =
      slow.minSpeedD - fast.minSpeedD >= BRAKE_POINT_DIFF_M || minLoss;
    const penalty =
      pickup * (laterLost ? 1 : -1) >= THROTTLE_POINT_DIFF_M ||
      direction * min <= -SPEED_DIFF_KMH ||
      direction * exit <= -SPEED_DIFF_KMH ||
      (full ?? 0) * direction >= THROTTLE_POINT_DIFF_M ||
      (rotation ?? unwind) * (laterLost ? 1 : -1) >= THROTTLE_POINT_DIFF_M;
    const independentLift =
      eA.liftD !== null &&
      eB.liftD !== null &&
      Math.abs(eA.liftD - eB.liftD) >= BRAKE_POINT_DIFF_M &&
      [eA, eB].some(
        (e) =>
          e.liftD !== null &&
          e.brakeD !== null &&
          e.brakeD - e.liftD >= BRAKE_POINT_DIFF_M,
      );
    const approachD = Math.max(0, u.from - RESET_M);
    const powerBefore =
      a.ersRecorded.mode &&
      b.ersRecorded.mode &&
      a.ersMode[lowerBound(a.d, approachD)] !==
        b.ersMode[lowerBound(b.d, approachD)];
    const wonEntry = -direction * u.phases.in >= TIP_FLOOR_S;
    const overran =
      (compromised && (delayedPickup || exitLoss)) ||
      (sign * min >= SPEED_DIFF_KMH && delayed && delayedPickup);
    const supported =
      wonEntry &&
      !powerBefore &&
      !independentLift &&
      !changedLine &&
      (laterLost ? overran : !penalty);
    if (!changedLine && (supported || !energy))
      return {
        category: "Braking",
        summary: facts,
        detail: `${voice.subject} ${brakeFact}.`,
        move: supported
          ? laterLost
            ? "braking earlier"
            : "braking later"
          : undefined,
      };
  }

  const g = throughMinimum(a, eA),
    h = throughMinimum(b, eB);
  if (
    sameMark &&
    g &&
    h &&
    Math.abs(g.first - h.first) === 1 &&
    (g.held || h.held)
  ) {
    const label = (gear: typeof g) =>
      gear.held
        ? gearName(gear.held)
        : `${gearName(gear.first)}, then ${gearName(gear.last)}`;
    const speedD = u.apexD + EXIT_SAMPLE_M;
    if (speedD >= u.to) return powerOr(fallback);
    const advantage = (speedAt(b, speedD) - speedAt(a, speedD)) * sign;
    const flare = revFlare(loser, u);
    const higher = g.first > h.first ? g : h,
      lower = g.first > h.first ? h : g;
    const matchedPower =
      a.ersRecorded.store &&
      b.ersRecorded.store &&
      Math.abs(
        storeMovements(a, u.from, speedD).draw -
          storeMovements(b, u.from, speedD).draw,
      ) < ENERGY_DIFF_J;
    const boost =
      a.ersRecorded.mode && b.ersRecorded.mode && a.context.formula === "F1 26"
        ? set.laps.map((l) =>
            Array.from(
              l.channels.ersMode.subarray(
                lowerBound(set.grid, u.apexD),
                lowerBound(set.grid, u.to),
              ),
              (mode) => mode === 3,
            ),
          )
        : [];
    const boosted = boost.some((on) => on.includes(true));
    // Boost on one lap alone explains its speed as well as the gear does, and
    // so may Boost nobody recorded.
    const boostKnown =
      a.context.formula !== "F1 26" ||
      [a, b].every((l) => measuredThrough(l, u, "modeGaps", u.to));
    const boostApartM = boostKnown
      ? GRID_STEP_M *
        (boost[0]?.filter((on, i) => on !== boost[1][i]).length ?? 0)
      : Infinity;
    const stronger =
      advantage >= SPEED_DIFF_KMH &&
      !changedLine &&
      matchedPower &&
      boostApartM < BATTERY_STRETCH_MIN_M;
    const holdsHigher = higher.held && lower.last === higher.held;
    const winnerHigher = (h.first - g.first) * sign > 0;
    const timing = boosted
      ? ` with the same ${burstName(a, b).boostName} timing`
      : "";
    const taller =
      !cancelled &&
      stronger &&
      winnerHigher &&
      higher.held &&
      (holdsHigher || flare || p.correction)
        ? `holding ${gearName(higher.held)}${timing}`
        : undefined;
    // Describe the winning sequence independently of which lap is A.
    // A short downshift through the minimum is different from holding
    // that gear on exit. Match the pickup before isolating either move.
    const lowerWin =
      stronger &&
      !winnerHigher &&
      higher.held &&
      Math.abs(pickup) < THROTTLE_POINT_DIFF_M &&
      full !== null &&
      Math.abs(full) < THROTTLE_POINT_DIFF_M;
    let move = taller;
    if (lowerWin) {
      if (holdsHigher && sign * min >= SPEED_DIFF_KMH)
        move = `${gearName(lower.first)}, then ${gearName(lower.last)}${timing}`;
      else if (lower.held && !cancelled)
        move = `holding ${gearName(lower.held)}${timing}`;
    }
    return {
      category: "Mid-corner",
      summary: factLine(subject, [
        `took it in ${label(g)} (lap B: ${label(h)})`,
        Math.round(Math.abs(min)) > 0 &&
          `carried ${fmtKmh(min)} ${min < 0 ? "less" : "more"} minimum speed`,
      ]),
      detail: sentences([
        `Minimum speed ${Math.round(eA.minSpeed)} vs ${Math.round(eB.minSpeed)} km/h${g.rpm && h.rpm ? ` at ${g.rpm} vs ${h.rpm} rpm` : ""}.`,
        advantage >= SPEED_DIFF_KMH &&
          `The ${winnerHigher ? "higher" : "lower"} gear lap was ${fmtKmh(advantage)} faster ${EXIT_SAMPLE_M} m later and gained ${fmtS(u.net)} by ${finish}.`,
        flare && "Revs rose unusually fast for the speed in that gear.",
        cancelled && "The gap briefly returned to level.",
        fallback.detail,
      ]),
      move,
    };
  }

  if (energy) {
    // When the gap came mostly from the corner, keep the energy split
    // as context. The timing of an unrelated mode switch isn't the cause.
    if (!run && facts && Math.abs(u.phases.run) < TIP_FLOOR_S)
      return {
        ...fallback,
        detail: sentences([fallback.detail, energy.detail]),
      };
    return powerOr(fallback);
  }
  if (changedLine || cancelled) return fallback;
  const slowerLap = sign > 0 ? subject : "Lap B";
  const turning =
    rotation === undefined ? "unwound the steering" : "turned the car";
  if (sameMark && (minLoss || exitLoss)) {
    const harvest =
      loser.ersRecorded.store &&
      winner.ersRecorded.store &&
      storeMovements(loser, u.from, u.flatD).rise -
        storeMovements(winner, u.from, u.flatD).rise >=
        ENERGY_DIFF_J;
    if (harvest)
      return {
        ...fallback,
        detail: sentences([
          fallback.detail,
          `${slowerLap} recovered more battery through the corner.`,
        ]),
      };
    if (
      p.overlap - q.overlap >= TAIL_S &&
      p.release - q.release >= BRAKE_POINT_DIFF_M
    )
      return {
        category: "Braking",
        summary: `${slowerLap} held the brake longer while turning`,
        move: "easing off the brake sooner",
      };
    if (
      p.taper !== undefined &&
      p.taper < TAIL_S &&
      q.taper !== undefined &&
      q.taper >= TAIL_S &&
      delayed
    )
      return {
        category: "Braking",
        summary: `${slowerLap} released the brake faster and ${turning} later`,
        move: "a gentler brake release",
      };
    if (
      p.coast - q.coast >= COAST_S &&
      loser.ersRecorded.store &&
      winner.ersRecorded.store
    )
      return {
        category: "Braking",
        summary: `${slowerLap} coasted longer before the throttle`,
        move: "a shorter coast",
      };
  }
  if (exitLoss && (delayedPickup || p.correction)) {
    if (delayed)
      return {
        category: "Exit",
        summary: `${slowerLap} ${[
          turning,
          pickup >= THROTTLE_POINT_DIFF_M
            ? "got on the throttle"
            : delayedPickup && "reached full throttle",
        ]
          .filter(Boolean)
          .join(" and ")} later`,
        move: "unwinding earlier before adding power",
      };
    if (
      p.correction ||
      (Math.abs(pickup) < THROTTLE_POINT_DIFF_M &&
        p.build !== undefined &&
        q.build !== undefined &&
        p.build - q.build >= BUILD_S)
    )
      return {
        category: "Exit",
        summary: p.correction
          ? `${slowerLap} lifted again while correcting the steering`
          : `${slowerLap} built throttle more slowly`,
        move: "one progressive squeeze on exit",
      };
    return {
      category: "Exit",
      summary: facts || `${slowerLap} got on the throttle later`,
      move: "an earlier throttle pickup",
    };
  }
  return fallback;
}

function compareContext(
  a: PreparedLap,
  b: PreparedLap,
  voice: Voice,
): ComparabilityItem[] {
  const items: ComparabilityItem[] = [];
  const ca = a.context;
  const cb = b.context;
  if (ca.team && cb.team) {
    items.push(
      ca.team === cb.team
        ? { id: "car", label: "Same car", tone: "same" }
        : { id: "car", label: `${ca.team} vs ${cb.team}`, tone: "differs" },
    );
  }
  const wearA = a.wearStartPct;
  const wearB = b.wearStartPct;
  // One figure when both round to the same percent, both figures otherwise.
  const wearText =
    wearA !== undefined && wearB !== undefined
      ? Math.abs(wearA - wearB) < 1
        ? `, ${Math.round(wearA)}% worn`
        : `, ${Math.round(wearA)}% vs ${Math.round(wearB)}% worn`
      : "";
  if (ca.compound && cb.compound) {
    const sameTyres =
      ca.compound === cb.compound &&
      (wearA === undefined ||
        wearB === undefined ||
        Math.abs(wearA - wearB) <= TYRE_WEAR_SAME_PCT);
    items.push({
      id: "tyres",
      label:
        ca.compound === cb.compound
          ? `${sameTyres ? "Same tyres" : "Same compound"} (${ca.compound}${wearText})`
          : `${ca.compound} vs ${cb.compound}${wearText}`,
      tone: sameTyres ? "same" : "differs",
    });
  }
  // A store that was not recorded reads as zero, which is not "the same".
  if (
    a.ersRecorded.store &&
    b.ersRecorded.store &&
    a.ersJ.some((j) => j > 0) &&
    b.ersJ.some((j) => j > 0)
  ) {
    const startA = a.ersJ[0];
    const startB = b.ersJ[0];
    const endA = a.ersJ[a.ersJ.length - 1];
    const endB = b.ersJ[b.ersJ.length - 1];
    const startDiff = startA - startB;
    const usedDiff = startA - endA - (startB - endB);
    const sameBattery =
      Math.abs(startDiff) <= BATTERY_SAME_J &&
      Math.abs(usedDiff) <= BATTERY_SAME_J;
    items.push({
      id: "battery",
      label: sameBattery
        ? `Similar charge (${fmtBattery(startA, voice)} → ${fmtBattery(endA, voice)})`
        : Math.abs(usedDiff) > BATTERY_SAME_J
          ? `${voice.subject} used ${fmtBattery(usedDiff, voice)} ${usedDiff > 0 ? "more" : "less"} battery`
          : `${voice.subject} started with ${fmtBattery(startDiff, voice)} ${startDiff > 0 ? "more" : "less"} battery`,
      tone: sameBattery ? "same" : "differs",
    });
  }
  if (ca.weather && cb.weather) {
    items.push(
      ca.weather === cb.weather
        ? { id: "weather", label: ca.weather, tone: "same" }
        : {
            id: "weather",
            label: `${ca.weather} vs ${cb.weather}`,
            tone: "differs",
          },
    );
  }
  const standingA = isStandingStart(ca, ca.sessionType);
  const standingB = isStandingStart(cb, cb.sessionType);
  if (standingA !== standingB) {
    items.push({
      id: "start",
      label: `Lap ${standingA ? "A" : "B"} is a standing start`,
      tone: "differs",
    });
  }
  if (isRaceSessionType(ca.sessionType) || isRaceSessionType(cb.sessionType)) {
    // Fuel load and tyre age move a race lap by seconds, so laps from two
    // races compare the races before the driving.
    const otherRace =
      isRaceSessionType(ca.sessionType) &&
      isRaceSessionType(cb.sessionType) &&
      !!ca.recordingSlug &&
      !!cb.recordingSlug &&
      ca.recordingSlug !== cb.recordingSlug;
    items.push({
      id: "traffic",
      label: otherRace
        ? "Laps from different races: fuel, tyres and traffic differ"
        : "Race lap: traffic and tow can play a part",
      tone: "differs",
    });
  }
  // Pinned to the official lap time either way, so only the gap along the
  // lap is in doubt, by up to the drift.
  const drifted = [a, b].flatMap((lap, i) =>
    Math.abs(lap.clockDriftS ?? 0) > CLOCK_DRIFT_LIMIT_S
      ? [`Lap ${i === 0 ? "A" : "B"}`]
      : [],
  );
  if (drifted.length > 0) {
    const worst = Math.max(
      ...[a, b].map((lap) => Math.abs(lap.clockDriftS ?? 0)),
    );
    items.push({
      id: "clock",
      label: `${drifted.join(" and ")} timing is off by up to ${worst.toFixed(1)} s along the lap`,
      tone: "differs",
    });
  }
  return items;
}

function timingPair(a: PreparedLap, b: PreparedLap) {
  const set = buildLapSeries([a, b]);
  return { set, gapAt: buildTipGapAt(set) };
}

/** The tips and the cockpit must judge a stretch on the same clock. */
export function buildTipGapAt(set: LapSeriesSet): GapAt {
  const gap = set.gaps[0];
  const unitGap = gapSeries(
    set.laps[0].time,
    set.laps[1].time,
    GRID_STEP_M,
    UNIT_GAP_HALF_WINDOW_M,
  );
  return (x: number) =>
    x <= 0
      ? 0
      : x >= set.trackLengthM
        ? gap.totalS
        : valueAt(set.grid, unitGap, x);
}

function measureCorner<T extends DetectedUnit>(
  unit: T,
  eA: UnitLapEvidence,
  eB: UnitLapEvidence,
  gapAt: GapAt,
) {
  const flatD = Math.min(
    unit.to,
    Math.max(
      unit.apexD,
      eA.fullThrottleD ?? unit.apexD,
      eB.fullThrottleD ?? unit.apexD,
    ),
  );
  const phases = {
    in: gapAt(unit.apexD) - gapAt(unit.from),
    out: gapAt(flatD) - gapAt(unit.apexD),
    run: gapAt(unit.to) - gapAt(flatD),
  };
  return { ...unit, flatD, phases, net: phases.in + phases.out + phases.run };
}

/**
 * Compare lap A with one comparison lap: units, tips in lap order, the
 * remainder below the floor, and how comparable the two laps are.
 */
export function compareLaps(
  a: PreparedLap,
  b: PreparedLap,
  options: {
    sectorStarts?: [number, number];
    /** Official turns of the layout, for naming; see `getTrackCorners()`. */
    corners?: readonly TrackCorner[];
    loadedLaps?: readonly PreparedLap[];
    wingZones?: readonly TrackMapZone[];
  } = {},
): LapComparison {
  const { set, gapAt } = timingPair(a, b);
  const voice = voiceFor(a.context);

  const detected = detectCornerUnits(set, options.sectorStarts);
  const evidence = detected.map((unit) => ({
    eA: unitEvidence(a, unit),
    eB: unitEvidence(b, unit),
  }));
  const measured = detected.map((unit, i) => {
    if (unit.kind !== "corner") {
      const net = gapAt(unit.to) - gapAt(unit.from);
      return {
        ...unit,
        flatD: unit.from,
        phases: { in: 0, out: 0, run: net },
        net,
      };
    }
    const { eA, eB } = evidence[i];
    return measureCorner(unit, eA, eB, gapAt);
  });
  const { names, markers } = nameUnits(measured, options.corners ?? []);
  const units: CornerUnit[] = measured.map((unit, i) => ({
    ...unit,
    name: names[i],
    marker: markers[i],
  }));

  const advice = eligible(a, b);
  const identity = (lap: PreparedLap) =>
    lap.context.attemptId ?? lap.context.key;
  const loaded = new Map(
    (options.loadedLaps ?? []).map((lap) => [identity(lap), lap]),
  );
  loaded.delete(identity(a));
  loaded.delete(identity(b));
  const attempts = [...loaded.values()].filter(
    (l) => eligible(l, b) && eligible(l, a),
  );
  const measuredAttempts = new Map<
    PreparedLap,
    ReturnType<typeof timingPair>
  >();
  function lapPair(lap: PreparedLap) {
    const cached = measuredAttempts.get(lap);
    if (cached) return cached;
    const pair = timingPair(lap, b);
    measuredAttempts.set(lap, pair);
    return pair;
  }
  const tips: LapTip[] = [];
  let reservedJ = 0;
  let remainderS = 0,
    remainderCount = 0;
  for (const group of stretches(units, a, b)) {
    const first = group[0],
      last = group.at(-1)!;
    const { from, index } = first,
      { to } = last;
    const net = gapAt(to) - gapAt(from);
    const wash = Math.abs(net) < TIP_FLOOR_S;
    if (
      wash &&
      !group.some(
        (u) =>
          u.kind === "corner" &&
          [u.net, ...Object.values(u.phases)].some(
            (v) => Math.abs(v) >= WASH_PHASE_FLOOR_S,
          ),
      )
    ) {
      remainderS += net;
      remainderCount += group.length;
      continue;
    }
    const next = units[last.index + 1];
    // A straight's marker names the turn at its far end, not where it starts.
    const finish = !next
      ? "the line"
      : (next.kind === "corner" && next.marker.split("–")[0]) || `${km(to)} km`;
    const corners = group.filter((u) => u.kind === "corner");
    const linked = corners.length > 1;
    const lastCorner = corners.at(-1);
    const marker =
      linked && first.marker && lastCorner?.marker
        ? `${first.marker.split("–")[0]}–${lastCorner.marker.split("–").at(-1)!.replace("T", "")}`
        : first.marker;
    const unit = {
      ...first,
      to,
      net,
      marker,
      phases: { ...first.phases, run: gapAt(to) - gapAt(first.flatD) },
    };
    const { eA, eB } = evidence[index];
    const outcome: Verdict = linked
      ? {
          category: "Mid-corner",
          summary:
            factLine(
              voice.subject,
              group.map(
                (u) =>
                  shows(u.net) &&
                  `${lostOrGained(u.net)} ${fmtS(u.net)} at ${u.marker || u.name}`,
              ),
            ) || `${voice.subject} gained and lost the same time`,
        }
      : verdict(
          a,
          b,
          unit,
          eA,
          eB,
          gapAt,
          set,
          options.wingZones ?? [],
          voice,
          finish,
        );
    const stable = (gap: GapAt, sign: number) =>
      [-BOUNDARY_TEST_M, BOUNDARY_TEST_M].every((start) =>
        [-BOUNDARY_TEST_M, BOUNDARY_TEST_M].every(
          (end) => sign * (gap(to + end) - gap(from + start)) >= TIP_FLOOR_S,
        ),
      );
    let action: TipAction = { kind: "note", strength: "observation" };
    if (
      advice &&
      !wash &&
      outcome.move &&
      measuredThrough(a, first) &&
      measuredThrough(b, first) &&
      stable(gapAt, Math.sign(net)) &&
      (outcome.costJ === undefined ||
        availableBudget(a, from, reservedJ + outcome.costJ))
    ) {
      reservedJ += outcome.costJ ?? 0;
      // The label quotes how much to recover from A's loss or preserve
      // from A's win. The machine target is always relative to B.
      const value = Math.min(net, 0);
      const check: LapTipCheck = {
        channel: "gapChange",
        fromM: from,
        toM: to,
        compare: "atMost",
        value,
        unit: "s",
        label: `Gain ≥ ${fmtS(net)} by ${finish}`,
      };
      if (net > 0) {
        action = {
          kind: "tip",
          strength: "experiment",
          advice: `Try ${outcome.move}`,
          check,
        };
      } else if (attempts.length >= KEEP_WINS - 1 && b.context.isPlayer) {
        // Re-use the exact gates and comparison lap. Re-detecting turns on
        // every pair can move a gate and give credit for a different corner.
        let wins = 1;
        for (const lap of attempts) {
          const { set: pair, gapAt: read } = lapPair(lap);
          if (!stable(read, -1) || !measuredThrough(lap, first)) continue;
          const e = unitEvidence(lap, unit);
          const other = measureCorner(unit, e, eB, read);
          if (
            other.net <= -TIP_FLOOR_S &&
            verdict(
              lap,
              b,
              other,
              e,
              eB,
              read,
              pair,
              options.wingZones ?? [],
              voice,
              finish,
            ).move === outcome.move
          )
            wins++;
        }
        if (wins >= KEEP_WINS)
          action = {
            kind: "keep",
            strength: "keep",
            advice: `Keep ${outcome.move}`,
            check,
          };
      }
    }
    const shown =
      (action.strength === "observation" && outcome.driving) || outcome;
    const summary = wash
      ? `${shown.summary} · evened out by ${finish}`
      : shown.summary;
    const breakdown = sentences(
      group.map((u) => {
        const parts = PHASE_ORDER.filter((phase) => shows(u.phases[phase])).map(
          (phase) => {
            const t = u.phases[phase];
            return `${fmtS(t)} ${lostOrGained(t)} ${phaseWords(u, phase)}`;
          },
        );
        const where =
          (u.kind === "corner" && u.marker) ||
          capitalize(u.name.replace(/^the /, ""));
        return (
          parts.length > 0 &&
          `${group.length > 1 ? `${where}: ` : ""}${parts.join(", ")}.`
        );
      }),
    );
    const title = linked
      ? `${first.name} to ${lastCorner!.name}`
      : tipTitle(unit, shown.category);
    tips.push({
      ...action,
      id: `unit-${index}`,
      category: shown.category,
      timeS: net,
      title,
      marker,
      summary,
      headline: `${title} · ${action.advice ?? summary}`,
      evidence: sentences([shown.detail, breakdown]),
      unitIndex: index,
      from,
      to,
      sector: first.sector,
    });
  }
  return {
    totalS: set.gaps[0].totalS,
    units,
    tips,
    remainderS,
    remainderCount,
    comparability: compareContext(a, b, voice),
    advice,
  };
}
