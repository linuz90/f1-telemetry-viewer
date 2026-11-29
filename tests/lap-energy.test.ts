import assert from "node:assert/strict";
import test from "node:test";
import {
  buildEnergyLedger,
  deployDifferences,
  deployStretches,
  LEDGER_DIFF_MJ,
} from "../src/analysis/lapEnergy";
import {
  buildLapSeries,
  compareLaps,
  prepareLap,
  type PreparedLap,
} from "../src/analysis/lapTelemetryAnalysis";
import { syntheticLap } from "../src/utils/lapRecording/syntheticLap";

const TRACK_LENGTH = 4000;
const CORNERS = [
  { apex: 1000, minKmh: 120 },
  { apex: 2500, minKmh: 160 },
];
const MJ = 1_000_000;

/**
 * A lap that holds Boost over each `[from, to]` stretch, draining the store
 * at `rate` joules per metre there and taking 300 kJ back under braking.
 */
function lap(
  key: string,
  boosts: [from: number, to: number][],
  rate = 1500,
): PreparedLap {
  const boosting = (d: number) => boosts.some(([a, b]) => d >= a && d < b);
  const braking = (d: number) =>
    CORNERS.some((corner) => d >= corner.apex - 150 && d < corner.apex);
  let store = 3 * MJ;
  let previous = 0;
  const battery = (d: number) => {
    // Called in lap order, once per sample.
    const step = Math.max(0, d - previous);
    previous = d;
    if (boosting(d)) store -= rate * step;
    else if (braking(d)) store += 2000 * step;
    return Math.max(0, store);
  };
  const { channels, lapTimeMs } = syntheticLap({
    trackLengthM: TRACK_LENGTH,
    corners: CORNERS,
    battery,
    deployMode: (d) => (boosting(d) ? 3 : 0),
  });
  return prepareLap(
    Object.fromEntries(
      Object.entries(channels).map(([name, values]) => [
        name,
        Float32Array.from(values),
      ]),
    ),
    {
      key,
      driverName: "RUSSELL",
      isPlayer: key === "a",
      sessionType: "Short Qualifying",
      lapNumber: 1,
      lapTimeMs,
    },
    TRACK_LENGTH,
  );
}

test("deploy stretches are where a lap held a mode, with what the store lost", () => {
  // The 6 m tap is a sliver no lane could show.
  const series = buildLapSeries([
    lap("a", [
      [100, 500],
      [1200, 1206],
      [1300, 1700],
    ]),
  ]);
  const stretches = deployStretches(series.grid, series.laps[0]);
  assert.equal(stretches.length, 2);
  const [first, second] = stretches;
  assert.equal(first.mode, 3);
  assert.ok(Math.abs(first.from - 100) <= 4 && Math.abs(first.to - 500) <= 4);
  assert.ok(
    first.usedMj !== null && Math.abs(first.usedMj - 0.6) < 0.02,
    `${first.usedMj} MJ`,
  );
  assert.ok(Math.abs(second.from - 1300) <= 4);
});

test("the difference row marks where only one lap is deploying", () => {
  const series = buildLapSeries([
    lap("a", [[100, 500]]),
    lap("b", [[100, 620]]),
  ]);
  const differences = deployDifferences(
    series.grid,
    series.laps[0],
    series.laps[1],
  );
  assert.equal(differences.length, 1);
  assert.equal(differences[0].lap, 1);
  assert.ok(Math.abs(differences[0].from - 500) <= 4);
  assert.ok(Math.abs(differences[0].to - 620) <= 4);
});

test("the ledger's rows add up to the lap, and flag where the laps deployed apart", () => {
  const a = lap("a", [
    [100, 500],
    [1300, 1700],
  ]);
  const b = lap("b", [
    [100, 500],
    [1300, 2000],
  ]);
  const series = buildLapSeries([a, b]);
  const { units } = compareLaps(a, b);
  const ledger = buildEnergyLedger(series, units);
  assert.ok(ledger);
  for (const index of [0, 1] as const) {
    const totals = ledger.totals[index];
    const deployed = ledger.rows.reduce(
      (sum, row) => sum + row.laps[index].deployedMj,
      0,
    );
    const recovered = ledger.rows.reduce(
      (sum, row) => sum + row.laps[index].recoveredMj,
      0,
    );
    assert.ok(Math.abs(deployed - totals.deployedMj) < 1e-6);
    assert.ok(Math.abs(recovered - totals.recoveredMj) < 1e-6);
    // Energy is conserved: what was deployed less what came back is the drop.
    assert.ok(
      Math.abs(
        totals.deployedMj -
          totals.recoveredMj -
          (totals.startMj - totals.endMj),
      ) < 1e-3,
    );
  }
  // B held Boost 300 m longer after the first corner: 0.45 MJ more.
  const differing = ledger.rows.filter((row) => row.differs);
  assert.equal(differing.length, 1);
  assert.ok(differing[0].from < 1700 && differing[0].to >= 2000);
  assert.ok(Math.abs(differing[0].extraMj + 0.45) < 0.03);
  assert.ok(Math.abs(differing[0].laps[1].modeM[3] - 700) <= 6);
  assert.ok(
    ledger.rows
      .filter((row) => !row.differs)
      .every((row) => Math.abs(row.extraMj) < LEDGER_DIFF_MJ),
  );
});

test("a sensor that was off is not read as an empty store or as None", () => {
  const a = lap("a", [[100, 500]]);
  const b = lap("b", [[100, 500]]);
  // Lap A recorded its mode but no battery; lap B the battery but no mode.
  a.ersRecorded = { store: false, mode: true };
  a.ersJ.fill(0);
  b.ersRecorded = { store: true, mode: false };
  b.ersMode.fill(0);
  const series = buildLapSeries([a, b]);
  const [stretch] = deployStretches(series.grid, series.laps[0]);
  assert.equal(stretch.usedMj, null);
  assert.deepEqual(deployStretches(series.grid, series.laps[1]), []);
  // B's blank mode is unknown, so A's Boost is not "only A deploying".
  assert.deepEqual(
    deployDifferences(series.grid, series.laps[0], series.laps[1]),
    [],
  );

  // With both stores recorded there is a ledger, and it says whose mode it knows.
  a.ersRecorded.store = true;
  a.ersJ.set(b.ersJ);
  const ledger = buildEnergyLedger(
    buildLapSeries([a, b]),
    compareLaps(a, b).units,
  );
  assert.deepEqual(ledger?.modeRecorded, [true, false]);
});

test("there is no ledger for cars that record no battery", () => {
  const flat = lap("a", []);
  flat.ersJ.fill(0);
  const other = lap("b", []);
  other.ersJ.fill(0);
  const series = buildLapSeries([flat, other]);
  assert.equal(buildEnergyLedger(series, compareLaps(flat, other).units), null);
});
