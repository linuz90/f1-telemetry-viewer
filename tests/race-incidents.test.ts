import assert from "node:assert/strict";
import test from "node:test";
import { raceIncident } from "../src/analysis/raceIncidents";
import type {
  DriverData,
  RaceControlEvent,
  TelemetrySession,
} from "../src/types/telemetry";

const TRACK_LENGTH_M = 4000;

function driver(index: number, lapTimesMs: number[]): DriverData {
  return {
    index,
    "session-history": {
      "lap-history-data": lapTimesMs.map((ms) => ({ "lap-time-in-ms": ms })),
    },
  } as unknown as DriverData;
}

/** Leader (0) laps in 60 s, cars 1 and 2 in 62 s, car 3 is lapped at 90 s. */
function session(): TelemetrySession {
  return {
    "session-info": { "track-length": TRACK_LENGTH_M },
    "classification-data": [
      driver(0, [60_000, 60_000, 60_000, 60_000]),
      driver(1, [62_000, 62_000, 62_000, 62_000]),
      driver(2, [62_000, 62_000, 62_000, 62_000]),
      driver(3, [90_000, 90_000, 90_000]),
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
