import assert from "node:assert/strict";
import test from "node:test";
import { estimatedClearance } from "../src/analysis/replayGeometry";
import {
  canReplayFrom,
  type RawLap,
  replaySpeedRuns,
  relatedContactTimes,
  buildCarTimeline,
  buildFrameTimelines,
  carStateAt,
  coversSpan,
  keepNearestCars,
  recordedAround,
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

test("a replay plans the cars round the spot and their laps across the line", () => {
  const plan = planIncidentReplay(session(), collision, 1, allLaps);
  assert.ok(plan);
  assert.deepEqual(
    plan.cars.map((car) => [car.driverIndex, car.involved]),
    [
      [1, true],
      [2, true],
      // Running with them, then the leader about 260 m on, which only its
      // own samples can rule in or out. The lapped car is elsewhere.
      [3, false],
      [0, false],
    ],
  );
  // The window runs from lap 2's end into lap 3.
  assert.deepEqual(plan.cars[0].laps, [2, 3]);
});

test("the replay keeps the planned cars its samples put closest to the involved ones", () => {
  // Involved cars at 1000 m; the others at 1240, 1100, 1300 and 3900 m, and
  // one not recorded at the moment.
  const at = (d: number, startS = 0) =>
    buildCarTimeline([
      { lapNumber: 4, startS: startS - d / 50, lap: steadyLap(4, 80) },
    ]);
  const car = (involved: boolean, d: number) => ({
    involved,
    timeline: at(d),
  });
  const cars = [
    car(true, 1000),
    car(true, 1000),
    car(false, 1240),
    car(false, 1100),
    car(false, 1300),
    car(false, 3900),
    { involved: false, timeline: at(1000, 100) },
  ];
  const kept = keepNearestCars(cars, 0, 1000, TRACK_LENGTH_M);
  assert.deepEqual(
    kept.map((entry) => cars.indexOf(entry)),
    [0, 1, 3, 2],
  );
});

test("a car whose laps weren't recorded joins without laps, so the replay can say so", () => {
  const plan = planIncidentReplay(session(), collision, 1, (index) =>
    index === 2 ? [] : allLaps(),
  );
  assert.deepEqual(plan?.cars.find((car) => car.driverIndex === 2)?.laps, []);
});

/** A lap driven at constant speed: distance and time rise together. */
function steadyLap(lapNumber: number, lapS: number): PreparedLap {
  const n = 401;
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
    ersRecorded: { store: false, mode: false },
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

const FRAME_MS = 20;

/** A lap recorded on every frame from `from`, at the given distances. */
function frameLap(
  lapNumber: number,
  from: number,
  distances: number[],
  timer = (i: number) => i * FRAME_MS,
) {
  return {
    lapNumber,
    trace: {
      frame_id: Float32Array.from(distances, (_, i) => from + i),
      lap_distance: Float32Array.from(distances),
      lap_time_ms: Float32Array.from(distances, (_, i) => timer(i)),
      speed: new Float32Array(distances.length).fill(180),
    },
  };
}

/** Distances a metre apart, one per frame. */
const metres = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => from + i);

function frameTimelines(
  cars: RawLap[][],
  eventFrame: number,
  flashbackFrames: number[] = [],
) {
  return buildFrameTimelines(cars, {
    eventFrame,
    flashbackFrames,
    trackLengthM: TRACK_LENGTH_M,
  });
}

test("cars on the same frame are at the same moment, laps apart or across the line", () => {
  const [leader, lapped] = frameTimelines(
    [
      // Crosses the line into lap 5 on frame 1100.
      [
        frameLap(5, 1100, metres(0, 100)),
        frameLap(4, 1000, metres(TRACK_LENGTH_M - 100, 100)),
      ],
      // A lap down and just short of the line.
      [frameLap(3, 1000, metres(TRACK_LENGTH_M - 120, 120))],
    ],
    1110,
  );
  assert.ok(leader && lapped);
  // The incident is at 0.
  const a = carStateAt(leader, 0);
  const b = carStateAt(lapped, 0);
  assert.deepEqual([a?.lap, a?.d], [5, 10]);
  assert.deepEqual([b?.lap, b?.d], [3, TRACK_LENGTH_M - 10]);
  // Half a frame before the line, the distance runs on.
  const line = carStateAt(leader, (-10.5 * FRAME_MS) / 1000);
  assert.ok(line && Math.abs(line.d - (TRACK_LENGTH_M - 0.5)) < 1e-6);
});

test("a frame's length follows the lap timer through repeats, corrections and the grid", () => {
  const second = (cars: ReturnType<typeof frameLap>[][]) => {
    const [timeline] = frameTimelines(cars, 1000);
    assert.ok(timeline);
    return carStateAt(timeline, 1)?.d;
  };
  const d = metres(0, 200);
  const close = (value: number | undefined) =>
    assert.ok(value !== undefined && Math.abs(value - 50) < 0.5, String(value));
  close(second([[frameLap(2, 1000, d)]]));
  // Online the timer repeats a value, then moves two frames at once.
  close(second([[frameLap(2, 1000, d, (i) => (i & ~1) * FRAME_MS)]]));
  // The game puts another car's timer right, 5 s at once.
  close(
    second([
      [frameLap(2, 1000, d, (i) => i * FRAME_MS + (i < 100 ? 0 : 5000))],
    ]),
  );
  // Waiting for the lights, the timer stands at 0.
  close(
    second([[frameLap(1, 1000, d, (i) => Math.max(0, i - 100) * FRAME_MS)]]),
  );
});

test("a car that stops and reverses keeps its place", () => {
  const [timeline] = frameTimelines(
    [
      [
        frameLap(2, 1000, [
          ...metres(0, 100),
          ...new Array<number>(100).fill(99),
          ...metres(0, 50).map((m) => 99 - m),
        ]),
      ],
    ],
    1150,
  );
  assert.ok(timeline);
  assert.equal(carStateAt(timeline, 0)?.d, 99);
  const reversing = carStateAt(timeline, (80 * FRAME_MS) / 1000);
  assert.ok(reversing && Math.abs(reversing.d - 69) < 1e-6);
});

test("what a flashback undid is cut out of the run-up", () => {
  // Undone from frame 1100 until the flashback at 1699; driving goes on at 1700.
  const car = [
    frameLap(2, 1000, metres(0, 100)),
    frameLap(3, 1700, metres(0, 100)),
  ];
  const [cut] = frameTimelines([car], 1720, [1699]);
  assert.ok(cut);
  // 20 frames after the flashback and 10 before it.
  assert.equal(carStateAt(cut, (-30 * FRAME_MS) / 1000)?.lap, 2);
  assert.ok(Math.abs(carStateAt(cut, (-30 * FRAME_MS) / 1000)!.d - 90) < 1e-6);
  // Two flashbacks over one empty stretch cut it once.
  const [twice] = frameTimelines([car], 1720, [1400, 1699]);
  assert.deepEqual(twice?.t, cut.t);
});

test("a flashback cuts the same stretch for every car", () => {
  // Cars stop and start a frame apart: the cut is 1100 to 1699 for both.
  const a = [
    frameLap(2, 1000, metres(0, 100)),
    frameLap(2, 1701, metres(100, 99)),
  ];
  const b = [
    frameLap(2, 1000, metres(0, 99)),
    frameLap(2, 1700, metres(99, 100)),
  ];
  const frames = (t: number | undefined) =>
    Math.round(((t ?? Number.NaN) * 1000) / FRAME_MS);
  for (const order of [
    [a, b],
    [b, a],
  ]) {
    const timelines = frameTimelines(order, 1720, [1699]);
    const ofA = timelines[order.indexOf(a)];
    const ofB = timelines[order.indexOf(b)];
    // Frames 1099 and 1701, 1098 and 1700, with the incident on 1720.
    assert.deepEqual([ofA?.t[99], ofA?.t[100]].map(frames), [-21, -19]);
    assert.deepEqual([ofB?.t[98], ofB?.t[99]].map(frames), [-22, -20]);
  }
});

test("a frame timeline takes a recorded position and heading, over missing samples", () => {
  const n = 100;
  const lapWith = (position: (i: number) => number) => {
    const { lapNumber, trace } = frameLap(2, 1000, metres(0, n));
    trace.lap_distance[40] = Number.NaN;
    return {
      lapNumber,
      trace: {
        ...trace,
        "motion.position.x": Float32Array.from({ length: n }, (_, i) =>
          position(i),
        ),
        "motion.position.z": new Float32Array(n).fill(7),
        "motion.yaw": new Float32Array(n).fill(1),
      },
    };
  };
  const [driven] = frameTimelines(
    [[lapWith((i) => (i < 2 ? Number.NaN : i))]],
    1050,
  );
  assert.ok(driven);
  const now = carStateAt(driven, 0);
  assert.deepEqual([now?.x, now?.z, now?.yaw], [50, 7, 1]);
  // The first samples have no position yet, and frame 1040 no distance.
  assert.equal(carStateAt(driven, driven.t[0])?.x, 2);
  assert.equal(driven.t.length, n - 1);
  assert.ok(driven.d.every(Number.isFinite));
  // A sensor that was on but hardly ever fed is not a position.
  const [unfed] = frameTimelines(
    [[lapWith((i) => (i < 50 ? Number.NaN : i))]],
    1050,
  );
  assert.equal(unfed?.x, undefined);
  assert.equal(unfed?.z, undefined);
});

test("a car is drawn through a gap of up to 0.25 s", () => {
  const halfway = (gapFrames: number) => {
    const [timeline] = frameTimelines(
      [
        [
          frameLap(2, 1000, metres(0, 100)),
          frameLap(2, 1099 + gapFrames, metres(200, 100)),
        ],
      ],
      1100,
    );
    assert.ok(timeline);
    return carStateAt(timeline, (timeline.t[99] + timeline.t[100]) / 2);
  };
  assert.ok(halfway(12));
  assert.equal(halfway(13), null);
});

test("in race time a short hole is bridged, a long one hides the car and a stop holds it", () => {
  // Round a 100 m circle at 50 m/s, a sample every 0.02 s.
  const RADIUS_M = 100;
  const at = (t: number) => (50 * t) / RADIUS_M;
  const through = (holeS: number, stands = false) => {
    const t = Array.from({ length: 400 }, (_, i) => i * 0.02).map((s) =>
      s > 4 ? s + holeS : s,
    );
    const driven = t.map((s) => (stands && s > 4 ? s - holeS - 0.01 : s));
    const timeline = buildCarTimeline([
      {
        lapNumber: 1,
        startS: 0,
        lap: {
          ...steadyLap(1, 80),
          d: Float64Array.from(driven, (s) => 50 * s),
          t: Float64Array.from(t),
          position: {
            x: Float64Array.from(driven, (s) => RADIUS_M * Math.cos(at(s))),
            z: Float64Array.from(driven, (s) => RADIUS_M * Math.sin(at(s))),
          },
        },
      },
    ]);
    assert.ok(timeline);
    return carStateAt(timeline, 4 + holeS / 2);
  };
  const bridged = through(0.8);
  assert.ok(bridged);
  // A straight line would pass 2 m inside the circle.
  assert.ok(Math.abs(Math.hypot(bridged.x!, bridged.z!) - RADIUS_M) < 0.5);
  assert.equal(through(3), null);
  for (const stoodS of [0.8, 3]) {
    const held = through(stoodS, true);
    assert.equal(held?.d, 200);
    assert.ok(Number.isNaN(held?.speed));
  }
});

test("a car is missing where it wasn't recorded, and after it retires", () => {
  const [gappy, retired] = frameTimelines(
    [
      [frameLap(2, 1000, metres(0, 100)), frameLap(3, 1200, metres(200, 100))],
      [frameLap(2, 1000, metres(0, 160))],
    ],
    1150,
  );
  assert.ok(gappy && retired);
  assert.equal(carStateAt(gappy, 0), null);
  // Both edges of the gap are samples.
  assert.equal(carStateAt(gappy, gappy.t[99])?.d, 99);
  assert.equal(carStateAt(gappy, gappy.t[100])?.d, 200);
  assert.equal(carStateAt(retired, 0)?.d, 150);
  assert.equal(carStateAt(retired, 1), null);
  assert.equal(coversSpan(gappy, -1.5, 1.5), false);
  // The gap is already open where this span starts.
  assert.equal(coversSpan(gappy, 0, 1.5), false);
  assert.equal(coversSpan(retired, -1.5, 0), true);
});

test("a message's frame plans each car's own lap and the ones either side", () => {
  const byFrame = { ...collision, "car-laps": [2, 3], "frame-id": 9000 };
  const plan = planIncidentReplay(session(), byFrame, undefined, allLaps);
  assert.equal(plan?.frame, 9000);
  assert.deepEqual(
    plan?.cars.slice(0, 2).map((car) => [car.driverIndex, car.laps]),
    [
      [2, [1, 2, 3]],
      [1, [2, 3, 4]],
    ],
  );
  // Without one, the race time alone picks the laps, as before.
  const timed = planIncidentReplay(session(), collision, 1, allLaps);
  assert.equal(timed?.frame, undefined);
  assert.deepEqual(timed?.cars[0].laps, [2, 3]);
});

test("an incident after a broken lap time is planned by its frame alone", () => {
  // No usable first lap in any history, so no later lap has a start.
  const broken = session();
  for (const car of broken["classification-data"])
    car["session-history"]["lap-history-data"][0]["sector-2-time-in-ms"] = 0;
  const event = { ...collision, "car-laps": [3, 3] };
  assert.equal(planIncidentReplay(broken, event, 1, allLaps), null);
  const plan = planIncidentReplay(
    broken,
    { ...event, "frame-id": 9000 },
    1,
    allLaps,
  );
  assert.equal(plan?.momentS, undefined);
  assert.deepEqual(
    plan?.cars.map((car) => [car.driverIndex, car.laps]),
    [
      [1, [2, 3, 4]],
      [2, [2, 3, 4]],
    ],
  );
});

test("a lap missing from the recording is a gap, not a straight line", () => {
  // Laps 1 and 3 of 60 s each; lap 2 was never recorded.
  const timeline = buildCarTimeline([
    { lapNumber: 1, startS: 0, lap: steadyLap(1, 60) },
    { lapNumber: 3, startS: 120, lap: steadyLap(3, 60) },
  ]);
  assert.ok(timeline);
  assert.equal(carStateAt(timeline, 90), null);
  assert.equal(coversSpan(timeline, 79, 99), false);
  assert.equal(passageNear(timeline, 2000, 90), undefined);
  assert.equal(coversSpan(timeline, 125, 170), true);
});

test("a gap's edges count as recorded, at a span's start too", () => {
  // Frames 1000, 1030, 1031 and 1032: a 0.6 s gap, then a frame apart.
  const trace = {
    frame_id: Float32Array.from([1000, 1030, 1031, 1032]),
    lap_distance: Float32Array.from([0, 30, 31, 32]),
    lap_time_ms: Float32Array.from([0, 600, 620, 640].map((ms) => ms + 20)),
    speed: new Float32Array(4).fill(180),
  };
  const [timeline] = frameTimelines([[{ lapNumber: 2, trace }]], 1030);
  assert.ok(timeline);
  assert.equal(carStateAt(timeline, timeline.t[0])?.d, 0);
  assert.equal(carStateAt(timeline, -0.3), null);
  assert.equal(coversSpan(timeline, 0, 0.04), true);
  assert.equal(coversSpan(timeline, -0.01, 0.04), false);
});

test("a flashback doesn't hide a stretch nobody recorded after it", () => {
  // Undone from 1100 to the flashback at 1299, then nothing until 1325.
  const [timeline] = frameTimelines(
    [[frameLap(2, 1000, metres(0, 100)), frameLap(2, 1325, metres(100, 100))]],
    1305,
    [1299],
  );
  assert.ok(timeline);
  assert.equal(carStateAt(timeline, 0), null);
  assert.equal(coversSpan(timeline, -0.5, 0.5), false);
  // The recording comes back 20 frames after the incident.
  assert.equal(carStateAt(timeline, (20 * FRAME_MS) / 1000)?.d, 100);
});

test("a frame's length holds when samples are frames apart and on a short grid wait", () => {
  // 120 fps sampled at 10 Hz: twelve frames, and 100 ms, between samples.
  const sparse = {
    lapNumber: 2,
    trace: {
      frame_id: Float32Array.from({ length: 50 }, (_, i) => 1000 + i * 12),
      lap_distance: Float32Array.from({ length: 50 }, (_, i) => i * 5),
      lap_time_ms: Float32Array.from({ length: 50 }, (_, i) => 1000 + i * 100),
      speed: new Float32Array(50).fill(180),
    },
  };
  const [sampled] = frameTimelines([[sparse]], 1240);
  assert.ok(sampled);
  // Frame 1240 is sample 20 at 100 m; a second later, sample 30.
  assert.ok(Math.abs(carStateAt(sampled, 1)!.d - 150) < 1e-6);
  // Nine frames at 0 on the grid, then a frame each.
  const [grid] = frameTimelines(
    [[frameLap(1, 1000, metres(0, 20), (i) => Math.max(0, i - 8) * FRAME_MS)]],
    1005,
  );
  assert.ok(grid);
  assert.equal(carStateAt(grid, (5 * FRAME_MS) / 1000)?.d, 10);
});

test("a timed lap recorded from mid-lap starts at its own clock", () => {
  // The save began at 1500 m, 40 s into a 90 s lap, then 50 m/s to the line;
  // sector 2 starts at 1200 m (before the recording) and sector 3 at 2800 m.
  const samples = 251;
  const trace = {
    lap_distance: Float32Array.from(
      { length: samples },
      (_, i) => 1500 + i * 10,
    ),
    lap_time_ms: Float32Array.from(
      { length: samples },
      (_, i) => 40_000 + i * 200,
    ),
    speed: new Float32Array(samples).fill(180),
  };
  const lap = prepareLap(
    trace,
    {
      key: "mid",
      driverName: "Driver 1",
      isPlayer: true,
      sessionType: "Race",
      lapNumber: 6,
      lapTimeMs: 90_000,
      sectorEndsMs: [30_000, 66_000],
    },
    TRACK_LENGTH_M,
    [1200, 2800],
  );
  assert.ok(Math.abs(lap.t[1] - 40) < 0.01, String(lap.t[1]));
  const at2800 = lap.d.findIndex((d) => d >= 2800);
  assert.ok(Math.abs(lap.t[at2800] - 66) < 0.05, String(lap.t[at2800]));
});

test("a lap clock reset on the way to mid-lap is timed from the line", () => {
  // Recorded from 800 m, but the clock reads 0.02 s there: no car is that fast.
  const samples = 321;
  const trace = {
    lap_distance: Float32Array.from(
      { length: samples },
      (_, i) => 800 + i * 10,
    ),
    lap_time_ms: Float32Array.from({ length: samples }, (_, i) => 20 + i * 200),
    speed: new Float32Array(samples).fill(180),
  };
  const lap = prepareLap(
    trace,
    {
      key: "reset",
      driverName: "Driver 1",
      isPlayer: true,
      sessionType: "Race",
      lapNumber: 6,
      lapTimeMs: 80_000,
    },
    TRACK_LENGTH_M,
  );
  // 800 m at 50 m/s is 16 s from the line.
  assert.ok(Math.abs(lap.t[1] - 16) < 0.5, String(lap.t[1]));
});

test("a mid-lap clock already past the next official split is not trusted", () => {
  // Recorded from 1500 m with the clock at 40 s, but sector 3 officially
  // began at 2800 m at 35 s: the clock would run backwards there.
  const samples = 251;
  const trace = {
    lap_distance: Float32Array.from(
      { length: samples },
      (_, i) => 1500 + i * 10,
    ),
    lap_time_ms: Float32Array.from(
      { length: samples },
      (_, i) => 40_000 + i * 200,
    ),
    speed: new Float32Array(samples).fill(180),
  };
  const lap = prepareLap(
    trace,
    {
      key: "ahead",
      driverName: "Driver 1",
      isPlayer: true,
      sessionType: "Race",
      lapNumber: 6,
      lapTimeMs: 60_000,
      sectorEndsMs: [20_000, 35_000],
    },
    TRACK_LENGTH_M,
    [1200, 2800],
  );
  for (let i = 1; i < lap.t.length; i += 1)
    assert.ok(
      lap.t[i] >= lap.t[i - 1],
      `t[${i}] ${lap.t[i]} < ${lap.t[i - 1]}`,
    );
});

test("frames missing around an incident leave nothing to replay", () => {
  // Frames 1 to 3 and 3997 to 3999: nobody recorded the incident at 2000.
  const laps = [frameLap(2, 1, metres(0, 3)), frameLap(3, 3997, metres(0, 3))];
  assert.equal(recordedAround(laps, 2000), false);
  assert.equal(recordedAround(laps, 3500), true);
});

test("the speed strip breaks at a recording hole and stays inside the replay", () => {
  const [car] = frameTimelines(
    [[frameLap(1, 1000, metres(1, 100)), frameLap(1, 1200, metres(201, 100))]],
    1050,
  );
  assert.ok(car);
  const runs = replaySpeedRuns(car, -0.5, 3.5);
  assert.deepEqual(
    runs.map((run) => [run[0].t, run.at(-1)?.t, run[0].speed]),
    [
      [-0.5, 0.98, 180],
      [3, 3.5, 180],
    ],
  );
  assert.deepEqual(replaySpeedRuns(null, -1, 1), []);
});

test("secondary contacts use a shared car's recorded frame and the replay's flashback clock", () => {
  const [car] = frameTimelines(
    [[frameLap(1, 1000, metres(1, 100)), frameLap(1, 1700, metres(101, 100))]],
    1050,
    [1699],
  );
  const at = (id: number, frame: number | undefined, drivers = [2, 4]) => ({
    ...collision,
    id,
    "frame-id": frame,
    "involved-drivers": drivers,
  });
  const events = [
    at(1, 1050),
    at(2, 1700),
    at(3, 1051, [3, 4]),
    at(4, 1200),
    at(5, undefined),
    at(6, 1060),
    { ...at(7, 1070), "message-type": "OVERTAKE" },
  ];
  assert.deepEqual(
    relatedContactTimes(
      events,
      collision,
      [{ driverIndex: 2, timeline: car }],
      -1,
      1,
    ),
    [0.2, 1],
  );
  assert.deepEqual(
    relatedContactTimes(
      events,
      collision,
      [{ driverIndex: 2, timeline: car }],
      -1,
      0.9,
    ),
    [0.2],
  );
  assert.deepEqual(
    relatedContactTimes(
      events,
      collision,
      [{ driverIndex: 2, timeline: null }],
      -1,
      1,
    ),
    [],
  );
});

test("clearance is between oriented bodies, including diagonal gaps and crossing cars", () => {
  const size = { lengthM: 5, widthM: 2 };
  const car = (x: number, z: number, yaw = 0) => ({
    x,
    z,
    yaw,
    hasRecordedPose: true,
  });
  const a = car(0, 0);
  assert.equal(estimatedClearance(a, car(3, 0), size), 1);
  assert.equal(estimatedClearance(a, car(0, 7), size), 2);
  assert.equal(estimatedClearance(a, car(5, 9), size), 5);
  assert.equal(estimatedClearance(a, car(0, 0, Math.PI / 2), size), 0);
  assert.ok(
    Math.abs(estimatedClearance(a, car(4, 0, Math.PI / 2), size)! - 0.5) < 1e-8,
  );
  assert.equal(estimatedClearance(a, null, size), null);
  assert.equal(
    estimatedClearance(a, { ...car(4, 0), hasRecordedPose: false }, size),
    null,
  );
  assert.equal(
    estimatedClearance(a, { ...car(4, 0), yaw: undefined }, size),
    null,
  );
});

test("only genuine frame-synced motion samples support a body gap", () => {
  const lap = frameLap(1, 1000, metres(0, 100));
  const values = new Float32Array(100).fill(1);
  const yaw = values.slice();
  yaw[51] = NaN;
  const [car] = frameTimelines(
    [
      [
        {
          ...lap,
          trace: {
            ...lap.trace,
            "motion.position.x": values,
            "motion.position.z": values,
            "motion.yaw": yaw,
          },
        },
      ],
    ],
    1050,
  );
  assert.ok(car);
  assert.equal(carStateAt(car, 0)?.hasRecordedPose, true);
  assert.equal(carStateAt(car, 0.01)?.hasRecordedPose, false);
  assert.equal(carStateAt(car, 0.02)?.hasRecordedPose, false);
  assert.equal(carStateAt(car, 0.04)?.hasRecordedPose, true);
  const [noMotion] = frameTimelines([[lap]], 1050);
  assert.equal(
    estimatedClearance(carStateAt(car, 0), carStateAt(noMotion!, 0), {
      lengthM: 5,
      widthM: 2,
    }),
    null,
  );
});

test("a race-clock lap without speed still replays without a false zero-speed line", () => {
  const lap = prepareLap(
    {
      lap_distance: Float32Array.from(metres(1, 100)),
      lap_time_ms: Float32Array.from(metres(1, 100), (i) => i * 20),
    },
    { ...steadyLap(1, 80).context, lapTimeMs: 80000 },
    TRACK_LENGTH_M,
  );
  const car = buildCarTimeline([{ lapNumber: 1, startS: 0, lap }]);
  assert.ok(car);
  assert.deepEqual(replaySpeedRuns(car, 0, 80), []);
});

test("the roster alone cannot confirm a story replay on a lap that was never saved", () => {
  const roster = [
    { index: 1, laps: [{ lapNumber: 1 }] },
    { index: 2, laps: [{ lapNumber: 1 }] },
  ];
  const event = { ...collision, "car-laps": [2, 2], "frame-id": 4500 };
  assert.equal(canReplayFrom(session(), event, roster), false);
  roster[0].laps.push({ lapNumber: 2 });
  assert.equal(canReplayFrom(session(), event, roster), true);
});
