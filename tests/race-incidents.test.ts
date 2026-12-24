import assert from "node:assert/strict";
import test from "node:test";
import {
  collisionSeverity,
  collisionsBySeverity,
} from "../src/analysis/collisionSeverity";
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

test("collisions rank by game severity across laps, then by time and message ID", () => {
  const messages = [
    event({ id: 1, timestamp: 5, "lap-number": 1, severity: "LOW" }),
    event({ id: 2, timestamp: 6, "lap-number": 1, severity: "None" }),
    event({ id: 3, timestamp: 10, "lap-number": 1, severity: "MEDIUM" }),
    event({ id: 6, timestamp: 96, "lap-number": 2, severity: "HIGH" }),
    event({ id: 5, timestamp: 96, "lap-number": 2, severity: "HIGH" }),
    event({ id: 4, timestamp: 81, "lap-number": 2, severity: "HIGH" }),
    event({ id: 7, timestamp: 190 }),
    event({ id: 8, timestamp: 191, severity: "Unknown (99)" }),
    event({
      id: 9,
      timestamp: 192,
      "message-type": "CAR_DAMAGE",
      severity: "HIGH",
    }),
  ];
  assert.deepEqual(
    collisionsBySeverity(messages).map((message) => [
      message.id,
      collisionSeverity(message),
    ]),
    [
      [4, "High"],
      [5, "High"],
      [6, "High"],
      [3, "Medium"],
      [1, "Low"],
      [2, "Unrated"],
      [7, "Unrated"],
      [8, "Unrated"],
    ],
  );
});

test("the severity view needs at least one collision with a known game rating", () => {
  const messages = [
    event({ id: 1, severity: "None" }),
    event({ id: 2 }),
    event({ id: 3, "message-type": "PENALTY", severity: "HIGH" }),
  ];
  assert.deepEqual(collisionsBySeverity(messages), []);
  assert.equal(
    collisionsBySeverity([...messages, event({ id: 4, severity: "LOW" })])
      .length,
    3,
  );
});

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

test("a car that never finished the lap does not pin the other car", () => {
  // A safety-car lap 2, then car 6 stops on lap 3 while car 7 finishes it.
  const race = {
    "session-info": { "track-length": TRACK_LENGTH_M },
    "classification-data": [
      driver(6, [80_000, 130_000]),
      driver(7, [81_000, 130_000, 72_000]),
    ],
  } as unknown as TelemetrySession;
  for (const involved of [
    [6, 7],
    [7, 6],
  ]) {
    const incident = raceIncident(
      race,
      event({ "involved-drivers": involved, "lap-distance": 2800 }),
    );
    // Car 6's lap 3 is never recorded complete, so its link drops it later.
    assert.deepEqual(
      incident?.laps.find((lap) => lap.driverIndex === 7)?.lapNumber,
      3,
    );
    // The moment comes from car 7's completed lap, not car 6's borrowed
    // time: 211 + 0.7 × 72 = 261.4 s.
    assert.ok(
      incident?.momentS !== undefined &&
        Math.abs(incident.momentS - 261.4) < 0.01,
    );
  }
});

test("a first-lap crash out is timed by the field's first lap", () => {
  // Neither car finished lap 1; the leader ran it in 60 s.
  const incident = raceIncident(
    session([driver(5, []), driver(6, [])]),
    event({
      "involved-drivers": [5, 6],
      "lap-number": 1,
      "lap-distance": 1000,
    }),
  );
  assert.ok(
    incident?.momentS !== undefined && Math.abs(incident.momentS - 15) < 0.01,
  );
});

test("a partial lap just before the incident leaves that car out", () => {
  // Car 8's lap 2 is a fragment: its lap 3 cannot be told, and borrowing a
  // lap time would put it on lap 2 just before the leader's lap 3.
  const race = {
    "session-info": { "track-length": TRACK_LENGTH_M },
    "classification-data": [
      driver(8, [80_000, 32_000, 72_000], 2),
      driver(9, [81_000, 72_000, 72_000]),
    ],
  } as unknown as TelemetrySession;
  for (const involved of [
    [8, 9],
    [9, 8],
  ]) {
    const incident = raceIncident(
      race,
      event({ "involved-drivers": involved, "lap-distance": 3200 }),
    );
    assert.deepEqual(incident?.laps, [{ driverIndex: 9, lapNumber: 3 }]);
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

test("cars either side of the line meet at the line, not a lap apart", () => {
  // Car 5 began lap 2 at 80 s and is 2 m past the line; car 6 is a few metres
  // short of finishing its lap 1, at 80.1 s.
  const race = session([driver(5, [80_000]), driver(6, [80_100])]);
  const incident = raceIncident(
    race,
    event({
      "involved-drivers": [5, 6],
      "lap-number": 2,
      "lap-distance": 2,
      "car-laps": [2, 1],
    }),
  );
  assert.ok(
    incident?.momentS !== undefined && Math.abs(incident.momentS - 80.1) < 0.5,
    String(incident?.momentS),
  );
});

test("a collision after the winner's message is not put on the last lap", () => {
  // The leader finishes lap 4 at 240 s and wins; the message still says lap 4.
  const race = {
    ...session(),
    "session-info": { "track-length": TRACK_LENGTH_M, "total-laps": 4 },
    "race-control": [
      event({ id: 5, "message-type": "RACE_WINNER", "involved-drivers": [0] }),
    ],
  } as unknown as TelemetrySession;
  const onLastLap = event({ id: 4, "lap-number": 4, "lap-distance": 1000 });
  assert.deepEqual(
    raceIncident(race, onLastLap)?.laps.map((lap) => lap.lapNumber),
    [4, 4],
  );
  // On the slowing-down lap, which the lap history and recording don't hold.
  assert.equal(raceIncident(race, { ...onLastLap, id: 6 }), null);
});

test("the moment comes from the involved car that kept an even pace", () => {
  // Car 7 stopped on lap 1 and took 160 s; car 8, a lap ahead, ran 60 s laps
  // and reached 3700 m of lap 2 at 60 + 0.925 × 60 = 115.5 s.
  const race = session([driver(7, [160_000]), driver(8, [60_000, 60_000])]);
  const incident = raceIncident(
    race,
    event({
      "involved-drivers": [7, 8],
      "lap-distance": 3700,
      "car-laps": [1, 2],
    }),
  );
  assert.ok(
    incident?.momentS !== undefined &&
      Math.abs(incident.momentS - 115.5) < 0.01,
    String(incident?.momentS),
  );
});

test("a lapped car still on its last lap after the winner's message is put there", () => {
  // The winner finishes at 240 s. Cars 5 and 6, laps of 117, 118 and 90 s,
  // reach 3600 m of their last lap at 235 + 0.9 × 90 = 316 s.
  const race = {
    ...session([
      driver(5, [117_000, 118_000, 90_000]),
      driver(6, [117_000, 118_000, 90_000]),
    ]),
    "session-info": { "track-length": TRACK_LENGTH_M, "total-laps": 4 },
    "race-control": [
      event({ id: 5, "message-type": "RACE_WINNER", "involved-drivers": [0] }),
    ],
  } as unknown as TelemetrySession;
  const incident = raceIncident(
    race,
    event({
      id: 6,
      "involved-drivers": [5, 6],
      "lap-number": 4,
      "lap-distance": 3600,
    }),
  );
  assert.deepEqual(
    incident?.laps.map((lap) => lap.lapNumber),
    [3, 3],
  );
});

test("a finisher whose last lap has no time is still on it after the winner's message", () => {
  // Car 9's lap 4 has only a sector fragment, but it was classified with 4
  // laps; with car 2 it reaches 3900 m of lap 4 at 186 + 0.975 × 62 = 246.5 s,
  // after the winner's finish at 240 s.
  const car9 = {
    ...driver(9, [62_000, 62_000, 62_000, 62_000], 4),
    "final-classification": { "num-laps": 4 },
  } as unknown as DriverData;
  const race = {
    ...session([car9]),
    "session-info": { "track-length": TRACK_LENGTH_M, "total-laps": 4 },
    "race-control": [
      event({ id: 5, "message-type": "RACE_WINNER", "involved-drivers": [0] }),
    ],
  } as unknown as TelemetrySession;
  const incident = raceIncident(
    race,
    event({
      id: 6,
      "involved-drivers": [9, 2],
      "lap-number": 4,
      "lap-distance": 3900,
    }),
  );
  assert.deepEqual(incident?.laps, [
    { driverIndex: 9, lapNumber: 4 },
    { driverIndex: 2, lapNumber: 4 },
  ]);
});
