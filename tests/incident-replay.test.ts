import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCarTimeline,
  carStateAt,
  passageNear,
  planIncidentReplay,
  withRecordedClock,
} from "../src/analysis/incidentReplay";
import type { PreparedLap } from "../src/analysis/lapTelemetryAnalysis";
import type {
  DriverData,
  RaceControlEvent,
  TelemetrySession,
} from "../src/types/telemetry";

const TRACK_LENGTH_M = 4000;

function lap(ms: number) {
  const s1 = Math.round(ms * 0.3);
  const s2 = Math.round(ms * 0.4);
  return {
    "lap-time-in-ms": ms,
    "sector-1-time-in-ms": s1,
    "sector-2-time-in-ms": s2,
    "sector-3-time-in-ms": ms - s1 - s2,
  };
}

function driver(index: number, lapTimesMs: number[]): DriverData {
  return {
    index,
    "driver-name": `Driver ${index}`,
    "is-player": index === 1,
    "session-history": { "lap-history-data": lapTimesMs.map(lap) },
  } as unknown as DriverData;
}

/**
 * Leader (0) laps in 60 s; cars 1, 2 and 3 run together in 62 s; car 4 is
 * a long way back at 90 s.
 */
function session(): TelemetrySession {
  return {
    "session-info": { "track-length": TRACK_LENGTH_M },
    "classification-data": [
      driver(0, [60_000, 60_000, 60_000, 60_000]),
      driver(1, [62_000, 62_000, 62_000, 62_000]),
      driver(2, [62_000, 62_000, 62_000, 62_000]),
      driver(3, [62_000, 62_000, 62_000, 62_000]),
      driver(4, [90_000, 90_000, 90_000]),
    ],
  } as unknown as TelemetrySession;
}

const collision = {
  id: 1,
  timestamp: 0,
  "message-type": "COLLISION",
  "involved-drivers": [2, 1],
  // The leader has started lap 3; cars 1 and 2 are finishing lap 2.
  "lap-number": 3,
  "lap-distance": 3900,
} as RaceControlEvent;

const allLaps = () => [1, 2, 3, 4];

test("a replay takes the cars near the spot and their laps across the line", () => {
  const plan = planIncidentReplay(session(), collision, 1, allLaps);
  assert.ok(plan);
  assert.deepEqual(
    plan.cars.map((car) => [car.driverIndex, car.involved]),
    [
      [1, true],
      [2, true],
      // Running with them; the leader and the lapped car are elsewhere.
      [3, false],
    ],
  );
  // The window runs from lap 2's end into lap 3.
  assert.deepEqual(plan.cars[0].laps, [2, 3]);
});

test("a car whose laps weren't recorded joins without laps, so the replay can say so", () => {
  const plan = planIncidentReplay(session(), collision, 1, (index) =>
    index === 2 ? [] : allLaps(),
  );
  assert.deepEqual(plan?.cars.find((car) => car.driverIndex === 2)?.laps, []);
});

/** A lap driven at constant speed: distance and time rise together. */
function steadyLap(lapNumber: number, lapS: number): PreparedLap {
  const n = 41;
  const d = Float64Array.from(
    { length: n },
    (_, i) => (i / (n - 1)) * TRACK_LENGTH_M,
  );
  const t = Float64Array.from({ length: n }, (_, i) => (i / (n - 1)) * lapS);
  const flat = (value: number) => new Float64Array(n).fill(value);
  return {
    context: { lapNumber },
    trackLengthM: TRACK_LENGTH_M,
    d,
    t,
    speed: flat((TRACK_LENGTH_M / lapS) * 3.6),
    throttle: flat(100),
    brake: flat(0),
    steering: flat(0),
    gear: flat(7),
  } as unknown as PreparedLap;
}

test("a car's laps join on the race clock, crossing the line", () => {
  const timeline = buildCarTimeline([
    { lapNumber: 3, startS: 124, lap: steadyLap(3, 62) },
    { lapNumber: 2, startS: 62, lap: steadyLap(2, 62) },
  ]);
  assert.ok(timeline);
  const before = carStateAt(timeline, 123);
  const after = carStateAt(timeline, 125);
  assert.equal(before?.lap, 2);
  assert.ok(before && before.d > 3900);
  assert.equal(after?.lap, 3);
  assert.ok(after && after.d < 100);
  // Outside what was recorded, the car is not on the map.
  assert.equal(carStateAt(timeline, 60), null);
});

test("the moment comes from the car's own passage of the spot", () => {
  const timeline = buildCarTimeline([
    { lapNumber: 2, startS: 62, lap: steadyLap(2, 62) },
  ]);
  assert.ok(timeline);
  // 3100 m is 48.05 s into a 62 s lap.
  const at = passageNear(timeline, 3100, 109);
  assert.ok(at !== undefined && Math.abs(at - (62 + 48.05)) < 0.01);
});

test("a spot right at the line is found across the two laps", () => {
  const timeline = buildCarTimeline([
    { lapNumber: 2, startS: 62, lap: steadyLap(2, 62) },
    { lapNumber: 3, startS: 124, lap: steadyLap(3, 62) },
  ]);
  assert.ok(timeline);
  const at = passageNear(timeline, 0, 123);
  assert.ok(at !== undefined && Math.abs(at - 124) < 0.01);
});

test("a lap cut short keeps its recorded clock, not one stretched to the line", () => {
  // Recorded to 2000 m at 50 m/s, so 40 s; prepareLap pins the clock to the
  // line, squeezing those 2000 m into 20 s of a 40 s "lap".
  const squeezed = steadyLap(5, 40);
  const half = squeezed.d.findIndex((d) => d >= 2000);
  const trace = {
    lap_distance: Float32Array.from({ length: 201 }, (_, i) => i * 10),
    lap_time_ms: Float32Array.from({ length: 201 }, (_, i) => i * 200),
  };
  const lap = withRecordedClock(squeezed, trace);
  assert.ok(Math.abs(lap.t[half] - 40) < 0.01);
});
