import type { LapRecordingManifest } from "../utils/lapRecording/types";

/** One car's way round the lap, sampled along the road. */
export interface RubberPass {
  /** Official metres round the lap, in driving order. */
  station: ArrayLike<number>;
  /** Metres left of the road's middle. */
  offset: ArrayLike<number>;
  /** How hard the tyres worked, 0 to 1, and how much of it was braking. */
  load: ArrayLike<number>;
  braking: ArrayLike<number>;
}

/** Laps that show where the field really drives: enough of them that one
 * driver's mistake leaves no mark, few enough to load beside a replay. */
const PASSES = 6;

/** The quickest clean laps, each by another driver while there are any. */
export function rubberLaps(manifest: LapRecordingManifest) {
  const clean = manifest.drivers
    .flatMap((driver) =>
      driver.laps
        .filter(
          (lap) =>
            lap.complete &&
            lap.valid &&
            lap.lapTime &&
            !lap.pitInLap &&
            !lap.pitOutLap &&
            (lap.lapNumber > 1 || driver.laps.length === 1),
        )
        .map(({ lapNumber, lapTime }) => ({
          driverIndex: driver.index,
          lapNumber,
          lapTime: lapTime!,
        })),
    )
    .sort((a, b) => a.lapTime - b.lapTime);
  const seen = new Set<number>();
  const first = clean.filter(
    ({ driverIndex }) => !seen.has(driverIndex) && seen.add(driverIndex),
  );
  return [...first, ...clean.filter((lap) => !first.includes(lap))].slice(
    0,
    PASSES,
  );
}

/** Metres of lap to a row, and how many places across the road each has. */
const ROW_M = 2;
export const RUBBER_ACROSS = 128;
/** Half the distance between the middles of a car's left and right tyres. */
const HALF_TRACK_M = 0.78;
/** A tyre's own mark, and the film laid around it over a weekend. */
const TYRE_M = 0.2;
const FILM_M = 1.15;

/**
 * The rubber on the road, worked out from where cars really drove: for each
 * place, how much is laid (first byte) and how much of it by braking
 * (second). `middle` is the line's offset from the road's middle by metre.
 */
export function rubberMap(
  passes: readonly RubberPass[],
  widths: ArrayLike<number>,
) {
  const lapM = widths.length;
  const rows = Math.ceil(lapM / ROW_M);
  const laid = new Float32Array(rows * RUBBER_ACROSS),
    braked = new Float32Array(rows * RUBBER_ACROSS);
  const middle = new Float32Array(rows);
  for (const { station, offset, load, braking } of passes) {
    let k = 0;
    const n = station.length;
    if (n < 2) continue;
    for (let row = 0; row < rows; row++) {
      const m = row * ROW_M;
      while (k < n - 2 && station[k + 1] < m) k++;
      const span = station[k + 1] - station[k];
      const w =
        span > 0 ? Math.min(1, Math.max(0, (m - station[k]) / span)) : 0;
      const read = (values: ArrayLike<number>) =>
        values[k] + (values[k + 1] - values[k]) * w;
      const at = read(offset),
        // Even coasting down a straight leaves something.
        weight = 0.5 + 0.75 * read(load),
        stop = read(braking);
      middle[row] += at / passes.length;
      const width = widths[Math.min(lapM - 1, m)];
      for (let i = 0; i < RUBBER_ACROSS; i++) {
        const x = ((i + 0.5) / RUBBER_ACROSS - 0.5) * width - at;
        const tyre = (Math.abs(x) - HALF_TRACK_M) / TYRE_M,
          film = x / FILM_M;
        if (Math.abs(film) > 4) continue;
        const mark = Math.exp(-0.5 * tyre * tyre);
        const here = 0.62 * mark + 0.5 * Math.exp(-0.5 * film * film);
        laid[row * RUBBER_ACROSS + i] += (weight * here) / passes.length;
        braked[row * RUBBER_ACROSS + i] += (stop * here) / passes.length;
      }
    }
  }
  const data = new Uint8Array(rows * RUBBER_ACROSS * 2);
  // Rubber builds up quickly at first and then hardly any darker.
  for (let i = 0; i < laid.length; i++) {
    data[i * 2] = 255 * (1 - Math.exp(-2.1 * laid[i]));
    data[i * 2 + 1] = 255 * (1 - Math.exp(-2.2 * braked[i]));
  }
  return {
    data,
    rows,
    middle: (m: number) => middle[Math.floor(m / ROW_M) % rows],
  };
}

/** How hard a car works its tyres, from its pedals and how the road bends. */
export function tyreLoad(
  speedKmh: number,
  throttle: number,
  brake: number,
  /** 1 / metres of turning radius. */
  bend: number,
) {
  const v = speedKmh / 3.6;
  const turning = Math.min(1, (v * v * Math.abs(bend)) / 32);
  // Out of a slow corner the rear tyres are always near slipping.
  const traction = throttle * Math.max(0, Math.min(1, (190 - speedKmh) / 90));
  return Math.min(1, Math.hypot(turning, Math.max(brake, 0.8 * traction)));
}
