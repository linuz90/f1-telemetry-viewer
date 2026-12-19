import type {
  DriverData,
  PerLapInfo,
  TelemetrySession,
  TyreWearEntry,
} from "../types/telemetry";
import { COMPOUND_COLORS } from "../constants/colors";
import { buildDriverLapSeries } from "./lapChartModel";
import { detectDamageFaults, type DamageFault } from "./damageAnalysis";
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

const BODY_PARTS: {
  label: string;
  value: (damage: PerLapInfo["car-damage-data"]) => number;
  min: number;
}[] = [
  {
    label: "Front wing",
    // Left and right are the same wing's two sides; the worse one is the wing.
    value: (d) =>
      Math.max(
        d["front-left-wing-damage"] ?? 0,
        d["front-right-wing-damage"] ?? 0,
      ),
    min: DAMAGE_HIT_MIN,
  },
  {
    label: "Rear wing",
    value: (d) => d["rear-wing-damage"] ?? 0,
    min: DAMAGE_HIT_MIN,
  },
  { label: "Floor", value: (d) => d["floor-damage"] ?? 0, min: DAMAGE_HIT_MIN },
  {
    label: "Diffuser",
    value: (d) => d["diffuser-damage"] ?? 0,
    min: DAMAGE_HIT_MIN,
  },
  {
    label: "Sidepod",
    value: (d) => d["sidepod-damage"] ?? 0,
    min: DAMAGE_HIT_MIN,
  },
  {
    label: "Engine",
    value: (d) => d["engine-damage"] ?? 0,
    min: POWER_UNIT_HIT_MIN,
  },
  {
    label: "Gearbox",
    value: (d) => d["gear-box-damage"] ?? 0,
    min: POWER_UNIT_HIT_MIN,
  },
];

export function isRestrictedTelemetry(driver: DriverData): boolean {
  return driver["telemetry-settings"] === "Restricted";
}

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
  const laps = driver["session-history"]?.["lap-history-data"] ?? [];
  const series = buildDriverLapSeries(driver, session);
  const stints = getCompletedStints(getDriverStints(driver));
  const neutralised = getNeutralisedLaps(driver["per-lap-info"]);
  const status = driver["final-classification"]?.["result-status"] ?? "";
  const lastLap = Math.max(
    driver["final-classification"]?.["num-laps"] ?? 0,
    laps.filter((lap) => lap["lap-time-in-ms"] > 0).length,
    stints.at(-1)?.["end-lap"] ?? 0,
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
      pitted: i < stints.length - 1,
    };
  });

  const { hits, repairs } = restricted
    ? { hits: [], repairs: [] }
    : findDamage(driver["per-lap-info"] ?? []);

  return {
    index: driver.index,
    restricted,
    stints: fieldStints,
    pitLaps: fieldStints.filter((s) => s.pitted).map((s) => s.to),
    lastLap,
    retired: RETIRED_STATUS.test(status),
    hits,
    repairs,
    faults: restricted ? [] : detectDamageFaults(driver["per-lap-info"] ?? []),
  };
}

function findDamage(perLap: readonly PerLapInfo[]): {
  hits: DamageHit[];
  repairs: DamageRepair[];
} {
  const hits: DamageHit[] = [];
  const repairs: DamageRepair[] = [];
  const ordered = [...perLap]
    .filter((lap) => lap["car-damage-data"])
    .sort((a, b) => a["lap-number"] - b["lap-number"]);
  for (const part of BODY_PARTS) {
    let previous = 0;
    for (const lap of ordered) {
      const value = part.value(lap["car-damage-data"]);
      const lapNumber = Math.max(1, lap["lap-number"]);
      if (value - previous >= part.min) {
        hits.push({
          lap: lapNumber,
          part: part.label,
          from: previous,
          to: value,
        });
      } else if (previous - value >= REPAIR_MIN_DROP) {
        repairs.push({ lap: lapNumber, part: part.label });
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
    const wears = stints
      .map((s) => s.wearPerLap)
      .filter((w): w is number => w != null);
    result.set(compound, {
      // Each stint pace already needed its own sample; any one is enough here.
      paceMs: paces.length
        ? paces.reduce((a, b) => a + b, 0) / paces.length
        : null,
      wearPerLap: wears.length
        ? wears.reduce((a, b) => a + b, 0) / wears.length
        : null,
    });
  }
  return result;
}

/** Green-flag wear per lap over the driver's stints on `compound` (every
 *  stint when null), weighted by stint length. */
export function wearPerLapOn(
  race: DriverRace,
  compound: string | null,
): number | null {
  let wear = 0;
  let laps = 0;
  for (const stint of race.stints) {
    if (stint.wearPerLap == null) continue;
    if (compound && stint.compound !== compound) continue;
    wear += stint.wearPerLap * stint.laps;
    laps += stint.laps;
  }
  return laps > 0 ? wear / laps : null;
}

// --- Field story --------------------------------------------------------------

/** Share of finishers on one stop count before it is "the field's" strategy. */
export const FIELD_NORM_MIN_SHARE = 0.5;
/** Finishers needed before a field norm means anything. */
export const FIELD_NORM_MIN_FINISHERS = 4;

const STOP_WORDS = ["no-stop", "one-stop", "two-stop", "three-stop"];
const STOP_COUNT_WORDS = ["no times", "once", "twice", "three times"];

export function stopWord(stops: number): string {
  return STOP_WORDS[stops] ?? `${stops}-stop`;
}

function stopCountWord(stops: number): string {
  return STOP_COUNT_WORDS[stops] ?? `${stops} times`;
}

/** "Medium to lap 13, then Hard" for a story's evidence line. */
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
  winnerIndex: number;
  winnerName: string;
  winnerGrid: number;
  winnerStops: number;
  normStops: number;
  normCount: number;
  finishers: number;
  claim: string;
  evidence: string;
}

/**
 * The winner beat the field on a different stop count than most finishers.
 * Explicit rule: finished drivers with readable stints, a majority stop
 * count, and a winner off it. Anything else is no story.
 */
export function buildFieldStrategyStory(
  session: TelemetrySession,
  focused: DriverData | undefined,
): FieldStrategyStory | null {
  const finishers = (session["classification-data"] ?? []).filter((d) => {
    const fc = d["final-classification"];
    return fc && fc.position > 0 && !RETIRED_STATUS.test(fc["result-status"]);
  });
  const races = finishers
    .map((d) => ({ driver: d, race: buildDriverRace(session, d) }))
    .filter(({ race }) => !race.restricted && race.stints.length > 0);
  if (races.length < FIELD_NORM_MIN_FINISHERS) return null;

  const counts = new Map<number, number>();
  for (const { race } of races) {
    const stops = race.pitLaps.length;
    counts.set(stops, (counts.get(stops) ?? 0) + 1);
  }
  const [normStops, normCount] = [...counts].sort((a, b) => b[1] - a[1])[0];
  if (normCount / races.length < FIELD_NORM_MIN_SHARE) return null;

  const winner = races.find(
    ({ driver }) => driver["final-classification"]?.position === 1,
  );
  if (!winner) return null;
  const winnerStops = winner.race.pitLaps.length;
  if (winnerStops === normStops) return null;

  const isYou = focused?.index === winner.driver.index;
  const name = winner.driver["driver-name"];
  const grid = winner.driver["final-classification"]?.["grid-position"] ?? 0;
  const from = grid > 1 ? ` from P${grid}` : "";
  const claim = isYou
    ? `You won${from} on a ${stopWord(winnerStops)}, while ${normCount} of ${races.length} finishers stopped ${stopCountWord(normStops)}.`
    : `${name} won${from} on a ${stopWord(winnerStops)}, while ${normCount} of ${races.length} finishers stopped ${stopCountWord(normStops)}.`;
  const ownRace =
    focused && !isYou
      ? races.find(({ driver }) => driver.index === focused.index)?.race
      : undefined;
  const evidence = [
    `${isYou ? "You" : name}: ${describeStrategy(winner.race)}.`,
    ownRace ? `You: ${describeStrategy(ownRace)}.` : null,
  ]
    .filter(Boolean)
    .join(" ");

  return {
    winnerIndex: winner.driver.index,
    winnerName: name,
    winnerGrid: grid,
    winnerStops,
    normStops,
    normCount,
    finishers: races.length,
    claim,
    evidence,
  };
}
