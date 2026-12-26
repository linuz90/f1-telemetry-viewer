import { queryOptions, type QueryClient } from "@tanstack/react-query";
import {
  buildRecordingPairing,
  openLapRecording,
  parseLapTrace,
  summarizeLapRecording,
  type OpenedLapRecording,
} from "../utils/lapRecording/reader";
import {
  openReferenceLap,
  referenceTrackId,
  type ReferenceLapData,
} from "../utils/lapRecording/referenceLap";
import type { TelemetrySession } from "../types/telemetry";
import { toSlug } from "../utils/parseFilename";
import type {
  LapRecordingManifest,
  LapRecordingSummary,
  LapTrace,
  RecordedLap,
} from "../utils/lapRecording/types";
import { fetchApiConditions } from "./apiConditions";
import { sessionDetailQueryOptions, type Mode } from "./telemetry";

/**
 * Opened recordings held in memory, keyed by recording slug: upload mode's
 * files plus browser imports, which every mode serves from here first.
 */
export type LapRecordingStore = Map<string, OpenedLapRecording>;

// Hierarchical like telemetryKeys so replacing uploads evicts one prefix.
export const lapRecordingKeys = {
  byMode: (mode: Mode) => ["lap-recordings", mode] as const,
  list: (mode: Mode) => ["lap-recordings", mode, "list"] as const,
  manifest: (mode: Mode, slug: string) =>
    ["lap-recordings", mode, "manifest", slug] as const,
  lap: (mode: Mode, slug: string, driverIndex: number, lapNumber: number) =>
    ["lap-recordings", mode, "lap", slug, driverIndex, lapNumber] as const,
};

/** Pits n' Giggles lap-analyzer API, the one source of `.pngt` data in API mode. */
const API_BASE: string =
  import.meta.env.VITE_LAP_API_BASE || "/lap-analyzer/api/v1";

/** JSON from the lap API; undefined when the host has no such API (404 or its SPA page). */
async function fetchApiJson<T>(path: string): Promise<T | undefined> {
  const res = await fetch(`${API_BASE}${path}`);
  if (res.status === 404) return undefined;
  if (!res.ok) throw new Error(`Lap API ${path} failed: ${res.status}`);
  if (!res.headers.get("content-type")?.includes("application/json")) {
    return undefined;
  }
  return (await res.json()) as T;
}

/** A session from `/sessions/<id>`: the manifest minus its drivers. */
type ApiSession = Omit<LapRecordingManifest, "drivers">;
type ApiDriver = Omit<LapRecordingManifest["drivers"][number], "laps">;

/**
 * The session, its drivers and all their laps, however many drivers, then
 * whatever conditions the session left out.
 */
async function fetchApiManifest(
  slug: string,
  client: QueryClient,
): Promise<LapRecordingManifest | undefined> {
  const id = encodeURIComponent(slug);
  const [session, drivers, laps] = await Promise.all([
    fetchApiJson<ApiSession>(`/sessions/${id}`),
    fetchApiJson<ApiDriver[]>(`/sessions/${id}/drivers`),
    fetchApiJson<Record<string, RecordedLap[]>>(`/sessions/${id}/laps`),
  ]);
  // All three or none: a manifest without its drivers or laps would cache as
  // an empty picker for the whole visit (`staleTime: Infinity`) instead of
  // failing and retrying.
  if (!session || !drivers || !laps) return undefined;
  return {
    ...(await fetchApiConditions(
      session,
      `${API_BASE}/sessions/${id}/environment`,
      // The page behind usually holds this session already.
      (paired) =>
        client.fetchQuery(sessionDetailQueryOptions("api", paired, new Map())),
    )),
    drivers: drivers.map((driver) => ({
      ...driver,
      laps: laps[driver.index] ?? [],
    })),
  };
}

const referenceLaps = import.meta.glob<ReferenceLapData>(
  ["../assets/reference-laps/*.json", "!../assets/reference-laps/index.json"],
  { import: "default" },
);

/** A built-in reference lap; undefined for a recording's slug. */
async function loadReferenceLap(
  slug: string,
): Promise<OpenedLapRecording | undefined> {
  const trackId = referenceTrackId(slug);
  if (!trackId) return undefined;
  const load = referenceLaps[`../assets/reference-laps/${trackId}.json`];
  return load && openReferenceLap(trackId, await load());
}

const demoLoads = new WeakMap<LapRecordingStore, Promise<void>>();

/**
 * The demo's bundled recordings (`public/demo/recordings.json`), opened once
 * into the store like an upload. A missing file only leaves the demo without
 * Lap telemetry.
 */
function loadDemoRecordings(store: LapRecordingStore): Promise<void> {
  const loading =
    demoLoads.get(store) ??
    (async () => {
      const base = `${import.meta.env.BASE_URL}demo/`;
      const res = await fetch(`${base}recordings.json`);
      if (!res.ok) return;
      const entries = (await res.json()) as { file: string; session: string }[];
      await Promise.all(
        entries.map(async ({ file, session }) => {
          const [data, json] = await Promise.all([
            fetch(`${base}recordings/${file}`).then((r) => r.arrayBuffer()),
            fetch(`${base}${toSlug(session)}.json`).then(
              (r) => r.json() as Promise<TelemetrySession>,
            ),
          ]);
          const recording = await openLapRecording(data, {
            fileName: file,
            pairing: buildRecordingPairing(session, json),
          });
          store.set(recording.manifest.id, recording);
        }),
      );
    })().catch((error) => {
      console.warn("Skipping the demo's lap recordings", error);
    });
  demoLoads.set(store, loading);
  return loading;
}

export function lapRecordingListQueryOptions(
  mode: Mode,
  store: LapRecordingStore,
  /** Stored imports are open, so a selection naming one does not flash defaults. */
  importsReady: boolean,
) {
  return queryOptions({
    queryKey: lapRecordingKeys.list(mode),
    queryFn: async (): Promise<LapRecordingSummary[]> => {
      if (mode === "demo") await loadDemoRecordings(store);
      const held = [...store.values()].map((recording) =>
        summarizeLapRecording(recording.manifest),
      );
      if (mode !== "api") return held;
      // Hosts without the lap API answer 404 or their SPA page; no recordings
      // is the honest answer there, not an error.
      const summaries = await fetchApiJson<LapRecordingSummary[]>(
        "/sessions/summaries",
      );
      return [...(summaries ?? []), ...held];
    },
    enabled: importsReady && mode !== "detecting",
    staleTime: 10_000,
    // A track page swaps what it shows on failure, and whatever mounts next
    // asks for the list too: retrying there would never end.
    retryOnMount: false,
  });
}

export function lapRecordingManifestQueryOptions(
  mode: Mode,
  slug: string,
  store: LapRecordingStore,
) {
  return queryOptions({
    queryKey: lapRecordingKeys.manifest(mode, slug),
    queryFn: async ({ client }): Promise<LapRecordingManifest> => {
      const held = store.get(slug) ?? (await loadReferenceLap(slug));
      if (held) return held.manifest;
      if (mode !== "api") throw new Error(`Lap recording not found: ${slug}`);
      const manifest = await fetchApiManifest(slug, client);
      if (!manifest) throw new Error(`Failed to load lap recording: ${slug}`);
      return manifest;
    },
    staleTime: Infinity,
  });
}

export function lapTraceQueryOptions(
  mode: Mode,
  slug: string,
  driverIndex: number,
  lapNumber: number,
  store: LapRecordingStore,
) {
  return queryOptions({
    queryKey: lapRecordingKeys.lap(mode, slug, driverIndex, lapNumber),
    queryFn: async ({ signal }): Promise<LapTrace> => {
      let trace: LapTrace | undefined;
      const held = store.get(slug) ?? (await loadReferenceLap(slug));
      if (held) {
        trace = await held.readLap(driverIndex, lapNumber);
      } else if (mode === "api") {
        const res = await fetch(
          `${API_BASE}/telemetry/${encodeURIComponent(slug)}/${driverIndex}/${lapNumber}`,
          { signal },
        );
        if (res.ok) trace = parseLapTrace(await res.json());
      }
      if (!trace) throw new Error("Lap trace not found");
      return trace;
    },
    // A recorded lap never changes; decoded arrays are ~300 KB, so let unused
    // ones go after a while instead of pinning every lap ever opened.
    staleTime: Infinity,
    gcTime: 10 * 60_000,
  });
}
