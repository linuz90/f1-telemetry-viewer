import { lowerBound } from "./lapTelemetryAnalysis";

/** Kept clear between the car's centre and the white lines, metres. */
const LINE_MARGIN_M = 1;
/** Metres between the points that are solved for, coarse to fine. */
const LINE_STEPS_M = [64, 32, 16, 8, 4];
const LINE_PASSES = 300;

/**
 * A likely driven line round a closed road, as metres left of its centre at
 * each gate: the path inside the road that bends least. For laps recorded
 * without a position, since the road's own centre turns three times as fast
 * as a car does and wobbles from gate to gate.
 */
export function likelyLine(
  gates: number,
  road: (gate: number) => {
    x: number;
    z: number;
    nx: number;
    nz: number;
    width: number;
  },
): (gate: number) => number {
  let offsets = new Float64Array(1);
  const at = (gate: number) => {
    const n = offsets.length;
    const place = (((gate / gates) % 1) + 1) * n;
    const i = Math.floor(place);
    const next = offsets[(i + 1) % n];
    return offsets[i % n] + (next - offsets[i % n]) * (place - i);
  };
  for (const step of LINE_STEPS_M) {
    const n = Math.round(gates / step);
    const sections = Array.from({ length: n }, (_, i) => road((i * gates) / n));
    const solved = sections.map((_, i) => at((i * gates) / n));
    const xs = sections.map((s, i) => s.x + s.nx * solved[i]);
    const zs = sections.map((s, i) => s.z + s.nz * solved[i]);
    // Each point in turn moves across the road to where the bend through it
    // and its neighbours is least, a little past it to settle sooner.
    for (let pass = 0; pass < LINE_PASSES; pass += 1)
      for (let i = 0; i < n; i += 1) {
        const a = (i + n - 2) % n,
          b = (i + n - 1) % n,
          c = (i + 1) % n,
          d = (i + 2) % n;
        const { x, z, nx, nz, width } = sections[i];
        const dx = (4 * (xs[b] + xs[c]) - xs[a] - xs[d]) / 6 - xs[i];
        const dz = (4 * (zs[b] + zs[c]) - zs[a] - zs[d]) / 6 - zs[i];
        const limit = Math.max(0, width / 2 - LINE_MARGIN_M);
        solved[i] = Math.max(
          -limit,
          Math.min(limit, solved[i] + 1.4 * (dx * nx + dz * nz)),
        );
        xs[i] = x + nx * solved[i];
        zs[i] = z + nz * solved[i];
      }
    offsets = Float64Array.from(solved);
  }
  return at;
}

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
