import type { TelemetrySession } from "../types/telemetry";
import type { LapTrace } from "../utils/lapRecording/types";
import { getRaceControlEvents } from "../utils/raceControl";
import { isRaceSessionType } from "../utils/sessionTypes";
import { driverRaceClock, type IncidentLap } from "./raceIncidents";

/**
 * Where on a 2026 race lap Overtake Mode was unlocked. Recordings hold Boost
 * but not this, so it is worked out by the game's own rule: a car within a
 * second of any car ahead at the detection line has it from the activation
 * line until it passes that line again, unless race control has it off.
 * `docs/lap-telemetry.md` says how the rule was checked against a race.
 */

const GAP_S = 1;
/**
 * How far ahead the lap history may put a car that was within `GAP_S` at the
 * line: it only knows lap times, so the cars' own samples decide. Over three
 * races this kept 704 of the 710 passes with one, at about four cars each.
 */
const CANDIDATE_S = [-1, 2.5] as const;
/** Race control's clock is not the cars': it switches the mode on for the
 * whole field as the leader reaches the line, a moment before the next car. */
const CLOCK_SLACK_S = 0.5;

/** Stretches of a lap, in metres. */
export type LapSpans = readonly (readonly [from: number, to: number])[];

export const WHOLE_LAP: LapSpans = [[0, Number.POSITIVE_INFINITY]];

/** Outside races it is unlocked throughout, whoever is ahead. */
export const overtakeAlwaysOn = (sessionType: string) =>
  !isRaceSessionType(sessionType);

export const inSpans = (spans: LapSpans | undefined, d: number) =>
  !!spans?.some(([from, to]) => d >= from && d < to);

export interface OvertakePlan {
  /** The laps whose traces decide it: the car's own and those just ahead. */
  laps: IncidentLap[];
  /** Null while one of the car's own laps is missing. */
  spans(traceOf: (lap: IncidentLap) => LapTrace | undefined): LapSpans | null;
}

/** Null when the save cannot place the lap in the race. */
export function planOvertakeMode(
  session: TelemetrySession,
  own: IncidentLap,
  lines: { detectionM: number; activationM: number },
  isRecorded: (lap: IncidentLap) => boolean,
): OvertakePlan | null {
  const info = session["session-info"];
  const clocks = new Map(
    (session["classification-data"] ?? []).map((driver) => [
      driver.index,
      driverRaceClock(driver),
    ]),
  );
  const startS = ({ driverIndex, lapNumber }: IncidentLap) =>
    clocks.get(driverIndex)?.lapStartS(lapNumber);
  const ownStartS = startS(own);
  if (ownStartS === undefined || !(info?.["track-length"] > 0)) return null;
  const share = lines.detectionM / info["track-length"];
  const off = switchedOff(session, [...clocks.values()]);

  // Spa's activation line is the start line, so a pass counts a lap later.
  const wait = lines.activationM > lines.detectionM ? 0 : 1;
  const before = own.lapNumber - 1 - wait;
  // The last lap's pass would count for a lap nobody drives.
  const after =
    !wait && own.lapNumber === info["total-laps"] ? before : before + 1;

  /** Cars the lap history puts close ahead of this one at the line. */
  const ahead = (lapNumber: number): IncidentLap[] => {
    const start = startS({ ...own, lapNumber });
    const time = clocks.get(own.driverIndex)?.lapTimeS(lapNumber);
    if (start === undefined || time === undefined) return [];
    const found: IncidentLap[] = [];
    for (const [driverIndex, clock] of clocks) {
      if (driverIndex === own.driverIndex) continue;
      for (let n = 1; ; n += 1) {
        const from = clock.lapStartS(n);
        const lapS = clock.lapTimeS(n);
        if (from === undefined || lapS === undefined) break;
        const atStart = start - from;
        const over = time - lapS;
        // At the lap's end, at an even pace, and at its start, which a stop
        // on this lap leaves alone. Everyone starts lap 1 at once.
        const gaps = [atStart + over, atStart + share * over];
        if (lapNumber > 1) gaps.push(atStart);
        const lap = { driverIndex, lapNumber: n };
        if (
          gaps.some((gap) => gap >= CANDIDATE_S[0] && gap <= CANDIDATE_S[1]) &&
          isRecorded(lap)
        )
          found.push(lap);
      }
    }
    return found;
  };
  const passes = new Map(
    [before, after]
      .filter((lapNumber) => lapNumber >= 1)
      .map((lapNumber) => [lapNumber, ahead(lapNumber)]),
  );

  return {
    laps: [
      own,
      ...[...passes].flatMap(([lapNumber, cars]) =>
        // Nobody near: the pass is settled without a trace.
        cars.length ? [{ ...own, lapNumber }, ...cars] : [],
      ),
    ].filter(
      (lap, i, all) =>
        isRecorded(lap) &&
        all.findIndex(
          (other) =>
            other.driverIndex === lap.driverIndex &&
            other.lapNumber === lap.lapNumber,
        ) === i,
    ),
    spans(traceOf) {
      const trace = traceOf(own);
      if (!trace) return null;
      const passedS = (lap: IncidentLap) => {
        const start = startS(lap);
        const at = passageS(traceOf(lap), lines.detectionM);
        return start === undefined || at === undefined ? undefined : start + at;
      };
      /** When a pass of the detection line unlocked it, in race seconds. */
      const unlockedS = (lapNumber: number) => {
        const cars = passes.get(lapNumber) ?? [];
        const at = cars.length ? passedS({ ...own, lapNumber }) : undefined;
        if (at === undefined) return undefined;
        const heard = at + CLOCK_SLACK_S;
        if (off.some(([from, to]) => heard >= from && heard < to))
          return undefined;
        const close = cars.some((car) => {
          const gap = at - (passedS(car) ?? Number.POSITIVE_INFINITY);
          return gap > 0 && gap <= GAP_S;
        });
        return close ? at : undefined;
      };
      const stretches: [lapNumber: number, from: number, to: number][] = [
        [before, 0, lines.activationM],
        [after, lines.activationM, Number.POSITIVE_INFINITY],
      ];
      return stretches.flatMap(([lapNumber, from, to]) => {
        const at = to > from ? unlockedS(lapNumber) : undefined;
        if (at === undefined) return [];
        // Switched off since, it stays off until the car earns it again.
        const cut = off.find(([start]) => start >= at)?.[0];
        const end =
          cut === undefined
            ? to
            : Math.min(to, distanceM(trace, cut - ownStartS));
        return end > from ? [[from, end] as const] : [];
      });
    },
  };
}

/**
 * When race control had Overtake Mode off, in race seconds. Its messages carry
 * the wall clock, which runs on while a race is paused, so each is held inside
 * the leader's lap it names. A race whose first message switches the mode on
 * began without it.
 */
function switchedOff(
  session: TelemetrySession,
  clocks: ReturnType<typeof driverRaceClock>[],
): [from: number, to: number][] {
  const events = getRaceControlEvents(session);
  const lightsOut = events.find(
    (event) => event["message-type"] === "LIGHTS_OUT",
  )?.timestamp;
  const leaderStartS = (lap: number) =>
    Math.min(
      ...clocks.map(
        (clock) => clock.lapStartS(lap) ?? Number.POSITIVE_INFINITY,
      ),
    );
  const spans: [number, number][] = [];
  let from: number | undefined = 0;
  let first = true;
  for (const event of events) {
    const on = event["message-type"] === "OVERTAKE_MODE_ENABLED";
    if (!on && event["message-type"] !== "OVERTAKE_MODE_DISABLED") continue;
    const lap = event["lap-number"] ?? 1;
    const lapStart = leaderStartS(lap);
    const lapEnd = leaderStartS(lap + 1);
    const at =
      lightsOut === undefined
        ? on
          ? lapEnd
          : lapStart
        : Math.min(lapEnd, Math.max(lapStart, event.timestamp - lightsOut));
    if (on) {
      if (from !== undefined) spans.push([from, at]);
      from = undefined;
    } else if (first || from === undefined) from = at;
    first = false;
  }
  if (!first && from !== undefined)
    spans.push([from, Number.POSITIVE_INFINITY]);
  return spans;
}

/** Seconds into the lap at which the car last crossed a distance. */
function passageS(trace: LapTrace | undefined, d: number): number | undefined {
  const at = trace?.lap_distance;
  const ms = trace?.lap_time_ms;
  if (!at || !ms) return undefined;
  for (let i = at.length - 1; i > 0; i -= 1) {
    if (at[i - 1] < d && at[i] >= d) {
      const part = (d - at[i - 1]) / (at[i] - at[i - 1]);
      return (ms[i - 1] + part * (ms[i] - ms[i - 1])) / 1000;
    }
  }
  return undefined;
}

/** Lap distance the car had reached at a moment of its lap. */
function distanceM(trace: LapTrace, atS: number): number {
  const at = trace.lap_distance;
  const ms = trace.lap_time_ms;
  if (!at || !ms) return 0;
  const i = ms.findIndex((value) => value / 1000 >= atS);
  return i < 0 ? Number.POSITIVE_INFINITY : at[i];
}
