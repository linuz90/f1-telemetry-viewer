import type {
  DriverData,
  RaceControlEvent,
  TelemetrySession,
} from "../types/telemetry";
import { getRaceControlEvents } from "../utils/raceControl";
import { hasCompleteLapTiming } from "../utils/stats/laps";

/**
 * Race-control incidents worth reviewing: two cars in one place, each on its
 * own recorded lap, at the spot and the moment it happened.
 */

/** Messages that put two cars side by side at one spot on the lap. */
const INCIDENT_TYPES = new Set(["COLLISION", "OVERTAKE"]);

export interface IncidentLap {
  driverIndex: number;
  lapNumber: number;
}

export interface RaceIncident {
  /**
   * The cars' own laps where they could be told, the focused driver first
   * when involved. A car whose lap cannot be told is left out.
   */
  laps: IncidentLap[];
  /** Lap distance of the first involved car when the message fired. */
  distanceM: number;
  /**
   * Race time it happened, seconds from the start, estimated from a known
   * car's lap time and how far round the lap the spot is. Undefined when no
   * involved car's lap start is known.
   */
  momentS?: number;
  /** The game's frame it happened on, which places it without any lap times. */
  frame?: number;
}

export function raceIncident(
  session: TelemetrySession,
  event: RaceControlEvent,
  focusedDriverIndex?: number,
): RaceIncident | null {
  if (!INCIDENT_TYPES.has(event["message-type"])) return null;
  // A swap with a car in the pit lane is a pit stop, not a pass.
  if (event["overtaker-pitting"] || event["overtaken-pitting"]) return null;
  const involved = event["involved-drivers"];
  const distanceM = event["lap-distance"];
  if (involved?.length !== 2 || typeof distanceM !== "number") return null;
  if (!Number.isFinite(distanceM)) return null;

  const ownLaps = carLaps(session, event, distanceM);
  const laps = involved.flatMap((driverIndex, i) => {
    const lapNumber = ownLaps[i];
    return lapNumber === null ? [] : [{ driverIndex, lapNumber }];
  });
  if (laps.length === 0) return null;
  const momentS = incidentMomentS(session, laps, distanceM);
  if (laps.length === 2 && laps[1].driverIndex === focusedDriverIndex)
    laps.reverse();
  return { laps, distanceM, momentS, frame: event["frame-id"] ?? undefined };
}

/** When the first car whose lap is known passed the spot, in race seconds. */
function incidentMomentS(
  session: TelemetrySession,
  laps: readonly IncidentLap[],
  distanceM: number,
): number | undefined {
  const trackLengthM = session["session-info"]?.["track-length"];
  if (!(trackLengthM > 0)) return undefined;
  const fraction = Math.min(1, Math.max(0, distanceM / trackLengthM));
  const drivers = session["classification-data"] ?? [];
  const histories = laps.map((lap) =>
    timedLaps(drivers.find((driver) => driver.index === lap.driverIndex)),
  );
  // The moment falls within each car's own lap, as far as its completed
  // laps tell.
  const spans = laps.map((lap, i) => {
    const startMs = lapStartMs(histories[i].times, lap.lapNumber);
    const lapMs = histories[i].times[lap.lapNumber - 1];
    const endMs =
      startMs === undefined || lapMs === undefined
        ? undefined
        : startMs + lapMs;
    return { startMs, endMs };
  });
  const missMs = (atMs: number) =>
    Math.max(
      0,
      ...spans.map(({ startMs, endMs }) =>
        Math.max(
          startMs === undefined ? 0 : startMs - atMs,
          endMs === undefined ? 0 : atMs - endMs,
        ),
      ),
    );
  // The spot is the first car's distance. For the other car a lap behind it
  // or ahead across the line, that distance is a lap later or earlier.
  const acrossTheLine = (atMs: number, lapMs: number) =>
    missMs(atMs) <= lapMs / 2
      ? atMs
      : [atMs + lapMs, atMs - lapMs].reduce(
          (best, at) => (missMs(at) < missMs(best) ? at : best),
          atMs,
        );
  // A completed lap first: a borrowed time (a car that stopped on its lap)
  // can be far out. Of two, the quicker: an even pace round the lap puts
  // the car where it was, and a slow lap was slow somewhere (a car that
  // stopped and went on put the moment 8 s out).
  for (const borrow of [false, true]) {
    const timed = laps
      .map((lap, i) => ({
        i,
        atMs: passMs(histories[i], lap.lapNumber, fraction, borrow),
        lapMs: lapDurationMs(histories[i], lap.lapNumber, borrow),
      }))
      .filter(
        (entry): entry is { i: number; atMs: number; lapMs: number } =>
          entry.atMs !== undefined && entry.lapMs !== undefined,
      )
      .sort((a, b) => a.lapMs - b.lapMs);
    if (timed.length > 0)
      return acrossTheLine(timed[0].atMs, timed[0].lapMs) / 1000;
  }
  // Neither car finished a lap to time it by (a first-lap crash out): the
  // field's fastest time for that lap stands in, and the replay finds the
  // car's own passage near it.
  for (const [i, lap] of laps.entries()) {
    const startMs = lapStartMs(histories[i].times, lap.lapNumber);
    const fieldMs = Math.min(
      ...drivers
        .map((driver) => timedLaps(driver).times[lap.lapNumber - 1])
        .filter((ms): ms is number => ms !== undefined),
    );
    if (startMs !== undefined && Number.isFinite(fieldMs))
      return (startMs + fraction * fieldMs) / 1000;
  }
  return undefined;
}

/**
 * A driver's race clock from the lap history, in seconds from the start:
 * when each lap began, and how long it took (a lap still running when the
 * save ended borrows the lap before's, unless a partial lap cut it short).
 */
export interface DriverRaceClock {
  lapStartS(lap: number): number | undefined;
  lapTimeS(lap: number): number | undefined;
}

export function driverRaceClock(
  driver: DriverData | undefined,
): DriverRaceClock {
  const history = timedLaps(driver);
  return {
    lapStartS: (lap) => {
      const ms = lapStartMs(history.times, lap);
      return ms === undefined ? undefined : ms / 1000;
    },
    lapTimeS: (lap) => {
      const ms = lapDurationMs(history, lap, true);
      return ms === undefined ? undefined : ms / 1000;
    },
  };
}

function isLapNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1;
}

/**
 * Each involved car's own lap, or null where it cannot be told. Pits n'
 * Giggles' incident viewer branch stores them (`car-laps`, null for an
 * unknown car); `lap-number` is the leader's lap, not the cars'. A lap it
 * leaves out comes from the lap history: see `inferLap()`.
 */
function carLaps(
  session: TelemetrySession,
  event: RaceControlEvent,
  distanceM: number,
): (number | null)[] {
  const stored = event["car-laps"];
  const laps = event["involved-drivers"].map((_, i) => {
    const lap = Array.isArray(stored) ? stored[i] : undefined;
    return isLapNumber(lap) ? lap : null;
  });
  if (laps.every((lap) => lap !== null)) return laps;

  const leaderLap = event["lap-number"];
  if (!isLapNumber(leaderLap)) return laps;
  // Nobody can be behind the leader's first lap.
  if (leaderLap === 1) return laps.map((lap) => lap ?? 1);
  const trackLengthM = session["session-info"]?.["track-length"];
  if (!(trackLengthM > 0)) return laps;

  const drivers = session["classification-data"] ?? [];
  const histories = event["involved-drivers"].map((index) =>
    timedLaps(drivers.find((driver) => driver.index === index)),
  );
  const fraction = Math.min(1, Math.max(0, distanceM / trackLengthM));
  const finish = winnerFinish(session);
  const context: InferContext = {
    leaderLap,
    fraction,
    allTimes: drivers.map((driver) => timedLaps(driver).times),
    notBeforeMs:
      finish && event.id > finish.messageId ? finish.finishMs : undefined,
  };
  // A car whose lap is known pins the moment the other car is matched to,
  // from a completed lap only: a borrowed lap time is too rough to pin it.
  let anchorMs = laps
    .map((lap, i) =>
      lap === null ? undefined : passMs(histories[i], lap, fraction, false),
    )
    .find((ms) => ms !== undefined);
  return laps.map((lap, i) => {
    if (lap !== null) return lap;
    const inferred = inferLap(histories[i], context, anchorMs);
    if (inferred !== null && anchorMs === undefined)
      anchorMs = passMs(histories[i], inferred, fraction, false);
    return inferred;
  });
}

interface InferContext {
  leaderLap: number;
  /** How far round the lap the incident was, 0 to 1. */
  fraction: number;
  allTimes: number[][];
  /** Race time the message came after: the winner's finish, for one logged after it. */
  notBeforeMs?: number;
}

/** How far before the winner's finish an even-pace passage may land and still be after it. */
const FINISH_SLACK_MS = 10_000;

const winnerFinishes = new WeakMap<
  TelemetrySession,
  { messageId: number; finishMs: number } | null
>();

/**
 * The race winner's message and their finish in race time. `lap-number`
 * stays on the last lap after the flag, so a collision on the slowing-down
 * lap reads like one on the last lap, which the recording does hold. Only
 * the order of messages tells them apart.
 */
function winnerFinish(
  session: TelemetrySession,
): { messageId: number; finishMs: number } | null {
  const known = winnerFinishes.get(session);
  if (known !== undefined) return known;
  const message = getRaceControlEvents(session).find(
    (event) => event["message-type"] === "RACE_WINNER",
  );
  const winner = (session["classification-data"] ?? []).find(
    (driver) => driver.index === message?.["involved-drivers"]?.[0],
  );
  const totalLaps = session["session-info"]?.["total-laps"];
  const { times, cutShort } = timedLaps(winner);
  const finishMs = lapStartMs(times, times.length + 1);
  const result =
    message && !cutShort && times.length === totalLaps && finishMs !== undefined
      ? { messageId: message.id, finishMs }
      : null;
  winnerFinishes.set(session, result);
  return result;
}

/**
 * A car's own lap from race time, summed from lap times (flashbacks and
 * pauses drop out, unlike the wall clock). With a moment pinned by the other
 * car, it is the lap that put this car at the spot closest to that moment,
 * whole laps apart for a car being lapped. Without one, it is the lap that
 * put it there while the leader drove the message's lap: between the first
 * car starting that lap and the first starting the next. A car still
 * finishing the lap before while the leader has crossed the line is the
 * common case, about one incident in six. A lap whose passage lands more than
 * half a lap from that moment is not the car's: its history was cut short,
 * so it is left out rather than guessed.
 */
function inferLap(
  history: LapHistory,
  { leaderLap, fraction, allTimes, notBeforeMs }: InferContext,
  anchorMs: number | undefined,
): number | null {
  const firstStartMs = (lap: number) => {
    const starts = allTimes
      .map((driverTimes) => lapStartMs(driverTimes, lap))
      .filter((start): start is number => start !== undefined);
    return starts.length > 0 ? Math.min(...starts) : undefined;
  };
  const windowStart = firstStartMs(leaderLap) ?? 0;
  const windowEnd = firstStartMs(leaderLap + 1);
  const missMs = (atMs: number) =>
    anchorMs !== undefined
      ? Math.abs(atMs - anchorMs)
      : // After the winner's finish the leader's lap says nothing.
        notBeforeMs !== undefined
        ? 0
        : atMs < windowStart
          ? windowStart - atMs
          : windowEnd !== undefined && atMs >= windowEnd
            ? atMs - windowEnd
            : 0;
  let best: { lap: number; missMs: number } | undefined;
  // From the leader's lap down: no car is ahead of the leader, and on a tie
  // the later lap wins.
  for (let lap = leaderLap; lap >= 1; lap--) {
    const atMs = passMs(history, lap, fraction, true);
    const duration = lapDurationMs(history, lap, true);
    if (atMs === undefined || duration === undefined) continue;
    // After the winner's finish, each car is on its last lap, which it
    // completed, or past the flag on a lap no history holds.
    if (
      notBeforeMs !== undefined &&
      (lap > (history.finishedLaps ?? history.times.length) ||
        atMs < notBeforeMs - FINISH_SLACK_MS)
    )
      continue;
    const miss = missMs(atMs);
    if (miss > duration / 2) continue;
    if (!best || miss < best.missMs) best = { lap, missMs: miss };
  }
  return best?.lap ?? null;
}

interface LapHistory {
  /**
   * Lap times in ms up to the first lap without full timing: a partial
   * sector fragment counted as a lap would shift every later lap's start.
   */
  times: number[];
  /** A later lap has full timing, so the history stops at a fragment, not at the car's last lap. */
  cutShort: boolean;
  /** Laps the car was classified with: the one after is past the flag, even when the last one has no time. */
  finishedLaps?: number;
}

function timedLaps(driver: DriverData | undefined): LapHistory {
  const laps = driver?.["session-history"]?.["lap-history-data"] ?? [];
  const classified = driver?.["final-classification"]?.["num-laps"];
  const finishedLaps = isLapNumber(classified) ? classified : undefined;
  const end = laps.findIndex((lap) => !hasCompleteLapTiming(lap));
  if (end < 0) {
    return {
      times: laps.map((lap) => lap["lap-time-in-ms"]),
      cutShort: false,
      finishedLaps,
    };
  }
  return {
    times: laps.slice(0, end).map((lap) => lap["lap-time-in-ms"]),
    cutShort: laps.slice(end + 1).some(hasCompleteLapTiming),
    finishedLaps,
  };
}

/** Race time (ms of driving, from the start) at which a car began this lap. */
function lapStartMs(times: readonly number[], lap: number): number | undefined {
  if (lap - 1 > times.length) return undefined;
  let total = 0;
  for (let i = 0; i < lap - 1; i++) total += times[i];
  return total;
}

/**
 * A lap's time. With `borrow`, the lap a car was still driving when the save
 * ended, or it stopped, takes the lap before's; a history cut short by a
 * fragment knows nothing past it.
 */
function lapDurationMs(
  history: LapHistory,
  lap: number,
  borrow: boolean,
): number | undefined {
  const { times, cutShort } = history;
  return times[lap - 1] ?? (borrow && !cutShort ? times[lap - 2] : undefined);
}

/** When a car passed `fraction` of the way round this lap. */
function passMs(
  history: LapHistory,
  lap: number,
  fraction: number,
  borrow: boolean,
): number | undefined {
  const start = lapStartMs(history.times, lap);
  const duration = lapDurationMs(history, lap, borrow);
  return start === undefined || duration === undefined
    ? undefined
    : start + fraction * duration;
}
