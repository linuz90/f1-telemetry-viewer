import { useMemo } from "react";
import {
  buildCarTimeline,
  withRecordedClock,
  passageNear,
  planIncidentReplay,
  REPLAY_AFTER_S,
  REPLAY_BEFORE_S,
  type CarTimeline,
  type ReplayCarPlan,
  type TimedLap,
} from "../analysis/incidentReplay";
import { prepareLap } from "../analysis/lapTelemetryAnalysis";
import { driverRaceClock, raceIncident } from "../analysis/raceIncidents";
import type { RaceControlEvent, TelemetrySession } from "../types/telemetry";
import { isStandingStart } from "../utils/lapRecording/reader";
import type { LapTrace } from "../utils/lapRecording/types";
import { useLapTraces, useSessionRecordingManifest } from "./useLapRecordings";

export interface ReplayCar extends ReplayCarPlan {
  /** Null when none of its laps in the window was recorded. */
  timeline: CarTimeline | null;
}

export type IncidentReplayState =
  | { status: "none" }
  | { status: "loading" }
  | { status: "failed" }
  | {
      status: "ready";
      /** Race time of the incident, from the first car's own samples when it has them. */
      momentS: number;
      fromS: number;
      toS: number;
      distanceM: number;
      trackLengthM: number;
      /** The involved cars first, the focused driver leading. */
      cars: ReplayCar[];
    };

/** A lap a crash or the save's end cut short has no official time: its clock's last value stands in. */
function lastClockMs(trace: LapTrace): number {
  const clock = trace.lap_time_ms;
  let last = 0;
  if (clock) for (const value of clock) if (value > last) last = value;
  return last;
}

/**
 * The replay of one race-control incident from this save's own recording:
 * which cars, their laps around the moment, and each car's timeline.
 */
export function useIncidentReplay(
  session: TelemetrySession,
  sessionSlug: string,
  event: RaceControlEvent | undefined,
  focusedDriverIndex: number | undefined,
): IncidentReplayState {
  const ownSave = useMemo(() => [sessionSlug], [sessionSlug]);
  // Partial laps count: a car that crashed out has only part of its last lap.
  const manifest = useSessionRecordingManifest(ownSave, { anyLaps: true });
  const plan = useMemo(() => {
    if (!event || !manifest) return null;
    return planIncidentReplay(session, event, focusedDriverIndex, (index) =>
      (
        manifest.drivers.find((driver) => driver.index === index)?.laps ?? []
      ).map((lap) => lap.lapNumber),
    );
  }, [event, focusedDriverIndex, manifest, session]);
  const refs = useMemo(
    () =>
      plan && manifest
        ? plan.cars.flatMap((car) =>
            car.laps.map((lapNumber) => ({
              recordingSlug: manifest.id,
              driverIndex: car.driverIndex,
              lapNumber,
            })),
          )
        : [],
    [manifest, plan],
  );
  const traces = useLapTraces(refs);

  return useMemo((): IncidentReplayState => {
    if (!event || !manifest || !plan) return { status: "none" };
    if (traces.some((entry) => entry.error)) return { status: "failed" };
    if (traces.some((entry) => !entry.trace)) return { status: "loading" };
    const drivers = session["classification-data"] ?? [];
    let next = 0;
    const cars = plan.cars.map((car): ReplayCar => {
      const recorded = manifest.drivers.find(
        (driver) => driver.index === car.driverIndex,
      );
      const clock = driverRaceClock(
        drivers.find((driver) => driver.index === car.driverIndex),
      );
      const timed: TimedLap[] = [];
      for (const lapNumber of car.laps) {
        const trace = traces[next++]?.trace;
        const lap = recorded?.laps.find(
          (entry) => entry.lapNumber === lapNumber,
        );
        const startS = clock.lapStartS(lapNumber);
        if (!trace || !lap || startS === undefined) continue;
        try {
          const prepared = prepareLap(
            trace,
            {
              key: `${car.driverIndex}~${lapNumber}`,
              driverName: car.name,
              isPlayer: car.isPlayer,
              sessionType: manifest.type,
              lapNumber,
              standingStart: isStandingStart(lap, manifest.type),
              lapTimeMs: lap.lapTime ?? lastClockMs(trace),
              sectorEndsMs: lap.sectorEndsMs,
            },
            manifest.trackLengthM,
            manifest.sectorStartsM,
          );
          timed.push({
            lapNumber,
            startS,
            lap:
              lap.lapTime === null
                ? withRecordedClock(prepared, trace)
                : prepared,
          });
        } catch {
          // Too few samples to place the car: it sits this lap out.
        }
      }
      return { ...car, timeline: buildCarTimeline(timed) };
    });
    // The message's distance is its first car's, whoever the page focuses.
    const first = cars.find(
      (car) => car.driverIndex === event["involved-drivers"][0],
    )?.timeline;
    const momentS =
      (first && passageNear(first, plan.distanceM, plan.momentS)) ??
      plan.momentS;
    return {
      status: "ready",
      momentS,
      fromS: momentS - REPLAY_BEFORE_S,
      toS: momentS + REPLAY_AFTER_S,
      distanceM: plan.distanceM,
      trackLengthM: manifest.trackLengthM,
      cars,
    };
  }, [event, manifest, plan, session, traces]);
}

/**
 * Whether a race-control message can be replayed from this save's own
 * recording: a collision or overtake whose moment is known, with a lap of an
 * involved car recorded.
 */
export function useCanReplayIncident(
  session: TelemetrySession,
  sessionSlug: string,
): ((event: RaceControlEvent) => boolean) | undefined {
  const ownSave = useMemo(() => [sessionSlug], [sessionSlug]);
  // Partial laps count: a car that crashed out has only part of its last lap.
  const manifest = useSessionRecordingManifest(ownSave, { anyLaps: true });
  return useMemo(() => {
    if (!manifest) return undefined;
    const recorded = new Set(
      manifest.drivers.flatMap((driver) =>
        driver.laps.map((lap) => `${driver.index}~${lap.lapNumber}`),
      ),
    );
    return (event: RaceControlEvent) => {
      const incident = raceIncident(session, event);
      return (
        !!incident &&
        incident.momentS !== undefined &&
        incident.laps.some((lap) =>
          recorded.has(`${lap.driverIndex}~${lap.lapNumber}`),
        )
      );
    };
  }, [manifest, session]);
}
