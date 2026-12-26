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
  joinCar,
  replayCache,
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

// A 36-lap race can hold 700+ traces. Keep the current field in memory,
// warming only the next stretch while the playhead is moving.
const WINDOW_S = 20;
/** The HUD draws 200 m behind a car and 100 m ahead of it, which take this
 * long at 50 km/h. */
const HUD_BACK_S = 14;
const HUD_AHEAD_S = 8;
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
  pending: ReplayMoment | undefined,
  /** The other car in the HUD, reviewing an incident. */
  rival?: number,
) {
  const { mode, lapRecordingStore } = useTelemetry();
  const client = useQueryClient();
  const field = useMemo(
    () => (index.race ? index.drivers : [driver]),
    [index, driver],
  );
  const start = Math.floor(atS / WINDOW_S) * WINDOW_S;
  const [cache] = useState(replayCache);
  const needed = useMemo(() => {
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
  const inHud = useMemo(
    () => (d: ReplayDriver) => d === driver || d.index === rival,
    [driver, rival],
  );
  // The HUD's cars reach over the line into the laps either side. The scene
  // doesn't wait for those.
  const around = useMemo(
    () => (from: number) =>
      lapsInView(
        field.filter(inHud),
        from - HUD_BACK_S,
        from + WINDOW_S + HUD_AHEAD_S,
      ),
    [field, inHud],
  );
  const laps = useMemo(
    () => [...new Set([...needed, ...around(start)])],
    [needed, around, start],
  );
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
    if (laps.some((l, i) => traces[i] === undefined && needed.includes(l)))
      return null;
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
      pending
        ? undefined
        : (d) =>
            inHud(d)
              ? [start - HUD_BACK_S, start + WINDOW_S + HUD_AHEAD_S]
              : [start - 1, start + WINDOW_S + 1],
    );
  }, [
    traces,
    laps,
    needed,
    inHud,
    manifest,
    field,
    start,
    index,
    cache,
    pending,
  ]);
  const warm = !!result && atS - start >= WINDOW_S - 8;
  const whole = !result?.some((track) => track.timeline?.frames);
  useEffect(() => {
    if (!warm) return;
    let stop = false;
    const next = start + WINDOW_S;
    const coming = [
      ...new Set([
        ...lapsInView(field, next, next + WINDOW_S),
        ...around(next),
      ]),
    ];
    const loads = coming.map((l) =>
      client.fetchQuery(options(l)).then(
        (trace) => ({ ...l, trace }),
        () => null,
      ),
    );
    // One car between two frames, or the whole field joins at once as it
    // starts a lap and the picture stands still.
    async function join() {
      const loaded = (await Promise.all(loads)).flatMap((l) =>
        l?.trace ? [{ ...l, trace: l.trace }] : [],
      );
      for (const d of field) {
        await new Promise((resolve) => setTimeout(resolve, 40));
        if (stop) return;
        joinCar(
          manifest,
          d,
          loaded.filter((l) => l.driver.index === d.index),
          cache,
        );
      }
    }
    if (whole) void join();
    return () => {
      stop = true;
    };
  }, [client, field, start, warm, whole, around, options, manifest, cache]);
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
