/** Reads the laps people donated for the reference laps, for `build-reference-laps.ts`. */
import { readdirSync, readFileSync } from "node:fs";
import { basename, join, relative, sep } from "node:path";
import { open } from "@pits_n_giggles/pngt";
import { isRain, lapConditions } from "../src/analysis/lapConditions.ts";
import {
  CLOCK_DRIFT_LIMIT_S,
  prepareLap,
  type PreparedLap,
} from "../src/analysis/lapTelemetryAnalysis.ts";
import { isDryCompound } from "../src/analysis/trackStrategyCompounds.ts";
import { F1_26_COMPARISON_KEY } from "../src/constants/formulas.ts";
import {
  COMPLETE_LAP_TOLERANCE_M,
  isEligibleBestLap,
  openLapRecording,
} from "../src/utils/lapRecording/reader.ts";
import {
  LAP_RECORDING_EXTENSION,
  type LapTrace,
} from "../src/utils/lapRecording/types.ts";
import {
  getFormulaComparisonKey,
  isQualifyingSessionType,
  isTimeTrialSessionType,
} from "../src/utils/sessionTypes.ts";
import { getTrackId } from "../src/utils/tracks.ts";

const POSITION = ["motion.position.x", "motion.position.z"];
const PEDALS = ["speed", "throttle", "brake", "steering", "gear"];
/** A driven line is a little shorter than the lap distance, never by this much. */
const LINE_LENGTH_TOLERANCE = 0.05;

export interface DonatedLap {
  driver: string;
  lap: PreparedLap;
}

export interface Donations {
  /** Each driver's quickest usable lap, quickest first, by track id. */
  laps: Map<string, DonatedLap[]>;
  /** The recordings that gave nothing, and why. */
  unused: { file: string; reason: string }[];
}

/** The longest stretch without a sample that has every one of `channels`. */
function longestGapM(
  trace: LapTrace,
  channels: readonly string[],
  trackLengthM: number,
): number {
  let last = 0;
  let longest = 0;
  trace.lap_distance?.forEach((d, i) => {
    if (d <= last || d >= trackLengthM) return;
    if (!channels.every((name) => Number.isFinite(trace[name]?.[i]))) return;
    longest = Math.max(longest, d - last);
    last = d;
  });
  return Math.max(longest, trackLengthM - last);
}

function lineLengthM({ x, z }: NonNullable<PreparedLap["position"]>): number {
  let length = 0;
  for (let i = 1; i < x.length; i += 1)
    length += Math.hypot(x[i] - x[i - 1], z[i] - z[i - 1]);
  return length;
}

/** The quickest usable lap of whoever recorded the file, or why there is none. */
async function readRecording(
  path: string,
): Promise<{ trackId: string; source: string; lap: PreparedLap } | string> {
  const bytes = readFileSync(path);
  const { session } = await open(bytes);
  if (getFormulaComparisonKey(session.formula) !== F1_26_COMPARISON_KEY)
    return `drove ${session.formula}, not F1 26`;
  const type = session.session_type;
  if (!isQualifyingSessionType(type) && !isTimeTrialSessionType(type))
    return `is a ${type}, not qualifying or time trial`;
  const playerIndex = session.player_index;
  if (playerIndex === null || !session.track_length_m)
    return "doesn't say whose car recorded it (Pits n' Giggles before 5.0.0 beta 4)";

  const { manifest, readLap } = await openLapRecording(bytes, {
    fileName: basename(path),
    // A save without its session JSON still names its own car and track length.
    pairing: {
      sessionSlug: "",
      playerIndex,
      trackLengthM: session.track_length_m,
      sectorStartsM: session.sector_starts_m
        ? [...session.sector_starts_m]
        : undefined,
    },
  });
  // The session inside the file names the car too. Never guess between them.
  if (manifest.playerIndex !== playerIndex)
    return "names two different cars as the one that recorded it";
  if (!manifest.position)
    return "has no car position (Motion, in Pits n' Giggles' Lap analyzer settings)";

  const { trackLengthM } = manifest;
  const own = manifest.drivers.find(({ index }) => index === playerIndex);
  let quickest: PreparedLap | undefined;
  let reason = "has no whole, valid lap";
  for (const recorded of own?.laps ?? []) {
    if (!isEligibleBestLap(recorded, type)) continue;
    const { lapNumber, lapTime } = recorded;
    if (quickest && lapTime >= quickest.context.lapTimeMs) continue;
    const trace = await readLap(playerIndex, lapNumber);
    if (!trace) continue;
    const { weather } = lapConditions(
      manifest,
      { driverIndex: playerIndex, lapNumber },
      trace.frame_id,
    );
    if (
      !isDryCompound(recorded.tyreCompound ?? "") ||
      (weather !== undefined && isRain(weather))
    ) {
      reason = "was not driven in the dry";
      continue;
    }
    if (
      longestGapM(trace, POSITION, trackLengthM) > COMPLETE_LAP_TOLERANCE_M ||
      longestGapM(trace, PEDALS, trackLengthM) > COMPLETE_LAP_TOLERANCE_M
    ) {
      reason = "has gaps in its position, speed, pedals, steering or gear";
      continue;
    }
    const lap = prepareLap(
      trace,
      {
        key: `${manifest.id}~${lapNumber}`,
        driverName: "",
        isPlayer: true,
        sessionType: type,
        lapNumber,
        lapTimeMs: lapTime,
        sectorEndsMs: recorded.sectorEndsMs,
        ersMaxCapacityJ: manifest.ersMaxCapacityJ,
      },
      trackLengthM,
      manifest.sectorStartsM,
    );
    const line = lap.position ? lineLengthM(lap.position) / trackLengthM : 0;
    if (Math.abs(line - 1) > LINE_LENGTH_TOLERANCE)
      reason = "has a position that doesn't follow the track";
    else if (
      lap.clockDriftS === undefined ||
      Math.abs(lap.clockDriftS) > CLOCK_DRIFT_LIMIT_S
    )
      reason = "has a clock that disagrees with its lap time";
    else quickest = lap;
  }
  if (!quickest) return reason;
  return {
    trackId: getTrackId(manifest.trackName),
    source: `${session.session_uid}~${playerIndex}`,
    lap: quickest,
  };
}

/**
 * The usable laps under `folder`, one per driver and circuit. A driver is a
 * subfolder, or a loose file. One car in one session is one driver whoever
 * sent it, so a file passed around counts once.
 */
export async function collectDonations(folder: string): Promise<Donations> {
  const files = readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.name.toLowerCase().endsWith(LAP_RECORDING_EXTENSION),
    )
    .map((entry) => relative(folder, join(entry.parentPath, entry.name)))
    .sort();
  const unused: Donations["unused"] = [];
  const bySource = new Map<string, DonatedLap & { trackId: string }>();
  for (const file of files) {
    const [driver] = file.split(sep);
    const read = await readRecording(join(folder, file)).catch(
      (error: unknown) =>
        `can't be read: ${error instanceof Error ? error.message : error}`,
    );
    if (typeof read === "string") {
      unused.push({ file, reason: read });
      continue;
    }
    // Pits n' Giggles can save a session twice, the later file holding more laps.
    const { trackId, source, lap } = read;
    const known = bySource.get(source);
    if (!known) bySource.set(source, { driver, trackId, lap });
    else {
      if (lap.context.lapTimeMs < known.lap.context.lapTimeMs) known.lap = lap;
      if (known.driver !== driver)
        unused.push({ file, reason: `is ${known.driver}'s session` });
    }
  }

  const laps: Donations["laps"] = new Map();
  const quickestFirst = [...bySource.values()].sort(
    (a, b) => a.lap.context.lapTimeMs - b.lap.context.lapTimeMs,
  );
  for (const { driver, trackId, lap } of quickestFirst) {
    const donated = laps.get(trackId) ?? [];
    if (!donated.some((other) => other.driver === driver))
      donated.push({ driver, lap });
    laps.set(trackId, donated);
  }
  return { laps, unused };
}
