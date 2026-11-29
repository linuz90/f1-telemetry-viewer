/**
 * Shared filename parsing utilities for P&G telemetry files.
 * Used by both the Vite plugin (Node) and the zip loader (browser).
 * No `path` module dependency — works in all environments.
 */

/**
 * Get the basename of a file path without extension. A session is a `.json`,
 * or an all-in-one `.pngt` embedding one, so both name the same slug.
 */
function basename(filepath: string): string {
  const name = filepath.split("/").pop() ?? filepath;
  return name.replace(/\.(json|pngt)$/, "");
}

/** Convert a telemetry filename to a URL-safe slug */
export function toSlug(filename: string): string {
  return basename(filename).toLowerCase().replace(/_/g, "-");
}

/**
 * Detect Pits n' Giggles periodic "just-in-case" auto-saves.
 *
 * P&G writes a snapshot every ~N minutes during a session as a safety net so
 * data isn't lost if the game crashes. Those filenames contain a
 * `Just_in_case` token between the track name and the date, e.g.
 *   `Race_Silverstone_Just_in_case_2026_05_01_18_22_10.json`
 *
 * We detect this purely from the filename so it works in every environment
 * (Vite plugin, prod server, zip upload, demo) without touching the JSON.
 */
export function isAutoSaveFilename(filename: string): boolean {
  return /(^|_)just_in_case(_|$)/i.test(basename(filename));
}

/**
 * Parses a P&G telemetry filename into structured metadata.
 * Pattern: [SessionType]_[Track]_[YYYY]_[MM]_[DD]_[HH]_[mm]_[ss].json
 */
export function parseFilename(filename: string) {
  const base = basename(filename);
  const parts = base.split("_");

  // Last 6 parts are always the datetime
  const dateParts = parts.slice(-6);
  const date = `${dateParts[0]}-${dateParts[1]}-${dateParts[2]}T${dateParts[3]}:${dateParts[4]}:${dateParts[5]}`;

  // Everything before the date is session type + track (+ optional modifiers)
  const prefix = parts.slice(0, -6);

  let sessionType: string;
  let trackStart: number;

  if (prefix[0] === "One" && prefix[1] === "Shot") {
    sessionType = "One Shot Qualifying";
    trackStart = 3;
  } else if (prefix[0] === "Short") {
    sessionType = "Short Qualifying";
    trackStart = 2;
  } else if (prefix[0] === "Time" && prefix[1] === "Trial") {
    sessionType = "Time Trial";
    trackStart = 2;
  } else if (prefix[0] === "Race" && /^\d+$/.test(prefix[1] ?? "")) {
    sessionType = `Race ${prefix[1]}`;
    trackStart = 2;
  } else {
    sessionType = prefix[0];
    trackStart = 1;
  }

  const track = prefix[trackStart] ?? "Unknown";

  return { sessionType, track, date };
}

/**
 * Resolve final session metadata by combining filename-derived date with the
 * canonical `track-id` / `session-type` from the telemetry JSON when available.
 *
 * Filenames only preserve the date reliably — track names get chopped when they
 * contain spaces (e.g. `Race_Abu_Dhabi_Manual_...` → "Abu") and trailing
 * modifiers like `_Manual` get mistaken for track name parts. The in-JSON
 * `session-info.track-id` is the game's own display name, so we prefer it.
 */
export function resolveSessionMeta(
  filename: string,
  sessionInfo?: {
    "track-id"?: unknown;
    "session-type"?: unknown;
    formula?: unknown;
  },
): { sessionType: string; track: string; formula?: string; date: string } {
  const parsed = parseFilename(filename);
  const rawTrack = sessionInfo?.["track-id"];
  const rawType = sessionInfo?.["session-type"];
  const track =
    typeof rawTrack === "string" && rawTrack.length > 0
      ? rawTrack.replace(/_/g, " ")
      : parsed.track;
  const sessionType =
    typeof rawType === "string" && rawType.length > 0
      ? rawType
      : parsed.sessionType;
  const formula =
    typeof sessionInfo?.formula === "string" ? sessionInfo.formula : undefined;
  return { sessionType, track, formula, date: parsed.date };
}
