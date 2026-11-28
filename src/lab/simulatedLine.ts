import {
  roadAt,
  type LapLine,
  type TrackMapGeometry,
} from "../analysis/trackMap";

/**
 * Lab only: a made-up but plausible racing line for a lap recorded without
 * car position, so the line lane and the map close-ups can be tried before a
 * real recording has one. It is never shown as data: `LapLine.simulated`
 * labels it wherever it is drawn. Delete with the `simulateLine` flag.
 *
 * The line runs to the outside before and after a bend and to the inside at
 * its tightest point, with each lap given its own depth and timing from
 * `seed` so two laps differ the way two drivers do.
 */
export function simulateLapLine(
  geometry: TrackMapGeometry,
  grid: Float64Array,
  trackLengthM: number,
  seed: string,
): LapLine {
  const n = grid.length;
  const random = seeded(seed);
  const gain = 55 + random() * 25;
  const lookIn = 70 + random() * 35;
  const lookOut = 75 + random() * 40;
  const reach = 0.28 + random() * 0.14;
  const phase = random() * Math.PI * 2;
  // Each lap turns in a little earlier or later and wanders at its own
  // rhythm, so two simulated laps differ enough to compare.
  const turnInM = (random() - 0.5) * 36;
  const wanderM = 90 + random() * 80;
  const step = grid[1] - grid[0] || 2;

  const roads = Array.from(grid, (d) => roadAt(geometry, d / trackLengthM));
  const centreX = roads.map((road) => (road.leftX + road.rightX) / 2);
  const centreY = roads.map((road) => (road.leftY + road.rightY) / 2);
  const wrap = (i: number) => ((i % n) + n) % n;
  // Curvature toward the right-hand line, per metre, over about 30 m either side.
  const span = Math.max(1, Math.round(30 / step));
  const bend = roads.map((road, i) => {
    const a = wrap(i - span);
    const c = wrap(i + span);
    const chord =
      Math.hypot(centreX[c] - centreX[a], centreY[c] - centreY[a]) / 2 || 1;
    const width = road.widthM || 1;
    return (
      ((centreX[a] + centreX[c] - 2 * centreX[i]) * (road.rightX - road.leftX) +
        (centreY[a] + centreY[c] - 2 * centreY[i]) *
          (road.rightY - road.leftY)) /
      width /
      (chord * chord)
    );
  });
  const bendAt = (i: number, offsetM: number) =>
    bend[wrap(i + Math.round(offsetM / step))];

  const target = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const across =
      0.5 +
      reach *
        (Math.tanh(gain * bendAt(i, turnInM)) * 1.25 -
          0.75 * Math.tanh(gain * bendAt(i, turnInM + lookIn)) -
          0.75 * Math.tanh(gain * bendAt(i, turnInM - lookOut))) +
      0.07 * Math.sin((grid[i] / wanderM) * Math.PI * 2 + phase);
    target[i] = Math.min(0.93, Math.max(0.07, across));
  }
  // A car cannot step sideways: average over about 45 m.
  const half = Math.round(22 / step);
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i += 1) prefix[i + 1] = prefix[i] + target[i];

  const line: LapLine = {
    recorded: true,
    simulated: true,
    x: new Float32Array(n),
    y: new Float32Array(n),
    across: new Float32Array(n),
    widthM: new Float32Array(n),
  };
  for (let i = 0; i < n; i += 1) {
    const lo = Math.max(0, i - half);
    const hi = Math.min(n, i + half + 1);
    const across = (prefix[hi] - prefix[lo]) / (hi - lo);
    const road = roads[i];
    line.across[i] = across;
    line.widthM[i] = road.widthM;
    line.x[i] = road.leftX + (road.rightX - road.leftX) * across;
    line.y[i] = road.leftY + (road.rightY - road.leftY) * across;
  }
  return line;
}

/** Small deterministic generator (mulberry32) seeded from a string. */
function seeded(seed: string): () => number {
  let state = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    state = Math.imul(state ^ seed.charCodeAt(i), 16777619);
  }
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
