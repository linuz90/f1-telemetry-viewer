/** Race-pace laps a fade needs before it is a trend. */
export const PACE_FADE_MIN_LAPS = 4;

/**
 * Fade: the lap-time trend over race-pace laps in seconds a lap (positive =
 * slowing), a least-squares slope so one slow lap at either end does not set
 * it. Null under `PACE_FADE_MIN_LAPS`. The one degradation number beside a
 * pace, for a stint on its own or against another.
 */
export function paceFadeSPerLap(
  laps: readonly { lap: number; ms: number }[],
): number | null {
  const n = laps.length;
  if (n < PACE_FADE_MIN_LAPS) return null;
  const meanLap = laps.reduce((sum, p) => sum + p.lap, 0) / n;
  const meanS = laps.reduce((sum, p) => sum + p.ms, 0) / n / 1000;
  const num = laps.reduce(
    (sum, p) => sum + (p.lap - meanLap) * (p.ms / 1000 - meanS),
    0,
  );
  const den = laps.reduce((sum, p) => sum + (p.lap - meanLap) ** 2, 0);
  return den > 0 ? num / den : 0;
}
