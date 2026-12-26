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
    lapEndsS: laps
      .filter((lap) => lap.lapTime !== null)
      .reduce<number[]>((ends, { s }) => [...ends, (ends.at(-1) ?? 0) + s], []),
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
    { race: true, drivers },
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
  const board = raceBoard({ race: true, drivers }, [], 400);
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

test("cars nobody has recorded yet hold their grid places, without a gap", () => {
  const drivers = [8, 3, 5].map((grid, i) => ({
    // The quickest lap 1 comes from the back of the grid.
    ...driver(i, [{ s: 80 + i }, { s: 80 }]),
    grid,
  }));
  // Only pole's car is over the line, two seconds in.
  const board = raceBoard({ race: true, drivers }, [car(1, 1, 30)], 2);
  assert.deepEqual(
    board.map((row) => row.driver.index),
    [1, 2, 0],
  );
  assert.ok(board.every((row) => row.intervalS === undefined));
});

test("a lap missing from the recording neither ends a car's race nor moves it up", () => {
  const whole = driver(0, [{ s: 80 }, { s: 80 }, { s: 80 }, { s: 80 }]);
  const missing = driver(1, [{ s: 81 }, { s: 81 }, { s: 81 }, { s: 81 }]);
  missing.laps.splice(1, 1);
  const board = raceBoard(
    { race: true, drivers: [whole, missing] },
    [car(0, 2, 2100)],
    120,
  );
  assert.deepEqual(
    board.map((row) => [row.driver.index, row.status, row.lapsDown]),
    [
      [0, "running", undefined],
      [1, "running", undefined],
    ],
  );
});

test("a recording that starts late or stops early leaves the order to the save", () => {
  const whole = {
    ...driver(0, [{ s: 80 }, { s: 80 }, { s: 80 }, { s: 80 }]),
    grid: 1,
  };
  const late = {
    ...driver(1, [{ s: 82 }, { s: 82 }, { s: 82 }, { s: 82 }]),
    grid: 2,
  };
  const early = { ...late, laps: late.laps.slice(0, 2) };
  late.laps = late.laps.slice(2);
  const order = (other: ReplayDriver, atS: number) =>
    raceBoard({ race: true, drivers: [other, whole] }, [], atS).map((row) => [
      row.driver.index,
      row.status,
    ]);
  const both = [
    [0, "running"],
    [1, "running"],
  ];
  assert.deepEqual(order(late, 2), both, "on the grid");
  assert.deepEqual(order(late, 60), both, "before its first recorded lap");
  assert.deepEqual(order(early, 250), both, "after its last recorded lap");
  assert.deepEqual(order(early, 400), [
    [0, "finished"],
    [1, "finished"],
  ]);
});

test("unrecorded laps take the save's own times, not the length of a recorded one", () => {
  // A slow opening lap, then quick ones. Only the last was recorded.
  const late = driver(0, [{ s: 110 }, { s: 70 }, { s: 70 }]);
  late.laps = late.laps.slice(2);
  const whole = driver(1, [{ s: 100 }, { s: 75 }, { s: 75 }]);
  const board = raceBoard({ race: true, drivers: [late, whole] }, [], 60);
  assert.deepEqual(
    board.map((row) => row.driver.index),
    [1, 0],
  );
});

test("a final lap the recording cut short still finishes by the save", () => {
  const whole = driver(0, [{ s: 80 }, { s: 80 }]);
  const cut = driver(1, [{ s: 81 }, { s: 81 }]);
  const last = cut.laps[1];
  last.lap = { ...last.lap, lapTime: null };
  last.endS = last.startS + 40;
  assert.deepEqual(
    raceBoard({ race: true, drivers: [whole, cut] }, [], 300).map(
      (row) => row.status,
    ),
    ["finished", "finished"],
  );
});

test("drivers keep their places outside a race, where their clocks are unrelated", () => {
  const drivers = [driver(0, [{ s: 70 }]), driver(1, [{ s: 69 }, { s: 68 }])];
  for (const atS of [10, 100, 500])
    assert.deepEqual(
      raceBoard({ race: false, drivers }, [], atS).map((row) => [
        row.driver.index,
        row.status,
      ]),
      [
        [0, "running"],
        [1, "running"],
      ],
    );
});

/** A save's own tyre history for driver 0. */
const saved = (stints: [from: number, to: number, compound: string][]) =>
  ({
    "classification-data": [
      {
        index: 0,
        "driver-name": "Driver 0",
        "tyre-set-history": stints.map(([from, to, compound]) => ({
          "tyre-set-key": `set-${from}`,
          "start-lap": from,
          "end-lap": to,
          "stint-length": to - from + 1,
          "tyre-set-data": { "visual-tyre-compound": compound },
        })),
      },
    ],
  }) as unknown as TelemetrySession;

test("the save's own stints decide, but not a lap a crash cut short", () => {
  const hard = { tyreCompound: "Hard" };
  const drivers = [
    driver(0, [
      { s: 80, ...hard, tyreLaps: 0 },
      { s: 80, ...hard, tyreLaps: 1 },
      { s: 80, ...hard, tyreLaps: 2 },
      { s: 20, ...hard, tyreLaps: 0, lapTime: null },
    ]),
  ];
  const index = { race: true, drivers, moments: [] };
  for (const session of [
    saved([
      [1, 3, "Hard"],
      [4, 4, "Hard"],
    ]),
    { "classification-data": [] } as unknown as TelemetrySession,
  ]) {
    const rows = lapRows(session, index, drivers[0]);
    assert.deepEqual(
      rows.map((row) => row.stint),
      [1, 1, 1, 1],
    );
    assert.ok(rows.every((row) => !row.notes.length));
  }
});

test("a stop just before a retirement still counts, on its own laps", () => {
  const drivers = [
    driver(0, [
      { s: 80, tyreCompound: "Medium" },
      { s: 80, tyreCompound: "Medium" },
      { s: 95, tyreCompound: "Hard" },
      { s: 20, tyreCompound: "Hard", lapTime: null },
    ]),
  ];
  const session = saved([
    [1, 2, "Medium"],
    [3, 3, "Hard"],
  ]);
  const read = () =>
    lapRows(session, { race: true, drivers, moments: [] }, drivers[0]).map(
      (row) => [row.lap.lapNumber, row.stint, ...row.notes],
    );
  assert.deepEqual(read(), [
    [1, 1],
    [2, 1, "Pit in"],
    [3, 2, "Pit out"],
    [4, 2],
  ]);
  // The lap into the pits wasn't recorded: the one before it is no in-lap.
  drivers[0].laps.splice(1, 1);
  assert.deepEqual(read(), [
    [1, 1],
    [3, 2, "Pit out"],
    [4, 2],
  ]);
});

test("a new set of the same compound in qualifying is a stint, not a stop", () => {
  const soft = { tyreCompound: "Soft", tyreLaps: 0 };
  const drivers = [
    driver(0, [
      { s: 70, ...soft },
      { s: 69, ...soft },
    ]),
  ];
  const rows = lapRows(
    saved([
      [1, 1, "Soft"],
      [2, 2, "Soft"],
    ]),
    { race: false, drivers, moments: [] },
    drivers[0],
  );
  assert.deepEqual(
    rows.map((row) => [row.stint, row.notes.length]),
    [
      [1, 0],
      [2, 0],
    ],
  );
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

test("the other car is compared at the moment, however many laps are loaded", () => {
  const own = steady(LAP_M + 1000, 50, 1500);
  const near = steady(LAP_M + 1050, 50, 1500);
  // Its lap before is loaded too, which puts most of its samples a lap back.
  const before = steady(1000, 50, 1500);
  const some = near.d.length / 2;
  const join = (
    key: "d" | "speed" | "throttle" | "brake" | "steering" | "gear",
  ) => Float64Array.from([...before[key], ...near[key].slice(0, some)]);
  const other: CarTimeline = {
    ...near,
    t: Float64Array.from(
      [...before.t].map((t) => t - 60).concat(...near.t.slice(0, some)),
    ),
    lap: Int16Array.from([...before.lap, ...near.lap.slice(0, some)]),
    d: join("d"),
    speed: join("speed"),
    throttle: join("throttle"),
    brake: join("brake"),
    steering: join("steering"),
    gear: join("gear"),
  };
  const gap = gapTo(replaySeries(own, other, 10), LAP_M + 1500, own.t[125]);
  assert.ok(gap !== null && Math.abs(gap - 1) < 0.05, `gap ${gap}`);
});

test("a rival recorded for a moment is still compared", () => {
  const own = steady(LAP_M + 1000, 50, 1500);
  const whole = steady(LAP_M + 1050, 50, 1500);
  // Three samples a second and a half after the moment under review.
  const [from, to] = [143, 146];
  const glimpse = Object.fromEntries(
    Object.entries(whole).map(([key, value]) => [
      key,
      typeof value === "number" ? value : value.slice(from, to),
    ]),
  ) as unknown as CarTimeline;
  assert.equal(replaySeries(own, glimpse, 9.95).laps.length, 2);
});

test("nothing is read across a stretch nobody recorded", () => {
  const own = steady(LAP_M + 1000, 50, 1500);
  const whole = steady(LAP_M + 1050, 50, 1500);
  const keep = [...whole.d.keys()].filter(
    (i) => whole.d[i] < 1480 || whole.d[i] > 1580,
  );
  const pick = (values: Float64Array) =>
    Float64Array.from(keep, (i) => values[i]);
  const other: CarTimeline = {
    ...whole,
    maxGapS: 0.25,
    t: pick(whole.t),
    lap: Int16Array.from(keep, (i) => whole.lap[i]),
    d: pick(whole.d),
    speed: pick(whole.speed),
    throttle: pick(whole.throttle).fill(100),
    brake: pick(whole.brake),
    steering: pick(whole.steering),
    gear: pick(whole.gear),
  };
  const series = replaySeries(own, other, 10);
  const at = (m: number) => Math.round((m - series.grid[0]) / 2);
  assert.equal(gapTo(series, LAP_M + 1530, 10), null);
  assert.notEqual(gapTo(series, LAP_M + 1700, 14), null);
  assert.equal(series.laps[1].channels.throttle[at(LAP_M + 1530)], 0);
  assert.equal(series.laps[1].channels.throttle[at(LAP_M + 1700)], 100);
});

test("a car standing still keeps its instruments, over an empty graph", () => {
  const still = steady(1000, 50, 0);
  const { grid, laps } = replaySeries({
    ...still,
    d: new Float64Array(still.d.length).fill(1000),
  });
  assert.ok(grid.length >= 2);
  assert.ok(laps[0].channels.throttle.every((v) => v === 0));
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
      valid: true,
      pitInLap: false,
      pitOutLap: false,
      ...more,
    }) as RecordedLap;
  const manifest = {
    drivers: [
      {
        index: 0,
        name: "",
        laps: [
          lap(1, 60),
          lap(2, 70),
          lap(3, 71),
          lap(4, 65, { valid: false }),
        ],
      },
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
