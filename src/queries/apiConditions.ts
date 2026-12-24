// Apart from the other queries so Node tests can import it: no `import.meta`.
import type { TelemetrySession } from "../types/telemetry";
import {
  withRecordingConditions,
  type RecordedEnvironment,
} from "../utils/lapRecording/reader";
import type { LapRecordingManifest } from "../utils/lapRecording/types";

/** A response's JSON, or undefined for any failure or a host's SPA page. */
async function fetchOptionalJson<T>(url: string): Promise<T | undefined> {
  try {
    const res = await fetch(url);
    const isJson = res.headers
      .get("content-type")
      ?.includes("application/json");
    return res.ok && isJson ? ((await res.json()) as T) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The weather and clock a lap API's session response lacks. Both sources are
 * optional: without them the recording opens unlit by them.
 */
export async function fetchApiConditions<
  T extends Omit<LapRecordingManifest, "drivers">,
>(session: T, environmentUrl: string, sessionsUrl: string): Promise<T> {
  const [environment, paired] = await Promise.all([
    session.weatherLog
      ? undefined
      : fetchOptionalJson<RecordedEnvironment>(environmentUrl),
    session.sessionSlug &&
    (session.weather === undefined || session.timeOfDay === undefined)
      ? fetchOptionalJson<TelemetrySession>(
          `${sessionsUrl}/${session.sessionSlug}`,
        )
      : undefined,
  ]);
  return withRecordingConditions(session, environment, paired);
}
