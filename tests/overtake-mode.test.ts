import assert from "node:assert/strict";
import test from "node:test";
import {
  BOOST_MODE,
  ersModeLabel,
  OVERTAKE_BOOST_MODE,
  shownErsMode,
} from "../src/analysis/lapEnergy";
import {
  inSpans,
  planOvertakeMode,
  type LapSpans,
} from "../src/analysis/overtakeMode";
import type { TelemetrySession } from "../src/types/telemetry";
import type { LapTrace } from "../src/utils/lapRecording/types";

const TRACK_M = 5000;
const LAP_S = 100;
/** At an even 50 m/s, passed 90 s and 92 s into a lap. */
const LINES = { detectionM: 4500, activationM: 4600 };
const LAPS = 5;
const ME = 0;
const RIVAL = 1;

/** A lap in `ms`, at an even pace. */
const history = (ms: number) => ({
  "lap-time-in-ms": ms,
  "sector-1-time-in-ms": ms * 0.3,
  "sector-2-time-in-ms": ms * 0.4,
  "sector-3-time-in-ms": ms * 0.3,
});

/** The rival laps `leadS` ahead of me from lap 1 on, both at an even pace. */
function race(
  leadS: number,
  messages: [type: string, lap: number, atS: number][] = [],
) {
  const times: Record<number, number[]> = {
    [ME]: [LAP_S + 10, ...Array<number>(LAPS - 1).fill(LAP_S)],
    [RIVAL]: [LAP_S + 10 - leadS, ...Array<number>(LAPS - 1).fill(LAP_S)],
  };
  const session = {
    "session-info": { "track-length": TRACK_M, "total-laps": LAPS },
    "classification-data": [ME, RIVAL].map((index) => ({
      index,
      "session-history": {
        "lap-history-data": times[index].map((s) => history(s * 1000)),
      },
    })),
    "race-control": [["LIGHTS_OUT", 1, 0] as const, ...messages].map(
      ([type, lap, atS], id) => ({
        id,
        "message-type": type,
        "lap-number": lap,
        timestamp: 1_000_000 + atS,
        "involved-drivers": [],
      }),
    ),
  } as unknown as TelemetrySession;
  const traceOf = (lap: { driverIndex: number; lapNumber: number }) => {
    const s = times[lap.driverIndex][lap.lapNumber - 1];
    const at = Array.from({ length: 101 }, (_, i) => i / 100);
    return {
      lap_distance: Float32Array.from(at, (part) => part * TRACK_M),
      lap_time_ms: Float32Array.from(at, (part) => part * s * 1000),
    } as LapTrace;
  };
  return (lapNumber: number, lines = LINES): LapSpans | null => {
    const plan = planOvertakeMode(
      session,
      { driverIndex: ME, lapNumber },
      lines,
      () => true,
    );
    assert.ok(plan);
    return plan.spans(traceOf);
  };
}

test("within a second at the detection line unlocks it from the activation line on", () => {
  const close = race(0.8);
  assert.deepEqual(close(1), [[4600, Number.POSITIVE_INFINITY]]);
  const lap2 = close(2)!;
  assert.ok(inSpans(lap2, 100) && inSpans(lap2, 4550) && inSpans(lap2, 4700));
  assert.deepEqual(race(1.2)(2), []);
});

test("the last lap's own pass counts for nothing", () => {
  assert.deepEqual(race(0.8)(LAPS), [
    [0, 4600],
    [4600, Number.POSITIVE_INFINITY],
  ]);
  assert.deepEqual(race(1.2)(LAPS), []);
});

test("an activation line past the start line counts for the next lap", () => {
  const spans = race(0.8);
  const spa = { detectionM: 4500, activationM: 0 };
  assert.deepEqual(spans(1, spa), []);
  assert.deepEqual(spans(2, spa), [[0, Number.POSITIVE_INFINITY]]);
});

test("race control switches it off at once, until the next pass", () => {
  // Off 30 s into my lap 3, which began at 210 s; back on during lap 4.
  const spans = race(0.8, [
    ["OVERTAKE_MODE_DISABLED", 3, 240],
    ["OVERTAKE_MODE_ENABLED", 4, 350],
  ]);
  assert.deepEqual(spans(3), [[0, 1500]]);
  assert.deepEqual(spans(4), [[4600, Number.POSITIVE_INFINITY]]);
});

test("a race that opens with it off has it from the first message", () => {
  const spans = race(0.8, [["OVERTAKE_MODE_ENABLED", 3, 250]]);
  assert.deepEqual(spans(2), []);
  assert.deepEqual(spans(3), [[4600, Number.POSITIVE_INFINITY]]);
});

test("a message stamped after a pause stays inside the lap it names", () => {
  // Paused for ten minutes before race control's message on lap 3.
  const spans = race(0.8, [["OVERTAKE_MODE_DISABLED", 3, 840]]);
  assert.equal(spans(4)!.length, 0);
});

test("only Boost turns into Overtake while it is unlocked", () => {
  assert.equal(shownErsMode(BOOST_MODE, true), OVERTAKE_BOOST_MODE);
  assert.equal(shownErsMode(BOOST_MODE, false), BOOST_MODE);
  for (const mode of [0, 1, 2]) assert.equal(shownErsMode(mode, true), mode);
  // Two names for two colours, and the 2025 name of the same button.
  assert.equal(ersModeLabel(BOOST_MODE, true), "Boost");
  assert.equal(ersModeLabel(OVERTAKE_BOOST_MODE, true), "Overtake");
  assert.equal(ersModeLabel(BOOST_MODE, false), "Overtake");
});
