import type {
  DriverData,
  PerLapInfo,
  TelemetrySession,
  TyreWearEntry,
} from "../types/telemetry";
import { COMPOUND_COLORS } from "../constants/colors";
import { buildDriverLapSeries } from "./lapChartModel";
import {
  DAMAGE_SERIES_FIELDS,
  damageSnapshots,
  detectDamageFaults,
  type DamageFault,
} from "./damageAnalysis";
import { isRestrictedTelemetry } from "../utils/stats/drivers";
import {
  getCompletedStints,
  getDriverStints,
  getNeutralisedLaps,
  getStintWearCurve,
  stintGreenLife,
} from "../utils/stats/tyres";

/**
 * Every driver's race as plain data, the same way for anyone in the field:
 * stints with the wear each set reached, pit laps, damage and repairs. The
 * Results strategy strips, the driver drawer and the field-strategy story all
 * read this, so a stint never shows one wear figure in a strip and another in
 * the drawer.
 */

// --- Tuning -----------------------------------------------------------------

/** A body part (wings, floor, diffuser, sidepod) losing this many points in
 *  one lap is a hit worth a marker; smaller steps are scrapes. */
export const DAMAGE_HIT_MIN = 5;
/** Engine and gearbox wear creeps up a point or two a race, so only a jump
 *  this big in one lap is damage rather than wear. */
export const POWER_UNIT_HIT_MIN = 10;
/** A part dropping this much in one lap was replaced (a new wing at a stop). */
export const REPAIR_MIN_DROP = 5;

// --- Model ------------------------------------------------------------------

export interface WheelWear {
  fl: number;
  fr: number;
  rl: number;
  rr: number;
}

export interface FieldStint {
  /** Visual compound, or null when the save doesn't say (Restricted rivals). */
  compound: string | null;
  from: number;
  to: number;
  laps: number;
  /** Worst-wheel wear when the stint ended, at the stop or the flag. */
  endWear: number | null;
  /** Each wheel's wear at that point. */
  endWheels: WheelWear | null;
  /** Green-flag worst-wheel wear per lap; null under 3 green laps. */
  wearPerLap: number | null;
  /** Green-flag laps behind `wearPerLap`, its weight when stints combine. */
  greenLaps: number;
  /** Mean of the stint's Race Pace laps; null under 2 of them. */
  paceMs: number | null;
  /** Ended in the pits rather than at the flag or a retirement. */
  pitted: boolean;
}

export interface DamageHit {
  lap: number;
  part: string;
  from: number;
  to: number;
}

export interface DamageRepair {
  lap: number;
  part: string;
}

export interface DriverRace {
  index: number;
  /** Restricted telemetry: compounds, wear and damage are not trustworthy. */
  restricted: boolean;
  stints: FieldStint[];
  /** In-laps, one per stop. */
  pitLaps: number[];
  /** Laps the driver completed or was running when the save ended. */
  lastLap: number;
  /** Retired, disqualified or not classified. */
  retired: boolean;
  hits: DamageHit[];
  repairs: DamageRepair[];
  faults: DamageFault[];
}

/** Hit threshold per damage field; body parts use DAMAGE_HIT_MIN. */
const HIT_MIN_BY_FIELD: Record<string, number> = {
  engine: POWER_UNIT_HIT_MIN,
  gearbox: POWER_UNIT_HIT_MIN,
};

/** A compound the app can name and colour; "Unknown" and blanks are not. */
function knownCompound(compound: string | undefined): string | null {
  return compound && compound in COMPOUND_COLORS ? compound : null;
}

function wheels(entry: TyreWearEntry): WheelWear {
  return {
    fl: entry["front-left-wear"],
    fr: entry["front-right-wear"],
    rl: entry["rear-left-wear"],
    rr: entry["rear-right-wear"],
  };
}

const RETIRED_STATUS =
  /RETIRED|DID_NOT_FINISH|DNF|DISQUALIFIED|DSQ|NOT_CLASSIFIED/i;

export function buildDriverRace(
  session: TelemetrySession,
  driver: DriverData,
): DriverRace {
  const restricted = isRestrictedTelemetry(driver);
  // Older saves keep some drivers' stints only in the exporter's v2 results.
  const v2Stints =
    getDriverStints(driver).length === 0
      ? session["tyre-stint-history-v2"]?.find(
          (e) => e.index === driver.index,
        )?.["tyre-stint-history"]
      : undefined;
  if (v2Stints?.length) driver = { ...driver, "tyre-set-history": v2Stints };
  const laps = driver["session-history"]?.["lap-history-data"] ?? [];
  const series = buildDriverLapSeries(driver, session);
  const allStints = getDriverStints(driver);
  // The strip drops a final one-lap set (a retirement on the out-lap), but
  // the stop that fitted it still happened.
  const stints = getCompletedStints(allStints);
  const neutralised = getNeutralisedLaps(driver["per-lap-info"]);
  const status = driver["final-classification"]?.["result-status"] ?? "";
  const lastLap = Math.max(
    driver["final-classification"]?.["num-laps"] ?? 0,
    laps.filter((lap) => lap["lap-time-in-ms"] > 0).length,
    allStints.at(-1)?.["end-lap"] ?? 0,
  );

  const fieldStints: FieldStint[] = stints.map((stint, i) => {
    const to = Math.min(
      stint["end-lap"],
      Math.max(lastLap, stint["start-lap"]),
    );
    const curve = getStintWearCurve(stint);
    const endPoint = curve.at(-1);
    const endEntry = endPoint
      ? (stint["tyre-wear-history"] ?? []).find(
          (e) => e["lap-number"] === endPoint.lapNumber,
        )
      : undefined;
    const life = stintGreenLife(stint, neutralised);
    return {
      compound: restricted
        ? null
        : knownCompound(stint["tyre-set-data"]?.["visual-tyre-compound"]),
      from: stint["start-lap"],
      to,
      laps: to - stint["start-lap"] + 1,
      endWear: restricted || !endPoint ? null : endPoint.worstWear,
      endWheels: restricted || !endEntry ? null : wheels(endEntry),
      wearPerLap:
        restricted || life.greenLaps < 3 || life.wearPerLap <= 0
          ? null
          : life.wearPerLap,
      paceMs: series.stints[i]?.averageMs ?? null,
      greenLaps: life.greenLaps,
      pitted: i < allStints.length - 1,
    };
  });

  const snapshots = restricted
    ? []
    : damageSnapshots(driver["per-lap-info"] ?? []);
  const { hits, repairs } = findDamage(snapshots);

  return {
    index: driver.index,
    restricted,
    stints: fieldStints,
    pitLaps: allStints
      .slice(0, -1)
      .map((s) => s["end-lap"])
      .filter((lap) => lap > 0 && lap <= lastLap),
    lastLap,
    retired: RETIRED_STATUS.test(status),
    hits,
    repairs,
    faults: detectDamageFaults(snapshots),
  };
}

function findDamage(snapshots: readonly PerLapInfo[]): {
  hits: DamageHit[];
  repairs: DamageRepair[];
} {
  const hits: DamageHit[] = [];
  const repairs: DamageRepair[] = [];
  for (const field of DAMAGE_SERIES_FIELDS) {
    const min = HIT_MIN_BY_FIELD[field.key] ?? DAMAGE_HIT_MIN;
    let previous = 0;
    for (const lap of snapshots) {
      const value = field.getValue(lap);
      const lapNumber = Math.max(1, lap["lap-number"]);
      if (value - previous >= min) {
        hits.push({
          lap: lapNumber,
          part: field.label,
          from: previous,
          to: value,
        });
      } else if (previous - value >= REPAIR_MIN_DROP) {
        repairs.push({ lap: lapNumber, part: field.label });
      }
      previous = value;
    }
  }
  hits.sort((a, b) => a.lap - b.lap);
  repairs.sort((a, b) => a.lap - b.lap);
  return { hits, repairs };
}

/** One line per damaged part, each hit with the damage it left:
 *  "Front wing 6% on lap 5, 100% on lap 17, replaced at the lap 17 stop". */
export function describeDamage(race: DriverRace): string[] {
  const lines: string[] = [];
  const byPart = new Map<string, DamageHit[]>();
  for (const hit of race.hits) {
    byPart.set(hit.part, [...(byPart.get(hit.part) ?? []), hit]);
  }
  for (const [part, partHits] of byPart) {
    const hits = partHits
      .map((h) => `${Math.round(h.to)}% on lap ${h.lap}`)
      .join(", ");
    const repair = race.repairs.find(
      (r) => r.part === part && r.lap >= partHits.at(-1)!.lap,
    );
    // The new part shows on the out-lap's snapshot; name the stop instead.
    const stop = repair
      ? race.pitLaps.find((p) => p === repair.lap - 1 || p === repair.lap)
      : undefined;
    const replaced = repair
      ? stop != null
        ? `, replaced at the lap ${stop} stop`
        : `, repaired by lap ${repair.lap}`
      : "";
    lines.push(`${part} ${hits}${replaced}`);
  }
  for (const fault of race.faults) {
    lines.push(`${fault.label} on lap ${fault.lap}`);
  }
  return lines;
}

/** Each compound's mean stint pace and wear rate, for "against yours" deltas. */
export function compoundAverages(
  race: DriverRace,
): Map<string, { paceMs: number | null; wearPerLap: number | null }> {
  const byCompound = new Map<string, FieldStint[]>();
  for (const stint of race.stints) {
    if (!stint.compound) continue;
    byCompound.set(stint.compound, [
      ...(byCompound.get(stint.compound) ?? []),
      stint,
    ]);
  }
  const result = new Map<
    string,
    { paceMs: number | null; wearPerLap: number | null }
  >();
  for (const [compound, stints] of byCompound) {
    const paces = stints
      .map((s) => s.paceMs)
      .filter((ms): ms is number => ms != null);
    result.set(compound, {
      // Each stint pace already needed its own sample; any one is enough here.
      paceMs: paces.length
        ? paces.reduce((a, b) => a + b, 0) / paces.length
        : null,
      wearPerLap: wearPerLapOn(race, compound),
    });
  }
  return result;
}

/** Green-flag wear per lap over the driver's stints on `compound` (every
 *  stint when null), weighted by green laps like `avgWearRate()`. */
export function wearPerLapOn(
  race: DriverRace,
  compound: string | null,
): number | null {
  let wear = 0;
  let laps = 0;
  for (const stint of race.stints) {
    if (stint.wearPerLap == null) continue;
    if (compound && stint.compound !== compound) continue;
    wear += stint.wearPerLap * stint.greenLaps;
    laps += stint.greenLaps;
  }
  return laps > 0 ? wear / laps : null;
}

// --- Field story --------------------------------------------------------------

/** Finishers needed before a field norm means anything. */
export const FIELD_NORM_MIN_FINISHERS = 4;

const STOP_WORDS = ["no-stop", "one-stop", "two-stop", "three-stop"];
const STOP_COUNT_WORDS = ["no times", "once", "twice", "three times"];

function stopWord(stops: number): string {
  return STOP_WORDS[stops] ?? `${stops}-stop`;
}

function stopCountWord(stops: number): string {
  return STOP_COUNT_WORDS[stops] ?? `${stops} times`;
}

/** "Medium to lap 13, then Hard" for a story's evidence line; empty when
 *  the save names no compounds (Restricted telemetry). */
export function describeStrategy(race: DriverRace): string {
  const named = race.stints.filter((s) => s.compound);
  if (named.length === 0) return "";
  return named
    .map((s, i) =>
      i < named.length - 1 ? `${s.compound} to lap ${s.to}` : s.compound!,
    )
    .join(", then ");
}

export interface FieldStrategyStory {
  claim: string;
  evidence: string;
}

/**
 * The winner beat the field on a different stop count than most finishers.
 * Explicit rule: classified finishers with stints (Restricted ones too:
 * their stops are readable), a strict majority on one stop count, and a
 * winner off it. Anything else is no story.
 */
export function buildFieldStrategyStory(
  session: TelemetrySession,
  focused: DriverData | undefined,
): FieldStrategyStory | null {
  const finishers = (session["classification-data"] ?? []).filter((d) => {
    const fc = d["final-classification"];
    return fc && fc.position > 0 && !RETIRED_STATUS.test(fc["result-status"]);
  });
  const races = finishers.map((d) => {
    const race = buildDriverRace(session, d);
    // Without stints, the classification's own stop count stands in.
    const stops =
      race.stints.length > 0
        ? race.pitLaps.length
        : (d["final-classification"]?.["num-pit-stops"] ?? null);
    return { driver: d, race, stops };
  });
  if (races.length < FIELD_NORM_MIN_FINISHERS) return null;

  const counts = new Map<number, number>();
  for (const { stops } of races) {
    if (stops != null) counts.set(stops, (counts.get(stops) ?? 0) + 1);
  }
  const [norm] = [...counts].sort((a, b) => b[1] - a[1]);
  if (!norm || norm[1] * 2 <= races.length) return null;
  const [normStops, normCount] = norm;

  const winner = races.find(
    ({ driver }) => driver["final-classification"]?.position === 1,
  );
  if (!winner || winner.stops == null) return null;
  const winnerStops = winner.stops;
  if (winnerStops === normStops) return null;

  const isYou = focused?.index === winner.driver.index;
  const name = isYou ? "You" : winner.driver["driver-name"];
  const grid = winner.driver["final-classification"]?.["grid-position"] ?? 0;
  const from = grid > 1 ? ` from P${grid}` : "";
  const ownRace =
    focused && !isYou
      ? races.find(({ driver }) => driver.index === focused.index)?.race
      : undefined;
  const winnerPlan = describeStrategy(winner.race);
  const ownPlan = ownRace ? describeStrategy(ownRace) : "";
  return {
    claim: `${name} won${from} on a ${stopWord(winnerStops)}, while ${normCount} of ${races.length} finishers stopped ${stopCountWord(normStops)}.`,
    evidence: [
      winnerPlan ? `${name}: ${winnerPlan}.` : null,
      ownPlan ? `You: ${ownPlan}.` : null,
    ]
      .filter(Boolean)
      .join(" "),
  };
}
