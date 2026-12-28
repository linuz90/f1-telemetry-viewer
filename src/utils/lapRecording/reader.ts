import { open, type Lap as PngtLap, type PngtFile } from "@pits_n_giggles/pngt";
import JSZip from "jszip";
import { isRaceSessionType } from "../sessionTypes";
import { parseFilename, toSlug } from "../parseFilename";
import {
  LAP_RECORDING_EXTENSION,
  type LapChannel,
  type LapRecordingManifest,
  type LapRecordingSummary,
  type LapTrace,
  type PairedLapTiming,
  type RecordedDriver,
  type RecordedLap,
  type RecordingPairing,
} from "./types";

/**
 * Completeness tolerance. A lap counts as captured start to finish when its
 * first sample past the line, its last sample before the line, and every gap
 * between samples are within this distance. 285 of 339 laps the exporter
 * flagged `is_good` in the first beta corpus started mid-lap, so the flag is
 * never trusted.
 */
export const COMPLETE_LAP_TOLERANCE_M = 30;
/** The deepest grid in the game files puts pole 308 m past the line (Monza); a grid is 168 m deep, 184 m with 24 cars. */
export const STANDING_START_MAX_M = 500;

export interface OpenedLapRecording {
  manifest: LapRecordingManifest;
  /** One lap's traces, or undefined when the recording has no such lap. */
  readLap(
    driverIndex: number,
    lapNumber: number,
  ): Promise<LapTrace | undefined>;
}

function stripExtension(fileName: string): string {
  const base = fileName.split("/").pop() ?? fileName;
  return base.replace(/\.(pngt|json)$/i, "");
}

/** Slug for a recording, from its filename (same rule as session slugs). */
function lapRecordingSlug(fileName: string): string {
  return toSlug(stripExtension(fileName));
}

/**
 * Key pairing a recording with its session JSON. Pits n' Giggles names the
 * JSON `Race_Melbourne_Just_in_case_<date>.json` (or `_Manual_`) while the
 * recording beside it drops that token, so both sides normalize it away.
 */
export function recordingPairKey(fileName: string): string {
  return stripExtension(fileName)
    .replace(/_(?:just_in_case|manual)(?=_\d{4}_\d{2}_\d{2}_)/i, "")
    .toLowerCase();
}

/**
 * A `_Manual_` save can be stamped a few seconds after the recording it
 * belongs to (`Race_Suzuka_..._10_34_13.pngt` beside
 * `Race_Suzuka_Manual_..._10_34_14.json`; 3 s seen in real data). Matches
 * Pits n' Giggles' `_PAIR_TOLERANCE_S` in `apps/web/save_viewer_routes.py`,
 * so a recording pairs the same way embedded and standalone.
 */
const PAIR_TOLERANCE_S = 5;

function shiftPairKey(key: string, seconds: number): string | undefined {
  const match = key.match(
    /^(.*)_(\d{4})_(\d{2})_(\d{2})_(\d{2})_(\d{2})_(\d{2})$/,
  );
  if (!match) return undefined;
  const [, prefix, y, mo, d, h, mi, s] = match;
  // UTC arithmetic: only the wall-clock digits matter, rollovers included.
  const date = new Date(
    Date.UTC(+y, +mo - 1, +d, +h, +mi, +s) + seconds * 1000,
  );
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${prefix}_${date.getUTCFullYear()}_${pad(date.getUTCMonth() + 1)}_${pad(date.getUTCDate())}_${pad(date.getUTCHours())}_${pad(date.getUTCMinutes())}_${pad(date.getUTCSeconds())}`;
}

/**
 * The session key a recording pairs with: its own name, else the closest
 * within `PAIR_TOLERANCE_S` that no other recording matches exactly.
 */
export function resolvePairKey(
  recordingFileName: string,
  hasSession: (key: string) => boolean,
  recordingKeys: ReadonlySet<string>,
): string | undefined {
  const own = recordingPairKey(recordingFileName);
  if (hasSession(own)) return own;
  for (let s = 1; s <= PAIR_TOLERANCE_S; s += 1) {
    for (const key of [shiftPairKey(own, s), shiftPairKey(own, -s)]) {
      if (key && hasSession(key) && !recordingKeys.has(key)) return key;
    }
  }
  return undefined;
}

function finitePositive(value: unknown): number | undefined {
  const number = typeof value === "string" ? Number(value) : value;
  return typeof number === "number" && Number.isFinite(number) && number > 0
    ? number
    : undefined;
}

interface PairableSession {
  "session-info"?: {
    "track-length"?: unknown;
    "sector-2-lap-distance-start"?: unknown;
    "sector-3-lap-distance-start"?: unknown;
    weather?: unknown;
    "time-of-day"?: unknown;
  };
  "classification-data"?: {
    index: number;
    "is-player"?: boolean;
    "car-status"?: { "ers-max-capacity"?: unknown };
    "session-history"?: { "lap-history-data"?: PairableLapHistory[] };
  }[];
}

interface PairableLapHistory {
  "lap-time-in-ms"?: unknown;
  "sector-1-time-in-ms"?: unknown;
  "sector-1-time-minutes"?: unknown;
  "sector-2-time-in-ms"?: unknown;
  "sector-2-time-minutes"?: unknown;
}

function pairedLapTiming(lap: PairableLapHistory): PairedLapTiming {
  const ms = (millis: unknown, minutes: unknown) =>
    (finitePositive(millis) ?? 0) + (finitePositive(minutes) ?? 0) * 60_000;
  const lapTimeMs = finitePositive(lap["lap-time-in-ms"]) ?? 0;
  const s1 = ms(lap["sector-1-time-in-ms"], lap["sector-1-time-minutes"]);
  const s2 = ms(lap["sector-2-time-in-ms"], lap["sector-2-time-minutes"]);
  // Partial laps copy a sector into the lap time; their splits stay out.
  return s1 > 0 && s2 > 0 && s1 + s2 < lapTimeMs
    ? { lapTime: lapTimeMs, sectorEndsMs: [s1, s1 + s2] }
    : { lapTime: lapTimeMs };
}

/** Context the recording lacks, read from the paired session JSON. */
export function buildRecordingPairing(
  sessionFileName: string,
  session: PairableSession,
): RecordingPairing {
  const info = session["session-info"] ?? {};
  // Beta exports write sector starts as strings and older ones as 0.0.
  const sector2 = finitePositive(info["sector-2-lap-distance-start"]);
  const sector3 = finitePositive(info["sector-3-lap-distance-start"]);
  const drivers = session["classification-data"];
  return {
    sessionSlug: toSlug(stripExtension(sessionFileName)),
    playerIndex: drivers?.find((d) => d["is-player"])?.index,
    trackLengthM: finitePositive(info["track-length"]),
    sectorStartsM:
      sector2 && sector3 && sector3 > sector2 ? [sector2, sector3] : undefined,
    weather: typeof info.weather === "string" ? info.weather : undefined,
    // Zero in older exports and offline events that never set it.
    timeOfDay: finitePositive(info["time-of-day"]),
    // Every car runs the same store, so the first car that reports it will do.
    ersMaxCapacityJ: drivers
      ?.map((d) => finitePositive(d["car-status"]?.["ers-max-capacity"]))
      .find((capacity) => capacity !== undefined),
    // Online, another car's recorded clock is off at the lines; its official
    // splits let `prepareLap` re-anchor it.
    lapTimings: drivers
      ? Object.fromEntries(
          drivers.map((d) => [
            d.index,
            (d["session-history"]?.["lap-history-data"] ?? []).map(
              pairedLapTiming,
            ),
          ]),
        )
      : undefined,
  };
}

/**
 * Fills the weather and clock a lap API left out, from its environment samples
 * and the paired session. What the manifest already has is kept.
 */
export function withRecordingConditions<
  T extends Pick<
    LapRecordingManifest,
    "weather" | "timeOfDay" | "weatherLog" | "clockLog"
  >,
>(
  manifest: T,
  environment?: RecordedEnvironment,
  session?: PairableSession,
): T {
  const paired = session && buildRecordingPairing("", session);
  const logs = environment && environmentLogs(environment);
  return {
    ...manifest,
    weather: manifest.weather ?? paired?.weather,
    timeOfDay: manifest.timeOfDay ?? paired?.timeOfDay,
    weatherLog: manifest.weatherLog ?? logs?.weatherLog,
    clockLog: manifest.clockLog ?? logs?.clockLog,
  };
}

interface DistanceCoverage {
  sampleCount: number;
  startDistanceM: number | null;
  endDistanceM: number | null;
  maxGapM: number | null;
}

/**
 * Coverage Pits n' Giggles measured while writing the lap (laps.json since
 * 5.0.0-beta.3), with its port of `measureCoverage`. Older files lack the
 * keys and are measured from the lap's own distance trace instead, which
 * costs a decode per lap and dominates opening a recording. The reader
 * returns a missing key as null, so a lap stored with nothing past the line
 * is measured too, to the same result.
 */
function storedCoverage(lap: PngtLap): DistanceCoverage | undefined {
  const { start_distance_m: start, end_distance_m: end, max_gap_m: gap } = lap;
  if (start === null || end === null || gap === null) return undefined;
  return {
    sampleCount: lap.num_points,
    startDistanceM: start,
    endDistanceM: end,
    maxGapM: gap,
  };
}

function measureCoverage(distance: Float32Array | undefined): DistanceCoverage {
  if (!distance) {
    return {
      sampleCount: 0,
      startDistanceM: null,
      endDistanceM: null,
      maxGapM: null,
    };
  }
  // Samples before the line carry negative distance; only the lap itself counts.
  let start: number | null = null;
  let end: number | null = null;
  let maxGap = 0;
  let previous: number | null = null;
  for (const value of distance) {
    if (!Number.isFinite(value) || value < 0) continue;
    if (start === null) start = value;
    if (previous !== null && value > previous) {
      maxGap = Math.max(maxGap, value - previous);
    }
    if (previous === null || value > previous) previous = value;
    end = end === null ? value : Math.max(end, value);
  }
  return {
    sampleCount: distance.length,
    startDistanceM: start,
    endDistanceM: end,
    maxGapM: start === null ? null : maxGap,
  };
}

function roundedMetres(value: number): number {
  return Math.max(10, Math.round(value / 10) * 10);
}

/**
 * Viewer-owned completeness rule; see COMPLETE_LAP_TOLERANCE_M. A standing
 * start (laps.json `standing_start`) may begin up to STANDING_START_MAX_M past
 * the line: its grid can sit there, and its first metres are driven on the
 * next lap.
 */
export function judgeLapCoverage(
  lapTimeMs: number | null,
  coverage: DistanceCoverage,
  trackLengthM: number,
  standingStart: boolean | null = null,
): { complete: boolean; incompleteReason?: string } {
  if (!lapTimeMs || lapTimeMs <= 0) {
    return { complete: false, incompleteReason: "no lap time" };
  }
  const { startDistanceM: start, endDistanceM: end, maxGapM: gap } = coverage;
  if (start === null || end === null || gap === null) {
    return { complete: false, incompleteReason: "not recorded past the line" };
  }
  const onGrid = standingStart === true && start <= STANDING_START_MAX_M;
  const late = start > COMPLETE_LAP_TOLERANCE_M && !onGrid;
  const early = end < trackLengthM - COMPLETE_LAP_TOLERANCE_M;
  if (late && !early) {
    return {
      complete: false,
      incompleteReason: `last ${roundedMetres(trackLengthM - start)} m only`,
    };
  }
  if (early && !late) {
    return {
      complete: false,
      incompleteReason: `first ${roundedMetres(end)} m only`,
    };
  }
  if (late && early) {
    return {
      complete: false,
      incompleteReason: `${roundedMetres(end - start)} m mid-lap only`,
    };
  }
  if (gap > COMPLETE_LAP_TOLERANCE_M) {
    return {
      complete: false,
      incompleteReason: `${roundedMetres(gap)} m gap in the trace`,
    };
  }
  return { complete: true };
}

/** Laps fit to stand as someone's "best": complete, valid, no pit, no standing start. */
export function isEligibleBestLap(
  lap: RecordedLap,
  sessionType: string,
): lap is RecordedLap & { lapTime: number } {
  return (
    lap.complete &&
    lap.valid &&
    lap.lapTime != null &&
    lap.lapTime > 0 &&
    !lap.pitInLap &&
    !lap.pitOutLap &&
    !isStandingStart(lap, sessionType)
  );
}

/**
 * Recorded as one (a red-flag restart too), or a race's lap 1, which always
 * is: a false flag there means the start lights were missed.
 */
export function isStandingStart(
  lap: { lapNumber: number; standingStart?: boolean | null },
  sessionType: string,
): boolean {
  return (
    lap.standingStart === true ||
    (isRaceSessionType(sessionType) && lap.lapNumber === 1)
  );
}

/**
 * Where an all-in-one save keeps its session JSON. Since 5.0.0-beta.4 Pits n'
 * Giggles can write each session as one `.pngt` with no sidecar `.json`: its
 * header.json names the embedded file in `contents.session_data.path`. Lap-only
 * recordings, older ones included, have no such entry.
 */
export function embeddedSessionPath(header: unknown): string | undefined {
  if (typeof header !== "object" || header === null) return undefined;
  const { format, contents } = header as {
    format?: unknown;
    contents?: { session_data?: { path?: unknown } };
  };
  const path = contents?.session_data?.path;
  return format === "pngt" && typeof path === "string" && path.length > 0
    ? path
    : undefined;
}

/**
 * The session entry only, so a lap section the reader rejects cannot hide the
 * session, as `src/plugin/embedded-session.ts` does on the server.
 */
async function openEmbeddedSession(data: Uint8Array | ArrayBuffer | Blob) {
  const zip = await JSZip.loadAsync(data);
  const header = await zip.file("header.json")?.async("text");
  const path = header ? embeddedSessionPath(JSON.parse(header)) : undefined;
  return path ? zip.file(path) : null;
}

/** The session JSON text an all-in-one `.pngt` embeds, or undefined for a lap-only one. */
export async function readEmbeddedSession(
  data: Uint8Array | ArrayBuffer | Blob,
): Promise<string | undefined> {
  return (await openEmbeddedSession(data))?.async("text");
}

/** Whether a file is an all-in-one save, without reading its session. */
export async function isAllInOneSave(
  data: Uint8Array | ArrayBuffer | Blob,
): Promise<boolean> {
  return !!(await openEmbeddedSession(data).catch(() => null));
}

/**
 * The given arrays of one lap of an open file, decoded by @pits_n_giggles/pngt,
 * or undefined when the file has no such lap.
 */
function readFileLap(
  file: PngtFile,
  driverIndex: number,
  lapNumber: number,
  keys: readonly string[],
): LapTrace | undefined {
  if (!file.isLapAvailable(driverIndex, lapNumber)) return undefined;
  const lap = file.lap(driverIndex, lapNumber);
  return Object.fromEntries(
    keys.flatMap((key) => {
      const values = lap.getSensor(key);
      return values ? [[key, values]] : [];
    }),
  );
}

/**
 * A function to await between steps of synchronous work: it returns to the
 * event loop once `budgetMs` has passed since it last did, else at once.
 */
function eventLoopYielder(budgetMs = 16): () => Promise<void> {
  let since = performance.now();
  return async () => {
    if (performance.now() - since < budgetMs) return;
    await nextTask();
    since = performance.now();
  };
}

/** Resolves on the next task, with no timer: setTimeout(0) waits ~15 ms on Windows. */
function nextTask(): Promise<void> {
  if (typeof setImmediate === "function") {
    return new Promise((resolve) => setImmediate(resolve));
  }
  const { port1, port2 } = new MessageChannel();
  return new Promise((resolve) => {
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });
}

/** An opened `.pngt` that can read single laps. */
export interface LapArchive {
  /** Every array of one lap, or undefined when the recording has no such lap. */
  readLap(driverIndex: number, lapNumber: number): LapTrace | undefined;
}

/**
 * Open a `.pngt` for lap reads only: header and metadata, no manifest scan.
 * Serving one lap does not need every other lap's distance trace.
 */
export async function openLapArchive(
  data: Uint8Array | ArrayBuffer | Blob,
): Promise<LapArchive> {
  const file = await open(data);
  // The API serves every sensor, as Pits n' Giggles' does, not only the viewer's channels.
  const keys = [
    "lap_distance",
    "lap_time_ms",
    "frame_id",
    ...Object.keys(file.sensors),
  ];
  return {
    readLap: (driverIndex, lapNumber) =>
      readFileLap(file, driverIndex, lapNumber, keys),
  };
}

/**
 * Version of what `openLapRecording` builds into a manifest. The servers
 * persist manifests (`src/plugin/lap-recording-index.ts`), so bump it whenever
 * the manifest, completeness rules, pairing, or anything else a manifest is
 * computed from changes.
 */
export const LAP_MANIFEST_CACHE_VERSION = 8;

/**
 * Open a `.pngt` and build its manifest: session metadata, drivers, and every
 * lap with its distance coverage, read from laps.json when the exporter stored
 * it, else measured from the lap's `lap_distance`. An all-in-one save pairs
 * with its own embedded session, which wins over `options.pairing`.
 */
export async function openLapRecording(
  data: Uint8Array | ArrayBuffer | Blob,
  options: { fileName: string; pairing?: RecordingPairing },
): Promise<OpenedLapRecording> {
  const file = await open(data, { name: options.fileName });
  const session = file.session;

  // Decoding is synchronous, and a pre-beta.3 file decodes every lap here.
  const yieldWhenBusy = eventLoopYielder();
  const parsedDrivers = [];
  for (const driver of file.drivers) {
    const index = driver.driver_index;
    const laps = [];
    for (const lap of file.laps(index)) {
      let coverage = storedCoverage(lap);
      if (!coverage) {
        await yieldWhenBusy();
        coverage = measureCoverage(lap.getSensor("lap_distance") ?? undefined);
      }
      laps.push({
        lapNumber: lap.lap_number,
        lapTime: finitePositive(lap.lap_time_ms) ?? null,
        valid: lap.valid,
        tyreCompound: lap.tyre_compound,
        tyreLaps: lap.tyre_laps,
        pitInLap: lap.pit_in_lap === true,
        pitOutLap: lap.pit_out_lap === true,
        standingStart: lap.standing_start,
        coverage,
      });
    }
    parsedDrivers.push({
      index,
      name: driver.name,
      team: driver.team,
      carNumber: driver.car_number,
      laps,
    });
  }

  let pairing = options.pairing;
  if (file.contents.session_data !== null) {
    try {
      const embedded = file.sessionDataText();
      if (embedded) {
        pairing = buildRecordingPairing(options.fileName, JSON.parse(embedded));
      }
    } catch {
      // A broken embedded session leaves the laps readable, unpaired.
    }
  }
  // Without the paired JSON, the longest timed lap is the best length estimate.
  const recordedLength = Math.max(
    0,
    ...parsedDrivers.flatMap((driver) =>
      driver.laps
        .filter((lap) => lap.lapTime)
        .map((lap) => lap.coverage.endDistanceM ?? 0),
    ),
  );
  const trackLengthM = pairing?.trackLengthM ?? recordedLength;

  const drivers: RecordedDriver[] = parsedDrivers
    // A driver with no laps to draw (restricted, or no lap files) has nothing to pick.
    .filter((driver) => driver.laps.length > 0)
    .map((driver) => ({
      index: driver.index,
      name: driver.name,
      team: driver.team,
      carNumber: driver.carNumber,
      laps: driver.laps
        .map(({ coverage, ...lap }): RecordedLap => {
          // Only when the history agrees on the lap time, so a renumbered lap
          // never borrows another lap's splits.
          const timing =
            pairing?.lapTimings?.[driver.index]?.[lap.lapNumber - 1];
          return {
            ...lap,
            sectorEndsMs:
              timing && timing.lapTime === lap.lapTime
                ? timing.sectorEndsMs
                : undefined,
            ...coverage,
            // Files written before the flag (null) still start a race's lap 1
            // on the grid; an explicit false means the start lights were missed.
            ...judgeLapCoverage(
              lap.lapTime,
              coverage,
              trackLengthM,
              lap.standingStart ??
                (isRaceSessionType(session.session_type) && lap.lapNumber === 1
                  ? true
                  : null),
            ),
          };
        })
        .sort((a, b) => a.lapNumber - b.lapNumber),
    }))
    .sort((a, b) => a.index - b.index);

  const parsedName = parseFilename(stripExtension(options.fileName));
  // A shared file is often renamed ("... (1).pngt"); its session start,
  // local time with an offset, then stands in for the filename's.
  const localStart = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/;
  const stamped = session.timestamp.slice(0, 19);
  const date =
    localStart.test(parsedName.date) || !localStart.test(stamped)
      ? parsedName.date
      : stamped;
  const manifest: LapRecordingManifest = {
    id: lapRecordingSlug(options.fileName),
    fileName: `${stripExtension(options.fileName)}${LAP_RECORDING_EXTENSION}`,
    sessionUid: session.session_uid,
    type: session.session_type,
    trackName: session.track.name,
    formula: session.formula,
    gameYear: session.game_year,
    appVersion: session.app_version,
    date,
    trackLengthM,
    sessionSlug: pairing?.sessionSlug,
    playerIndex: pairing?.playerIndex,
    sectorStartsM: pairing?.sectorStartsM,
    weather: pairing?.weather,
    ...readEnvironmentLogs(file),
    timeOfDay: pairing?.timeOfDay,
    ersMaxCapacityJ: pairing?.ersMaxCapacityJ,
    position:
      "motion.position.x" in file.sensors &&
      "motion.position.z" in file.sensors,
    drivers,
  };

  return {
    manifest,
    readLap: async (driverIndex, lapNumber) =>
      readFileLap(file, driverIndex, lapNumber, LAP_CHANNELS),
  };
}

/** The game's weather codes, named as its session JSON names them. */
const WEATHER_NAMES = [
  "Clear",
  "Light Cloud",
  "Overcast",
  "Light Rain",
  "Heavy Rain",
  "Storm",
  "Thunderstorm",
];

/**
 * Environment samples by key, as recorded: a `.pngt`'s own arrays, or the lap
 * API's JSON with null for a missing sample. Empty without any.
 */
export interface RecordedEnvironment {
  frame_id?: ArrayLike<number | null>;
  weather?: ArrayLike<number | null>;
  time_of_day?: ArrayLike<number | null>;
}

/** One entry per change of a sensor's value, or undefined without any. */
function valueChanges<T>(
  samples: ArrayLike<number | null> | undefined,
  frames: ArrayLike<number | null> | undefined,
  read: (sample: number) => T | undefined,
): [frame: number, value: T][] | undefined {
  if (!samples || !frames) return undefined;
  const log: [number, T][] = [];
  Array.from(samples).forEach((sample, i) => {
    const value = sample === null ? undefined : read(sample);
    const frame = frames[i];
    if (value !== undefined && frame !== null && value !== log.at(-1)?.[1])
      log.push([frame, value]);
  });
  return log.length ? log : undefined;
}

/** The weather and the game's clock through the session, as far as recorded. */
function environmentLogs({
  frame_id: frames,
  weather,
  time_of_day: clock,
}: RecordedEnvironment): Pick<LapRecordingManifest, "weatherLog" | "clockLog"> {
  const times = valueChanges(clock, frames, (minutes) =>
    Number.isFinite(minutes) ? minutes : undefined,
  );
  // Zero for the first two seconds, before the game describes the session, and
  // throughout offline events that never set the clock. A race's lap 1 starts
  // in those seconds, so it takes the first real time.
  const set = times?.findIndex(([, minutes]) => minutes > 0) ?? -1;
  return {
    weatherLog: valueChanges(
      weather,
      frames,
      (code) => WEATHER_NAMES[code],
    )?.map(([frame, name]) => ({ frame, weather: name })),
    clockLog:
      set < 0
        ? undefined
        : times?.slice(set).map(([frame, timeOfDay]) => ({ frame, timeOfDay })),
  };
}

function readEnvironmentLogs(file: PngtFile) {
  try {
    const read = (key: string) =>
      file.environmentTelemetry.getSensor(key) ?? undefined;
    return environmentLogs({
      frame_id: read("frame_id"),
      weather: read("weather"),
      time_of_day: read("time_of_day"),
    });
  } catch {
    // Damaged environment data leaves the laps readable, under the save's own.
    return undefined;
  }
}

/**
 * Every channel the viewer reads. Others are skipped, so a channel the beta
 * adds in a dtype the decoder lacks cannot make every lap unviewable.
 */
const LAP_CHANNELS: readonly LapChannel[] = [
  "lap_distance",
  "lap_time_ms",
  "frame_id",
  "speed",
  "throttle",
  "brake",
  "steering",
  "gear",
  "engine_rpm",
  "ers.deploy_mode",
  "ers.store_energy_j",
  "ers.store_energy",
  "tyre_wear.fl",
  "tyre_wear.fr",
  "tyre_wear.rl",
  "tyre_wear.rr",
  "motion.position.x",
  "motion.position.z",
  "motion.yaw",
  "surface_type.fl",
  "surface_type.fr",
  "surface_type.rl",
  "surface_type.rr",
];

/** One lap's arrays as JSON, as the lap analyzer API serves them: null for a missing sample (NaN). */
export function stringifyLapTrace(trace: LapTrace): string {
  return JSON.stringify(
    Object.fromEntries(
      Object.entries(trace).flatMap(([key, values]) =>
        values ? [[key, Array.from(values)]] : [],
      ),
    ),
  );
}

/** One lap's traces from the lap analyzer API's JSON, null back to NaN. Other keys are skipped. */
export function parseLapTrace(
  json: Readonly<Record<string, readonly (number | null)[]>>,
): LapTrace {
  const trace: Record<string, Float32Array> = {};
  for (const key of LAP_CHANNELS) {
    const values = json[key];
    if (!values) continue;
    // A replay loads a lap per car while it plays, and `Float32Array.from`
    // with a mapper is some ten times slower: enough to drop a frame.
    const read = (trace[key] = new Float32Array(values.length));
    for (let i = 0; i < values.length; i++) read[i] = values[i] ?? NaN;
  }
  return trace;
}

/** Compact per-recording row: each driver's best lap plus any faster partial one. */
export function summarizeLapRecording(
  manifest: LapRecordingManifest,
): LapRecordingSummary {
  let completeLapCount = 0;
  const drivers = manifest.drivers.map((driver) => {
    let best: RecordedLap | undefined;
    let fastestIncomplete: RecordedLap | undefined;
    for (const lap of driver.laps) {
      if (lap.complete) completeLapCount += 1;
      if (isEligibleBestLap(lap, manifest.type)) {
        if (!best || lap.lapTime < (best.lapTime ?? Infinity)) best = lap;
      } else if (
        !lap.complete &&
        lap.valid &&
        lap.lapTime &&
        lap.lapTime < (fastestIncomplete?.lapTime ?? Infinity)
      ) {
        fastestIncomplete = lap;
      }
    }
    const fasterIncomplete =
      fastestIncomplete?.lapTime &&
      fastestIncomplete.lapTime < (best?.lapTime ?? Infinity)
        ? {
            lapNumber: fastestIncomplete.lapNumber,
            lapTime: fastestIncomplete.lapTime,
            tyreCompound: fastestIncomplete.tyreCompound,
            reason: fastestIncomplete.incompleteReason ?? "partial trace",
          }
        : undefined;
    return {
      index: driver.index,
      name: driver.name,
      team: driver.team,
      best: best?.lapTime
        ? {
            lapNumber: best.lapNumber,
            lapTime: best.lapTime,
            tyreCompound: best.tyreCompound,
          }
        : undefined,
      fasterIncomplete,
    };
  });

  return {
    id: manifest.id,
    sessionSlug: manifest.sessionSlug,
    type: manifest.type,
    trackName: manifest.trackName,
    formula: manifest.formula,
    gameYear: manifest.gameYear,
    date: manifest.date,
    trackLengthM: manifest.trackLengthM,
    playerIndex: manifest.playerIndex,
    imported: manifest.imported,
    friendIndex: manifest.friendIndex,
    position: manifest.position,
    reference: manifest.reference,
    completeLapCount,
    drivers,
  };
}
