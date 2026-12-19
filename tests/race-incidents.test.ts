import assert from "node:assert/strict";
import test from "node:test";
import { raceIncident } from "../src/analysis/raceIncidents";
import type {
  DriverData,
  RaceControlEvent,
  TelemetrySession,
} from "../src/types/telemetry";

const TRACK_LENGTH_M = 4000;

/** A lap whose sectors add up to its time; `fragment` times only sector 1. */
function lap(ms: number, fragment = false) {
  const s1 = Math.round(ms * 0.3);
  const s2 = Math.round(ms * 0.4);
  return {
    "lap-time-in-ms": ms,
    "sector-1-time-in-ms": s1,
    "sector-2-time-in-ms": fragment ? 0 : s2,
    "sector-3-time-in-ms": fragment ? 0 : ms - s1 - s2,
  };
}

function driver(
  index: number,
  lapTimesMs: number[],
  fragmentLap?: number,
): DriverData {
  return {
    index,
    "session-history": {
      "lap-history-data": lapTimesMs.map((ms, i) =>
        lap(ms, i + 1 === fragmentLap),
      ),
    },
  } as unknown as DriverData;
}

/**
 * Leader (0) laps in 60 s, cars 1 and 2 in 62 s, car 3 is lapped at 90 s and
 * car 4 retired before finishing a lap.
 */
function session(extra: DriverData[] = []): TelemetrySession {
  return {
    "session-info": { "track-length": TRACK_LENGTH_M },
    "classification-data": [
      driver(0, [60_000, 60_000, 60_000, 60_000]),
      driver(1, [62_000, 62_000, 62_000, 62_000]),
      driver(2, [62_000, 62_000, 62_000, 62_000]),
      driver(3, [90_000, 90_000, 90_000]),
      driver(4, []),
      ...extra,
    ],
  } as unknown as TelemetrySession;
}

function event(fields: Partial<RaceControlEvent>): RaceControlEvent {
  return {
    id: 1,
    timestamp: 0,
    "message-type": "COLLISION",
    "involved-drivers": [1, 2],
    "lap-number": 3,
    "lap-distance": 2000,
    ...fields,
  } as RaceControlEvent;
}

test("cars still finishing the lap the leader has completed keep their own lap", () => {
  // The leader began lap 3 at 120 s; cars 1 and 2 reach 3900 m of lap 2 at
  // about 122 s, so the message says lap 3 while they are on lap 2.
  const incident = raceIncident(
    session(),
    event({ "message-type": "OVERTAKE", "lap-distance": 3900 }),
  );
  assert.deepEqual(incident?.laps, [
    { driverIndex: 1, lapNumber: 2 },
    { driverIndex: 2, lapNumber: 2 },
  ]);
  assert.equal(incident?.distanceM, 3900);
});

test("a car being lapped is matched on its own, earlier lap", () => {
  const incident = raceIncident(
    session(),
    event({ "involved-drivers": [1, 3] }),
  );
  assert.deepEqual(incident?.laps, [
    { driverIndex: 1, lapNumber: 3 },
    { driverIndex: 3, lapNumber: 2 },
  ]);
});

test("each car's recorded lap wins over the timing match", () => {
  const incident = raceIncident(
    session(),
    event({ "lap-distance": 3900, "car-laps": [3, 3] }),
  );
  assert.deepEqual(
    incident?.laps.map((lap) => lap.lapNumber),
    [3, 3],
  );
});

test("a car missing from the recorded laps is matched to the one that is there", () => {
  const incident = raceIncident(
    session(),
    event({ "lap-distance": 3900, "car-laps": [3, null] }),
  );
  assert.deepEqual(
    incident?.laps.map((lap) => lap.lapNumber),
    [3, 3],
  );
});

test("a car with no lap times still leaves the other car's lap", () => {
  const firstLap = raceIncident(
    session(),
    event({
      "involved-drivers": [4, 1],
      "lap-number": 1,
      "lap-distance": 1000,
    }),
  );
  assert.deepEqual(firstLap?.laps, [
    { driverIndex: 4, lapNumber: 1 },
    { driverIndex: 1, lapNumber: 1 },
  ]);
  const later = raceIncident(session(), event({ "involved-drivers": [4, 1] }));
  assert.deepEqual(later?.laps, [{ driverIndex: 1, lapNumber: 3 }]);
});

test("a car whose own history was cut short is left out, not guessed", () => {
  // Car 5's lap 2 is a sector fragment, so its history ends after lap 1 and
  // its lap at the leader's lap 5 cannot be told.
  const cutShort = driver(5, [62_000, 32_000, 62_000, 62_000, 62_000], 2);
  for (const involved of [
    [5, 1],
    [1, 5],
  ]) {
    const incident = raceIncident(
      session([cutShort]),
      event({ "involved-drivers": involved, "lap-number": 5 }),
    );
    assert.deepEqual(incident?.laps, [{ driverIndex: 1, lapNumber: 5 }]);
  }
});

test("another driver's partial lap does not shift the race clock", () => {
  // Car 5 counted a 20 s sector fragment as lap 1: summed naively, it would
  // start lap 3 at 80 s and pull the leader's lap 3 window early.
  const incident = raceIncident(
    session([driver(5, [20_000, 60_000, 60_000], 1)]),
    event({ "lap-distance": 2400 }),
  );
  assert.deepEqual(
    incident?.laps.map((lap) => lap.lapNumber),
    [3, 3],
  );
});

test("the focused driver's lap comes first", () => {
  const incident = raceIncident(session(), event({}), 2);
  assert.deepEqual(
    incident?.laps.map((lap) => lap.driverIndex),
    [2, 1],
  );
});

test("pit-lane swaps and messages without a spot are not incidents", () => {
  assert.equal(
    raceIncident(
      session(),
      event({ "message-type": "OVERTAKE", "overtaken-pitting": true }),
    ),
    null,
  );
  assert.equal(raceIncident(session(), event({ "lap-distance": null })), null);
  assert.equal(
    raceIncident(session(), event({ "message-type": "PENALTY" })),
    null,
  );
});
