import type {
  LapRecordingManifest,
  LapTrace,
} from "../utils/lapRecording/types";

/** One car's way through the pits, from the lap before its stop to the lap
 * after, as far as those are at hand. */
export interface PitDrive {
  /** Metres it has covered on the circuit's own scale, counting on over the
   * laps, so the finish line is every multiple of the length. */
  m: Float64Array;
  /** Where it was, in the map's frame. */
  x: Float64Array;
  z: Float64Array;
  /** Seconds, starting again with each lap. */
  t: Float64Array;
}

/** Stops read whole, with the laps either side. The game steers every car
 * down a pit lane on one line, so a second is only there for the entry and the
 * exit, which people drive themselves. */
const WHOLE_STOPS = 2;

/**
 * The laps that show a race's pit lane: a stop for each team, since each has a
 * box of its own. Races don't flag the laps into and out of a stop, but the lap
 * with the stop in it is the first one listed on other tyres.
 */
export function pitStopLaps({ drivers }: LapRecordingManifest) {
  const teams = new Map<
    string,
    { driverIndex: number; lapNumbers: number[] }
  >();
  for (const { index, team, laps } of drivers) {
    const key = team ?? `car ${index}`;
    if (teams.has(key)) continue;
    const stop = laps.find((lap, i) => {
      const before = laps[i - 1];
      return (
        before?.lapNumber === lap.lapNumber - 1 &&
        // An unfinished lap can be listed with tyres nobody stopped for.
        lap.lapTime !== null &&
        (lap.tyreCompound !== before.tyreCompound ||
          (lap.tyreLaps ?? 0) < (before.tyreLaps ?? 0))
      );
    });
    if (!stop) continue;
    const n = stop.lapNumber;
    const near = teams.size < WHOLE_STOPS ? [n - 1, n, n + 1] : [n];
    teams.set(key, {
      driverIndex: index,
      lapNumbers: near.filter((at) => laps.some((l) => l.lapNumber === at)),
    });
  }
  return [...teams.values()];
}

/** Joins the laps around a stop into one drive. */
export function pitDrive(
  laps: readonly { lapNumber: number; trace: LapTrace }[],
  /** The circuit's length as drawn, and as the game counts it. */
  length: number,
  trackLengthM: number,
  toMap: (x: number, z: number) => readonly [number, number],
): PitDrive | null {
  const rows: [m: number, x: number, z: number, t: number][] = [];
  for (const { lapNumber, trace } of laps) {
    const d = trace.lap_distance,
      x = trace["motion.position.x"],
      z = trace["motion.position.z"],
      ms = trace.lap_time_ms;
    if (!d || !x || !z || !ms) continue;
    for (let i = 0; i < d.length; i++) {
      if (!Number.isFinite(d[i] + x[i] + z[i] + ms[i])) continue;
      rows.push([
        (lapNumber + d[i] / trackLengthM) * length,
        ...toMap(x[i], z[i]),
        ms[i] / 1000,
      ]);
    }
  }
  if (rows.length < 2) return null;
  const column = (k: number) => Float64Array.from(rows, (row) => row[k]);
  return { m: column(0), x: column(1), z: column(2), t: column(3) };
}
