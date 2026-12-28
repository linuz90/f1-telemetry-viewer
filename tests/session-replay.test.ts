import assert from "node:assert/strict";
import test from "node:test";
import {
  buildReplayWindow,
  indexReplay,
  joinCar,
  joins,
  lapsInView,
  locateMoment,
  replayCache,
  replayWindow,
  sampleField,
} from "../src/analysis/sessionReplay";
import {
  adjustView,
  initialView,
  orbitParam,
  preset,
} from "../src/components/lap-telemetry/cockpit/replayCamera";
import { buildTrackMapGeometry, pointOnRoad } from "../src/analysis/trackMap";
import type {
  DriverData,
  RaceControlEvent,
  TelemetrySession,
} from "../src/types/telemetry";
import type {
  LapRecordingManifest,
  LapTrace,
  RecordedLap,
} from "../src/utils/lapRecording/types";

const TRACK_LENGTH_M = 4000;
const geometry = buildTrackMapGeometry({
  circuit: 0,
  sourceYear: 25,
  trackLengthM: TRACK_LENGTH_M,
  rotation: 0,
  mirror: false,
  frac: [0, 0.25, 0.5, 0.75],
  left: [5, 5, 995, 5, 995, 995, 5, 995],
  right: [-5, -5, 1005, -5, 1005, 1005, -5, 1005],
  corners: [],
  brakeBoards: [],
  aeroZones: [],
  drsZones: [],
});

function recordedLap(lapNumber: number, lapTime: number | null): RecordedLap {
  return {
    lapNumber,
    lapTime,
    valid: true,
    pitInLap: false,
    pitOutLap: false,
    sampleCount: 400,
    startDistanceM: 0,
    endDistanceM: lapTime === null ? 200 : TRACK_LENGTH_M,
    maxGapM: 10,
    standingStart: null,
    complete: lapTime !== null,
  };
}

function driver(index: number, lapTimesMs: number[]): DriverData {
  return {
    index,
    "driver-name": `Driver ${index}`,
    "session-history": {
      "lap-history-data": lapTimesMs.map((ms) => ({
        "lap-time-in-ms": ms,
        "sector-1-time-in-ms": ms / 4,
        "sector-2-time-in-ms": ms / 2,
        "sector-3-time-in-ms": ms / 4,
      })),
    },
  } as DriverData;
}

function session(
  type: string,
  classification: DriverData[],
  events: RaceControlEvent[] = [],
): TelemetrySession {
  return {
    "session-info": { "session-type": type, "track-length": TRACK_LENGTH_M },
    "classification-data": classification,
    "race-control": events,
  } as TelemetrySession;
}

function manifest(type: string, laps: RecordedLap[][]): LapRecordingManifest {
  return {
    id: "recording",
    type,
    date: "2026-01-01",
    trackName: "Test circuit",
    trackLengthM: TRACK_LENGTH_M,
    drivers: laps.map((entries, index) => ({
      index,
      name: `Driver ${index}`,
      laps: entries,
    })),
  };
}

function collision(fields: Partial<RaceControlEvent> = {}): RaceControlEvent {
  return {
    id: 1,
    timestamp: 0,
    "message-type": "COLLISION",
    "involved-drivers": [0, 1],
    "lap-number": 3,
    "car-laps": [3, 2],
    "lap-distance": 60,
    ...fields,
  };
}

test("the race window asks for each car's own lap and excludes unrecorded laps", () => {
  const save = session("Race", [
    driver(0, [60_000, 60_000, 60_000]),
    driver(1, [90_000, 90_000]),
    driver(2, [60_000, 60_000]),
    driver(3, [60_000, 60_000]),
  ]);
  const recording = manifest("Race", [
    [recordedLap(3, 60_000), recordedLap(2, 60_000)],
    [recordedLap(2, 90_000)],
    [],
    [recordedLap(3, null)],
  ]);
  const { drivers } = indexReplay(save, recording);
  const requested = (fromS: number, toS: number) =>
    lapsInView(drivers, fromS, toS).map(({ driver, lap }) => [
      driver.index,
      lap.lapNumber,
    ]);
  assert.deepEqual(requested(119.5, 120.5), [
    [0, 2],
    [0, 3],
    [1, 2],
    [3, 3],
  ]);
  assert.deepEqual(requested(160, 162), [
    [0, 3],
    [1, 2],
    [3, 3],
  ]);
  assert.deepEqual(requested(190, 192), []);
});

function framedTrace(
  frames: number[],
  elapsedMs: number,
  distances: number[],
  x: number,
): LapTrace {
  return {
    frame_id: Float32Array.from(frames),
    lap_time_ms: Float32Array.from(
      frames,
      (frame) => elapsedMs + 20 * (frame - frames[0]),
    ),
    lap_distance: Float32Array.from(distances),
    "motion.position.x": new Float32Array(frames.length).fill(x),
    "motion.position.z": Float32Array.from(distances),
    "motion.yaw": new Float32Array(frames.length),
    speed: new Float32Array(frames.length).fill(180),
  };
}

test("exact incident frames align lapped cars and a car disappears through a recording gap", () => {
  const event = collision({ "frame-id": 1002 });
  const save = session(
    "Race",
    [
      driver(0, [60_000, 60_000, 60_000]),
      driver(1, [90_000, 90_000]),
      driver(2, [60_000, 60_000, 60_000]),
    ],
    [event],
  );
  const recording = manifest("Race", [
    [recordedLap(3, 60_000)],
    [{ ...recordedLap(2, 90_000), pitOutLap: true }],
    [recordedLap(3, 60_000)],
  ]);
  const { drivers, moments, flashbacks } = indexReplay(save, recording);
  const [moment] = moments;
  assert.ok(moment);
  assert.deepEqual(moment.drivers, [0, 1]);
  const [leader, lapped] = lapsInView(drivers, 120, 122);
  const tracks = buildReplayWindow(
    recording,
    drivers,
    [
      {
        ...leader,
        trace: framedTrace(
          [1000, 1001, 1002, 1025, 1026],
          800,
          [58, 60, 59, 70, 71],
          4,
        ),
      },
      {
        ...lapped,
        trace: framedTrace(
          [1000, 1001, 1002, 1003],
          30_950,
          [57, 57, 57, 57],
          7,
        ),
      },
    ],
    120.84,
    flashbacks,
  );

  const atS = locateMoment(moment, tracks)?.atS ?? null;
  assert.ok(atS !== null && Math.abs(atS - 120.84) < 1e-8);
  const cars = sampleField(tracks, atS, geometry);
  assert.deepEqual(
    cars.map((car) => car.pitOutLap),
    [false, true],
  );
  assert.deepEqual(
    cars.map(({ index, state, x, z, positioned }) => [
      index,
      state.lap,
      x,
      z,
      positioned,
    ]),
    [
      [0, 3, 4, 59, true],
      [1, 2, 7, 57, true],
    ],
  );
  assert.deepEqual(sampleField(tracks, atS + 0.2, geometry), []);
  assert.deepEqual(
    sampleField(tracks, atS + 0.46, geometry).map(({ index }) => index),
    [0],
  );
  assert.equal(
    locateMoment({ ...moment, event: { ...event, "frame-id": 1010 } }, tracks),
    null,
  );
});

test("a lap that began beside the track is one out of the pits, flagged or not", () => {
  const recording = manifest("Race", [[recordedLap(1, 60_000)]]);
  const { drivers } = indexReplay(
    session("Race", [driver(0, [60_000])]),
    recording,
  );
  const distances = Array.from({ length: 41 }, (_, i) => 5 + 10 * i);
  const frames = distances.map((_, i) => 100 + 10 * i);
  /** How far past the right-hand white line the car is, by lap distance. */
  const out = (past: (d: number) => number) => {
    const places = distances.map((d) =>
      pointOnRoad(geometry, d / TRACK_LENGTH_M, 1, past(d)),
    );
    const trace = {
      ...framedTrace(frames, 100, distances, 0),
      "motion.position.x": Float32Array.from(places, ([x]) => x),
      "motion.position.z": Float32Array.from(places, ([, z]) => z),
    };
    const tracks = buildReplayWindow(
      recording,
      drivers,
      [{ ...lapsInView(drivers, 0, 10)[0], trace }],
      7,
      [],
      undefined,
      // On screen long after the start of the lap.
      () => [6.5, 7.5],
    );
    return sampleField(tracks, 7, geometry)[0].pitOutLap;
  };
  const beside = 7,
    racing = -3;
  assert.equal(
    out(() => beside),
    true,
  );
  assert.equal(
    out(() => racing),
    false,
  );
  // Over a kerb, long after the start.
  assert.equal(
    out((d) => (d > 200 ? beside : racing)),
    false,
  );
  // Online, its place can hang on the track for the first metres.
  assert.equal(
    out((d) => (d < 80 ? racing : beside)),
    true,
  );
});

test("the wheel eases a steering step around its recorded time, even after a seek", () => {
  const recording = manifest("Race", [[recordedLap(1, 60_000)]]);
  const { drivers } = indexReplay(
    session("Race", [driver(0, [60_000])]),
    recording,
  );
  const frames = Array.from({ length: 40 }, (_, i) => 100 + i);
  const trace = {
    ...framedTrace(frames, 1000, frames, 4),
    steering: Float32Array.from(frames, (f) => (f < 120 ? 0 : 25)),
  };
  const tracks = buildReplayWindow(
    recording,
    drivers,
    [{ ...drivers[0].laps[0], trace }],
    1,
    [],
  );
  const car = (atS: number) => sampleField(tracks, atS, geometry)[0];
  const before = car(1.38);
  const after = car(1.4);
  assert.equal(before.state.steering, 0);
  assert.equal(after.state.steering, 25);
  assert.ok(
    before.steer > 0 && before.steer < after.steer && after.steer < 0.25,
  );
  assert.ok(Math.abs(car(1.39).steer - 0.125) < 0.001);
  assert.equal(car(1.78).steer, 0.25);
  assert.equal(car(1).steer, 0);
  assert.equal(car(1.38).steer, before.steer);
});

test("visual steering respects a flashback, missing channel samples and gaps", () => {
  const recording = manifest("Race", [[recordedLap(1, 60_000)]]);
  const { drivers } = indexReplay(
    session("Race", [driver(0, [60_000])]),
    recording,
  );
  const frames = [100, 101, 102, 105, 106, 107, 108, 109, 110, 111, 130, 131];
  const trace = {
    ...framedTrace(frames, 1000, frames, 4),
    steering: Float32Array.of(0, 0, 0, 25, 25, 25, NaN, -50, -50, -50, 0, 0),
  };
  const tracks = buildReplayWindow(
    recording,
    drivers,
    [{ ...drivers[0].laps[0], trace }],
    1,
    [104],
  );
  const car = (atS: number) => sampleField(tracks, atS, geometry)[0];
  assert.equal(car(1.04).steer, 0);
  assert.equal(car(1.1).steer, 0.25);
  assert.equal(car(1.14).steer, 0.25);
  assert.ok(Number.isNaN(car(1.16).steer));
  assert.equal(car(1.18).steer, -0.5);
  assert.equal(car(1.22).steer, -0.5);
  assert.equal(car(1.4), undefined);
  assert.equal(car(1.6).steer, 0);
});

test("legacy replay refines an estimated incident using the recorded passage", () => {
  const event = collision({ "lap-distance": 800 });
  const save = session("Race", [driver(0, [60_000, 60_000, 60_000])], [event]);
  const recording = manifest("Race", [[recordedLap(3, 60_000)]]);
  const { drivers, moments } = indexReplay(save, recording);
  const [moment] = moments;
  assert.ok(moment);
  assert.equal(moment.atS, 132);
  const [lap] = lapsInView(drivers, 131, 135);
  // The actual car passes 800 m at 133 s, later than even pace predicts.
  const distance = Float32Array.from({ length: 601 }, (_, i) =>
    i <= 130 ? (800 * i) / 130 : 800 + (3200 * (i - 130)) / 470,
  );
  const trace = {
    lap_distance: distance,
    lap_time_ms: Float32Array.from(distance, (_, i) => i * 100),
    speed: Float32Array.from(distance, (_, i) =>
      i < 130 ? (800 * 3.6) / 13 : (3200 * 3.6) / 47,
    ),
  };
  const tracks = buildReplayWindow(
    recording,
    drivers,
    [{ ...lap, trace }],
    132,
    [],
  );
  const atS = locateMoment(moment, tracks)?.atS ?? null;
  assert.ok(atS !== null && Math.abs(atS - 133) < 0.05);
  const [car] = sampleField(tracks, atS, geometry);
  assert.equal(car.positioned, false);
  assert.ok(Number.isFinite(car.x) && Number.isFinite(car.z));
  assert.ok(Number.isNaN(car.throttle));
});

test("qualifying laps play in sequence on the selected driver's own clock", () => {
  const save = session("Short Qualifying", [], [collision()]);
  const recording = manifest("Short Qualifying", [
    [recordedLap(3, 60_000), recordedLap(5, 61_000)],
    [recordedLap(4, 65_000)],
  ]);
  const { race, drivers, moments } = indexReplay(save, recording);
  assert.equal(race, false);
  assert.deepEqual(moments, []);
  const selected = drivers.filter(({ index }) => index === 0);
  const windows = lapsInView(selected, 66, 70);
  assert.deepEqual(
    windows.map(({ driver, lap, startS, endS }) => [
      driver.index,
      lap.lapNumber,
      startS,
      endS,
    ]),
    [[0, 5, 60, 121]],
  );
  assert.equal(
    lapsInView(
      drivers.filter(({ index }) => index === 1),
      0,
      1,
    )[0]?.startS,
    0,
  );
});

test("a contact between frame samples is placed unless a flashback discarded it", () => {
  const save = session(
    "Race",
    [driver(0, [60_000])],
    [collision({ "lap-number": 1, "car-laps": [1, null], "frame-id": 101 })],
  );
  const recording = manifest("Race", [[recordedLap(1, 60_000)]]);
  const { drivers, moments } = indexReplay(save, recording);
  const loaded = {
    ...drivers[0].laps[0],
    trace: framedTrace([100, 103, 106], 1000, [50, 53, 56], 4),
  };
  const tracks = buildReplayWindow(recording, drivers, [loaded], 1, []);
  assert.equal(locateMoment(moments[0], tracks)?.atS, 1.02);
  const cut = buildReplayWindow(recording, drivers, [loaded], 1, [102]);
  assert.equal(locateMoment(moments[0], cut), null);
});

test("race time on either side of a playback boundary follows a change in game frame rate", () => {
  const save = session("Race", [driver(0, [60_000])]);
  const recording = manifest("Race", [[recordedLap(1, 60_000)]]);
  const { drivers } = indexReplay(save, recording);
  const frames = Array.from({ length: 2200 }, (_, i) => i);
  const trace = framedTrace(frames, 0, frames, 4);
  const lap_time_ms = Float32Array.from(frames, (f) =>
    f < 1200 ? Math.round((f * 1000) / 60) : 20000 + (f - 1200) * 20,
  );
  const loaded = { ...drivers[0].laps[0], trace: { ...trace, lap_time_ms } };
  for (const centre of [10, 30]) {
    const tracks = buildReplayWindow(recording, drivers, [loaded], centre, []);
    const cars = sampleField(tracks, 20, geometry);
    assert.ok(Math.abs(cars[0].d - 1200) < 0.01);
  }
});

test("a legacy car stays at its last recorded position through a stop", () => {
  const recording = manifest("Race", [[recordedLap(1, 63_000)]]);
  const { drivers } = indexReplay(
    session("Race", [driver(0, [63_000])]),
    recording,
  );
  const lap_distance = Float32Array.from(
    { length: 600 },
    (_, i) => (i * TRACK_LENGTH_M) / 600,
  );
  lap_distance[301] = lap_distance[300] + 0.1;
  const trace = {
    lap_distance,
    lap_time_ms: Float32Array.from(
      lap_distance,
      (_, i) => i * 100 + (i > 300 ? 3000 : 0),
    ),
    speed: new Float32Array(600).fill(240).fill(0, 300, 302),
  };
  const tracks = buildReplayWindow(
    recording,
    drivers,
    [{ ...drivers[0].laps[0], trace }],
    31,
    [],
  );
  assert.equal(sampleField(tracks, 31, geometry)[0]?.d, 2000);
});

test("untimed final laps run to their last sample even beyond the previous lap time", () => {
  const data = manifest("Race", [[recordedLap(2, null), recordedLap(1, null)]]);
  const save = session("Race", [driver(0, [60000])]);
  const { drivers } = indexReplay(save, data, new Map([[0, 94]]));
  assert.equal(drivers[0].laps[0].endS, 60);
  assert.equal(drivers[0].laps.at(-1)?.endS, 154);
  assert.equal(lapsInView(drivers, 130, 140).length, 1);
});

test("frame-based overtakes open on the pass and do not invent missing pedals", () => {
  const msg = collision({
    "message-type": "OVERTAKE",
    "lap-number": 1,
    "car-laps": [1, 1],
    "frame-id": 110,
  });
  const save = session("Race", [driver(0, [60000]), driver(1, [60000])], [msg]);
  const data = manifest("Race", [
    [recordedLap(1, 60000)],
    [recordedLap(1, 60000)],
  ]);
  const { drivers, moments } = indexReplay(save, data);
  const loaded = drivers.map((d, i) => ({
    ...d.laps[0],
    trace: framedTrace(
      [100, 105, 110, 115],
      4000,
      i ? [180, 180, 180, 180] : [150, 180, 210, 240],
      i * 2,
    ),
  }));
  const tracks = buildReplayWindow(data, drivers, loaded, 4, []);
  const mark = locateMoment(moments[0], tracks);
  assert.equal(mark?.label, "Pass");
  assert.ok(Math.abs((mark?.atS ?? 0) - 4.1) < 0.001);
  assert.ok(Number.isNaN(sampleField(tracks, 4.1, geometry)[0].brake));
});

test("the other car remains selectable when only one incident lap matches the manifest", () => {
  const event = collision({
    "lap-number": 2,
    "car-laps": [2, 2],
    "lap-distance": 90,
  });
  const save = session(
    "Race",
    [driver(0, [60000, 60000]), driver(1, [65000])],
    [event],
  );
  const data = manifest("Race", [
    [recordedLap(2, 60000)],
    [recordedLap(1, 65000)],
  ]);
  const { moments } = indexReplay(save, data);
  assert.deepEqual(moments[0].drivers, [0, 1]);
});

test("an overhead orbit stays upright through dragging and reopening its link", () => {
  const view = adjustView(preset("overhead"), 45, -28, 1.8);
  const orbit = orbitParam(view);
  assert.ok(orbit);
  assert.deepEqual(
    initialView(new URLSearchParams({ camera: "overhead", orbit })),
    view,
  );
  assert.equal(adjustView(view, 0, 45, 1).tilt, 0);
  assert.equal(
    initialView(new URLSearchParams("camera=overhead&orbit=55,110,1")).tilt,
    0,
  );
  assert.deepEqual(
    initialView(new URLSearchParams({ camera: "onboard", orbit })),
    preset("onboard"),
  );
  assert.equal(orbitParam(preset("chase")), null);
});

test("only cars with a battery show one, though F2 records its channels as zeros", () => {
  const at = (formula: string) => {
    const recording = {
      ...manifest("Race", [[recordedLap(1, 60_000)]]),
      formula,
    };
    const { drivers } = indexReplay(
      session("Race", [driver(0, [60_000])]),
      recording,
    );
    const trace = {
      ...framedTrace([1000, 1001, 1002, 1003], 0, [10, 11, 12, 13], 4),
      "ers.store_energy_j": new Float32Array(4),
      "ers.deploy_mode": new Float32Array(4),
    };
    const tracks = buildReplayWindow(
      recording,
      drivers,
      [{ ...drivers[0].laps[0], trace }],
      0,
      [],
    );
    return sampleField(tracks, 0.03, geometry)[0];
  };
  assert.equal(at("F1 26").battery, 0);
  assert.equal(at("F2").battery, undefined);
  assert.equal(at("F2").ersMode, undefined);
});

test("a car prepared ahead is used again, whichever copy of its lap turns up", () => {
  const recording = manifest("Race", [
    [recordedLap(1, 60_000), recordedLap(2, 60_000)],
  ]);
  const { drivers } = indexReplay(
    session("Race", [driver(0, [60_000, 60_000])]),
    recording,
  );
  const n = 400;
  const [one, two] = drivers[0].laps.map((lap) => ({
    ...lap,
    trace: {
      lap_distance: Float32Array.from({ length: n }, (_, i) => i * 10),
      lap_time_ms: Float32Array.from({ length: n }, (_, i) => 1 + i * 150),
      speed: new Float32Array(n).fill(240),
    } as LapTrace,
  }));
  const cache = replayCache();
  const ahead = joinCar(recording, drivers[0], [one, two], cache);
  assert.ok(ahead.timeline);
  // TanStack copies the object around the arrays, and lists laps as it likes.
  const copy = { ...one, trace: { ...one.trace } };
  assert.equal(joinCar(recording, drivers[0], [two, copy], cache), ahead);
  assert.notEqual(joinCar(recording, drivers[0], [one], cache), ahead);
});

test("a window on the game's frames prepared ahead is used again", () => {
  const recording = manifest("Race", [
    [recordedLap(1, 60_000), recordedLap(2, 60_000)],
    [recordedLap(1, 60_000)],
  ]);
  const { drivers } = indexReplay(
    session("Race", [driver(0, [60_000, 60_000]), driver(1, [60_000])]),
    recording,
  );
  const frames = Array.from({ length: 200 }, (_, i) => 100 + i);
  const lap = (car: number, n: number) => ({
    ...drivers[car].laps[n],
    trace: framedTrace(frames, 1000, frames, 4),
  });
  const [own, next, other] = [lap(0, 0), lap(0, 1), lap(1, 0)];
  const flashbacks: number[] = [];
  const cache = replayCache();
  const span = () => [1, 3] as const;
  const build = (laps: (typeof own)[], nearS: number) =>
    buildReplayWindow(recording, drivers, laps, nearS, flashbacks, cache, span);
  const ahead = replayWindow(
    recording,
    drivers,
    [own, other],
    2,
    flashbacks,
    cache,
    span,
  );
  const first = ahead(drivers[0]);
  assert.ok(first.timeline?.frames);
  const copy = { ...own, trace: { ...own.trace } };
  assert.equal(build([copy, other], 2)[0], first);
  // Another lap can change the clock every car is read against.
  assert.notEqual(build([own, next, other], 2)[0], first);
  assert.notEqual(build([own, other], 2.5)[0], first);
  assert.equal(build([own, other], 2)[0], first, "still there on the way back");
});

test("rewinding over a lap line finds the car as it was left", () => {
  const times = [60_000, 60_000, 60_000, 60_000];
  const recording = manifest("Race", [
    times.map((ms, i) => recordedLap(i + 1, ms)),
  ]);
  const { drivers } = indexReplay(
    session("Race", [driver(0, times)]),
    recording,
  );
  const n = 400;
  const laps = drivers[0].laps.map((lap) => ({
    ...lap,
    trace: {
      lap_distance: Float32Array.from({ length: n }, (_, i) => i * 10),
      lap_time_ms: Float32Array.from({ length: n }, (_, i) => 1 + i * 150),
    } as LapTrace,
  }));
  const cache = replayCache();
  const at = (i: number) => joinCar(recording, drivers[0], [laps[i]], cache);
  // On the second lap, with the third and the first ready either side.
  const [second, , first] = [at(1), at(2), at(0)];
  assert.equal(at(0), first, "back over the line");
  assert.equal(at(1), second, "and forwards again");
  // Driving on lets go of what is furthest behind.
  at(2);
  at(3);
  assert.notEqual(at(0), first);
});

test("a lap without a position doesn't join ones that have it", () => {
  const whole = framedTrace([1, 2, 3], 0, [1, 2, 3], 4);
  const { "motion.position.x": _, ...without } = whole;
  assert.equal(joins(whole, [whole]), true);
  assert.equal(joins(without, [whole]), false);
  assert.equal(joins(whole, [without]), true, "there is nothing to lose");
  assert.equal(joins(without, []), true);
  // A track needs most of a channel, so a few samples of it are none.
  const n = 100;
  const lap = (positioned: number) =>
    ({
      lap_distance: new Float32Array(n),
      "motion.position.x": Float32Array.from({ length: n }, (_, i) =>
        i < positioned ? i : NaN,
      ),
    }) as LapTrace;
  assert.equal(joins(lap(10), [lap(n)]), false);
  assert.equal(joins(lap(95), [lap(n)]), true);
  const { frame_id: _frames, ...unframed } = whole;
  assert.equal(joins(unframed, [whole]), false);
});

test("the shared clock reads laps in order, however they were loaded", () => {
  const save = session("Race", [driver(0, [60_000, 60_000])]);
  const recording = manifest("Race", [
    [recordedLap(1, 60_000), recordedLap(2, 60_000)],
  ]);
  const { drivers } = indexReplay(save, recording);
  const [first, second] = drivers[0].laps;
  // The game ran at 50 frames a second, then at 100.
  const lap = (from: number, frameMs: number) => {
    const frames = Array.from({ length: 60_000 / frameMs }, (_, i) => from + i);
    return {
      ...framedTrace(
        frames,
        0,
        frames.map((f) => ((f - from) * frameMs * TRACK_LENGTH_M) / 60_000),
        4,
      ),
      lap_time_ms: Float32Array.from(frames, (f) => (f - from + 1) * frameMs),
    };
  };
  const laps = [
    { ...first, trace: lap(1000, 20) },
    { ...second, trace: lap(4000, 10) },
  ];
  const read = (order: typeof laps) =>
    sampleField(
      buildReplayWindow(recording, drivers, order, 68, []),
      50,
      geometry,
    )[0].d;
  assert.equal(read([laps[1], laps[0]]), read(laps));
});
