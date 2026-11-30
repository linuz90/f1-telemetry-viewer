import type {
  DriverData,
  ParticipantData,
  PlayerRaceResult,
  PlayerStintLaps,
  PlayerStintSummary,
  RivalEntry,
  SessionSummary,
  TelemetrySession,
  TyreStintHistoryV2Entry,
} from "../types/telemetry";
import {
  isQualifyingSessionType,
  isRaceSessionType,
  isTimeTrialSessionType,
} from "./sessionTypes";
import {
  isAutoSaveFilename,
  parseFilename,
  resolveSessionMeta,
  toSlug,
} from "./parseFilename";
import {
  classificationBestLapTimeMs,
  driverBestLapTimeMs,
  driverNameKey,
  findStintResult,
} from "./stats/drivers";
import { msToLapTime } from "./format";
import {
  getValidLaps,
  hasCompleteLapTiming,
  isCompleteValidLap,
} from "./stats/laps";
import { compareCompoundMatchedRacePace } from "./stats/matchedPace";
import {
  getGreenFlagWear,
  getNeutralisedLaps,
  getWorstStintEndWear,
} from "./stats/tyres";
import { buildSessionSpeedAnalysis } from "../analysis/speedAnalysis";
import { buildPlayerStintLaps } from "../analysis/stintCompare";

export interface BuiltSessionSummary {
  summary: SessionSummary & { fileSize: number };
  valid: boolean;
}

/**
 * Invalidates persisted per-file summaries when their shape or meaning changes.
 * Bump this for `SessionSummary`, filename normalization, or any transitive
 * summary-producing policy change; final sorting and dedupe are recomputed.
 */
// 7: stints carry green-flag wear (SC/VSC laps left out).
// 9: lap-time labels come from milliseconds ("1:27.320"), not the exporter's
// zero-padded strings; race results fall back to the history best lap, which
// long runs saved before the flag need; split stints on one tyre set merge
// (`getDriverStints()`); rival keys use `driverNameKey()`, so names with
// non-breaking spaces match. (8 was this work before it met 7.)
// 12: race summaries carry the player's stints lap by lap (`stintLaps`), with
// each stint's best valid lap, and setup, for stint comparison. (10 and 11
// were this work in progress.)
// 13: summaries carry `firstLapMs`, so dedupe keeps separate runs listed.
// 14: an all-in-one `.pngt` is a session source; its slug drops `.pngt`.
// 15: spectator summaries name the driver their laps belong to
// (`spectatedDriver`).
export const SESSION_SUMMARY_CACHE_VERSION = 15;

function getDrivers(session: TelemetrySession | undefined): DriverData[] {
  return session?.["classification-data"] ?? [];
}

function getTimedLapCount(driver: DriverData): number {
  return (
    driver["session-history"]?.["lap-history-data"]?.filter(
      (lap) => lap["lap-time-in-ms"] > 0,
    ).length ?? 0
  );
}

function findFocusDriver(drivers: DriverData[]): {
  driver: DriverData | undefined;
  isSpectator: boolean;
} {
  const player = drivers.find((driver) => driver["is-player"]);
  if (player) return { driver: player, isSpectator: false };

  let fallback: DriverData | undefined;
  let maxLaps = 0;
  for (const driver of drivers) {
    const count = getTimedLapCount(driver);
    if (count > maxLaps) {
      maxLaps = count;
      fallback = driver;
    }
  }

  return { driver: fallback, isSpectator: fallback != null };
}

function isOnlineParticipant(
  participant: ParticipantData | undefined,
): boolean {
  if (!participant) return false;

  // Online exports can mark disconnected human slots as AI-controlled later,
  // so use stable network/identity signals for field-size quality checks.
  const networkId = participant["network-id"];
  // F1 25 and older use the maximum uint8 value for an unavailable network
  // slot; F1 26 widened the field to uint16 and uses the corresponding max.
  // Neither sentinel represents a network participant.
  const hasNetworkId =
    typeof networkId === "number" && networkId !== 255 && networkId !== 65_535;
  return (
    hasNetworkId ||
    participant["show-online-names"] === true ||
    (participant.platform != null && participant.platform !== "Unknown")
  );
}

function getOnlineDriverCount(
  drivers: DriverData[],
  isOnline: boolean,
): number {
  if (!isOnline) return 0;
  return drivers.filter((driver) =>
    isOnlineParticipant(driver["participant-data"]),
  ).length;
}

function getActiveHumanDriverCount(
  drivers: DriverData[],
  isOnline: boolean,
): number {
  if (!isOnline) return 0;
  return drivers.filter((driver) => {
    const participant = driver["participant-data"];
    return (
      isOnlineParticipant(participant) &&
      participant?.["ai-controlled"] === false
    );
  }).length;
}

function getClassifiedDriverCount(
  drivers: DriverData[],
  stintHistory: TyreStintHistoryV2Entry[] | undefined,
): number {
  const finalClassified = drivers.filter(
    (driver) => driver["final-classification"],
  ).length;
  return finalClassified || stintHistory?.length || drivers.length;
}

function getTotalLaps(
  session: TelemetrySession,
  drivers: DriverData[],
): number | undefined {
  const sessionTotal = session["session-info"]?.["total-laps"];
  if (typeof sessionTotal === "number" && sessionTotal > 0) return sessionTotal;

  const finalLaps = drivers
    .map((driver) => driver["final-classification"]?.["num-laps"] ?? 0)
    .filter((laps) => laps > 0);
  return finalLaps.length > 0 ? Math.max(...finalLaps) : undefined;
}

function getSessionUid(
  session: TelemetrySession | undefined,
): string | undefined {
  const uid = session?.debug?.["session-uid"];
  if (uid == null) return undefined;
  // Some exported UIDs exceed JS's safe integer range; we only need a stable
  // identity token for grouping, so keep the parsed value as an opaque string.
  return String(uid);
}

interface RaceTelemetryExtras {
  lapOnePosition?: number;
  topSpeedTrapRank?: number;
  topSpeedTrapTotal?: number;
  stints?: PlayerStintSummary[];
  stintLaps?: PlayerStintLaps;
  purpleSectors?: { s1: boolean; s2: boolean; s3: boolean };
  overtakesMade?: number;
  overtakesTaken?: number;
  playerTeam?: string;
  playerLapStats?: {
    meanLapMs: number;
    stddevLapMs: number;
    validLapCount: number;
  };
  rivals?: RivalEntry[];
}

function computeLapStats(driver: DriverData): {
  bestLapMs?: number;
  validLapCount: number;
  meanLapMs?: number;
  stddevLapMs?: number;
} {
  const laps = driver["session-history"]?.["lap-history-data"] ?? [];
  const validTimes = getValidLaps(laps).map((lap) => lap["lap-time-in-ms"]);
  if (validTimes.length === 0) return { validLapCount: 0 };
  const mean = validTimes.reduce((sum, v) => sum + v, 0) / validTimes.length;
  let std = 0;
  if (validTimes.length > 1) {
    const variance =
      validTimes.reduce((sum, v) => sum + (v - mean) ** 2, 0) /
      (validTimes.length - 1);
    std = Math.sqrt(variance);
  }
  const best = Math.min(...validTimes);
  return {
    bestLapMs: best,
    validLapCount: validTimes.length,
    meanLapMs: Math.round(mean),
    stddevLapMs: Math.round(std),
  };
}

function compoundMatchedPaceDelta(
  player: DriverData,
  rival: DriverData,
): Pick<
  RivalEntry,
  | "compoundMatchedPaceDeltaMs"
  | "compoundMatchedPaceLapCount"
  | "compoundMatchedPaceCompounds"
> {
  const comparison = compareCompoundMatchedRacePace(player, rival);
  if (!comparison) return {};
  return {
    // RivalEntry stores rival minus player; the shared helper returns its
    // first argument minus its second argument for direct comparison use.
    compoundMatchedPaceDeltaMs: Math.round(-comparison.deltaMs),
    compoundMatchedPaceLapCount: comparison.evidenceWeight,
    compoundMatchedPaceCompounds: comparison.compounds,
  };
}

function buildPositionMap(
  history: { "lap-number": number; position: number }[] | undefined,
): Map<number, number> {
  const map = new Map<number, number>();
  if (!history) return map;
  for (const entry of history) {
    if (typeof entry.position === "number" && entry.position > 0) {
      map.set(entry["lap-number"], entry.position);
    }
  }
  return map;
}

function avgPositionGap(
  playerMap: Map<number, number>,
  rivalMap: Map<number, number>,
): { gap?: number; samples: number } {
  if (playerMap.size === 0 || rivalMap.size === 0) return { samples: 0 };
  let total = 0;
  let samples = 0;
  for (const [lapNum, playerPos] of playerMap) {
    const rivalPos = rivalMap.get(lapNum);
    if (rivalPos == null) continue;
    total += Math.abs(playerPos - rivalPos);
    samples += 1;
  }
  if (samples === 0) return { samples: 0 };
  return { gap: total / samples, samples };
}

function buildRivalsRoster(
  session: TelemetrySession,
  player: DriverData,
  isOnline: boolean,
): RivalEntry[] | undefined {
  // Rivals data is dashboard-only and the section it powers is scoped to online
  // races. Skip offline AI sessions to keep the summary slim and the cards
  // meaningful (rotating AI fields aren't "rivals" the same way).
  if (!isOnline) return undefined;

  const drivers = session["classification-data"] ?? [];
  const others = drivers.filter((d) => !d["is-player"] && d["driver-name"]);
  if (others.length === 0) return undefined;

  const playerName = player["driver-name"];
  const playerTeam = player.team;
  const positionHistory = session["position-history"] ?? [];
  const positionByName = new Map<string, Map<number, number>>();
  for (const entry of positionHistory) {
    positionByName.set(
      driverNameKey(entry.name),
      buildPositionMap(entry["driver-position-history"]),
    );
  }
  const playerPositionMap = positionByName.get(driverNameKey(playerName));

  const overtakes = session.overtakes?.records ?? [];
  const overtakesByDriver = new Map<string, number>();
  const overtakesOnPlayer = new Map<string, number>();
  const overtakesByPlayer = new Map<string, number>();
  for (const record of overtakes) {
    const overtaker = record["overtaking-driver-name"];
    const overtaken = record["overtaken-driver-name"];
    if (overtaker) {
      const k = driverNameKey(overtaker);
      overtakesByDriver.set(k, (overtakesByDriver.get(k) ?? 0) + 1);
      if (overtaken === playerName) {
        overtakesOnPlayer.set(k, (overtakesOnPlayer.get(k) ?? 0) + 1);
      }
    }
    if (overtaker === playerName && overtaken) {
      const k = driverNameKey(overtaken);
      overtakesByPlayer.set(k, (overtakesByPlayer.get(k) ?? 0) + 1);
    }
  }

  // Identify the race's overall fastest valid lap so we can flag it per rival.
  // `records.fastest.lap` carries the driver-index, but indexing rivals by name
  // (our identity key) is simpler and tolerates index drift.
  const fastestRecord = session.records?.fastest?.lap;
  const fastestDriverIndex =
    typeof fastestRecord?.["driver-index"] === "number"
      ? fastestRecord["driver-index"]
      : undefined;
  const fastestDriverName =
    fastestDriverIndex != null
      ? drivers.find((d) => d.index === fastestDriverIndex)?.["driver-name"]
      : fastestRecord?.["driver-name"];
  const fastestKey = fastestDriverName
    ? driverNameKey(fastestDriverName)
    : undefined;

  const roster: RivalEntry[] = [];
  for (const driver of others) {
    const name = driver["driver-name"];
    if (!name) continue;
    const key = driverNameKey(name);
    const lapStats = computeLapStats(driver);
    // A slot is an AI fill (game-roster surname like VERSTAPPEN/ANTONELLI)
    // when it carries none of the online-identity markers. We deliberately
    // do NOT rely on `ai-controlled` alone — a disconnected human can flip
    // to AI mid-session, but `isOnlineParticipant` stays true via the
    // stable network-id/platform fields. See the comment on that helper.
    const participant = driver["participant-data"];
    const isAi = participant ? !isOnlineParticipant(participant) : undefined;
    const rivalPositionMap = positionByName.get(key);
    const gapResult =
      playerPositionMap && rivalPositionMap
        ? avgPositionGap(playerPositionMap, rivalPositionMap)
        : { samples: 0 };
    const classification = driver["final-classification"];
    const bestFromClassification = classificationBestLapTimeMs(classification);
    const bestLapMs = bestFromClassification || lapStats.bestLapMs;
    const compoundPace = compoundMatchedPaceDelta(player, driver);

    roster.push({
      key,
      name,
      team: driver.team,
      isTeammate: Boolean(playerTeam) && driver.team === playerTeam,
      position: classification?.position,
      gridPosition: classification?.["grid-position"],
      status: classification?.["result-status"] || undefined,
      penaltyCount: classification?.["num-penalties"],
      bestLapMs,
      validLapCount: lapStats.validLapCount,
      meanLapMs: lapStats.meanLapMs,
      stddevLapMs: lapStats.stddevLapMs,
      ...compoundPace,
      overtakes: overtakesByDriver.get(key) ?? 0,
      overtakesOnPlayer: overtakesOnPlayer.get(key) ?? 0,
      overtakesByPlayer: overtakesByPlayer.get(key) ?? 0,
      avgPositionGap: gapResult.gap,
      positionGapSamples: gapResult.samples > 0 ? gapResult.samples : undefined,
      hadFastestLap: fastestKey != null ? key === fastestKey : undefined,
      isAi,
    });
  }

  return roster.length > 0 ? roster : undefined;
}

// Pull race-only signals (lap-1 launch, speed-trap rank, stint wear, purple
// sectors, overtakes) into the slim summary so the dashboard insights don't
// need to load full session JSON for every race.
function buildRaceTelemetryExtras(
  session: TelemetrySession,
  player: DriverData,
  isOnline: boolean,
): RaceTelemetryExtras {
  const extras: RaceTelemetryExtras = {};
  if (player.team) extras.playerTeam = player.team;

  const playerLapStats = computeLapStats(player);
  if (playerLapStats.validLapCount > 0 && playerLapStats.meanLapMs != null) {
    extras.playerLapStats = {
      meanLapMs: playerLapStats.meanLapMs,
      stddevLapMs: playerLapStats.stddevLapMs ?? 0,
      validLapCount: playerLapStats.validLapCount,
    };
  }

  const rivals = buildRivalsRoster(session, player, isOnline);
  if (rivals) extras.rivals = rivals;

  const perLap = player["per-lap-info"] ?? [];
  const lapOne = perLap[0]?.["track-position"];
  if (typeof lapOne === "number" && lapOne > 0) {
    extras.lapOnePosition = lapOne;
  }

  const playerTrap = buildSessionSpeedAnalysis(session).profiles.get(
    player.index,
  )?.speedTrap;
  if (
    playerTrap &&
    playerTrap.quality !== "suspect" &&
    playerTrap.rank > 0 &&
    playerTrap.fieldSize >= playerTrap.rank
  ) {
    extras.topSpeedTrapRank = playerTrap.rank;
    extras.topSpeedTrapTotal = playerTrap.fieldSize;
  }

  const stints = player["tyre-set-history"] ?? [];
  const neutralisedLaps = getNeutralisedLaps(player["per-lap-info"]);
  const stintSummaries: PlayerStintSummary[] = [];
  for (const stint of stints) {
    const laps = stint["stint-length"];
    if (!laps || laps < 1) continue;
    const endWear = getWorstStintEndWear(stint);
    if (endWear <= 0) continue;
    const compound = stint["tyre-set-data"]?.["visual-tyre-compound"];
    if (!compound) continue;
    const green = getGreenFlagWear(stint, neutralisedLaps);
    stintSummaries.push({
      compound,
      laps,
      endWearAvg: endWear,
      greenLaps: green.laps,
      greenWear: green.wear,
    });
  }
  if (stintSummaries.length > 0) extras.stints = stintSummaries;
  const stintLaps = buildPlayerStintLaps(session, player);
  if (stintLaps) extras.stintLaps = stintLaps;

  const fastest = session.records?.fastest;
  if (fastest) {
    extras.purpleSectors = {
      s1: fastest.s1?.["driver-index"] === player.index,
      s2: fastest.s2?.["driver-index"] === player.index,
      s3: fastest.s3?.["driver-index"] === player.index,
    };
  }

  const overtakes = session.overtakes?.records ?? [];
  if (overtakes.length > 0) {
    const name = player["driver-name"];
    extras.overtakesMade = overtakes.filter(
      (record) => record["overtaking-driver-name"] === name,
    ).length;
    extras.overtakesTaken = overtakes.filter(
      (record) => record["overtaken-driver-name"] === name,
    ).length;
  }

  return extras;
}

interface QualifyingExtras {
  qualifyingPosition?: number;
  qualifyingFieldSize?: number;
  poleLapTime?: string;
  poleLapTimeMs?: number;
}

/**
 * Quali-only signals for dashboard rows: where the player finished, and the
 * pole time so a row that isn't P1 can still answer "how far off pole?".
 * Player position comes from final-classification; pole time prefers
 * `records.fastest.lap` (set by the game's P1) and falls back to scanning
 * classification if records is missing on older exports.
 */
function buildQualifyingExtras(
  session: TelemetrySession,
  player: DriverData,
): QualifyingExtras {
  const extras: QualifyingExtras = {};

  const playerPosition = player["final-classification"]?.position;
  if (typeof playerPosition === "number" && playerPosition > 0) {
    extras.qualifyingPosition = playerPosition;
  }

  const drivers = session["classification-data"] ?? [];
  const classifiedDrivers = drivers.filter(
    (d) => d["final-classification"],
  ).length;
  if (classifiedDrivers > 0) {
    extras.qualifyingFieldSize = classifiedDrivers;
  }

  const fastestRecord = session.records?.fastest?.lap;
  const recordedMs =
    typeof fastestRecord?.time === "number" && fastestRecord.time > 0
      ? fastestRecord.time
      : undefined;
  if (recordedMs) {
    extras.poleLapTime = msToLapTime(recordedMs);
    extras.poleLapTimeMs = recordedMs;
  } else {
    // Fallback when records.fastest.lap is missing — pick the leader's best lap.
    const poleDriver = drivers.find(
      (d) => d["final-classification"]?.position === 1,
    );
    const poleMs = classificationBestLapTimeMs(
      poleDriver?.["final-classification"],
    );
    if (poleMs) {
      extras.poleLapTime = msToLapTime(poleMs);
      extras.poleLapTimeMs = poleMs;
    }
  }

  return extras;
}

function buildPlayerRaceResult(
  session: TelemetrySession,
  player: DriverData | undefined,
  fieldSize: number,
): PlayerRaceResult | undefined {
  if (
    !player ||
    !isRaceSessionType(session["session-info"]?.["session-type"])
  ) {
    return undefined;
  }

  const classification = player["final-classification"];
  const stintResult = findStintResult(session, player);
  const position = classification?.position ?? stintResult?.position;
  if (!position) return undefined;

  const totalLaps = getTotalLaps(session, getDrivers(session));
  const playerLaps =
    classification?.["num-laps"] ??
    player["session-history"]?.["num-laps"] ??
    getTimedLapCount(player);
  const lapRatio =
    totalLaps && totalLaps > 0 ? playerLaps / totalLaps : undefined;
  // Saves made before the flag (offline long runs) have no classified best
  // lap; the player's complete history still has the run's real best.
  const bestLapMs = driverBestLapTimeMs(player);

  return {
    position,
    gridPosition:
      classification?.["grid-position"] ?? stintResult?.["grid-position"],
    status:
      classification?.["result-status"] ||
      stintResult?.["result-status"] ||
      undefined,
    points: classification?.points,
    penaltiesTime: classification?.["penalties-time"],
    penaltyCount: classification?.["num-penalties"],
    playerLaps,
    totalLaps,
    lapRatio,
    fieldSize,
    bestLapTime: bestLapMs ? msToLapTime(bestLapMs) : undefined,
    bestLapTimeMs: bestLapMs || undefined,
  };
}

export function buildSessionSummary(
  relativePath: string,
  session?: TelemetrySession,
  fileSize = 0,
): BuiltSessionSummary {
  const parsed = session
    ? resolveSessionMeta(relativePath, session["session-info"])
    : parseFilename(relativePath);
  const slug = toSlug(relativePath);
  const drivers = getDrivers(session);
  const { driver: focusDriver, isSpectator } = findFocusDriver(drivers);
  const sessionInfo = session?.["session-info"];
  const sessionUid = getSessionUid(session);
  const isOnline = sessionInfo?.["network-game"] === 1;
  const aiDifficulty = isOnline ? 0 : (sessionInfo?.["ai-difficulty"] ?? 0);
  const classifiedDriverCount = getClassifiedDriverCount(
    drivers,
    session?.["tyre-stint-history-v2"],
  );
  const onlineDriverCount = getOnlineDriverCount(drivers, isOnline);
  const activeHumanDriverCount = getActiveHumanDriverCount(drivers, isOnline);
  const weather = sessionInfo?.weather;
  // Records carry the fastest lap of the session — if its driver-index matches the
  // player slot, the player set the fastest lap. For uploads/older exports without
  // records, this stays undefined and Fastest Lap King simply excludes the session.
  const fastestLapDriverIndex =
    session?.records?.fastest?.lap?.["driver-index"];
  const playerSetFastestLap =
    focusDriver != null && typeof fastestLapDriverIndex === "number"
      ? fastestLapDriverIndex === focusDriver.index
      : undefined;

  const raceExtras =
    session &&
    focusDriver &&
    !isSpectator &&
    isRaceSessionType(parsed.sessionType)
      ? buildRaceTelemetryExtras(session, focusDriver, isOnline)
      : {};

  let validLapCount = 0;
  let firstLapMs: number | undefined;
  let lapIndicators: ("valid" | "invalid" | "best")[] | undefined;
  let bestLapTime: string | undefined;
  let bestLapTimeMs: number | undefined;

  if (focusDriver) {
    const laps = focusDriver["session-history"]?.["lap-history-data"] ?? [];
    validLapCount = laps.filter(hasCompleteLapTiming).length;
    firstLapMs = laps.find((lap) => lap["lap-time-in-ms"] > 0)?.[
      "lap-time-in-ms"
    ];

    if (
      isQualifyingSessionType(parsed.sessionType) ||
      isTimeTrialSessionType(parsed.sessionType)
    ) {
      const isTimeTrial = isTimeTrialSessionType(parsed.sessionType);
      const recordedBestLapNum =
        focusDriver["session-history"]?.["best-lap-time-lap-num"] ?? -1;
      // Time Trial saves frequently report a bogus best-lap-time-lap-num
      // (e.g. 199 against an 18-lap file) because the game tracks the PB
      // against the ghost slot, not the session-history index. Fall back to
      // scanning the lap history for the fastest valid lap so the dashboard
      // pill always has a number to show.
      let bestLapNum =
        recordedBestLapNum > 0 &&
        recordedBestLapNum <= laps.length &&
        isCompleteValidLap(laps[recordedBestLapNum - 1])
          ? recordedBestLapNum
          : -1;
      if (bestLapNum < 0) {
        let bestMs = Number.POSITIVE_INFINITY;
        for (let i = 0; i < laps.length; i += 1) {
          const lap = laps[i];
          if (isCompleteValidLap(lap) && lap["lap-time-in-ms"] < bestMs) {
            bestMs = lap["lap-time-in-ms"];
            bestLapNum = i + 1;
          }
        }
      }

      lapIndicators = laps
        .filter((lap) => lap["lap-time-in-ms"] > 0)
        .map((lap, index) => {
          const lapNum = index + 1;
          if (lapNum === bestLapNum) return "best" as const;
          return isCompleteValidLap(lap) ? "valid" : "invalid";
        });

      if (bestLapNum > 0) {
        const bestLap = laps[bestLapNum - 1];
        if (bestLap?.["lap-time-in-ms"]) {
          bestLapTime = msToLapTime(bestLap["lap-time-in-ms"]);
          bestLapTimeMs = bestLap["lap-time-in-ms"];
        }
      }

      // Time Trial classification can contain the game's persistent PB/ghost,
      // not a lap completed in this save. Its summaries must stay history-only.
      if (bestLapTimeMs == null && !isTimeTrial) {
        const classification = focusDriver["final-classification"];
        const classifiedBestMs = classificationBestLapTimeMs(classification);
        if (classifiedBestMs > 0) {
          bestLapTimeMs = classifiedBestMs;
          bestLapTime = msToLapTime(classifiedBestMs);
        }
      }
    }
  }

  const qualifyingExtras =
    session &&
    focusDriver &&
    !isSpectator &&
    isQualifyingSessionType(parsed.sessionType)
      ? buildQualifyingExtras(session, focusDriver)
      : {};
  const playerRaceResult =
    session && !isSpectator
      ? buildPlayerRaceResult(session, focusDriver, classifiedDriverCount)
      : undefined;
  const valid = validLapCount > 0 || playerRaceResult != null;

  return {
    summary: {
      relativePath,
      slug,
      ...parsed,
      gameYear:
        typeof session?.["game-year"] === "number"
          ? session["game-year"]
          : undefined,
      packetFormat:
        typeof session?.["packet-format"] === "number"
          ? session["packet-format"]
          : undefined,
      sessionUid,
      validLapCount,
      firstLapMs,
      lapIndicators,
      bestLapTime,
      bestLapTimeMs,
      aiDifficulty,
      isOnline,
      isSpectator,
      spectatedDriver: isSpectator
        ? focusDriver?.["driver-name"] || undefined
        : undefined,
      classifiedDriverCount,
      onlineDriverCount,
      activeHumanDriverCount,
      weather,
      playerSetFastestLap,
      ...raceExtras,
      ...qualifyingExtras,
      playerRaceResult,
      fileSize,
      isAutoSave: isAutoSaveFilename(relativePath),
    },
    valid,
  };
}
