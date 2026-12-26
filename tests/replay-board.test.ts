import assert from "node:assert/strict";
import test from "node:test";
import {
  gapTo,
  lapRows,
  raceBoard,
  replaySeries,
} from "../src/analysis/replayBoard";
import { rubberLaps, rubberMap, RUBBER_ACROSS } from "../src/analysis/rubber";
import type { CarTimeline } from "../src/analysis/incidentReplay";
import type { FieldCar, ReplayDriver } from "../src/analysis/sessionReplay";
import type { TelemetrySession } from "../src/types/telemetry";
import type {
  LapRecordingManifest,
  RecordedLap,
} from "../src/utils/lapRecording/types";

const LAP_M = 4000;

function driver(
  index: number,
  laps: ({ s: number } & Partial<RecordedLap>)[],
): ReplayDriver {
  let startS = 0;
  return {
    index,
    name: `Driver ${index}`,
    color: "#fff",
    laps: laps.map(({ s, ...lap }, i) => {
      const from = startS;
      startS += s;
      return {
        driver: { index, name: `Driver ${index}`, laps: [] },
        lap: {
          lapNumber: i + 1,
          lapTime: s * 1000,
          valid: true,
          complete: true,
          ...lap,
        } as RecordedLap,
        startS: from,
        endS: startS,
      };
    }),
  };
}

const car = (index: number, lap: number, d: number, speed = 180) =>
  ({
    index,
    speed,
    trackLengthM: LAP_M,
    travelled: (lap - 1) * LAP_M + d,
    state: { lap, d },
  }) as FieldCar;

test("the order follows the road, with a gap even just after a pass", () => {
  const drivers = [
    driver(0, [{ s: 80 }, { s: 82 }, { s: 80 }]),
    driver(1, [{ s: 81 }, { s: 80 }, { s: 80 }]),
    driver(2, [{ s: 120 }, { s: 120 }, { s: 120 }]),
  ];
  // Driver 1 crossed the line second and has since gone by.
  const board = raceBoard(
    { drivers },
    [car(0, 2, 1900), car(1, 2, 2000), car(2, 1, 3500)],
    118,
  );
  assert.deepEqual(
    board.map((row) => row.driver.index),
    [1, 0, 2],
  );
  assert.equal(board[1].intervalS, 2, "100 m at 50 m/s");
  assert.equal(board[0].intervalS, undefined, "the leader follows nobody");
});

test("cars that took the flag stay classified ahead of one that stopped", () => {
  const drivers = [
    driver(0, [{ s: 80 }, { s: 80 }, { s: 80 }]),
    // Lapped: its race ends a lap short, after the winner's.
    driver(1, [{ s: 125 }, { s: 125 }]),
    // Crashed on lap 2.
    driver(2, [{ s: 79 }, { s: 30, lapTime: null }]),
  ];
  const board = raceBoard({ drivers }, [], 400);
  assert.deepEqual(
    board.map((row) => [row.driver.index, row.status]),
    [
      [0, "finished"],
      [1, "finished"],
      [2, "out"],
    ],
  );
  assert.equal(board[1].lapsDown, 1);
});

test("a change of tyres starts a stint and marks the laps either side", () => {
  const drivers = [
    driver(0, [
      { s: 90, tyreCompound: "Medium", tyreLaps: 0 },
      { s: 80, tyreCompound: "Medium", tyreLaps: 1 },
      // A fresh set of the same compound is still a stop.
      { s: 99, tyreCompound: "Medium", tyreLaps: 0 },
      { s: 78, tyreCompound: "Medium", tyreLaps: 1 },
    ]),
    driver(1, [{ s: 77 }]),
  ];
  const rows = lapRows(
    { "classification-data": [] } as unknown as TelemetrySession,
    { race: true, drivers, moments: [] },
    drivers[0],
  );
  assert.deepEqual(
    rows.map((row) => row.stint),
    [1, 1, 2, 2],
  );
  assert.deepEqual(
    rows.map((row) => row.notes),
    [[], ["Pit in"], ["Pit out"], []],
  );
  assert.equal(rows[3].best, "own", "the race's best is another driver's");
});

/** A car at a steady speed, its brakes on over one stretch of road. */
function steady(startM: number, mps: number, brakeFromM: number): CarTimeline {
  const n = 400;
  const place = Float64Array.from({ length: n }, (_, i) => startM + i * 4);
  const flat = (v: number) => new Float64Array(n).fill(v);
  return {
    trackLengthM: LAP_M,
    t: place.map((m) => (m - startM) / mps),
    lap: Int16Array.from(place, (m) => Math.floor(m / LAP_M) + 1),
    d: place.map((m) => m % LAP_M),
    speed: flat(mps * 3.6),
    throttle: flat(0),
    brake: place.map((m) =>
      m % LAP_M >= brakeFromM && m % LAP_M < brakeFromM + 100 ? 100 : 0,
    ),
    steering: flat(0),
    gear: flat(7),
  };
}

test("two cars' pedals meet at the same place on the road, even a lap apart", () => {
  // The other car is one lap down and 50 m up the road.
  const own = steady(LAP_M + 1000, 50, 1500);
  const lapped = steady(1050, 50, 1500);
  const series = replaySeries(own, lapped)!;
  const at = (m: number) => Math.round((m - series.grid[0]) / 2);
  for (const { channels } of series.laps) {
    assert.equal(channels.brake[at(LAP_M + 1550)], 100);
    assert.equal(channels.brake[at(LAP_M + 1450)], 0);
  }
  // It passed this place a second before.
  const gap = gapTo(series, LAP_M + 1500, own.t[125]);
  assert.ok(gap !== null && Math.abs(gap - 1) < 0.05, `gap ${gap}`);
});

test("rubber lies where cars drove, darkest where they worked their tyres", () => {
  const widths = new Array(200).fill(12);
  const station = [0, 100, 101, 200],
    offset = [3, 3, 3, 3];
  const { data } = rubberMap(
    [{ station, offset, load: [0, 0, 1, 1], braking: [0, 0, 1, 1] }],
    widths,
  );
  const at = (m: number, x: number, channel: 0 | 1) =>
    data[
      ((m / 2) * RUBBER_ACROSS + Math.round((x / 12 + 0.5) * RUBBER_ACROSS)) *
        2 +
        channel
    ];
  assert.ok(at(150, 3.78, 0) > at(50, 3.78, 0), "braking zone is darker");
  assert.ok(at(50, 3.78, 0) > 60, "a straight still shows the line");
  assert.equal(at(150, -4, 0), 0, "the other side of the road stays clean");
  assert.equal(at(50, 3.78, 1), 0, "no braking marks on the straight");
});

test("the racing line comes from different drivers' clean laps", () => {
  const lap = (lapNumber: number, lapTime: number, more = {}) =>
    ({
      lapNumber,
      lapTime,
      complete: true,
      pitInLap: false,
      pitOutLap: false,
      ...more,
    }) as RecordedLap;
  const manifest = {
    drivers: [
      { index: 0, name: "", laps: [lap(1, 60), lap(2, 70), lap(3, 71)] },
      {
        index: 1,
        name: "",
        laps: [lap(2, 69, { pitInLap: true }), lap(3, 75)],
      },
    ],
  } as unknown as LapRecordingManifest;
  assert.deepEqual(
    rubberLaps(manifest).map((l) => [l.driverIndex, l.lapNumber]),
    [
      [0, 2],
      [1, 3],
      [0, 3],
    ],
  );
});
