import JSZip from "jszip";
import { deduplicateSessions } from "../utils/deduplicateSessions";
import type { SessionSummary, TelemetrySession } from "../types/telemetry";
import {
  buildRecordingPairing,
  openLapRecording,
  readEmbeddedSession,
  recordingPairKey,
  resolvePairKey,
  type OpenedLapRecording,
} from "../utils/lapRecording/reader";
import type { RecordingPairing } from "../utils/lapRecording/types";
import { toSlug } from "../utils/parseFilename";
import { buildSessionSummary } from "../utils/sessionSummary";

export type LoadedSessionSummary = SessionSummary & { fileSize: number };

export interface LoadedRecordingFile {
  fileName: string;
  data: Uint8Array | Blob;
}

export interface LoadResult {
  sessions: LoadedSessionSummary[];
  sessionData: Map<string, TelemetrySession>;
  /**
   * Recording context from every parsed session JSON, including ones dedupe
   * hides: their recordings hold the only complete laps of restarted runs.
   */
  pairings: Map<string, RecordingPairing>;
  recordingFiles: LoadedRecordingFile[];
}

function addPairing(
  pairings: Map<string, RecordingPairing>,
  fileName: string,
  json: TelemetrySession,
) {
  pairings.set(
    recordingPairKey(fileName),
    buildRecordingPairing(fileName, json),
  );
}

/** Open uploaded `.pngt` files, pairing each with a session from the same load. */
export async function openLoadedRecordings(
  files: readonly LoadedRecordingFile[],
  pairings: ReadonlyMap<string, RecordingPairing>,
): Promise<Map<string, OpenedLapRecording>> {
  const store = new Map<string, OpenedLapRecording>();
  const recordingKeys = new Set(
    files.map((file) => recordingPairKey(file.fileName)),
  );
  for (const file of files) {
    try {
      const key = resolvePairKey(
        file.fileName,
        (candidate) => pairings.has(candidate),
        recordingKeys,
      );
      const recording = await openLapRecording(file.data, {
        fileName: file.fileName,
        pairing: key ? pairings.get(key) : undefined,
      });
      store.set(recording.manifest.id, recording);
    } catch {
      // Skip recordings this viewer cannot read (partial writes, new formats)
    }
  }
  return store;
}

/**
 * Sessions embedded in all-in-one `.pngt` saves. `loadedSlugs` holds the
 * sessions already read from valid `.json` files: a save written both ways
 * keeps its JSON, as on the server, and two saves sharing a name (one per
 * folder of a zip) keep the first. Their laps pair with the embedded session
 * in `openLapRecording()`.
 */
export async function loadEmbeddedSessions(
  files: readonly LoadedRecordingFile[],
  loadedSlugs: ReadonlySet<string>,
): Promise<Pick<LoadResult, "sessions" | "sessionData">> {
  const sessions: LoadedSessionSummary[] = [];
  const sessionData = new Map<string, TelemetrySession>();
  for (const file of files) {
    const slug = toSlug(file.fileName);
    if (loadedSlugs.has(slug) || sessionData.has(slug)) continue;
    try {
      const text = await readEmbeddedSession(file.data);
      if (!text) continue;
      const json = JSON.parse(text) as TelemetrySession;
      const { summary, valid } = buildSessionSummary(
        file.fileName,
        json,
        new Blob([text]).size,
      );
      if (valid) {
        sessions.push(summary as LoadedSessionSummary);
        sessionData.set(summary.slug, json);
      }
    } catch {
      // Skip recordings this viewer cannot read (partial writes, new formats)
    }
  }
  return { sessions, sessionData };
}

function sortByDateDesc(sessions: SessionSummary[]) {
  sessions.sort(
    (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
  );
}

export async function loadZipFile(file: File): Promise<LoadResult> {
  const zip = await JSZip.loadAsync(file);

  const sessions: LoadedSessionSummary[] = [];
  const sessionData = new Map<string, TelemetrySession>();
  const pairings = new Map<string, RecordingPairing>();
  const recordingFiles: LoadedRecordingFile[] = [];

  const jsonEntries: [string, JSZip.JSZipObject][] = [];
  const recordingEntries: [string, JSZip.JSZipObject][] = [];
  zip.forEach((relativePath, entry) => {
    if (entry.dir) return;
    if (relativePath.endsWith(".json")) {
      jsonEntries.push([relativePath, entry]);
    } else if (relativePath.endsWith(".pngt")) {
      recordingEntries.push([relativePath, entry]);
    }
  });
  for (const [relativePath, entry] of recordingEntries) {
    try {
      recordingFiles.push({
        fileName: relativePath,
        data: await entry.async("uint8array"),
      });
    } catch {
      // A member the zip cannot extract is skipped like an unreadable recording.
    }
  }

  for (const [relativePath, entry] of jsonEntries) {
    try {
      const text = await entry.async("text");
      const json = JSON.parse(text) as TelemetrySession;
      addPairing(pairings, relativePath, json);
      const { summary, valid } = buildSessionSummary(
        relativePath,
        json,
        new Blob([text]).size,
      );
      if (valid) {
        sessions.push(summary as LoadedSessionSummary);
        sessionData.set(summary.slug, json);
      }
    } catch {
      // Skip files that can't be parsed
    }
  }

  const embedded = await loadEmbeddedSessions(
    recordingFiles,
    new Set(sessions.map((session) => session.slug)),
  );
  sessions.push(...embedded.sessions);
  for (const [slug, data] of embedded.sessionData) sessionData.set(slug, data);

  const deduplicated = deduplicateSessions(sessions);
  // Remove session data for deduplicated entries
  const keptSlugs = new Set(deduplicated.map((s) => s.slug));
  for (const s of sessions) {
    if (!keptSlugs.has(s.slug)) sessionData.delete(s.slug);
  }

  sortByDateDesc(deduplicated);
  return { sessions: deduplicated, sessionData, pairings, recordingFiles };
}

/** Session JSON files, and the all-in-one saves dropped beside them. */
export async function loadJsonFiles(
  files: File[],
  recordings: readonly LoadedRecordingFile[] = [],
): Promise<LoadResult> {
  const sessions: LoadedSessionSummary[] = [];
  const sessionData = new Map<string, TelemetrySession>();
  const pairings = new Map<string, RecordingPairing>();

  for (const file of files) {
    try {
      const text = await file.text();
      const json = JSON.parse(text) as TelemetrySession;
      addPairing(pairings, file.name, json);
      const { summary, valid } = buildSessionSummary(
        file.name,
        json,
        file.size,
      );
      if (valid) {
        sessions.push(summary as LoadedSessionSummary);
        sessionData.set(summary.slug, json);
      }
    } catch {
      // Skip files that can't be parsed
    }
  }

  const embedded = await loadEmbeddedSessions(
    recordings,
    new Set(sessions.map((session) => session.slug)),
  );
  sessions.push(...embedded.sessions);
  for (const [slug, data] of embedded.sessionData) sessionData.set(slug, data);

  const deduplicated = deduplicateSessions(sessions);
  const keptSlugs = new Set(deduplicated.map((s) => s.slug));
  for (const s of sessions) {
    if (!keptSlugs.has(s.slug)) sessionData.delete(s.slug);
  }

  sortByDateDesc(deduplicated);
  return { sessions: deduplicated, sessionData, pairings, recordingFiles: [] };
}
