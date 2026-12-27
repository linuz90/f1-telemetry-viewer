import { lowerBound } from "./lapTelemetryAnalysis";

/**
 * Values eased over time: a straight line fitted around each sample, nearby
 * ones counting most, by a bell curve of `seconds`. A fit keeps steady
 * movement steady up to both ends, where an average would lag. `t` never
 * falls and may be uneven.
 */
export function eased(
  values: ArrayLike<number>,
  t: ArrayLike<number>,
  seconds: number,
): Float64Array {
  const n = values.length;
  const out = new Float64Array(n);
  const reach = 3 * seconds;
  let from = 0;
  for (let i = 0; i < n; i += 1) {
    while (t[from] < t[i] - reach) from += 1;
    let w = 0,
      wt = 0,
      wtt = 0,
      wv = 0,
      wtv = 0;
    for (let j = from; j < n && t[j] <= t[i] + reach; j += 1) {
      const dt = (t[j] - t[i]) / seconds;
      const dv = values[j] - values[i];
      const weight = Math.exp((-dt * dt) / 2);
      w += weight;
      wt += weight * dt;
      wtt += weight * dt * dt;
      wv += weight * dv;
      wtv += weight * dt * dv;
    }
    const spread = w * wtt - wt * wt;
    out[i] = values[i] + (spread > 1e-6 ? (wtt * wv - wt * wtv) / spread : 0);
  }
  return out;
}

/**
 * Reads a series between its samples along a curve instead of straight
 * lines, so speeds don't step at each sample. It never leaves the range of
 * the two samples around it, however long a car stands between them.
 */
export function curveThrough(t: ArrayLike<number>, values: ArrayLike<number>) {
  const n = values.length;
  const slope = (i: number) => {
    const dt = t[i + 1] - t[i];
    return dt > 0 ? (values[i + 1] - values[i]) / dt : 0;
  };
  // The harmonic mean of the slopes either side (Fritsch and Butland).
  const slopes = new Float64Array(n);
  for (let i = 1; i < n - 1; i += 1) {
    const a = slope(i - 1),
      b = slope(i);
    slopes[i] = a * b > 0 ? (2 * a * b) / (a + b) : 0;
  }
  if (n > 1) {
    slopes[0] = slope(0);
    slopes[n - 1] = slope(n - 2);
  }
  return (at: number): number => {
    if (at <= t[0]) return values[0];
    if (at >= t[n - 1]) return values[n - 1];
    const j = lowerBound(t, at);
    const h = t[j] - t[j - 1];
    const w = (at - t[j - 1]) / h,
      v = 1 - w;
    return (
      v * v * ((1 + 2 * w) * values[j - 1] + w * h * slopes[j - 1]) +
      w * w * ((1 + 2 * v) * values[j] - v * h * slopes[j])
    );
  };
}

/** Samples a car's way into and out of a hole is read over, past a late one. */
const WAY_SAMPLES = 5;

/**
 * Reads a series inside the hole before sample `j`, carrying on the way it was
 * going on either side. Where another hole is that close, it goes straight.
 */
export function curveAcross(
  t: ArrayLike<number>,
  values: ArrayLike<number>,
  j: number,
  at: number,
): number {
  const i = j - 1;
  const h = t[j] - t[i];
  const slope = (a: number, b: number) =>
    a >= 0 && b < t.length && t[b] - t[a] < h
      ? (values[b] - values[a]) / (t[b] - t[a])
      : (values[j] - values[i]) / h;
  const into = slope(i - WAY_SAMPLES, i);
  const out = slope(j, j + WAY_SAMPLES);
  const w = (at - t[i]) / h,
    v = 1 - w;
  return (
    v * v * ((1 + 2 * w) * values[i] + w * h * into) +
    w * w * ((1 + 2 * v) * values[j] - v * h * out)
  );
}
