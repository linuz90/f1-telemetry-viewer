import assert from "node:assert/strict";
import test from "node:test";
import type {
  DriverData,
  LapHistoryEntry,
  PerLapInfo,
  TelemetrySession,
  TyreStint,
} from "../src/types/telemetry";
import { buildDriverLapSeries } from "../src/analysis/lapChartModel";
import {
  buildDriverRace,
  buildFieldStrategyStory,
  describeDamage,
} from "../src/analysis/fieldStrategy";

const LAPS = 20;

function lap(timeMs = 90_000): LapHistoryEntry {
  return {
    "lap-time-in-ms": timeMs,
    "lap-time-str": "",
    "sector-1-time-in-ms": 30_000,
    "sector-1-time-str": "",
    "sector-2-time-in-ms": 30_000,
    "sector-2-time-str": "",
    "sector-3-time-in-ms": timeMs - 60_000,
    "sector-3-time-str": "",
    "lap-valid-bit-flags": 15,
  };
}

/** A stint whose worst wheel wears 4% a lap from a new set. */
function stint(start: number, end: number, compound = "Medium"): TyreStint {
  const wear = Array.from({ length: end - start + 2 }, (_, i) => {
    const w = i * 4;
    return {
      "lap-number": start - 1 + i,
      "front-left-wear": w - 1,
      "front-right-wear": w,
      "rear-left-wear": w - 2,
      "rear-right-wear": w - 2,
      average: w,
    };
  });
  return {
    "start-lap": start,
    "end-lap": end,
    "stint-length": end - start + 1,
    "fitted-index": start,
    "tyre-set-key": `${start}.${compound}`,
    "tyre-set-data": {
      "visual-tyre-compound": compound,
      "actual-tyre-compound": "C3",
    },
    "tyre-wear-history": wear,
  } as unknown as TyreStint;
}

function perLap(frontWingByLap: Record<number, number> = {}): PerLapInfo[] {
  let wing = 0;
  return Array.from({ length: LAPS }, (_, i) => {
    const lapNumber = i + 1;
    wing = frontWingByLap[lapNumber] ?? wing;
    return {
      "lap-number": lapNumber,
      "max-safety-car-status": "NO_SAFETY_CAR",
      "car-damage-data": {
        "front-left-wing-damage": wing,
        "front-right-wing-damage": 0,
        "rear-wing-damage": 0,
        "floor-damage": 0,
        "diffuser-damage": 0,
        "sidepod-damage": 0,
        // Engine wear creeps a point a lap: wear, never a damage hit.
        "engine-damage": lapNumber,
        "gear-box-damage": 0,
      },
    } as unknown as PerLapInfo;
  });
}

function driver(
  index: number,
  stints: TyreStint[],
  position: number,
  extra: Partial<DriverData> = {},
): DriverData {
  return {
    index,
    "driver-name": `Driver ${index}`,
    team: "Team",
    "is-player": index === 0,
    "session-history": {
      "num-laps": LAPS,
      "lap-history-data": Array.from({ length: LAPS }, () => lap()),
      "tyre-stints-history-data": [],
    },
    "tyre-set-history": stints,
    "per-lap-info": perLap(),
    "final-classification": {
      position,
      "grid-position": position,
      "result-status": "FINISHED",
      "total-race-time": 1800 + position,
      "penalties-time": 0,
      "num-laps": LAPS,
    },
    ...extra,
  } as unknown as DriverData;
}

function race(drivers: DriverData[]): TelemetrySession {
  return {
    "session-info": { "session-type": "Race", "total-laps": LAPS },
    "classification-data": drivers,
    "position-history": [],
    "race-control": [],
  } as unknown as TelemetrySession;
}

const twoStop = () => [
  stint(1, 7),
  stint(8, 14, "Hard"),
  stint(15, 20, "Hard"),
];

test("a wing hit names its stop, and engine wear is never a hit", () => {
  // The new wing shows on the out-lap's snapshot (lap 10).
  const hit = driver(1, [stint(1, 9), stint(10, 20, "Hard")], 2, {
    "per-lap-info": perLap({ 6: 40, 10: 0 }),
  });
  const result = buildDriverRace(race([hit]), hit);
  assert.deepEqual(
    result.hits.map((h) => [h.lap, h.part, h.to]),
    [[6, "Front wing", 40]],
  );
  assert.deepEqual(describeDamage(result), [
    "Front wing 40% on lap 6, replaced at the lap 9 stop",
  ]);
});

test("each hit keeps its own damage, not the part's worst", () => {
  const hit = driver(1, [stint(1, 9), stint(10, 20, "Hard")], 2, {
    "per-lap-info": perLap({ 3: 6, 7: 60, 10: 0 }),
  });
  assert.deepEqual(describeDamage(buildDriverRace(race([hit]), hit)), [
    "Front wing 6% on lap 3, 60% on lap 7, replaced at the lap 9 stop",
  ]);
});

test("wear at each stop and stops come from the stints", () => {
  const d = driver(0, twoStop(), 1);
  const result = buildDriverRace(race([d]), d);
  assert.deepEqual(result.pitLaps, [7, 14]);
  assert.deepEqual(
    result.stints.map((s) => [s.compound, s.from, s.to, s.endWear]),
    [
      ["Medium", 1, 7, 28],
      ["Hard", 8, 14, 28],
      ["Hard", 15, 20, 24],
    ],
  );
});

test("a Restricted rival keeps pit laps but no compound, wear or damage", () => {
  const rival = driver(1, twoStop(), 2, {
    "telemetry-settings": "Restricted",
    "per-lap-info": perLap({ 5: 60 }),
  });
  const result = buildDriverRace(race([rival]), rival);
  assert.equal(result.restricted, true);
  assert.deepEqual(result.pitLaps, [7, 14]);
  assert.ok(
    result.stints.every((s) => s.compound == null && s.endWear == null),
  );
  // The lap charts mask them the same way.
  const series = buildDriverLapSeries(rival, race([rival]));
  assert.deepEqual(
    [...new Set(series.stints.map((s) => s.compound))],
    ["Unknown"],
  );
  assert.deepEqual(result.hits, []);
});

test("a winner off the field's stop count is a story; one on it is not", () => {
  const oneStop = [stint(1, 10), stint(11, 20, "Hard")];
  const field = [
    driver(1, oneStop, 1),
    driver(0, twoStop(), 2),
    driver(2, twoStop(), 3),
    driver(3, twoStop(), 4),
    driver(4, twoStop(), 5),
  ];
  const story = buildFieldStrategyStory(race(field), field[1]);
  assert.equal(
    story?.claim,
    "Driver 1 won on a one-stop, while 4 of 5 finishers stopped twice.",
  );
  assert.match(
    story!.evidence,
    /^Driver 1: Medium to lap 10, then Hard\. You:/,
  );

  const sameStops = [driver(1, twoStop(), 1), ...field.slice(1)];
  assert.equal(buildFieldStrategyStory(race(sameStops), field[1]), null);
});

test("a tie on stop counts is no field story", () => {
  const oneStop = [stint(1, 10), stint(11, 20, "Hard")];
  // A two-stopper first, so a "first count wins" tie-break would pick two
  // stops as the field's and call the one-stop winner a story.
  const field = [
    driver(0, twoStop(), 2),
    driver(1, oneStop, 1),
    driver(2, oneStop, 3),
    driver(3, twoStop(), 4),
  ];
  assert.equal(buildFieldStrategyStory(race(field), field[0]), null);
});

test("a lap without a damage snapshot is skipped, not a crash", () => {
  const laps = perLap({ 6: 40 });
  delete (laps[2] as Partial<PerLapInfo>)["car-damage-data"];
  const hit = driver(1, twoStop(), 2, { "per-lap-info": laps });
  const result = buildDriverRace(race([hit]), hit);
  assert.deepEqual(
    result.hits.map((h) => h.lap),
    [6],
  );
});

test("a stop right before retiring still counts", () => {
  // Pitted at the end of lap 18, retired on the out-lap: the one-lap set
  // leaves the strip, the stop stays.
  const retired = driver(
    1,
    [stint(1, 9), stint(10, 18, "Hard"), stint(19, 19, "Soft")],
    9,
    {
      "final-classification": {
        position: 9,
        "grid-position": 9,
        "result-status": "RETIRED",
        "total-race-time": 0,
        "penalties-time": 0,
        "num-laps": 18,
      },
      // Exactly the 18 laps run, so the lap-18 stop is the last lap.
      "session-history": {
        "num-laps": 18,
        "lap-history-data": Array.from({ length: 18 }, () => lap()),
        "tyre-stints-history-data": [],
      },
    } as unknown as Partial<DriverData>,
  );
  const result = buildDriverRace(race([retired]), retired);
  assert.deepEqual(result.pitLaps, [9, 18]);
  assert.equal(result.stints.length, 2);
  // The lap chart draws the same stops.
  assert.deepEqual(
    buildDriverLapSeries(retired, race([retired])).pitInLaps,
    [9, 18],
  );
  assert.equal(result.retired, true);
});
