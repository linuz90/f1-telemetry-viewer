import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCarTimeline,
  carStateAt,
  passageNear,
  passOnTrack,
  planIncidentReplay,
} from "../src/analysis/incidentReplay";
import {
  prepareLap,
  type PreparedLap,
} from "../src/analysis/lapTelemetryAnalysis";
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
  // Recorded to 2000 m at 50 m/s (180 km/h), so 40 s, then the car stopped.
  const samples = 201;
  const trace = {
    lap_distance: Float32Array.from({ length: samples }, (_, i) => i * 10),
    lap_time_ms: Float32Array.from({ length: samples }, (_, i) => i * 200),
    speed: new Float32Array(samples).fill(180),
  };
  const lap = prepareLap(
    trace,
    {
      key: "cut",
      driverName: "Driver 1",
      isPlayer: true,
      sessionType: "Race",
      lapNumber: 5,
      lapTimeMs: 40_000,
      untimed: true,
    },
    TRACK_LENGTH_M,
  );
  const at2000 = lap.d.findIndex((d) => d >= 2000);
  assert.ok(Math.abs(lap.t[at2000] - 40) < 0.1);
  const timeline = buildCarTimeline([{ lapNumber: 5, startS: 300, lap }]);
  assert.ok(
    timeline && Math.abs(timeline.t[timeline.t.length - 1] - 340) < 0.5,
  );
});

test("an involved car keeps its own lap when its lap time is only borrowed", () => {
  // Car 1 stopped on lap 3; car 2 took 200 s over it and passed 3600 m at
  // 160 + 0.9 × 200 = 340 s, long after car 1's borrowed lap would end.
  const race = {
    "session-info": { "track-length": TRACK_LENGTH_M },
    "classification-data": [
      driver(1, [80_000, 80_000]),
      driver(2, [80_000, 80_000, 200_000]),
    ],
  } as unknown as TelemetrySession;
  const plan = planIncidentReplay(
    race,
    {
      ...collision,
      "involved-drivers": [1, 2],
      "lap-distance": 3600,
      "car-laps": [3, 3],
    },
    1,
    allLaps,
  );
  assert.deepEqual(plan?.cars.find((car) => car.driverIndex === 1)?.laps, [3]);
});

test("an overtake replays around the pass on the road, not the logged message", () => {
  // The overtaker runs 60 m/s from the line at 0 s; the other car runs
  // 50 m/s and was 100 m ahead, so the pass is at 10 s. The game logs it at 14 s.
  const overtaker = buildCarTimeline([
    { lapNumber: 4, startS: 0, lap: steadyLap(4, TRACK_LENGTH_M / 60) },
  ]);
  const overtaken = buildCarTimeline([
    { lapNumber: 4, startS: -2, lap: steadyLap(4, TRACK_LENGTH_M / 50) },
  ]);
  assert.ok(overtaker && overtaken);
  const pass = passOnTrack(overtaker, overtaken, 14);
  assert.ok(pass !== undefined && Math.abs(pass - 10) < 0.1);
});

test("cars side by side at an overtake's message pass there", () => {
  // Level at 50 m/s, the overtaker a metre behind by lap distance.
  const overtaker = buildCarTimeline([
    { lapNumber: 4, startS: 0.02, lap: steadyLap(4, TRACK_LENGTH_M / 50) },
  ]);
  const overtaken = buildCarTimeline([
    { lapNumber: 4, startS: 0, lap: steadyLap(4, TRACK_LENGTH_M / 50) },
  ]);
  assert.ok(overtaker && overtaken);
  assert.equal(passOnTrack(overtaker, overtaken, 30), 30);
});

test("an untimed lap recorded from mid-lap starts at its own clock", () => {
  // The save began at 1500 m, 30 s into the lap, at 90 km/h.
  const samples = 101;
  const trace = {
    lap_distance: Float32Array.from(
      { length: samples },
      (_, i) => 1500 + i * 5,
    ),
    lap_time_ms: Float32Array.from(
      { length: samples },
      (_, i) => 30_000 + i * 200,
    ),
    speed: new Float32Array(samples).fill(90),
  };
  const lap = prepareLap(
    trace,
    {
      key: "mid",
      driverName: "Driver 1",
      isPlayer: true,
      sessionType: "Race",
      lapNumber: 6,
      lapTimeMs: 50_000,
      untimed: true,
    },
    TRACK_LENGTH_M,
  );
  assert.ok(Math.abs(lap.t[1] - 30) < 0.01);
});

test("cars half a lap apart are not a pass, a pass across the line is", () => {
  // The car behind falls back past half a lap (1920 m behind, losing 10 m/s):
  // its wrapped lead jumps from -0.5 to 0.5 at 8 s, and nobody passes.
  const behind = buildCarTimeline([
    { lapNumber: 4, startS: 0, lap: steadyLap(4, TRACK_LENGTH_M / 50) },
  ]);
  const ahead = buildCarTimeline([
    {
      lapNumber: 4,
      startS: -1920 / 60,
      lap: steadyLap(4, TRACK_LENGTH_M / 60),
    },
  ]);
  assert.ok(behind && ahead);
  assert.equal(passOnTrack(behind, ahead, 15), undefined);

  // 50 m behind at 3950 m, 10 m/s faster: level 5 s later, past the line.
  const overtaker = buildCarTimeline([
    {
      lapNumber: 4,
      startS: -3950 / 60,
      lap: steadyLap(4, TRACK_LENGTH_M / 60),
    },
    { lapNumber: 5, startS: 50 / 60, lap: steadyLap(5, TRACK_LENGTH_M / 60) },
  ]);
  const overtaken = buildCarTimeline([
    {
      lapNumber: 4,
      startS: -4000 / 50,
      lap: steadyLap(4, TRACK_LENGTH_M / 50),
    },
    { lapNumber: 5, startS: 0, lap: steadyLap(5, TRACK_LENGTH_M / 50) },
  ]);
  assert.ok(overtaker && overtaken);
  const pass = passOnTrack(overtaker, overtaken, 7);
  assert.ok(pass !== undefined && Math.abs(pass - 5) < 0.1);
});

test("an overtake's replay loads laps far enough back for its pass", () => {
  // At 3000 m of lap 3 the moment is about 124 + 46.5 s; lap 2 ends at 124 s.
  const at3000 = { ...collision, "lap-distance": 3000, "car-laps": [3, 3] };
  const collisionPlan = planIncidentReplay(session(), at3000, 1, allLaps);
  const overtakePlan = planIncidentReplay(
    session(),
    { ...at3000, "message-type": "OVERTAKE" },
    1,
    allLaps,
  );
  assert.equal(collisionPlan?.cars[0].laps.includes(2), false);
  assert.equal(overtakePlan?.cars[0].laps.includes(2), true);
});
