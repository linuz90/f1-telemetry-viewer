import type {
  DriverData,
  RivalEntry,
  SessionSummary,
  TelemetrySession,
} from "../types/telemetry";
import { isRaceSessionType } from "../utils/sessionTypes";
import { driverNameKey, findPlayer } from "../utils/stats/drivers";

interface DriverHistory {
  racesTogether: number;
  usualPaceGapMs: number | null;
  sharedFinishes: { ahead: number; total: number } | null;
}

function validPosition(
  position: number | undefined,
  fieldSize: number | undefined,
): position is number {
  return (
    typeof position === "number" &&
    Number.isSafeInteger(position) &&
    position > 0 &&
    (!fieldSize || position <= fieldSize)
  );
}

function sharedFinish(
  summary: SessionSummary,
  rival: RivalEntry,
): boolean | null {
  const result = summary.playerRaceResult;
  const fieldSize = summary.classifiedDriverCount ?? result?.fieldSize;
  if (
    summary.isOnline !== true ||
    summary.isSpectator ||
    summary.isSynthetic ||
    !isRaceSessionType(summary.sessionType) ||
    rival.isAi !== false ||
    result?.status?.trim().toUpperCase() !== "FINISHED" ||
    rival.status?.trim().toUpperCase() !== "FINISHED" ||
    !validPosition(result.position, fieldSize) ||
    !validPosition(rival.position, fieldSize) ||
    result.position === rival.position
  ) {
    return null;
  }

  const roster = summary.rivals ?? [];
  if (
    driverNameKey(rival.name) !== rival.key ||
    driverNameKey(rival.team) === rival.key ||
    roster.some(
      (entry) =>
        entry !== rival &&
        (driverNameKey(entry.name) === rival.key ||
          entry.key === rival.key ||
          entry.position === result.position ||
          entry.position === rival.position),
    )
  ) {
    return null;
  }

  return result.position < rival.position;
}

/** The race history against the selected driver across the current scope. */
export function buildDriverHistory(
  session: TelemetrySession,
  driver: DriverData,
  scoped: readonly SessionSummary[],
): DriverHistory {
  const key = driverNameKey(driver["driver-name"]);
  const player = findPlayer(session);
  const namesake = (session["classification-data"] ?? []).some(
    (d) => d.index !== driver.index && driverNameKey(d["driver-name"]) === key,
  );
  if (player?.index === driver.index || namesake) {
    return { racesTogether: 0, usualPaceGapMs: null, sharedFinishes: null };
  }

  const participant = driver["participant-data"];
  const canCompareFinishes =
    player != null &&
    session["session-info"]["network-game"] === 1 &&
    participant?.["show-online-names"] === true &&
    participant["ai-controlled"] === false &&
    key !== "" &&
    key !== driverNameKey(driver.team) &&
    // Hidden drivers can be written as their constructor and car number.
    !/\s#\d+$/.test(key);

  let racesTogether = 0;
  let paceSamples = 0;
  let paceDeltaSum = 0;
  let ahead = 0;
  const finishIds = new Set<string>();
  for (const summary of scoped) {
    const rival = summary.rivals?.find((entry) => entry.key === key);
    if (!rival) continue;

    racesTogether++;
    const delta = rival.compoundMatchedPaceDeltaMs;
    if (typeof delta === "number") {
      paceSamples++;
      paceDeltaSum += delta;
    }

    if (!canCompareFinishes) continue;
    const id = summary.sessionUid
      ? `uid:${summary.sessionUid}`
      : `slug:${summary.slug}`;
    if (finishIds.has(id)) continue;
    const finishedAhead = sharedFinish(summary, rival);
    if (finishedAhead == null) continue;
    finishIds.add(id);
    if (finishedAhead) ahead++;
  }

  return {
    racesTogether,
    usualPaceGapMs: paceSamples ? paceDeltaSum / paceSamples : null,
    sharedFinishes:
      finishIds.size >= 2 ? { ahead, total: finishIds.size } : null,
  };
}
