import { useEffect, useMemo, useState } from "react";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { useTelemetry } from "../context/TelemetryContext";
import { lapTraceQueryOptions } from "../queries/lapRecordings";
import type {
  LapRecordingManifest,
  LapTrace,
} from "../utils/lapRecording/types";
import {
  buildReplayWindow,
  indexReplay,
  finalRecordedLap,
  type ReplayMoment,
  lapsInView,
  type ReplayDriver,
  type ReplayIndex,
} from "../analysis/sessionReplay";
import {
  lastClockMs,
  MOMENT_SLACK_S,
  PASS_SEARCH_S,
} from "../analysis/incidentReplay";
import { useLapTraces } from "./useLapRecordings";
import type { TelemetrySession } from "../types/telemetry";
import { isRaceSessionType } from "../utils/sessionTypes";
import type { PreparedLap } from "../analysis/lapTelemetryAnalysis";

// A 36-lap race can hold 700+ traces. Keep the current field in memory,
// warming only the next stretch while the playhead is moving.
const WINDOW_S = 20;
const combine = (results: { data?: LapTrace; isError: boolean }[]) =>
  results.map((r) => r.data ?? (r.isError ? null : undefined));

/** Crashes and manual saves have no official time on the final lap.
 * Read just those tails before fixing the scrubber duration. */
export function useReplayIndex(
  session: TelemetrySession,
  manifest: LapRecordingManifest,
) {
  const refs = useMemo(
    () =>
      !isRaceSessionType(manifest.type)
        ? []
        : manifest.drivers.flatMap((driver) => {
            const tail = finalRecordedLap(driver);
            return tail && !tail.lapTime && tail.sampleCount >= 2
              ? [
                  {
                    recordingSlug: manifest.id,
                    driverIndex: driver.index,
                    lapNumber: tail.lapNumber,
                  },
                ]
              : [];
          }),
    [manifest],
  );
  const tails = useLapTraces(refs);
  return useMemo(() => {
    if (tails.some((t) => !t.trace && !t.error)) return null;
    const durations = new Map<number, number>();
    tails.forEach(({ trace }, i) => {
      const ms = trace && lastClockMs(trace);
      if (ms) durations.set(refs[i].driverIndex, ms / 1000);
    });
    return indexReplay(session, manifest, durations);
  }, [session, manifest, refs, tails]);
}

export function useSessionReplay(
  manifest: LapRecordingManifest,
  index: ReplayIndex,
  driver: ReplayDriver,
  atS: number,
  pending?: ReplayMoment,
) {
  const { mode, lapRecordingStore } = useTelemetry();
  const client = useQueryClient();
  const field = useMemo(
    () => (index.race ? index.drivers : [driver]),
    [index, driver],
  );
  const start = Math.floor(atS / WINDOW_S) * WINDOW_S;
  const [cache] = useState(() => new WeakMap<LapTrace, PreparedLap | null>());
  const laps = useMemo(() => {
    const current = lapsInView(field, start, start + WINDOW_S);
    if (!pending) return current;
    // The lap history gives only an estimate. Include the involved cars'
    // neighbouring laps so the pass search can cross the timing line.
    const involved = field.filter((d) => pending.drivers.includes(d.index));
    const extra =
      pending.event["message-type"] === "OVERTAKE" ? PASS_SEARCH_S : 0;
    const around = lapsInView(
      involved,
      pending.atS - MOMENT_SLACK_S - extra,
      pending.atS + MOMENT_SLACK_S,
    );
    return [...new Set([...current, ...around])].sort(
      (a, b) => a.startS - b.startS,
    );
  }, [field, start, pending]);
  const options = useMemo(
    () => (l: (typeof laps)[number]) => ({
      ...lapTraceQueryOptions(
        mode,
        manifest.id,
        l.driver.index,
        l.lap.lapNumber,
        lapRecordingStore,
      ),
      gcTime: 30_000,
      retry: 1,
    }),
    [mode, manifest.id, lapRecordingStore],
  );
  const queries = useMemo(() => laps.map(options), [laps, options]);
  const traces = useQueries({ queries, combine });
  const result = useMemo(() => {
    if (traces.some((t) => t === undefined)) return null;
    const loaded = laps.flatMap((l, i) => {
      const trace = traces[i];
      return trace ? [{ ...l, trace }] : [];
    });
    return buildReplayWindow(
      manifest,
      field,
      loaded,
      start + WINDOW_S / 2,
      index.flashbacks,
      cache,
      pending ? undefined : [start - 1, start + WINDOW_S + 1],
    );
  }, [traces, laps, manifest, field, start, index, cache, pending]);
  const warm = !!result && atS - start >= WINDOW_S - 6;
  useEffect(() => {
    if (!warm) return;
    for (const l of lapsInView(field, start + WINDOW_S, start + 2 * WINDOW_S)) {
      if (!laps.includes(l)) void client.prefetchQuery(options(l));
    }
  }, [client, field, start, laps, warm, options]);
  return {
    tracks: result,
    failed: traces.includes(null),
    retry: () =>
      laps.forEach((l, i) => {
        if (traces[i] === null)
          void client.refetchQueries({
            queryKey: options(l).queryKey,
            exact: true,
          });
      }),
  };
}
