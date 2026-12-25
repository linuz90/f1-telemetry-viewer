import index from "../../assets/reference-laps/index.json";
import type { OpenedLapRecording } from "./reader";
import type {
  LapRecordingManifest,
  LapRecordingSummary,
  LapTrace,
} from "./types";

/**
 * Reference laps: one built-in F1 26 qualifying lap per circuit, a blend of
 * several fast laps with the line they drove (docs/lap-telemetry.md). They
 * are served as recordings so every lap view reads them, but they never join
 * the recorded ones: `LapRecordingSummary.reference` keeps them out of bests,
 * counts and defaults that speak of laps somebody drove.
 */
export interface ReferenceLapData {
  lapTimeMs: number;
  trackLengthM: number;
  /** One sample every `trackLengthM / length` metres from the line, in every row. */
  timeMs: number[];
  /** Position in the game's world frame, centimetres. */
  x: number[];
  z: number[];
  /** Tenths of a km/h. */
  speed: number[];
  throttle: number[];
  brake: number[];
  steering: number[];
  gear: number[];
}

/** Recording slugs come from file names, which never hold a colon. */
const SLUG_PREFIX = "reference:";
/** The one driver and lap a reference recording holds. */
const DRIVER_INDEX = 0;
const LAP_NUMBER = 1;

const summaryOf = (
  trackId: string,
  { lapTimeMs, trackLengthM }: { lapTimeMs: number; trackLengthM: number },
): LapRecordingSummary => ({
  id: `${SLUG_PREFIX}${trackId}`,
  reference: true,
  type: "Qualifying",
  trackName: trackId,
  formula: "F1 26",
  date: "",
  trackLengthM,
  position: true,
  completeLapCount: 1,
  drivers: [
    {
      index: DRIVER_INDEX,
      name: "Reference",
      best: {
        lapNumber: LAP_NUMBER,
        lapTime: lapTimeMs,
        tyreCompound: "Soft",
      },
    },
  ],
});

/** Every circuit's reference lap, listed without loading any of them. */
export const REFERENCE_LAPS: readonly LapRecordingSummary[] = Object.entries(
  index,
).map(([trackId, lap]) => summaryOf(trackId, lap));

/** The circuit whose reference lap this recording slug names. */
export function referenceTrackId(slug: string): string | undefined {
  const trackId = slug.startsWith(SLUG_PREFIX)
    ? slug.slice(SLUG_PREFIX.length)
    : "";
  return trackId in index ? trackId : undefined;
}

export function openReferenceLap(
  trackId: string,
  data: ReferenceLapData,
): OpenedLapRecording {
  const { drivers, ...session } = summaryOf(trackId, data);
  const [{ best, ...driver }] = drivers;
  const manifest: LapRecordingManifest = {
    ...session,
    weather: "Clear",
    drivers: [
      {
        ...driver,
        laps: [
          {
            lapNumber: LAP_NUMBER,
            lapTime: data.lapTimeMs,
            valid: true,
            tyreCompound: best?.tyreCompound,
            pitInLap: false,
            pitOutLap: false,
            sampleCount: data.timeMs.length,
            startDistanceM: 0,
            endDistanceM: data.trackLengthM,
            maxGapM: data.trackLengthM / data.timeMs.length,
            standingStart: false,
            complete: true,
          },
        ],
      },
    ],
  };
  return {
    manifest,
    readLap: async (driverIndex, lapNumber) =>
      driverIndex === DRIVER_INDEX && lapNumber === LAP_NUMBER
        ? referenceTrace(data)
        : undefined,
  };
}

/** The lap in the channels a recording has, closed on the timing line. */
export function referenceTrace(data: ReferenceLapData): LapTrace {
  const count = data.timeMs.length;
  const closed = (values: readonly number[], scale = 1, last = values[0]) =>
    Float32Array.from({ length: count + 1 }, (_, i) =>
      i < count ? values[i] / scale : last / scale,
    );
  return {
    lap_distance: Float32Array.from(
      { length: count + 1 },
      (_, i) => (i * data.trackLengthM) / count,
    ),
    lap_time_ms: closed(data.timeMs, 1, data.lapTimeMs),
    speed: closed(data.speed, 10),
    throttle: closed(data.throttle),
    brake: closed(data.brake),
    steering: closed(data.steering),
    gear: closed(data.gear),
    "motion.position.x": closed(data.x, 100),
    "motion.position.z": closed(data.z, 100),
  };
}
