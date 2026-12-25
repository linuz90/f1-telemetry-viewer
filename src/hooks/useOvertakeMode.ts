import { useQueries } from "@tanstack/react-query";
import { useMemo } from "react";
import {
  overtakeAlwaysOn,
  planOvertakeMode,
  WHOLE_LAP,
  type LapSpans,
} from "../analysis/overtakeMode";
import type { LapRef } from "../analysis/lapTelemetrySelection";
import { useTelemetry } from "../context/TelemetryContext";
import type { TelemetrySession } from "../types/telemetry";
import { isRaceSessionType } from "../utils/sessionTypes";
import { useLapRecordingManifests, useLapTraces } from "./useLapRecordings";

/** A 2026 lap that used Boost. */
export interface BoostedLap {
  ref: LapRef;
  sessionType: string;
  /** Its session's save, which race laps need. */
  sessionSlug?: string;
}

const combineSessions = (results: { data?: TelemetrySession }[]) =>
  results.map((result) => result.data);

/**
 * Where on each lap Overtake Mode was unlocked, which turns Boost blue. It is
 * on throughout outside races. In one, undefined until it is known, and for
 * good where the save or the circuit does not say.
 */
export function useOvertakeMode(
  laps: readonly (BoostedLap | undefined)[],
  lines: { detectionM: number; activationM: number } | undefined,
): (LapSpans | undefined)[] {
  const { getSessionQueryOptions } = useTelemetry();
  const raceLaps = useMemo(
    () =>
      laps.filter(
        (lap): lap is BoostedLap & { sessionSlug: string } =>
          !!lines && !!lap?.sessionSlug && isRaceSessionType(lap.sessionType),
      ),
    [laps, lines],
  );
  const sessions = useQueries({
    queries: raceLaps.map((lap) => getSessionQueryOptions(lap.sessionSlug)),
    combine: combineSessions,
  });
  const slugs = useMemo(
    () => [...new Set(raceLaps.map((lap) => lap.ref.recordingSlug))],
    [raceLaps],
  );
  const { manifests } = useLapRecordingManifests(slugs);
  const plans = useMemo(
    () =>
      raceLaps.map(({ ref }, i) => {
        const session = sessions[i];
        const manifest = manifests.get(ref.recordingSlug);
        if (!session || !manifest || !lines) return null;
        const recorded = new Set(
          manifest.drivers.flatMap((driver) =>
            driver.laps.map((lap) => `${driver.index}~${lap.lapNumber}`),
          ),
        );
        return planOvertakeMode(session, ref, lines, (lap) =>
          recorded.has(`${lap.driverIndex}~${lap.lapNumber}`),
        );
      }),
    [raceLaps, sessions, manifests, lines],
  );
  const refs = useMemo(
    () =>
      plans.flatMap((plan, i) =>
        (plan?.laps ?? []).map((lap) => ({
          recordingSlug: raceLaps[i].ref.recordingSlug,
          ...lap,
        })),
      ),
    [plans, raceLaps],
  );
  const traces = useLapTraces(refs);
  return useMemo(() => {
    const settled = traces.every(({ trace, error }) => trace || error);
    return laps.map((lap) => {
      if (!lap) return undefined;
      if (overtakeAlwaysOn(lap.sessionType)) return WHOLE_LAP;
      const plan = plans[raceLaps.findIndex((entry) => entry === lap)];
      if (!plan || !settled) return undefined;
      return (
        plan.spans(
          ({ driverIndex, lapNumber }) =>
            traces[
              refs.findIndex(
                (ref) =>
                  ref.recordingSlug === lap.ref.recordingSlug &&
                  ref.driverIndex === driverIndex &&
                  ref.lapNumber === lapNumber,
              )
            ]?.trace,
        ) ?? undefined
      );
    });
  }, [laps, raceLaps, plans, refs, traces]);
}
