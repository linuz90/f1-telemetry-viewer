import { useQueries, useQuery } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { useLapImports } from "../context/LapImportsContext";
import { SESSION_TAB_QUERY_PARAM } from "../constants/routes";
import { useTelemetry } from "../context/TelemetryContext";
import {
  LAP_FOCUS_QUERY_PARAM,
  LAP_TELEMETRY_ANCHOR,
  lapRefKey,
  LAPS_QUERY_PARAM,
  serializeLapRefs,
  type LapRef,
} from "../analysis/lapTelemetrySelection";
import { raceIncident } from "../analysis/raceIncidents";
import type { RaceControlEvent, TelemetrySession } from "../types/telemetry";
import {
  lapRecordingListQueryOptions,
  lapRecordingManifestQueryOptions,
  lapTraceQueryOptions,
} from "../queries/lapRecordings";
import type {
  LapRecordingManifest,
  LapRecordingSummary,
  LapTrace,
} from "../utils/lapRecording/types";

const EMPTY: LapRecordingSummary[] = [];

/** Every lap recording the current data source knows about, plus browser imports. */
export function useLapRecordingList() {
  const { mode, lapRecordingStore } = useTelemetry();
  const { ready } = useLapImports();
  const query = useQuery(
    lapRecordingListQueryOptions(mode, lapRecordingStore, ready),
  );
  return {
    recordings: query.data ?? EMPTY,
    // Pending, not isLoading: the query waits disabled for stored imports,
    // and an empty list then would read as "nothing recorded".
    loading: query.isPending,
    failed: query.isError,
  };
}

/** Complete-lap counts by paired session slug, for list badges. */
export function useRecordedLapCounts(): ReadonlyMap<string, number> {
  const { recordings } = useLapRecordingList();
  return useMemo(() => {
    const counts = new Map<string, number>();
    for (const recording of recordings) {
      if (recording.sessionSlug && recording.completeLapCount > 0) {
        counts.set(recording.sessionSlug, recording.completeLapCount);
      }
    }
    return counts;
  }, [recordings]);
}

export interface LapRecordingManifests {
  manifests: ReadonlyMap<string, LapRecordingManifest>;
  /** Slugs whose manifest failed to load, so callers stop waiting on them. */
  failed: ReadonlySet<string>;
}

export function useLapRecordingManifests(
  slugs: readonly string[],
): LapRecordingManifests {
  const { mode, lapRecordingStore } = useTelemetry();
  // TanStack re-runs `combine` only when results or its identity change, so
  // a callback keyed on `slugs` keeps the returned value stable.
  const combine = useCallback(
    (
      results: { data?: LapRecordingManifest; isError: boolean }[],
    ): LapRecordingManifests => {
      const manifests = new Map<string, LapRecordingManifest>();
      const failed = new Set<string>();
      results.forEach(({ data, isError }, i) => {
        if (data) manifests.set(data.id, data);
        else if (isError) failed.add(slugs[i]);
      });
      return { manifests, failed };
    },
    [slugs],
  );
  return useQueries({
    queries: slugs.map((slug) =>
      lapRecordingManifestQueryOptions(mode, slug, lapRecordingStore),
    ),
    combine,
  });
}

export interface LapTraceState {
  trace?: LapTrace;
  error: boolean;
}

// Module-level so TanStack keeps the combined value stable between renders.
function combineTraces(
  results: { data?: LapTrace; isError: boolean }[],
): LapTraceState[] {
  return results.map((result) => ({
    trace: result.data,
    error: result.isError,
  }));
}

export function useLapTraces(refs: readonly LapRef[]): LapTraceState[] {
  const { mode, lapRecordingStore } = useTelemetry();
  return useQueries({
    queries: refs.map((ref) =>
      lapTraceQueryOptions(
        mode,
        ref.recordingSlug,
        ref.driverIndex,
        ref.lapNumber,
        lapRecordingStore,
      ),
    ),
    combine: combineTraces,
  });
}

/**
 * A session's recording with complete laps, or with any recorded lap
 * (`anyLaps`): its summary at once, its manifest once loaded, and whether
 * either is still on the way. `sessionSlugs` takes a session's saves
 * (`sessionSaveSlugs()`), since dedupe can leave its recording on a hidden one.
 */
export function useSessionRecording(
  sessionSlugs: readonly string[],
  { anyLaps = false }: { anyLaps?: boolean } = {},
): {
  recording?: LapRecordingSummary;
  manifest?: LapRecordingManifest;
  pending: boolean;
} {
  const { mode, lapRecordingStore } = useTelemetry();
  const { recordings, loading } = useLapRecordingList();
  const recording = recordings.find(
    (entry) =>
      !!entry.sessionSlug &&
      sessionSlugs.includes(entry.sessionSlug) &&
      (anyLaps || entry.completeLapCount > 0),
  );
  const { data: manifest, isPending } = useQuery({
    ...lapRecordingManifestQueryOptions(
      mode,
      recording?.id ?? "",
      lapRecordingStore,
    ),
    enabled: !!recording,
  });
  return {
    recording,
    manifest: recording ? manifest : undefined,
    pending: loading || (!!recording && isPending),
  };
}

/** The manifest of a session's recording, once loaded: see `useSessionRecording`. */
export function useSessionRecordingManifest(
  sessionSlugs: readonly string[],
  options?: { anyLaps?: boolean },
): LapRecordingManifest | undefined {
  return useSessionRecording(sessionSlugs, options).manifest;
}

/**
 * Finds a session's recorded lap by its lap time in ms: the viewer's lap
 * ordinals skip untimed laps, so lap numbers do not line up with the
 * recording's. `"player"` reads the recording's own player slot, for a
 * session whose JSON is not loaded.
 */
export function useRecordedLapFinder(
  sessionSlugs: readonly string[],
  driverIndex: number | "player" | undefined,
): ((lapTimeMs: number) => LapRef | undefined) | undefined {
  const manifest = useSessionRecordingManifest(sessionSlugs);
  const index = driverIndex === "player" ? manifest?.playerIndex : driverIndex;
  return useMemo(() => {
    const driver = manifest?.drivers.find((entry) => entry.index === index);
    if (!manifest || !driver) return undefined;
    const lapsByTime = new Map<number, number>();
    for (const lap of driver.laps) {
      if (lap.complete && lap.lapTime)
        lapsByTime.set(lap.lapTime, lap.lapNumber);
    }
    if (lapsByTime.size === 0) return undefined;
    return (lapTimeMs: number) => {
      const lapNumber = lapsByTime.get(Math.round(lapTimeMs));
      return lapNumber === undefined
        ? undefined
        : {
            recordingSlug: manifest.id,
            driverIndex: driver.index,
            lapNumber,
          };
    };
  }, [index, manifest]);
}

/**
 * The Lap Telemetry section with these laps selected, A first. With a focus,
 * the laps open at that lap distance, and a lone lap stays alone: a default
 * comparison lap would not have been there.
 */
export function lapTelemetryHref(
  refs: readonly LapRef[],
  focusAtM?: number,
): string {
  if (focusAtM === undefined) {
    return `?${SESSION_TAB_QUERY_PARAM}=lap-telemetry&${LAPS_QUERY_PARAM}=${refs.map(lapRefKey).join(",")}#${LAP_TELEMETRY_ANCHOR}`;
  }
  return `?${SESSION_TAB_QUERY_PARAM}=lap-telemetry&${LAPS_QUERY_PARAM}=${serializeLapRefs(refs)}&${LAP_FOCUS_QUERY_PARAM}=${Math.round(focusAtM)}#${LAP_TELEMETRY_ANCHOR}`;
}

/**
 * Links that open a race-control incident in the Lap Telemetry section: both
 * cars' laps at the spot it happened, or the one recorded start to finish.
 * The focused driver's lap is A when they are involved. Only this save's own
 * recording counts: a save dedupe hid can be another start of the race, whose
 * car indexes and lap numbers would match wrongly.
 */
export function useIncidentTraceLinks(
  session: TelemetrySession,
  sessionSlug: string,
  focusedDriverIndex: number | undefined,
): ((event: RaceControlEvent) => string | undefined) | undefined {
  const ownSave = useMemo(() => [sessionSlug], [sessionSlug]);
  const manifest = useSessionRecordingManifest(ownSave);
  return useMemo(() => {
    if (!manifest) return undefined;
    // The laps the section can select: `manifestCandidates()`'s rule.
    const recorded = new Set(
      manifest.drivers.flatMap((driver) =>
        driver.laps
          .filter((lap) => lap.complete && lap.lapTime)
          .map((lap) => `${driver.index}~${lap.lapNumber}`),
      ),
    );
    return (event: RaceControlEvent) => {
      const incident = raceIncident(session, event, focusedDriverIndex);
      if (!incident) return undefined;
      const refs = incident.laps
        .filter((lap) => recorded.has(`${lap.driverIndex}~${lap.lapNumber}`))
        .map((lap) => ({ recordingSlug: manifest.id, ...lap }));
      return refs.length > 0
        ? lapTelemetryHref(refs, incident.distanceM)
        : undefined;
    };
  }, [focusedDriverIndex, manifest, session]);
}

/** Links that open a lap in the Lap Telemetry section, matched to lap-table
 *  rows by lap time in ms (`useRecordedLapFinder`). */
export function useLapTraceLinks(
  sessionSlug: string,
  driverIndex: number | undefined,
): ((lapTimeMs: number) => string | undefined) | undefined {
  const slugs = useMemo(() => [sessionSlug], [sessionSlug]);
  const find = useRecordedLapFinder(slugs, driverIndex);
  return useMemo(() => {
    if (!find) return undefined;
    return (lapTimeMs: number) => {
      const ref = find(lapTimeMs);
      return ref ? lapTelemetryHref([ref]) : undefined;
    };
  }, [find]);
}
