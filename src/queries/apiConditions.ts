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
 * The weather and clock for a lap API whose session response has none, as Pits
 * n' Giggles' has. Both sources are optional: without them the recording opens
 * as one that never recorded them.
 */
export async function fetchApiConditions<
  T extends Omit<LapRecordingManifest, "drivers">,
>(
  session: T,
  environmentUrl: string,
  loadSession: (slug: string) => Promise<TelemetrySession>,
): Promise<T> {
  // The viewer's own server has already sent all the file and its session hold.
  if (session.weather || session.weatherLog) return session;
  const [environment, paired] = await Promise.all([
    fetchOptionalJson<RecordedEnvironment>(environmentUrl),
    session.sessionSlug
      ? loadSession(session.sessionSlug).catch(() => undefined)
      : undefined,
  ]);
  return withRecordingConditions(session, environment, paired);
}
