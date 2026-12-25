import type { CompoundLifeStats } from "../utils/stats/trackAggregates";

/** Race-pace gap per compound step when the player's own laps can't say.
 *  Fitting every driver's clean laps in 253 races (driver and lap fixed
 *  effects) put Soft 0.17 s ahead of Medium and Hard 0.17 s behind it. */
export const DEFAULT_COMPOUND_STEP_MS = 180;

export const DRY_COMPOUND_PRIORITY: Record<string, number> = {
  "Super Soft": -1, // F2
  Soft: 0,
  Medium: 1,
  Hard: 2,
  C5: 0,
  C4: 0.5,
  C3: 1,
  C2: 1.5,
  C1: 2,
};

export function isDryCompound(compound: string): boolean {
  return compound in DRY_COMPOUND_PRIORITY;
}

/** Pits n' Giggles exports `Inters` and `Wet`; the long-form aliases keep
 *  older or hand-built data working. Lower = lighter rain. */
const WET_COMPOUND_PRIORITY: Record<string, number> = {
  Inters: 0,
  Intermediate: 0,
  Wet: 1,
  Wets: 1,
};

export function isWetCompound(compound: string): boolean {
  return compound in WET_COMPOUND_PRIORITY;
}

export function isFullWetCompound(compound: string): boolean {
  return WET_COMPOUND_PRIORITY[compound] === 1;
}

/** Wet compounds with usable wear evidence, Inters before Full Wets. */
export function rankWetCompounds(
  compoundLifeStats: CompoundLifeStats[],
): CompoundLifeStats[] {
  return compoundLifeStats
    .filter(
      (c) =>
        isWetCompound(c.compound) &&
        c.stintCount > 0 &&
        c.avgWearRatePerLap > 0,
    )
    .sort(
      (a, b) =>
        WET_COMPOUND_PRIORITY[a.compound] - WET_COMPOUND_PRIORITY[b.compound] ||
        b.stintCount - a.stintCount,
    );
}

/** Sort dry compound stats by relative softness (Super Soft → Soft → Medium → Hard).
 *  Observed best-lap order isn't trustworthy here because fuel load and
 *  driver effort confound it — a player's best Hard lap can easily beat
 *  their best Medium lap simply because the Hard stint ran on lower fuel.
 *  The compound names are themselves relative-pace labels for the track,
 *  so the priority ordering matches F1 fresh-lap pace assumptions directly. */
export function rankDryCompoundsByPace(
  compoundLifeStats: CompoundLifeStats[],
): CompoundLifeStats[] {
  const dry = compoundLifeStats.filter(
    (c) =>
      isDryCompound(c.compound) && c.stintCount > 0 && c.avgWearRatePerLap > 0,
  );
  return dry.sort((a, b) => {
    const aPri = DRY_COMPOUND_PRIORITY[a.compound] ?? Number.POSITIVE_INFINITY;
    const bPri = DRY_COMPOUND_PRIORITY[b.compound] ?? Number.POSITIVE_INFINITY;
    if (aPri !== bPri) return aPri - bPri;
    // Tie-break by stint sample size — more evidence wins.
    return b.stintCount - a.stintCount;
  });
}
