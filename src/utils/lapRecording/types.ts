/**
 * Shapes for Pits n' Giggles lap recordings (`.pngt`, read through
 * @pits_n_giggles/pngt in `reader.ts`).
 *
 * A recording is a zip beside the session JSON with distance-based traces for
 * every car's laps. Field names are the lap-analyzer API's (`/lap-analyzer/api/v1`),
 * so API responses, the Node index and browser uploads all share one vocabulary.
 */

export const LAP_RECORDING_EXTENSION = ".pngt";

/** Channel names, the recording's sensor keys. */
export type LapChannel =
  | "lap_distance"
  | "lap_time_ms"
  // The game's frame number, the same for every car at one instant and never
  // going back. In recordings from `.pngt` version 3 on.
  | "frame_id"
  | "speed"
  | "throttle"
  | "brake"
  | "steering"
  | "gear"
  | "engine_rpm"
  | "ers.deploy_mode"
  | "ers.store_energy_j"
  | "ers.store_energy"
  | "tyre_wear.fl"
  | "tyre_wear.fr"
  | "tyre_wear.rl"
  | "tyre_wear.rr"
  // Off by default in Pits n' Giggles' Lap analyzer settings up to
  // 5.0.0-beta.5; the next one records position and yaw unless turned off.
  | "motion.position.x"
  | "motion.position.z"
  | "motion.yaw"
  | "surface_type.fl"
  | "surface_type.fr"
  | "surface_type.rl"
  | "surface_type.rr";

/** Raw per-sample arrays of one lap, keyed by channel (`LapChannel`s only). */
export type LapTrace = Readonly<Record<string, Float32Array | undefined>>;

export interface RecordedLap {
  lapNumber: number;
  /** Official lap time; null for untimed laps. */
  lapTime: number | null;
  /** Official elapsed time at the ends of sectors 1 and 2, from the paired session JSON. */
  sectorEndsMs?: [number, number];
  valid: boolean;
  tyreCompound?: string;
  /** Tyre age in laps at the start of this lap, as exported. */
  tyreLaps?: number;
  pitInLap: boolean;
  pitOutLap: boolean;
  sampleCount: number;
  /** First sample at or past the start line (m); null when nothing was recorded past it. */
  startDistanceM: number | null;
  endDistanceM: number | null;
  /** Largest distance between consecutive samples past the line (m). */
  maxGapM: number | null;
  /**
   * Started from rest on the grid (a race's lap 1, or a red-flag restart), as
   * laps.json records it; null in older files.
   */
  standingStart: boolean | null;
  /** Viewer-owned completeness verdict. Never derived from the exporter's `is_good`. */
  complete: boolean;
  /** Short reader-facing reason when not complete, e.g. "last 570 m only". */
  incompleteReason?: string;
}

export interface RecordedDriver {
  index: number;
  name: string;
  team?: string;
  carNumber?: number;
  laps: RecordedLap[];
}

/** Context taken from the paired session JSON (same base filename). */
export interface RecordingPairing {
  sessionSlug: string;
  playerIndex?: number;
  trackLengthM?: number;
  /** Lap distances where sectors 2 and 3 start. */
  sectorStartsM?: [number, number];
  weather?: string;
  /** The game's local time of day for the session, minutes since midnight. */
  timeOfDay?: number;
  /** Battery store size; 5.0.0-beta.2 records the store only as a percentage of it. */
  ersMaxCapacityJ?: number;
  /** Each driver's official timing by lap (index 0 = lap 1), keyed by driver index. */
  lapTimings?: Record<number, PairedLapTiming[]>;
}

export interface PairedLapTiming {
  lapTime: number;
  sectorEndsMs?: [number, number];
}

export interface LapRecordingManifest {
  id: string;
  /** Set for browser-opened files; the API names sessions by `id` only. */
  fileName?: string;
  /** Kept as a string: the exporter writes a 64-bit integer. */
  sessionUid?: string;
  type: string;
  trackName: string;
  formula?: string;
  gameYear?: number;
  appVersion?: string;
  /** Local session start, parsed from the filename like session dates. */
  date: string;
  trackLengthM: number;
  sessionSlug?: string;
  playerIndex?: number;
  sectorStartsM?: [number, number];
  /** The weather when the session was saved. */
  weather?: string;
  /**
   * Each change of weather through the session, by the game's frame, as the
   * laps' `frame_id` counts it. Pits n' Giggles records it since late December
   * 2026. Its server sends the samples from its environment route instead.
   */
  weatherLog?: { frame: number; weather: string }[];
  /** Each change of the game's clock, in minutes since midnight, by frame. */
  clockLog?: { frame: number; timeOfDay: number }[];
  /** The game's local time of day at the save, minutes since midnight. */
  timeOfDay?: number;
  ersMaxCapacityJ?: number;
  /** Imported into this browser (a friend's file), not read from the telemetry folder. */
  imported?: boolean;
  /** The friend's car in an import; the other cars are the rest of their session. */
  friendIndex?: number;
  /** Its laps recorded where the car was. Absent where the server predates it. */
  position?: boolean;
  /** A built-in reference lap (`referenceLap.ts`), which nobody drove. */
  reference?: boolean;
  drivers: RecordedDriver[];
}

export interface RecordedLapSummary {
  lapNumber: number;
  lapTime: number;
  tyreCompound?: string;
}

/** One row per recording for `GET /lap-analyzer/api/v1/sessions` (aggregated client-side). */
export interface LapRecordingSummary {
  id: string;
  sessionSlug?: string;
  type: string;
  trackName: string;
  formula?: string;
  gameYear?: number;
  date: string;
  trackLengthM: number;
  playerIndex?: number;
  imported?: boolean;
  friendIndex?: number;
  /** Its laps recorded where the car was. Absent where the server predates it. */
  position?: boolean;
  /** A built-in reference lap (`referenceLap.ts`), which nobody drove. */
  reference?: boolean;
  completeLapCount: number;
  drivers: {
    index: number;
    name: string;
    team?: string;
    /** Fastest lap eligible as a "best" (complete, valid, no pit, no race lap 1). */
    best?: RecordedLapSummary;
    /** A faster timed lap the recording did not capture whole, named when nothing is comparable. */
    fasterIncomplete?: RecordedLapSummary & { reason: string };
  }[];
}
