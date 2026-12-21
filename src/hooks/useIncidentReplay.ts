import { useMemo } from "react";
import {
  buildCarTimeline,
  canReplayFrom,
  buildFrameTimelines,
  coversSpan,
  keepNearestCars,
  PASS_SEARCH_S,
  passageNear,
  passOnTrack,
  planIncidentReplay,
  recordedAround,
  relatedContactTimes,
  REPLAY_AFTER_S,
  REPLAY_BEFORE_S,
  type CarTimeline,
  type RawLap,
  type ReplayCarPlan,
  type TimedLap,
} from "../analysis/incidentReplay";
import { prepareLap } from "../analysis/lapTelemetryAnalysis";
import { driverRaceClock } from "../analysis/raceIncidents";
import type { RaceControlEvent, TelemetrySession } from "../types/telemetry";
import { isStandingStart } from "../utils/lapRecording/reader";
import type { LapTrace } from "../utils/lapRecording/types";
import { getRaceControlEvents } from "../utils/raceControl";
import { useLapTraces, useSessionRecording } from "./useLapRecordings";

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
      /**
       * When the incident happened on the cars' timelines: seconds from the
       * message's frame, or race time in a recording without frame numbers.
       */
      momentS: number;
      momentLabel: "Contact" | "Pass" | "Message";
      contacts: number[];
      fromS: number;
      toS: number;
      distanceM: number;
      trackLengthM: number;
      /** The involved cars first, the focused driver leading. */
      cars: ReplayCar[];
      /**
       * An overtake whose cars did not swap places on the road before the
       * message: the game changed the order without a pass in view.
       */
      noPassFound?: boolean;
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
  const { manifest, pending, failed } = useSessionRecording(ownSave, {
    anyLaps: true,
  });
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
    if (event && pending) return { status: "loading" };
    if (event && failed) return { status: "failed" };
    if (!event || !manifest || !plan) return { status: "none" };
    let next = 0;
    const loads = plan.cars.map((car) =>
      car.laps.map((lapNumber) => ({ lapNumber, ...traces[next++] })),
    );
    // A nearby candidate that fails to load is left out; an involved car
    // can't be.
    if (
      loads.some(
        (laps, carIndex) =>
          plan.cars[carIndex].involved && laps.some((lap) => lap.error),
      )
    )
      return { status: "failed" };
    if (loads.flat().some((lap) => !lap.trace && !lap.error))
      return { status: "loading" };
    const drivers = session["classification-data"] ?? [];
    const lapsOf = loads.map((laps) =>
      laps.flatMap(({ lapNumber, trace }): RawLap[] =>
        trace ? [{ lapNumber, trace }] : [],
      ),
    );
    const messages = getRaceControlEvents(session);
    const frameTimelines =
      plan.frame !== undefined &&
      lapsOf.flat().every(({ trace }) => trace.frame_id)
        ? buildFrameTimelines(lapsOf, {
            eventFrame: plan.frame,
            flashbackFrames: messages.flatMap((message) =>
              message["message-type"] === "FLASHBACK"
                ? (message["frame-id"] ?? [])
                : [],
            ),
            trackLengthM: manifest.trackLengthM,
          })
        : undefined;
    // Frames whose length can't be measured fall back to race time, while
    // frames that weren't recorded around the incident leave nothing to show.
    const byFrame = frameTimelines?.some(Boolean) ? frameTimelines : undefined;
    if (
      plan.frame !== undefined &&
      frameTimelines &&
      !byFrame &&
      !recordedAround(lapsOf.flat(), plan.frame)
    )
      return { status: "none" };
    const planned = plan.cars.map((car, carIndex): ReplayCar => {
      if (byFrame) return { ...car, timeline: byFrame[carIndex] };
      const recorded = manifest.drivers.find(
        (driver) => driver.index === car.driverIndex,
      );
      const clock = driverRaceClock(
        drivers.find((driver) => driver.index === car.driverIndex),
      );
      const timed: TimedLap[] = [];
      for (const { lapNumber, trace } of lapsOf[carIndex]) {
        const lap = recorded?.laps.find(
          (entry) => entry.lapNumber === lapNumber,
        );
        const startS = clock.lapStartS(lapNumber);
        if (!lap || startS === undefined) continue;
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
              untimed: lap.lapTime === null,
              sectorEndsMs: lap.sectorEndsMs,
            },
            manifest.trackLengthM,
            manifest.sectorStartsM,
          );
          timed.push({ lapNumber, startS, lap: prepared });
        } catch {
          // Too few samples to place the car: it sits this lap out.
        }
      }
      return { ...car, timeline: buildCarTimeline(timed) };
    });
    // The Replay button trusts the recording's driver list; neither car
    // recorded around the moment means there is nothing to replay.
    if (planned.every((car) => !car.involved || !car.timeline))
      return { status: "none" };
    // The message's distance is its first car's, whoever the page focuses.
    const [firstIndex, secondIndex] = event["involved-drivers"];
    const timelineOf = (index: number) =>
      planned.find((car) => car.driverIndex === index)?.timeline;
    const first = timelineOf(firstIndex);
    const second = timelineOf(secondIndex);
    let messageS = 0;
    if (!byFrame) {
      if (plan.momentS === undefined) return { status: "none" };
      messageS =
        (first && passageNear(first, plan.distanceM, plan.momentS)) ??
        plan.momentS;
    }
    // An overtake opens on the pass itself, which the message can trail.
    const pass =
      event["message-type"] === "OVERTAKE" && first && second
        ? passOnTrack(first, second, messageS)
        : undefined;
    const momentS = pass ?? messageS;
    const fromS = momentS - REPLAY_BEFORE_S;
    const toS = momentS + REPLAY_AFTER_S;
    // An involved car recorded only well away from the moment is no replay.
    if (
      !planned.some(
        ({ involved, timeline }) =>
          involved &&
          timeline &&
          timeline.t[0] <= toS &&
          timeline.t[timeline.t.length - 1] >= fromS,
      )
    )
      return { status: "none" };
    return {
      status: "ready",
      momentLabel:
        event["message-type"] === "COLLISION"
          ? "Contact"
          : pass !== undefined
            ? "Pass"
            : "Message",
      contacts: relatedContactTimes(
        messages,
        event,
        planned.filter((car) => car.involved),
        fromS,
        toS,
      ),
      momentS,
      fromS,
      toS,
      distanceM: plan.distanceM,
      trackLengthM: manifest.trackLengthM,
      cars: keepNearestCars(
        planned,
        momentS,
        plan.distanceM,
        manifest.trackLengthM,
      ),
      // Said only when both cars were recorded over the whole search.
      noPassFound:
        event["message-type"] === "OVERTAKE" &&
        pass === undefined &&
        !!first &&
        !!second &&
        coversSpan(first, messageS - PASS_SEARCH_S, messageS) &&
        coversSpan(second, messageS - PASS_SEARCH_S, messageS),
    };
  }, [event, failed, manifest, pending, plan, session, traces]);
}

/** Race control offers buttons from the roster immediately. A story keeps
 * its Laps destination until the manifest confirms a matching lap. */
export function useReplayAvailability(
  session: TelemetrySession,
  sessionSlug: string,
) {
  const ownSave = useMemo(() => [sessionSlug], [sessionSlug]);
  const { recording, manifest } = useSessionRecording(ownSave, {
    anyLaps: true,
  });
  return useMemo(() => {
    const canReplay =
      recording &&
      ((event: RaceControlEvent) =>
        canReplayFrom(session, event, recording.drivers));
    const canLink =
      manifest &&
      ((event: RaceControlEvent) =>
        canReplayFrom(session, event, manifest.drivers));
    return { canReplay, canLink };
  }, [recording, manifest, session]);
}
