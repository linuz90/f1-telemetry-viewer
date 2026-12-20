import type {
  DriverData,
  FinalClassification,
  TelemetrySession,
  TyreStintHistoryV2Entry,
} from "../../types/telemetry";
import {
  isRaceSession as isRaceTelemetrySession,
  isTimeTrialSessionType,
} from "../sessionTypes";
import { getBestLapTime } from "./laps";
import { getDriverStints } from "./tyres";

export function classificationBestLapTimeMs(
  classification: FinalClassification | null | undefined,
): number {
  const newerField = classification?.["best-lap-time-ms"];
  if (typeof newerField === "number" && newerField > 0) return newerField;

  const legacyField = classification?.["best-lap-time-in-ms"];
  return typeof legacyField === "number" && legacyField > 0 ? legacyField : 0;
}

/** Prefer the official race/quali result because remote histories may be sparse. */
export function driverBestLapTimeMs(driver: DriverData): number {
  return (
    classificationBestLapTimeMs(driver["final-classification"]) ||
    getBestLapTime(driver["session-history"]["lap-history-data"])
  );
}

/**
 * Session-aware best lap for current-run UI.
 *
 * Time Trial final classification can contain the game's persistent PB/ghost
 * rather than a lap completed in this save, so only its complete history can
 * establish a current-run time. Race and qualifying classification remains the
 * authoritative fallback for sparse remote drivers.
 */
export function sessionDriverBestLapTimeMs(
  session: TelemetrySession,
  driver: DriverData,
): number {
  return isTimeTrialSessionType(session["session-info"]["session-type"])
    ? getBestLapTime(driver["session-history"]["lap-history-data"])
    : driverBestLapTimeMs(driver);
}

/**
 * Identity key for a driver name across sessions (the rivals roster, ⌘K, the
 * Results driver panel). NFKC and collapsed whitespace, because online names
 * can carry non-breaking spaces that read the same.
 */
export function driverNameKey(name: string | undefined): string {
  return (name ?? "")
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

/**
 * The driver's row in `tyre-stint-history-v2`, which keeps a result status
 * and position for saves with no final classification (a retirement saved
 * before the flag).
 */
export function findStintResult(
  session: TelemetrySession,
  driver: DriverData,
): TyreStintHistoryV2Entry | undefined {
  const entries = session["tyre-stint-history-v2"] ?? [];
  // The car index first: hidden online names can repeat ("Ferrari" twice).
  const byIndex = entries.find((entry) => entry.index === driver.index);
  if (byIndex) return byIndex;
  const name = driver["driver-name"];
  const namesakes = (session["classification-data"] ?? []).filter(
    (d) => d["driver-name"] === name,
  );
  const byName = entries.filter(
    (entry) => entry.index == null && entry.name === name,
  );
  return namesakes.length === 1 && byName.length === 1 ? byName[0] : undefined;
}

/** The driver with the exporter's v2 stints filled in when their own stint
 *  history is empty (older saves), so the strip, the drawer and the lap
 *  charts all read the same stops. */
export function withStintFallback(
  session: TelemetrySession,
  driver: DriverData,
): DriverData {
  if (getDriverStints(driver).length > 0) return driver;
  const v2 = findStintResult(session, driver)?.["tyre-stint-history"];
  return v2?.length ? { ...driver, "tyre-set-history": v2 } : driver;
}

/**
 * A rival who races with Restricted telemetry: the game sends their car
 * status and damage as Unknown or made-up values, so compounds, wear,
 * damage and ERS are not real. Exporters name the setting in either place.
 */
export function isRestrictedTelemetry(driver: DriverData): boolean {
  const setting =
    driver["telemetry-settings"] ??
    driver["participant-data"]?.["telemetry-setting"];
  return setting?.trim().toLowerCase() === "restricted";
}

export function findPlayer(session: TelemetrySession): DriverData | undefined {
  return session["classification-data"]?.find((d) => d["is-player"]);
}

/** Find the default focused driver: player > P1 finisher > driver with most laps */
export function findFocusedDriver(
  session: TelemetrySession,
): DriverData | undefined {
  const drivers = session["classification-data"] ?? [];

  // 1. Player
  const player = drivers.find((d) => d["is-player"]);
  if (player) return player;

  // 2. P1 finisher
  const p1 = drivers.find((d) => d["final-classification"]?.position === 1);
  if (p1) return p1;

  // 3. Driver with most valid laps
  let best: DriverData | undefined;
  let maxLaps = 0;
  for (const d of drivers) {
    const count = d["session-history"]["lap-history-data"].filter(
      (l) => l["lap-time-in-ms"] > 0,
    ).length;
    if (count > maxLaps) {
      maxLaps = count;
      best = d;
    }
  }
  return best;
}

/** Check if a session is a race (vs qualifying) */
export function isRaceSession(session: TelemetrySession): boolean {
  return isRaceTelemetrySession(session);
}

/** Find the race winner (P1 finisher) */
export function findRaceWinner(
  session: TelemetrySession,
): DriverData | undefined {
  return session["classification-data"]?.find(
    (d) => d["final-classification"]?.position === 1,
  );
}

/** Find the closest rival (±1 position from player) */
export function findClosestRival(
  session: TelemetrySession,
  playerPosition: number,
): DriverData | undefined {
  const drivers = session["classification-data"] ?? [];
  // Prefer the driver just ahead (position - 1), fall back to behind
  return (
    drivers.find(
      (d) => d["final-classification"]?.position === playerPosition - 1,
    ) ??
    drivers.find(
      (d) => d["final-classification"]?.position === playerPosition + 1,
    )
  );
}

/** Find the driver who set the fastest lap (from session records) */
export function findFastestLapDriver(
  session: TelemetrySession,
): DriverData | undefined {
  const driverIndex = session.records?.fastest?.lap?.["driver-index"];
  if (driverIndex == null) return undefined;
  return session["classification-data"]?.find((d) => d.index === driverIndex);
}
