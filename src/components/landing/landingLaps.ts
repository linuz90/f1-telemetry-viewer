import type { LapContext } from "../../analysis/lapTelemetryAnalysis";
import type { LapChannel, LapTrace } from "../../utils/lapRecording/types";

/**
 * The hero's two laps, yours and the ghost's, cut out of the demo's recording
 * by `pnpm generate-landing` so the page needn't download all of it.
 */
export interface LandingLaps {
  trackLengthM: number;
  sectorStartsM?: [number, number];
  laps: { context: LapContext; trace: PackedTrace }[];
}

/** Steps per unit, no finer than the replay can show. */
const STEPS = {
  lap_distance: 100,
  lap_time_ms: 1,
  speed: 1,
  throttle: 1,
  brake: 1,
  steering: 1000,
  gear: 1,
  engine_rpm: 0.1,
  "ers.deploy_mode": 1,
  "ers.store_energy_j": 0.001,
  "motion.position.x": 100,
  "motion.position.z": 100,
  "motion.yaw": 1000,
} satisfies Partial<Record<LapChannel, number>>;
type PackedChannel = keyof typeof STEPS;
const CHANNELS = Object.keys(STEPS) as PackedChannel[];

/** Each sample as its change from the last one, which gzips to a quarter. */
type PackedTrace = Record<PackedChannel, number[]>;

export function packTrace(trace: LapTrace): PackedTrace {
  return Object.fromEntries(
    CHANNELS.map((name) => {
      let last = 0;
      const changes = Array.from(trace[name] ?? [], (value) => {
        const step = Math.round(value * STEPS[name]);
        const change = step - last;
        last = step;
        return change;
      });
      // The page has nothing to fall back on, so a gap has to show up here.
      if (!changes.length || !changes.every(Number.isFinite))
        throw new Error(`The hero's lap has no whole ${name}`);
      return [name, changes];
    }),
  ) as PackedTrace;
}

export function unpackTrace(packed: PackedTrace): LapTrace {
  return Object.fromEntries(
    CHANNELS.map((name) => {
      let step = 0;
      return [
        name,
        Float32Array.from(
          packed[name],
          (change) => (step += change) / STEPS[name],
        ),
      ];
    }),
  );
}
