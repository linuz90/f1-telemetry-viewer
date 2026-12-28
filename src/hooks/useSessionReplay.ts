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
  replayWindow,
  joins,
  replayCache,
  indexReplay,
  finalRecordedLap,
  type ReplayMoment,
  lapsInView,
  type ReplayDriver,
  type ReplayIndex,
  type ReplayLap,
} from "../analysis/sessionReplay";
import {
  lastClockMs,
  MOMENT_SLACK_S,
  PASS_SEARCH_S,
} from "../analysis/incidentReplay";
import { useLapTraces } from "./useLapRecordings";
import type { TelemetrySession } from "../types/telemetry";
import { isRaceSessionType } from "../utils/sessionTypes";

// A 36-lap race can hold 700+ traces, so only the laps around the playhead
// are kept, and a window of them decoded at a time.
const WINDOW_S = 20;
/** Laps are loaded this far past the window. A field's lap is some 7 MB, and
 * at 4× playback gets through this in 25 s. */
const AHEAD_S = 100;
/** And kept this far before it, for a look back. */
const BEHIND_S = 60;
/** Few enough that a seek's own laps are not kept waiting behind them. */
const AT_ONCE = 4;
/** The HUD draws 200 m behind a car and 100 m ahead of it, which take this
 * long at 50 km/h. */
const HUD_BACK_S = 14;
const HUD_AHEAD_S = 8;
const nothing = () => null;
const combine = (results: { data?: LapTrace; isError: boolean }[]) =>
  results.map((r) => r.data ?? (r.isError ? null : undefined));

/** The loaded laps a window is built from: all it needs, and those only the
 * HUD reads where they cost the car on screen nothing. */
function fitting(
  laps: readonly ReplayLap[],
  needed: readonly ReplayLap[],
  traceOf: (lap: ReplayLap) => LapTrace | null | undefined,
) {
  const loaded = (extra: boolean) =>
    laps.flatMap((l) => {
      const trace = needed.includes(l) !== extra && traceOf(l);
      return trace ? [{ ...l, trace }] : [];
    });
  const own = loaded(false);
  return [
    ...own,
    ...loaded(true).filter(({ driver, trace }) =>
      joins(
        trace,
        own.filter((l) => l.driver.index === driver.index).map((l) => l.trace),
      ),
    ),
  ];
}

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
  /** The seconds of each car a window decodes. */
  const spanFrom = useMemo(
    () => (from: number) => (d: ReplayDriver) =>
      inHud(d)
        ? ([from - HUD_BACK_S, from + WINDOW_S + HUD_AHEAD_S] as const)
        : ([from - 1, from + WINDOW_S + 1] as const),
    [inHud],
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
    const loaded = fitting(laps, needed, (l) => traces[laps.indexOf(l)]);
    return buildReplayWindow(
      manifest,
      field,
      loaded,
      start + WINDOW_S / 2,
      index.flashbacks,
      cache,
      pending ? undefined : spanFrom(start),
    );
  }, [
    traces,
    laps,
    needed,
    spanFrom,
    manifest,
    field,
    start,
    index,
    cache,
    pending,
  ]);
  const ready = !!result;
  const near = useMemo(() => {
    const away = (l: ReplayLap) =>
      Math.max(l.startS - start - WINDOW_S, start - l.endS);
    return lapsInView(field, start - BEHIND_S, start + WINDOW_S + AHEAD_S)
      .filter((l) => !laps.includes(l))
      .sort((a, b) => away(a) - away(b));
  }, [field, start, laps]);
  // Watching them without asking for them keeps the laps already here from
  // being dropped, however slowly playback gets to them.
  useQueries({
    queries: useMemo(
      () => near.map((l) => ({ ...options(l), enabled: false })),
      [near, options],
    ),
    combine: nothing,
  });
  useEffect(() => {
    // What is on screen comes first.
    if (!ready) return;
    let stop = false;
    async function load(queue: ReplayLap[]) {
      const one = async () => {
        for (let l; !stop && (l = queue.shift()); ) {
          const query = options(l);
          // Asking again for a lap that failed would take it off the screen's
          // own list of settled ones, and start all this over.
          if (client.getQueryState(query.queryKey)?.status !== "error")
            await client.prefetchQuery(query);
        }
      };
      await Promise.all(Array.from({ length: AT_ONCE }, one));
    }
    async function prepare() {
      // Onwards first, then the way back.
      for (const from of [start + WINDOW_S, start - WINDOW_S]) {
        const inView = lapsInView(field, from, from + WINDOW_S);
        const coming = [...new Set([...inView, ...around(from)])];
        await load([...coming]);
        if (stop) return;
        const track = replayWindow(
          manifest,
          field,
          fitting(coming, inView, (l) =>
            client.getQueryData<LapTrace>(options(l).queryKey),
          ),
          from + WINDOW_S / 2,
          index.flashbacks,
          cache,
          spanFrom(from),
        );
        // One car between two frames, or the whole field is worked out at once
        // as playback gets there, and the picture stands still.
        for (const d of field) {
          await new Promise((resolve) => setTimeout(resolve, 40));
          if (stop) return;
          track(d);
        }
      }
      await load([...near]);
    }
    void prepare();
    return () => {
      stop = true;
    };
  }, [
    client,
    field,
    start,
    near,
    ready,
    around,
    spanFrom,
    options,
    manifest,
    index,
    cache,
  ]);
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
