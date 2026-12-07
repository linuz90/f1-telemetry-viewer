import { readFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import {
  buildRecordingPairing,
  LAP_MANIFEST_CACHE_VERSION,
  openLapArchive,
  openLapRecording,
  recordingPairKey,
  resolvePairKey,
  stringifyLapTrace,
  summarizeLapRecording,
  type LapArchive,
} from "../utils/lapRecording/reader.ts";
import {
  LAP_RECORDING_EXTENSION,
  type LapRecordingManifest,
  type LapRecordingSummary,
  type LapTrace,
  type RecordingPairing,
} from "../utils/lapRecording/types.ts";
import {
  cacheOverlapsProtectedRoots,
  collectCandidateStats,
  discoverTelemetryFiles,
  isSafeRelativePath,
  openIndexedFile,
  type CandidateStat,
} from "./session-summary-index-files.ts";
import {
  cacheSignaturesEqual,
  defaultIndexFile,
  isFileSignature,
  isRecord,
  telemetryRootHash,
  writePersistedIndex,
  type FileSignature,
} from "./session-summary-index-storage.ts";

/**
 * Index of Pits n' Giggles lap recordings (`*.pngt`), persisted beside the
 * session summary index.
 *
 * Deliberately separate from the session summary index: recordings stay
 * reachable even when `deduplicateSessions` hides their session (the only
 * complete qualifying laps in the first beta corpus sit in hidden restart
 * runs), and neither `SessionSummary` nor its cache version changes.
 *
 * Opening a recording takes milliseconds when the exporter stored each lap's
 * coverage, but older files decode every lap's trace: hundreds of them took
 * about 14 s on an M5 Pro. Manifests persist so a restart re-reads only new
 * or changed files.
 */
const OPEN_ARCHIVE_LIMIT = 4;
/** The persisted envelope; manifests carry `LAP_MANIFEST_CACHE_VERSION`. */
const LAP_INDEX_FORMAT_VERSION = 1;

export interface LapRecordingIndex {
  list(): Promise<LapRecordingSummary[]>;
  manifest(slug: string): Promise<LapRecordingManifest | undefined>;
  lap(
    slug: string,
    driverIndex: number,
    lapNumber: number,
  ): Promise<LapTrace | undefined>;
}

/** What the index persists per recording: enough to tell it is unchanged. */
interface PersistedRecording {
  signature: FileSignature;
  pairingPath?: string;
  pairingSignature?: FileSignature;
  manifest: LapRecordingManifest;
}

interface IndexedRecording extends PersistedRecording {
  relativePath: string;
  summary: LapRecordingSummary;
}

interface PairingEntry {
  signature: FileSignature;
  pairing?: RecordingPairing;
}

function isOptionalSignature(value: unknown): boolean {
  return value === undefined || isFileSignature(value);
}

/** The persisted recordings, or undefined when the file is stale or malformed. */
function readPersistedRecordings(
  raw: string,
  rootHash: string,
): Map<string, IndexedRecording> | undefined {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (
    !isRecord(value) ||
    value.formatVersion !== LAP_INDEX_FORMAT_VERSION ||
    value.summaryVersion !== LAP_MANIFEST_CACHE_VERSION ||
    value.rootHash !== rootHash ||
    !Array.isArray(value.entries)
  ) {
    return undefined;
  }
  const recordings = new Map<string, IndexedRecording>();
  for (const tuple of value.entries) {
    if (!Array.isArray(tuple) || tuple.length !== 2) return undefined;
    const [relativePath, entry] = tuple;
    if (
      typeof relativePath !== "string" ||
      !isSafeRelativePath(relativePath, LAP_RECORDING_EXTENSION) ||
      !isRecord(entry) ||
      !isFileSignature(entry.signature) ||
      !(
        entry.pairingPath === undefined ||
        (typeof entry.pairingPath === "string" &&
          isSafeRelativePath(entry.pairingPath))
      ) ||
      !isOptionalSignature(entry.pairingSignature) ||
      !isRecord(entry.manifest) ||
      typeof entry.manifest.id !== "string" ||
      !Array.isArray(entry.manifest.drivers)
    ) {
      return undefined;
    }
    // Written by this index from `openLapRecording`; the version check above
    // keeps its shape current, and a hand-edited or corrupt manifest that
    // cannot be summarized rejects the whole file below.
    const manifest = entry.manifest as unknown as LapRecordingManifest;
    let summary: LapRecordingSummary;
    try {
      summary = summarizeLapRecording(manifest);
    } catch {
      return undefined;
    }
    recordings.set(relativePath, {
      relativePath,
      signature: entry.signature,
      pairingPath: entry.pairingPath,
      pairingSignature: entry.pairingSignature as FileSignature | undefined,
      manifest,
      summary,
    });
  }
  return recordings;
}

export function createLapRecordingIndex(options: {
  telemetryDir: string;
  /** Defaults to `.cache/f1-telemetry-viewer/` under the working directory. */
  indexFile?: string;
  /** Folders the cache must never be written into, besides `telemetryDir`. */
  cacheExclusionRoots?: readonly string[];
  logger?: Pick<Console, "info" | "warn">;
}): LapRecordingIndex {
  const telemetryRoot = options.telemetryDir;
  const logger = options.logger ?? console;
  const rootHash = telemetryRootHash(resolve(telemetryRoot));
  const indexFile = resolve(
    options.indexFile ?? defaultIndexFile("lap-index", rootHash),
  );
  let recordings = new Map<string, IndexedRecording>();
  let bySlug = new Map<string, IndexedRecording>();
  const pairings = new Map<string, PairingEntry>();
  const failed = new Map<string, FileSignature>();
  let refreshPromise: Promise<void> | undefined;
  let scannedOnce = false;
  let cacheLoadAttempted = false;
  let persistenceDisabled = false;
  // A comparison reads laps from up to four recordings; keep a few archives
  // open (lap reads only, no manifest scan) and share in-flight opens.
  const openArchives = new Map<string, Promise<LapArchive | undefined>>();

  async function readIndexed(
    relativePath: string,
    extension: string,
  ): Promise<Buffer | undefined> {
    const file = await openIndexedFile(telemetryRoot, relativePath, extension);
    if (!file) return undefined;
    try {
      return await file.handle.readFile();
    } finally {
      await file.handle.close().catch(() => undefined);
    }
  }

  /**
   * The paired session's data. `settled` is false when the file could not be
   * opened this time (permissions, a mid-swap), so nothing caches or persists
   * the miss and the next refresh retries; unparseable content stays settled.
   */
  async function loadPairing(
    candidate: CandidateStat | undefined,
  ): Promise<{ pairing?: RecordingPairing; settled: boolean }> {
    if (!candidate?.signature) return { settled: true };
    const cached = pairings.get(candidate.relativePath);
    if (cached && cacheSignaturesEqual(cached.signature, candidate.signature)) {
      return { pairing: cached.pairing, settled: true };
    }
    const unreadable = () =>
      logger.warn(
        `Unable to read the session paired with a lap recording: ${candidate.relativePath}`,
      );
    const raw = await readIndexed(candidate.relativePath, ".json").catch(
      () => undefined,
    );
    if (!raw) {
      unreadable();
      return { settled: false };
    }
    let pairing: RecordingPairing | undefined;
    try {
      pairing = buildRecordingPairing(
        candidate.relativePath,
        JSON.parse(raw.toString("utf8")),
      );
    } catch {
      unreadable();
    }
    pairings.set(candidate.relativePath, {
      signature: candidate.signature,
      pairing,
    });
    return { pairing, settled: true };
  }

  /** Seeds the index from disk once, so a restart re-reads only what changed. */
  async function loadPersisted(): Promise<void> {
    cacheLoadAttempted = true;
    const protectedRoots = [
      resolve(telemetryRoot),
      ...(options.cacheExclusionRoots ?? []).map((root) => resolve(root)),
    ];
    if (await cacheOverlapsProtectedRoots(indexFile, protectedRoots)) {
      persistenceDisabled = true;
      logger.warn(
        "Lap recording cache overlaps protected data; continuing in memory",
      );
      return;
    }
    let raw: string;
    try {
      raw = await readFile(indexFile, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        logger.warn("Unable to read the lap recording index; rebuilding it");
      }
      return;
    }
    const loaded = readPersistedRecordings(raw, rootHash);
    if (loaded) recordings = loaded;
    else logger.warn("Ignoring an incompatible lap recording index");
  }

  async function persist(next: ReadonlyMap<string, IndexedRecording>) {
    try {
      await writePersistedIndex<PersistedRecording>({
        indexFile,
        formatVersion: LAP_INDEX_FORMAT_VERSION,
        summaryVersion: LAP_MANIFEST_CACHE_VERSION,
        rootHash,
        entries: new Map(
          [...next].map(
            ([
              path,
              { signature, pairingPath, pairingSignature, manifest },
            ]) => [
              path,
              { signature, pairingPath, pairingSignature, manifest },
            ],
          ),
        ),
      });
    } catch {
      // A read-only cache folder degrades to memory, as the session index does.
      persistenceDisabled = true;
      logger.warn(
        "Unable to persist the lap recording index; continuing in memory",
      );
    }
  }

  async function performRefresh(): Promise<void> {
    const startedAt = performance.now();
    if (!cacheLoadAttempted) await loadPersisted();
    const discovered = await discoverTelemetryFiles(telemetryRoot, [
      LAP_RECORDING_EXTENSION,
      ".json",
    ]);
    const recordingPaths = discovered.filter((path) =>
      path.endsWith(LAP_RECORDING_EXTENSION),
    );
    const sessionPaths = recordingPaths.length
      ? discovered.filter((path) => path.endsWith(".json"))
      : [];
    const onInspectError = (relativePath: string) =>
      logger.warn(`Unable to inspect telemetry file: ${relativePath}`);

    // Pair by normalized base name, preferring the JSON in a `race-info`
    // folder beside the recording's `telemetry` folder when names repeat.
    const sessionsByKey = new Map<string, string[]>();
    for (const sessionPath of sessionPaths) {
      const key = recordingPairKey(basename(sessionPath));
      sessionsByKey.set(key, [...(sessionsByKey.get(key) ?? []), sessionPath]);
    }
    const recordingKeys = new Set(
      recordingPaths.map((path) => recordingPairKey(basename(path))),
    );
    const pairedSessionPaths = new Map<string, string>();
    for (const recordingPath of recordingPaths) {
      const key = resolvePairKey(
        basename(recordingPath),
        (candidate) => sessionsByKey.has(candidate),
        recordingKeys,
      );
      const candidates = (key && sessionsByKey.get(key)) || [];
      const dayFolder = dirname(dirname(recordingPath));
      const match =
        candidates.find((path) => dirname(dirname(path)) === dayFolder) ??
        candidates[0];
      if (match) pairedSessionPaths.set(recordingPath, match);
    }

    const [recordingStats, sessionStats] = await Promise.all([
      collectCandidateStats(
        telemetryRoot,
        recordingPaths,
        onInspectError,
        LAP_RECORDING_EXTENSION,
      ),
      collectCandidateStats(
        telemetryRoot,
        [...new Set(pairedSessionPaths.values())],
        onInspectError,
        ".json",
      ),
    ]);
    const sessionStatByPath = new Map(
      sessionStats.map((stat) => [stat.relativePath, stat]),
    );

    const next = new Map<string, IndexedRecording>();
    let parsed = 0;
    for (const stat of recordingStats) {
      if (stat.state !== "regular" || !stat.signature) continue;
      const pairingPath = pairedSessionPaths.get(stat.relativePath);
      const pairingStat = pairingPath
        ? sessionStatByPath.get(pairingPath)
        : undefined;
      const previous = recordings.get(stat.relativePath);
      if (
        previous &&
        cacheSignaturesEqual(previous.signature, stat.signature) &&
        previous.pairingPath === pairingPath &&
        (!pairingStat?.signature ||
          (previous.pairingSignature &&
            cacheSignaturesEqual(
              previous.pairingSignature,
              pairingStat.signature,
            )))
      ) {
        next.set(stat.relativePath, previous);
        continue;
      }
      const failedSignature = failed.get(stat.relativePath);
      if (
        failedSignature &&
        cacheSignaturesEqual(failedSignature, stat.signature)
      ) {
        continue;
      }

      // A read error says nothing about the file, so it stays out of `failed`
      // and the next refresh retries it.
      const raw = await readIndexed(
        stat.relativePath,
        LAP_RECORDING_EXTENSION,
      ).catch(() => undefined);
      if (!raw) continue;
      try {
        const { pairing, settled } = await loadPairing(pairingStat);
        const { manifest } = await openLapRecording(raw, {
          fileName: basename(stat.relativePath),
          pairing,
        });
        parsed += 1;
        failed.delete(stat.relativePath);
        next.set(stat.relativePath, {
          relativePath: stat.relativePath,
          signature: stat.signature,
          pairingPath,
          // Without a signature the reuse check above fails, so an unreadable
          // pairing is retried next refresh instead of persisting as unpaired.
          pairingSignature: settled ? pairingStat?.signature : undefined,
          manifest,
          summary: summarizeLapRecording(manifest),
        });
      } catch (error) {
        // A recording still being written fails here; its signature changes
        // once the exporter finishes, which retries it on the next refresh.
        failed.set(stat.relativePath, stat.signature);
        logger.warn(
          `Unable to read lap recording ${stat.relativePath}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    // Forget files that are gone so a long-running server does not grow.
    const pairedPaths = new Set(pairedSessionPaths.values());
    for (const path of pairings.keys()) {
      if (!pairedPaths.has(path)) pairings.delete(path);
    }
    const presentRecordings = new Set(recordingPaths);
    for (const path of failed.keys()) {
      if (!presentRecordings.has(path)) failed.delete(path);
    }

    // Every kept entry came from `recordings`, so equal sizes with nothing
    // parsed means nothing was added, replaced or dropped.
    const changed = parsed > 0 || next.size !== recordings.size;
    recordings = next;
    bySlug = new Map();
    for (const recording of [...next.values()].sort((a, b) =>
      a.relativePath < b.relativePath ? -1 : 1,
    )) {
      if (!bySlug.has(recording.manifest.id)) {
        bySlug.set(recording.manifest.id, recording);
      }
    }
    if (changed && !persistenceDisabled) await persist(next);
    if (parsed > 0) {
      logger.info(
        `Lap recording index refresh: recordings=${next.size} parsed=${parsed} durationMs=${(performance.now() - startedAt).toFixed(1)}`,
      );
    }
  }

  function refresh(): Promise<void> {
    refreshPromise ??= performRefresh()
      .then(() => {
        scannedOnce = true;
      })
      .catch((error: unknown) => {
        // A folder moved mid-walk should not fail every request: keep
        // serving the last good scan, as the session index does.
        if (!scannedOnce) throw error;
        logger.warn(
          `Lap recording refresh failed; serving the previous scan: ${error instanceof Error ? error.message : String(error)}`,
        );
      })
      .finally(() => {
        refreshPromise = undefined;
      });
    return refreshPromise;
  }

  async function findRecording(
    slug: string,
  ): Promise<IndexedRecording | undefined> {
    if (!bySlug.has(slug)) await refresh();
    return bySlug.get(slug);
  }

  return {
    async list() {
      await refresh();
      return [...bySlug.values()]
        .map((recording) => recording.summary)
        .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    },
    async manifest(slug) {
      return (await findRecording(slug))?.manifest;
    },
    async lap(slug, driverIndex, lapNumber) {
      const recording = await findRecording(slug);
      if (!recording) return undefined;
      const key = `${recording.relativePath}|${recording.signature.size}|${recording.signature.mtimeNs}`;
      let archive = openArchives.get(key);
      if (archive) {
        openArchives.delete(key);
      } else {
        archive = readIndexed(recording.relativePath, LAP_RECORDING_EXTENSION)
          .then((raw) => (raw ? openLapArchive(raw) : undefined))
          .catch((error: unknown) => {
            logger.warn(
              `Unable to open lap recording ${recording.relativePath}: ${error instanceof Error ? error.message : String(error)}`,
            );
            return undefined;
          });
      }
      openArchives.set(key, archive);
      while (openArchives.size > OPEN_ARCHIVE_LIMIT) {
        openArchives.delete(openArchives.keys().next().value!);
      }
      const opened = await archive;
      if (!opened) openArchives.delete(key);
      return opened?.readLap(driverIndex, lapNumber);
    },
  };
}

export interface LapRecordingResponse {
  status: number;
  contentType: string;
  body: string;
  cacheControl: string;
}

const LAP_RECORDINGS_PREFIX = "/lap-analyzer/api/v1";

/**
 * Builds both indexes in the background when a server starts, so the first
 * visit finds them ready instead of paying for the scan: sessions first,
 * since the app opens on them, then lap recordings. Requests that arrive
 * meanwhile share the scan in flight.
 */
export function warmIndexes(
  sessionIndex: { refresh(): Promise<unknown> },
  lapRecordingIndex: Pick<LapRecordingIndex, "list">,
  logger: Pick<Console, "warn"> = console,
): void {
  const reason = (error: unknown) =>
    error instanceof Error ? error.message : String(error);
  void (async () => {
    try {
      await sessionIndex.refresh();
    } catch (error) {
      logger.warn(`Session index warm-up failed: ${reason(error)}`);
    }
    try {
      await lapRecordingIndex.list();
    } catch (error) {
      logger.warn(`Lap recording index warm-up failed: ${reason(error)}`);
    }
  })();
}

export function isLapRecordingPath(pathname: string): boolean {
  return pathname.startsWith(`${LAP_RECORDINGS_PREFIX}/`);
}

function jsonResponse(status: number, value: unknown): LapRecordingResponse {
  return {
    status,
    contentType: "application/json",
    body: JSON.stringify(value),
    cacheControl: "private, no-cache",
  };
}

/**
 * Shared request handler for the dev middleware and the self-hosting server.
 * It serves the part of Pits n' Giggles' lap analyzer API the viewer reads:
 *   GET /lap-analyzer/api/v1/sessions/summaries        one summary row per recording
 *   GET /lap-analyzer/api/v1/sessions/<slug>           the recording without drivers
 *   GET /lap-analyzer/api/v1/sessions/<slug>/drivers   its drivers without laps
 *   GET /lap-analyzer/api/v1/sessions/<slug>/laps      every driver's laps, by driver index
 *   GET /lap-analyzer/api/v1/telemetry/<slug>/<driver>/<lap>  one lap's arrays by key, null for a missing sample
 */
export async function resolveLapRecordingRequest(
  pathname: string,
  index: LapRecordingIndex,
): Promise<LapRecordingResponse> {
  const parts = pathname
    .slice(LAP_RECORDINGS_PREFIX.length)
    .replace(/^\/+|\/+$/g, "")
    .split("/");
  const notFound = (error: string) => jsonResponse(404, { error });

  if (
    parts[0] === "sessions" &&
    parts.length === 2 &&
    parts[1] === "summaries"
  ) {
    return jsonResponse(200, await index.list());
  }
  if (parts[0] === "sessions" && parts.length >= 2 && parts.length <= 3) {
    const slug = parts[1];
    if (!/^[a-z0-9-]+$/.test(slug)) return notFound("Lap recording not found");
    const manifest = await index.manifest(slug);
    if (!manifest) return notFound("Lap recording not found");
    const { drivers, ...session } = manifest;
    if (parts.length === 2) return jsonResponse(200, session);
    if (parts[2] === "drivers") {
      return jsonResponse(
        200,
        drivers.map(({ laps: _laps, ...driver }) => driver),
      );
    }
    if (parts[2] === "laps") {
      return jsonResponse(
        200,
        Object.fromEntries(drivers.map((d) => [d.index, d.laps])),
      );
    }
    return notFound("Lap recording not found");
  }
  if (parts[0] === "telemetry" && parts.length === 4) {
    const [, slug, driver, lap] = parts;
    if (
      !/^[a-z0-9-]+$/.test(slug) ||
      !/^\d+$/.test(driver) ||
      !/^\d+$/.test(lap)
    ) {
      return notFound("Lap not found");
    }
    const trace = await index.lap(slug, Number(driver), Number(lap));
    if (!trace) return notFound("Lap not found");
    return {
      status: 200,
      contentType: "application/json",
      body: stringifyLapTrace(trace),
      // TanStack keeps laps for the whole visit; no-cache keeps a rewritten
      // recording from ever serving a stale lap after a reload.
      cacheControl: "private, no-cache",
    };
  }
  return notFound("Lap recording not found");
}
