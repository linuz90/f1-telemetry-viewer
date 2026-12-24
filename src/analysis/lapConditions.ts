import type { LapContext } from "./lapTelemetryAnalysis";
import type {
  LapRecordingManifest,
  LapTrace,
} from "../utils/lapRecording/types";
import { isRaceSessionType } from "../utils/sessionTypes";
import { isWetCompound } from "./trackStrategyCompounds";

export const isRain = (weather: string) => /rain|storm/i.test(weather);

/** The last entry at or before a frame, or the first for an earlier frame. */
function inForce<T extends { frame: number }>(log: T[], frame: number): T {
  return log.filter((entry) => entry.frame <= frame).at(-1) ?? log[0];
}

/**
 * The game's clock when a lap began, and its weather, as far as the recording
 * tells. Without a record through the session there is only the save's clock and
 * weather, both from the moment it was written, so a race's first lap can be an
 * hour and a shower away from them.
 */
export function lapConditions(
  manifest: Pick<
    LapRecordingManifest,
    "type" | "drivers" | "timeOfDay" | "weather" | "weatherLog" | "clockLog"
  >,
  ref: { driverIndex: number; lapNumber: number },
  frames?: LapTrace["frame_id"],
  distances?: LapTrace["lap_distance"],
): Pick<LapContext, "timeOfDay" | "clockMarks" | "weather"> {
  const laps =
    manifest.drivers.find((driver) => driver.index === ref.driverIndex)?.laps ??
    [];
  // The game's clock runs in real time, so this lap and the ones after it
  // take it back to the start. Time spent in the garage isn't in any lap, so
  // a qualifying lap can still read some minutes late, never early.
  const driven = (rows: typeof laps, from = 0) =>
    rows.reduce(
      (sum, lap) => (lap.lapNumber >= from ? sum + (lap.lapTime ?? 0) : sum),
      0,
    );
  let sinceMs = driven(laps, ref.lapNumber);
  // A race starts everyone together and is saved when it ends, long after a
  // retired car's last lap.
  if (isRaceSessionType(manifest.type)) {
    const longest = manifest.drivers
      .map((driver) => driver.laps)
      .reduce(
        (best, rows) => (driven(rows) > driven(best) ? rows : best),
        laps,
      );
    const first = Math.min(...longest.map((lap) => lap.lapNumber));
    const before = laps.filter(
      (lap) => lap.lapNumber < ref.lapNumber && lap.lapTime,
    );
    // Counted from the start when every lap since then is there, otherwise
    // back from the end over the laps this car didn't do.
    if (before.length === ref.lapNumber - first)
      sinceMs = driven(longest) - driven(before);
    else
      sinceMs += driven(
        longest,
        Math.max(ref.lapNumber, ...laps.map((lap) => lap.lapNumber)) + 1,
      );
  }
  const saved = manifest.timeOfDay;
  return {
    timeOfDay:
      recordedTime() ??
      (saved === undefined
        ? undefined
        : (((saved - sinceMs / 60_000) % 1440) + 1440) % 1440),
    weather: lapWeather(),
    ...(manifest.clockLog &&
      frames &&
      distances && { clockMarks: marks(manifest.clockLog) }),
  };

  /** Where in the lap each recorded minute began. */
  function marks(log: NonNullable<typeof manifest.clockLog>) {
    return log.flatMap(({ frame, timeOfDay }) => {
      const i = frames!.findIndex((f) => f >= frame);
      return i < 0 ? [] : [{ distance: distances![i], timeOfDay }];
    });
  }

  function recordedTime() {
    const start = frames?.find(Number.isFinite);
    if (!manifest.clockLog || start === undefined) return undefined;
    return inForce(manifest.clockLog, start).timeOfDay;
  }

  function lapWeather() {
    const log = manifest.weatherLog;
    const middle = frames?.[frames.length >> 1];
    if (log?.length && middle !== undefined && Number.isFinite(middle))
      return inForce(log, middle).weather;
    // Only the save's weather is known. Tyres for the other kind of road say
    // it had changed since, and then this lap's is not recorded.
    const { weather } = manifest;
    const compound = laps.find(
      (lap) => lap.lapNumber === ref.lapNumber,
    )?.tyreCompound;
    if (!weather || !compound || compound === "Unknown") return weather;
    return isWetCompound(compound) === isRain(weather) ? weather : undefined;
  }
}
