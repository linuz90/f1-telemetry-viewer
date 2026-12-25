import type {
  CornerUnit,
  LapSeries,
  LapSeriesSet,
} from "./lapTelemetryAnalysis";

/**
 * Where each lap spent its battery. Two laps usually deploy about the same
 * energy over a lap, so the difference worth seeing is where it went: which
 * stretches each driver held a deploy mode on, and how much the store lost
 * there.
 *
 * `deployStretches` feeds the trace lanes; `buildEnergyLedger` adds the
 * energy up per corner unit, the same stretches the tips use, so a row can
 * sit beside the time that stretch moved.
 */

// ---------------------------------------------------------------------------
// Tuning
// ---------------------------------------------------------------------------

/**
 * A deploy stretch shorter than this is dropped: a tap of the button a lane
 * could only draw as a sliver, moving under 0.02 MJ at 350 kW. Judgement.
 */
const DEPLOY_MIN_STRETCH_M = 10;
/**
 * A ledger row counts as a difference when the two laps deployed this far
 * apart: half the analysis's `ENERGY_DIFF_J`, since the ledger only lists and
 * never advises. One whole percent of the store is 0.04 MJ, the resolution
 * of a lap rebuilt from video.
 */
export const LEDGER_DIFF_MJ = 0.05;

type ErsLap = Pick<LapSeries, "channels" | "ersRecorded">;

/**
 * Whether a lap ran on a battery, and whether it ever deployed one. Being
 * recorded isn't enough: a car without ERS (F2) records both channels as a
 * flat zero.
 */
export const hasBattery = (lap: ErsLap) =>
  lap.ersRecorded.store && lap.channels.ersMj.some((mj) => mj > 0);
export const hasDeploy = (lap: ErsLap) =>
  lap.ersRecorded.mode && lap.channels.ersMode.some((mode) => mode >= 1);

/** `ers.deploy_mode` values that deploy: 1 Medium, 2 Hotlap, 3 Boost (Overtake before 2026). */
export type DeployMode = 1 | 2 | 3;

/** The manual burst, held by a button. */
export const BOOST_MODE = 3;
/**
 * Boost with Overtake Mode unlocked. The game's own modes stop at 3 and
 * recordings don't tell the two apart (`overtakeMode.ts` works it out), but
 * its dashboard and Pits n' Giggles' overlays give each its name and colour.
 */
export const OVERTAKE_BOOST_MODE = 4;

/** The mode to name and colour: the recorded one, or Boost with Overtake Mode. */
export function shownErsMode(recorded: number, overtake: boolean): number {
  const mode = Math.round(recorded);
  return overtake && mode === BOOST_MODE ? OVERTAKE_BOOST_MODE : mode;
}

/** Whether a shown mode is the manual burst, in either colour. */
export const isBoost = (shown: number | null) =>
  shown === BOOST_MODE || shown === OVERTAKE_BOOST_MODE;

/**
 * `ers.deploy_mode` is the game's UDP enum: 0 None, 1 Medium, 2 Hotlap,
 * 3 the manual burst. 2025 cars call that Overtake; the 2026 Season Pack
 * renamed it Boost and gave its new Overtake Mode (unlocked within 1 s of the
 * car ahead) the old name.
 */
export function ersModeLabel(shown: number, is2026: boolean): string | null {
  switch (shown) {
    case 0:
      return "None";
    case 1:
      return "Medium";
    case 2:
      return "Hotlap";
    case BOOST_MODE:
      return is2026 ? "Boost" : "Overtake";
    case OVERTAKE_BOOST_MODE:
      return "Overtake";
    default:
      return null;
  }
}

export interface DeployStretch {
  from: number;
  to: number;
  mode: DeployMode;
  /**
   * What the store lost across the stretch, MJ; negative when it gained, null
   * when the recording has no battery channel.
   */
  usedMj: number | null;
}

/** Every stretch a lap held one deploy mode, in lap order; none without the mode channel. */
export function deployStretches(
  grid: Float64Array,
  lap: ErsLap,
): DeployStretch[] {
  const { ersMode, ersMj } = lap.channels;
  const stretches: DeployStretch[] = [];
  if (!lap.ersRecorded.mode) return stretches;
  let start = -1;
  for (let i = 0; i <= grid.length; i += 1) {
    const mode = i < grid.length ? Math.round(ersMode[i]) : 0;
    if (start >= 0 && mode !== Math.round(ersMode[start])) {
      // The mode holds until the sample that changes it.
      const end = Math.min(i, grid.length - 1);
      if (grid[end] - grid[start] >= DEPLOY_MIN_STRETCH_M) {
        stretches.push({
          from: grid[start],
          to: grid[end],
          mode: Math.round(ersMode[start]) as DeployMode,
          usedMj: lap.ersRecorded.store ? ersMj[start] - ersMj[end] : null,
        });
      }
      start = -1;
    }
    if (start < 0 && mode >= 1 && mode <= 3) start = i;
  }
  return stretches;
}

/**
 * Where only one of two laps is deploying, for the lanes' difference row.
 * Empty unless both laps recorded their mode: an unrecorded mode is not None.
 */
export function deployDifferences(
  grid: Float64Array,
  a: ErsLap,
  b: ErsLap,
): { from: number; to: number; lap: 0 | 1 }[] {
  const out: { from: number; to: number; lap: 0 | 1 }[] = [];
  if (!a.ersRecorded.mode || !b.ersRecorded.mode) return out;
  const only = (i: number): 0 | 1 | null => {
    const onA = Math.round(a.channels.ersMode[i]) >= 1;
    const onB = Math.round(b.channels.ersMode[i]) >= 1;
    return onA === onB ? null : onA ? 0 : 1;
  };
  let start = -1;
  for (let i = 0; i <= grid.length; i += 1) {
    const lap = i < grid.length ? only(i) : null;
    if (start >= 0 && lap !== only(start)) {
      const end = Math.min(i, grid.length - 1);
      if (grid[end] - grid[start] >= DEPLOY_MIN_STRETCH_M) {
        out.push({ from: grid[start], to: grid[end], lap: only(start)! });
      }
      start = -1;
    }
    if (start < 0 && lap !== null) start = i;
  }
  return out;
}

export interface LedgerLap {
  /** Energy the store gave up along the stretch, MJ: every drop added up. */
  deployedMj: number;
  /** Energy it took back, MJ: braking, lifting and harvesting at full throttle. */
  recoveredMj: number;
  /** Metres held in each deploy mode, indexed by mode (0 unused). */
  modeM: [number, number, number, number];
}

export interface EnergyLedgerRow {
  unitIndex: number;
  /** "T3", "→T11": the stretch's marker on the map and the tip list. */
  marker: string;
  /** "Out of Turn 3", "Run to Turn 2". */
  title: string;
  from: number;
  to: number;
  /** Gap change across the stretch, seconds: positive when A lost time. */
  timeS: number;
  laps: [LedgerLap, LedgerLap];
  /** A's deployed energy minus B's, MJ. */
  extraMj: number;
  /** The laps deployed at least `LEDGER_DIFF_MJ` apart here. */
  differs: boolean;
}

export interface LedgerTotals extends LedgerLap {
  /** Stored energy crossing the line to start and to end the lap, MJ. */
  startMj: number;
  endMj: number;
}

export interface EnergyLedger {
  rows: EnergyLedgerRow[];
  totals: [LedgerTotals, LedgerTotals];
  /** Whether each lap recorded its deploy mode; without it `modeM` says nothing. */
  modeRecorded: [boolean, boolean];
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function rowTitle(unit: CornerUnit): string {
  // A corner unit runs on down the straight after it, where the energy goes.
  return unit.kind === "corner"
    ? `Out of ${unit.name}`
    : capitalize(unit.name.replace(/^the /, ""));
}

function measure(
  grid: Float64Array,
  lap: LapSeries,
  from: number,
  to: number,
): LedgerLap {
  const out: LedgerLap = {
    deployedMj: 0,
    recoveredMj: 0,
    modeM: [0, 0, 0, 0],
  };
  const { ersMj, ersMode } = lap.channels;
  for (let i = 0; i + 1 < grid.length; i += 1) {
    if (grid[i] < from || grid[i + 1] > to) continue;
    const change = ersMj[i + 1] - ersMj[i];
    if (change < 0) out.deployedMj -= change;
    else out.recoveredMj += change;
    const mode = lap.ersRecorded.mode ? Math.round(ersMode[i]) : 0;
    if (mode >= 1 && mode <= 3) out.modeM[mode] += grid[i + 1] - grid[i];
  }
  return out;
}

/**
 * Energy per corner unit for laps A and B. Units tile the lap, so the rows'
 * deployed and recovered energy add up to the totals. Null when either lap
 * recorded no battery.
 */
export function buildEnergyLedger(
  series: LapSeriesSet,
  units: readonly CornerUnit[],
): EnergyLedger | null {
  const [a, b] = series.laps;
  if (!a || !b) return null;
  if (!hasBattery(a) || !hasBattery(b)) return null;
  const { grid } = series;
  const last = grid.length - 1;
  const rows = units.map((unit): EnergyLedgerRow => {
    const laps: [LedgerLap, LedgerLap] = [
      measure(grid, a, unit.from, unit.to),
      measure(grid, b, unit.from, unit.to),
    ];
    const extraMj = laps[0].deployedMj - laps[1].deployedMj;
    return {
      unitIndex: unit.index,
      marker: unit.marker,
      title: rowTitle(unit),
      from: unit.from,
      to: unit.to,
      timeS: unit.net,
      laps,
      extraMj,
      differs: Math.abs(extraMj) >= LEDGER_DIFF_MJ,
    };
  });
  const total = (lap: LapSeries): LedgerTotals => ({
    ...measure(grid, lap, grid[0], grid[last]),
    startMj: lap.channels.ersMj[0],
    endMj: lap.channels.ersMj[last],
  });
  return {
    rows,
    totals: [total(a), total(b)],
    modeRecorded: [a.ersRecorded.mode, b.ersRecorded.mode],
  };
}
