import {
  buildLapCoach,
  gearShifts,
  roadSection,
  coachStops,
  buildCoachChecks,
} from "../src/analysis/lapCoach";
import { curveThrough, eased } from "../src/analysis/carMotion";
import type { LapLine } from "../src/analysis/trackMap";
import austria from "../src/assets/track-maps/spielberg.json";
import spa from "../src/assets/cockpit/spa.json";
import cockpit from "../src/assets/cockpit/spielberg.json";
import { readdirSync, readFileSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import {
  buildLapSeries,
  compareLaps,
  prepareLap,
  sectorGaps,
  TIP_FLOOR_S,
  valueAt,
  type LapContext,
  type LapTip,
  type LapTipCheck,
  type PreparedLap,
} from "../src/analysis/lapTelemetryAnalysis";
import {
  bestLapCandidates,
  defaultComparison,
  defaultLapA,
  importedLapRefs,
  isSoloSelection,
  lapAnalyzerUrl,
  parseLapRefs,
  recordedLapTracks,
  resolvePresets,
  serializeLapRefs,
  type LapCandidate,
} from "../src/analysis/lapTelemetrySelection";
import { applyImportOwner } from "../src/context/lapImports";
import { summarizeLapRecording } from "../src/utils/lapRecording/reader";
import {
  calibrateOutline,
  orderByLap,
  outlineFromPath,
  outlinePointAt,
} from "../src/analysis/trackOutline";
import type {
  LapRecordingManifest,
  LapRecordingSummary,
  RecordedLap,
} from "../src/utils/lapRecording/types";
import {
  syntheticLap,
  type SyntheticChannels,
  type SyntheticLapOptions,
} from "../src/utils/lapRecording/syntheticLap";

const TRACK_LENGTH = 4000;
const CORNERS = [
  { apex: 1000, minKmh: 120 },
  { apex: 2500, minKmh: 160 },
];
const SECTOR_STARTS: [number, number] = [1800, 3000];

function lap(
  key: string,
  options: Partial<SyntheticLapOptions> = {},
  context: Partial<LapContext> = {},
  /** Rewrite recorded inputs the synthetic model cannot express. */
  tweak?: (channels: SyntheticChannels) => void,
): PreparedLap {
  const { channels, lapTimeMs } = syntheticLap({
    trackLengthM: TRACK_LENGTH,
    corners: CORNERS,
    ...options,
  });
  tweak?.(channels);
  const trace = Object.fromEntries(
    Object.entries(channels).map(([name, values]) => [
      name,
      Float32Array.from(values),
    ]),
  );
  return prepareLap(
    trace,
    {
      key,
      driverName: "RUSSELL",
      team: "Mercedes '26",
      isPlayer: true,
      sessionType: "Short Qualifying",
      lapNumber: 1,
      lapTimeMs,
      compound: "Soft",
      formula: "F1 26",
      weather: "Clear",
      valid: true,
      ...context,
    },
    TRACK_LENGTH,
    SECTOR_STARTS,
  );
}

test("a channel only counts as recorded when the lap's own samples carry it", () => {
  const withChannels = (tweak: (channels: SyntheticChannels) => void) =>
    lap("a", {}, {}, tweak);
  const n = (channels: SyntheticChannels) => channels.lap_distance.length;

  const recorded = withChannels((channels) => {
    channels["motion.position.x"] = channels.lap_distance.map((d) => d);
    channels["motion.position.z"] = channels.lap_distance.map(() => 5);
  });
  assert.ok(recorded.position);
  assert.deepEqual(recorded.ersRecorded, { store: true, mode: true });

  // One value before the timing line, where samples are dropped, then
  // nothing: no position, never a line through the world's origin.
  const stray = withChannels((channels) => {
    const blank = Array.from({ length: n(channels) }, () => Number.NaN);
    channels["motion.position.x"] = [12, ...blank.slice(1)];
    channels["motion.position.z"] = [34, ...blank.slice(1)];
    channels["ers.deploy_mode"] = blank;
  });
  assert.equal(stray.position, undefined);
  assert.equal(stray.ersRecorded.mode, false);

  // Each axis on nine samples in ten, but a different tenth missing from
  // each: only eight in ten are positions.
  const unpaired = withChannels((channels) => {
    channels["motion.position.x"] = channels.lap_distance.map((d, i) =>
      i % 10 === 3 ? Number.NaN : d,
    );
    channels["motion.position.z"] = channels.lap_distance.map((_, i) =>
      i % 10 === 7 ? Number.NaN : 5,
    );
  });
  assert.equal(unpaired.position, undefined);

  // A joule channel that is there but empty must not hide the percentage.
  const percentOnly = withChannels((channels) => {
    channels["ers.store_energy_j"] = channels.lap_distance.map(
      () => Number.NaN,
    );
  });
  assert.equal(percentOnly.ersRecorded.store, true);
  assert.ok(percentOnly.ersJ[10] > 1_000_000);

  // Unknown ground between tarmac and grass stays unknown: no kerb is
  // invented half way between the two codes.
  const patchy = withChannels((channels) => {
    const type = channels.lap_distance.map((d) =>
      d < 1000 ? 0 : d < 1100 ? Number.NaN : 7,
    );
    for (const wheel of ["fl", "fr", "rl", "rr"]) {
      channels[`surface_type.${wheel}`] = type;
    }
  });
  assert.ok(patchy.surface);
  const classes = new Set(patchy.surface);
  assert.deepEqual([...classes].sort(), [0, 2]);
});

test("a recorded yaw runs on across ±π, through gaps and onto the grid", () => {
  // A heading that turns steadily through a lap and a half, recorded the way
  // the game reports it: wrapped into ±π, with a gap across one wrap.
  const turned = lap("a", {}, {}, (channels) => {
    channels["motion.yaw"] = channels.lap_distance.map((d) => {
      if (d > 1500 && d < 1560) return Number.NaN;
      const angle = (d / TRACK_LENGTH) * 3 * Math.PI;
      return Math.atan2(Math.sin(angle), Math.cos(angle));
    });
  });
  assert.ok(turned.yaw);
  for (let i = 1; i < turned.yaw.length; i += 1) {
    const step = turned.yaw[i] - turned.yaw[i - 1];
    assert.ok(Math.abs(step) < 0.2, `jumped ${step} at ${turned.d[i]}`);
  }
  const series = buildLapSeries([turned]);
  const end = series.laps[0].yaw!;
  assert.ok(Math.abs(end[end.length - 1] - end[0] - 3 * Math.PI) < 0.05);

  // A sensor left off records nothing, and no heading is invented.
  const off = lap("b");
  assert.equal(off.yaw, undefined);
});

test("no battery tip is written about a store that was not recorded", () => {
  // Lap A ran out of battery on the back straight and lost speed there.
  const drained = (d: number) =>
    d < 2800 ? 750_000 : Math.max(0, 750_000 - ((d - 2800) / 300) * 750_000);
  const loss = (d: number) => (d > 3100 && d < 3900 ? 9 : 0);
  const a = lap("a", { battery: drained, speedLoss: loss });
  const b = lap("b", { battery: () => 2_000_000 });
  assert.ok(
    compareLaps(a, b).tips.some((tip) => tip.category === "Battery"),
    "the fixture should produce a battery tip while both stores are known",
  );
  // The same laps with A's battery sensor off: the store reads zero, which
  // must not become "ran dry".
  a.ersRecorded = { ...a.ersRecorded, store: false };
  a.ersJ.fill(0);
  const comparison = compareLaps(a, b);
  assert.ok(comparison.tips.every((tip) => tip.category !== "Battery"));
  assert.ok(comparison.comparability.every((item) => item.id !== "battery"));
});

function sumOfParts(comparison: ReturnType<typeof compareLaps>): number {
  return (
    comparison.tips.reduce((sum, tip) => sum + tip.timeS, 0) +
    comparison.remainderS
  );
}

test("identical laps produce no tips and a zero gap", () => {
  const comparison = compareLaps(lap("a"), lap("b"));
  assert.equal(comparison.totalS, 0);
  assert.deepEqual(comparison.tips, []);
});

test("the gap ends at the official lap-time difference and the tips add up to it", () => {
  const a = lap("a", { corners: [{ apex: 1000, minKmh: 112 }, CORNERS[1]] });
  const b = lap("b");
  const series = buildLapSeries([a, b]);
  const total = (a.context.lapTimeMs - b.context.lapTimeMs) / 1000;
  assert.ok(total > TIP_FLOOR_S);
  assert.ok(
    Math.abs(series.gaps[0].gapS[series.grid.length - 1] - total) < 1e-6,
  );
  const comparison = compareLaps(a, b);
  assert.ok(Math.abs(sumOfParts(comparison) - total) < 1e-6);
});

test("sector deltas put the loss in its sector and add up to the lap gap", () => {
  // A is slower through the 1000 m corner only, which sits in sector 1.
  const a = lap("a", { corners: [{ apex: 1000, minKmh: 112 }, CORNERS[1]] });
  const b = lap("b");
  const total = (a.context.lapTimeMs - b.context.lapTimeMs) / 1000;
  const [{ key, deltasS }] = sectorGaps(buildLapSeries([a, b]), SECTOR_STARTS);
  assert.equal(key, "b");
  assert.ok(Math.abs(deltasS[0] + deltasS[1] + deltasS[2] - total) < 1e-6);
  assert.ok(deltasS[0] > TIP_FLOOR_S);
  assert.ok(Math.abs(deltasS[1]) < TIP_FLOOR_S);
  assert.ok(Math.abs(deltasS[2]) < TIP_FLOOR_S);
});

test("braking 25 m earlier into a corner yields one braking tip there", () => {
  const a = lap("a", {
    corners: [{ apex: 1000, minKmh: 120, brakeFor: 175 }, CORNERS[1]],
  });
  const comparison = compareLaps(a, lap("b"));
  assert.equal(comparison.tips.length, 1);
  const [tip] = comparison.tips;
  assert.equal(tip.kind, "tip");
  assert.equal(tip.category, "Braking");
  assert.match(tip.advice ?? "", /braking later/);
  assert.match(tip.evidence, /braked 2[4-6] m earlier/);
});

test("turn markers name corners, complexes and flat-out stretches", () => {
  // A speed dip at full throttle stands in for a turn taken without lifting.
  const options = {
    speedLoss: (d: number) => Math.max(0, 30 - Math.abs(d - 1800) * 0.3),
  };
  const corners = [
    { number: 1, distanceM: 900 }, // inside the braking zone
    { number: 2, distanceM: 1020 }, // just past the slowest point
    { number: 3, distanceM: 1400 }, // flat on the run out: names nothing
    { number: 4, distanceM: 1780 },
    { number: 5, distanceM: 2470 },
  ];
  const { units } = compareLaps(lap("a", options), lap("b", options), {
    corners,
  });
  assert.deepEqual(
    units.map((unit) => unit.name),
    [
      "the run to Turn 1",
      "Turns 1–2",
      "the straight from Turn 4 to Turn 5",
      "Turn 5",
    ],
  );
  // The map shows the same turns, never a running count of tips.
  assert.deepEqual(
    units.map((unit) => unit.marker),
    ["→T1", "T1–2", "→T5", "T5"],
  );
});

test("tips name the official turn, or lap distance when no marker is near", () => {
  const a = lap("a", {
    corners: [{ apex: 1000, minKmh: 120, brakeFor: 175 }, CORNERS[1]],
  });
  const title = (distanceM: number) =>
    compareLaps(a, lap("b"), { corners: [{ number: 7, distanceM }] }).tips[0]
      .title;
  assert.equal(title(985), "Turn 7 entry");
  // 110 m past the slowest point: outside the corner, still the nearest turn.
  assert.equal(title(1110), "Turn 7 entry");
  assert.equal(title(1400), "1.00 km corner entry");
});

/** Elapsed seconds at `x` metres on a clean recorded clock. */
function clockAt(channels: SyntheticChannels, x: number): number {
  const d = channels.lap_distance;
  const t = channels.lap_time_ms;
  const j = d.findIndex((value) => value >= x);
  return (
    (t[j - 1] + ((t[j] - t[j - 1]) * (x - d[j - 1])) / (d[j] - d[j - 1])) / 1000
  );
}

/**
 * The clock the game keeps for another car online: it resets `resetLagS`
 * late, the previous lap's time still running until then, and jumps to the
 * official split `syncLagS` after each sector line.
 */
function remoteClock(resetLagS: number, syncLagS: number) {
  return (channels: SyntheticChannels) => {
    const splits = SECTOR_STARTS.map((x) => clockAt(channels, x));
    channels.lap_time_ms = channels.lap_time_ms.map((ms, i) => {
      const t = ms / 1000;
      if (channels.lap_distance[i] <= 0 || t < resetLagS) return 91_000 + ms;
      let clock = t - resetLagS;
      for (const split of splits) {
        if (t >= split + syncLagS) clock = t - syncLagS;
      }
      return clock * 1000;
    });
  };
}

test("another car's late-reset, line-synced clock is rebuilt to the official splits", () => {
  const { channels } = syntheticLap({
    trackLengthM: TRACK_LENGTH,
    corners: CORNERS,
  });
  const splits = SECTOR_STARTS.map((x) => clockAt(channels, x));
  const sectorEndsMs = splits.map((s) => Math.round(s * 1000)) as [
    number,
    number,
  ];
  const truth = lap("truth");
  for (const [resetLagS, syncLagS] of [
    [0.3, 0.1],
    [0.1, 0.09],
    [0.7, 0.3],
  ]) {
    const remote = (context: Partial<LapContext>) =>
      lap("remote", {}, context, remoteClock(resetLagS, syncLagS));
    for (const [prepared, tolerance] of [
      [remote({}), 0.02],
      [remote({ sectorEndsMs }), 0.005],
    ] as const) {
      SECTOR_STARTS.forEach((x, k) => {
        const error = valueAt(prepared.d, prepared.t, x) - splits[k];
        assert.ok(
          Math.abs(error) < tolerance,
          `lag ${resetLagS}/${syncLagS}: ${error.toFixed(3)} s at ${x} m`,
        );
      });
      // No jump in the gap just after the line.
      const { gaps } = buildLapSeries([truth, prepared]);
      assert.ok(Math.abs(gaps[0].gapS[20]) < tolerance);
      assert.ok(Math.abs(prepared.clockDriftS ?? 1) < 0.02);
      assert.equal(
        compareLaps(truth, prepared).comparability.some(
          (item) => item.id === "clock",
        ),
        false,
      );
    }
  }
});

test("another car's clock set back mid-lap never parks it when it catches up", () => {
  const { channels: clean } = syntheticLap({
    trackLengthM: TRACK_LENGTH,
    corners: CORNERS,
  });
  const sectorEndsMs = SECTOR_STARTS.map((x) =>
    Math.round(clockAt(clean, x) * 1000),
  ) as [number, number];
  // The clock is set back by `lostS` at each `from` and gets it all back at
  // `caughtUp`. Recordings up to Pits n' Giggles 5.0.0-beta.5 also lack the
  // samples until it has caught up with itself.
  for (const { name, sets, caughtUp, ...options } of [
    { name: "just past the line", sets: [[2000, 5]], caughtUp: 3010 },
    { name: "long past the line", sets: [[2000, 5]], caughtUp: 3400 },
    { name: "a late lap start", sets: [[0, 8]], caughtUp: 1810 },
    { name: "across a split", sets: [[2700, 7]], caughtUp: 3600 },
    {
      name: "twice in a sector",
      sets: [
        [1820, 2],
        [2300, 6],
      ],
      caughtUp: 3400,
      // Only the total is known: how it splits between the two is estimated.
      withinS: 0.4,
    },
    { name: "kept samples", sets: [[2000, 5]], caughtUp: 3010, kept: true },
  ] as {
    name: string;
    sets: [number, number][];
    caughtUp: number;
    withinS?: number;
    kept?: boolean;
  }[]) {
    const { withinS = 0.05, kept } = options;
    const prepared = lap(name, {}, { sectorEndsMs }, (c) => {
      c["motion.position.x"] = c.lap_distance.map((d) => d);
      c["motion.position.z"] = c.lap_distance.map(() => 0);
      const seen = c.lap_time_ms.flatMap((ms, i) => {
        const lost = sets.some(([from, lostS]) => {
          const late = ms / 1000 - (from && clockAt(clean, from));
          return late > 0 && late < lostS;
        });
        return c.lap_distance[i] > 0 && (kept || !lost) ? [i] : [];
      });
      c.lap_time_ms = c.lap_time_ms.map((ms, i) => {
        const d = c.lap_distance[i];
        const lostS = sets.reduce(
          (sum, [from, lostS]) => sum + (d > from ? lostS : 0),
          0,
        );
        return d < caughtUp ? ms - lostS * 1000 : ms;
      });
      for (const key of Object.keys(c)) c[key] = seen.map((i) => c[key][i]);
      // The exporter can repeat a value just as the samples resume.
      const back = c.lap_distance.findIndex((d, i, all) => d - all[i - 1] > 20);
      if (back > 0) c.lap_time_ms[back] = c.lap_time_ms[back - 1];
    });
    for (let i = 1; i < prepared.d.length - 1; i += 1) {
      const d = prepared.d[i];
      const truth = clockAt(clean, d);
      for (const clock of [prepared.t, prepared.clock]) {
        const error = clock[i] - truth;
        assert.ok(Math.abs(error) < withinS, `${name}: ${error} s at ${d} m`);
      }
    }
  }
});

test("lap distance that leaps into the pit lane takes the car no time", () => {
  const leap = (d: number) => (d > 3500 ? 27 : 0);
  const prepared = lap("pitting", {}, {}, (c) => {
    c["motion.position.x"] = c.lap_distance.map((d) => d);
    c["motion.position.z"] = c.lap_distance.map(() => 0);
    c.lap_distance = c.lap_distance.map((d) => d + leap(d));
  });
  const { clock, position } = prepared;
  for (let i = 2; i < clock.length - 2; i += 1) {
    const stepS = clock[i] - clock[i - 1];
    const movedM = position!.x[i] - position!.x[i - 1];
    assert.ok(stepS < 0.1, `${stepS} s at ${prepared.d[i]} m`);
    assert.ok(movedM < 5, `${movedM} m at ${prepared.d[i]} m`);
  }
});

test("a lap whose clock misses its lap time is flagged as unreliable", () => {
  const slow = lap("slow", {}, {}, (channels) => {
    channels.lap_time_ms = channels.lap_time_ms.map((ms) => ms * 1.03);
  });
  assert.ok((slow.clockDriftS ?? 0) > 1);
  const clock = compareLaps(lap("a"), slow).comparability.find(
    (item) => item.id === "clock",
  );
  assert.equal(clock?.tone, "differs");
  assert.match(clock?.label ?? "", /Lap B/);
});

test("a stale clock on alternate samples does not change the verdict", () => {
  const options = {
    corners: [{ apex: 1000, minKmh: 120, brakeFor: 175 }, CORNERS[1]],
  };
  const clean = compareLaps(lap("a", options), lap("b"));
  const stale = compareLaps(
    lap("a", { ...options, staleClock: true }),
    lap("b", { staleClock: true }),
  );
  assert.deepEqual(
    stale.tips.map((tip) => [tip.headline, tip.timeS.toFixed(2)]),
    clean.tips.map((tip) => [tip.headline, tip.timeS.toFixed(2)]),
  );
  // Against a clean copy of itself, through a hairpin where one stale sample
  // is worth 0.2 s.
  const hairpin = { corners: [{ apex: 1000, minKmh: 40 }, CORNERS[1]] };
  assert.deepEqual(
    compareLaps(lap("a", { ...hairpin, staleClock: true }), lap("b", hairpin))
      .tips,
    [],
  );
});

test("a race's first lap keeps the time from the grid to the line", () => {
  const { channels, lapTimeMs } = syntheticLap({
    trackLengthM: TRACK_LENGTH,
    corners: CORNERS,
  });
  const gridS = 6.75;
  // Another car's clock can also still hold a stale value for the first
  // metres past the line.
  for (const staleUntilM of [0, 20]) {
    const prepared = lap(
      "start",
      {},
      {
        sessionType: "Race",
        lapNumber: 1,
        lapTimeMs: lapTimeMs + gridS * 1000,
      },
      (c) => {
        c.lap_time_ms = c.lap_time_ms.map((ms, i) =>
          c.lap_distance[i] > 0 && c.lap_distance[i] < staleUntilM
            ? 20_012 + ms
            : ms + gridS * 1000,
        );
      },
    );
    const error = valueAt(prepared.d, prepared.t, 500) - clockAt(channels, 500);
    assert.ok(Math.abs(error - gridS) < 0.02, `${error.toFixed(3)} s`);
    assert.ok(Math.abs(prepared.clockDriftS ?? 1) < 0.02);
  }
});

test("a lap without a usable clock takes its time from speed, anchored to the splits", () => {
  const { channels } = syntheticLap({
    trackLengthM: TRACK_LENGTH,
    corners: CORNERS,
  });
  const splits = SECTOR_STARTS.map((x) => clockAt(channels, x));
  const sectorEndsMs = splits.map((s) => Math.round(s * 1000)) as [
    number,
    number,
  ];
  // Speed reads 5% low in sector 1, so integrating it alone runs slow there.
  const slowSpeed = (c: SyntheticChannels) => {
    c.speed = c.speed.map((v, i) =>
      c.lap_distance[i] < SECTOR_STARTS[0] ? v * 0.95 : v,
    );
  };
  for (const clock of [
    (c: SyntheticChannels) => delete c.lap_time_ms,
    (c: SyntheticChannels) => (c.lap_time_ms = c.lap_time_ms.map(() => 0)),
  ]) {
    const prepared = lap("noclock", {}, { sectorEndsMs }, (c) => {
      slowSpeed(c);
      clock(c);
    });
    assert.ok(prepared.t.every(Number.isFinite));
    assert.equal(prepared.clockDriftS, undefined);
    SECTOR_STARTS.forEach((x, k) => {
      assert.ok(
        Math.abs(valueAt(prepared.d, prepared.t, x) - splits[k]) < 0.005,
      );
    });
  }
});

test("running out of battery on a straight is blamed on battery, not driving", () => {
  // Both deploy at the same rate along the straight after the 2.5 km corner,
  // but A arrives with half the energy, runs dry 450 m sooner and slows.
  const deploy = (stored: number) => (d: number) =>
    d < 2800 ? stored : Math.max(0, stored - ((d - 2800) / 900) * 1_500_000);
  // Pits n' Giggles 5.0.0-beta.2 records the store only as a percentage.
  const percentOnly = (channels: SyntheticChannels) => {
    delete channels["ers.store_energy_j"];
  };
  for (const tweak of [undefined, percentOnly]) {
    const a = lap(
      "a",
      {
        battery: deploy(750_000),
        speedLoss: (d) => (d > 3250 ? Math.min(10, (d - 3250) * 0.03) : 0),
      },
      {},
      tweak,
    );
    const b = lap("b", { battery: deploy(1_500_000) }, {}, tweak);
    const comparison = compareLaps(a, b);
    assert.equal(comparison.tips.length, 1);
    const [tip] = comparison.tips;
    assert.equal(tip.category, "Battery");
    assert.equal(tip.strength, "observation");
    assert.match(tip.summary, /ran out of battery 4[45]\d m sooner/);
  }
});

test("a store percentage becomes energy with the session's capacity, else 4 MJ", () => {
  const storeAt = (percent: number) => (channels: SyntheticChannels) => {
    delete channels["ers.store_energy_j"];
    channels["ers.store_energy"] = channels["ers.store_energy"].map(
      () => percent,
    );
  };
  const [fallback, session] = buildLapSeries([
    lap("a", {}, {}, storeAt(25)),
    lap("b", {}, { ersMaxCapacityJ: 2_000_000 }, storeAt(25)),
  ]).laps;
  assert.ok(fallback.channels.ersMj.every((mj) => mj === 1));
  assert.ok(session.channels.ersMj.every((mj) => mj === 0.5));
});

test("a power reversal separates the faster exit from the later loss", () => {
  // A exits the 2.5 km corner 5 km/h faster but deploys half as much along the
  // straight and ends up slower. A faster entry cannot explain a loss, so
  // battery must not be ruled out by it (or the stretch called car or tow).
  const drain = (perM: number) => (d: number) =>
    d < 2800 ? 2_000_000 : 2_000_000 - (d - 2800) * perM;
  const a = lap("a", {
    corners: [CORNERS[0], { apex: 2500, minKmh: 166 }],
    battery: drain(500),
    speedLoss: (d) => (d > 3000 ? Math.min(14, (d - 3000) * 0.05) : 0),
  });
  const comparison = compareLaps(a, lap("b", { battery: drain(1000) }));
  assert.equal(comparison.tips.length, 1);
  assert.equal(comparison.tips[0].category, "Battery");
  assert.equal(comparison.tips[0].strength, "observation");
  assert.match(
    comparison.tips[0].evidence,
    /gained .* before .* lost .* after/,
  );
});

test("a battery difference after most of the loss does not take the corner's place", () => {
  // A is 8 km/h slower through the corner. B then deploys more down the
  // straight, for less than that cost.
  const slow = { corners: [{ apex: 1000, minKmh: 112 }, CORNERS[1]] };
  const deploying = (d: number) => d >= 1400 && d < 1700;
  const b = lap("b", {
    deployMode: (d) => (deploying(d) ? 3 : 0),
    battery: (d) => 2_000_000 - Math.min(300, Math.max(0, d - 1400)) * 1000,
  });
  // Enough after the split for a timing move, which a race can't advise: with
  // no advice to give, it can't lead either.
  const loss = (d: number) => (d > 1440 && deploying(d) ? 6 : 0);
  const race = { sessionType: "Race" };
  const [corner] = compareLaps(lap("a", { ...slow, speedLoss: loss }, race), {
    ...b,
    context: { ...b.context, ...race },
  }).tips;
  assert.notEqual(corner.category, "Battery");
  assert.match(corner.summary, /carried 8 km\/h less minimum speed/);
  assert.match(corner.evidence, /Boost use differed from 1\.40 km/);
  // The same difference leads where it came with most of the loss.
  const [straight] = compareLaps(
    lap("a", { speedLoss: (d) => (deploying(d) ? 9 : 0) }),
    b,
  ).tips;
  assert.equal(straight.category, "Battery");
  assert.match(straight.summary, /used Overtake for 300 m less and lost/);
  // Where a trial is possible it keeps its advice, and still says what happened.
  const [trial] = compareLaps(lap("a", { ...slow, speedLoss: loss }), b).tips;
  assert.equal(trial.strength, "experiment");
  assert.match(trial.summary, /carried 8 km\/h less minimum speed/);
  // More Boost in all explains nothing gained before it was first used.
  const [late] = compareLaps(
    lap("a", { deployMode: (d) => (d >= 1900 && d < 2300 ? 3 : 0) }),
    lap("b", {
      deployMode: (d) => (d >= 1400 && d < 1500 ? 3 : 0),
      speedLoss: (d) => (d > 1450 && d < 1850 ? 9 : 0),
    }),
  ).tips;
  assert.ok(late.timeS < -TIP_FLOOR_S);
  assert.doesNotMatch(late.summary, /Overtake/);
  // A battery that ran out after most of the loss didn't cause it.
  const [dry] = compareLaps(
    lap("a", {
      speedLoss: (d) => (d > 1450 && d < 1900 ? 9 : 0),
      battery: (d) => 1_500_000 - Math.max(0, d - 1400) * 2_000,
    }),
    lap("b", { battery: (d) => 1_500_000 - Math.max(0, d - 1400) * 1_000 }),
  ).tips;
  assert.doesNotMatch(dry.summary, /ran out of battery/);
  assert.match(dry.evidence, /ran out of battery \d+ m sooner, at 2\.1\d km/);
});

test("tips run in lap order so they match the numbers on the track map", () => {
  // The battery loss after the 2.5 km corner is bigger than the braking loss
  // at 1 km, but the braking tip comes first because it comes first in the lap.
  const deploy = (stored: number) => (d: number) =>
    d < 2800 ? stored : Math.max(0, stored - ((d - 2800) / 900) * 1_500_000);
  const a = lap("a", {
    corners: [{ apex: 1000, minKmh: 120, brakeFor: 165 }, CORNERS[1]],
    battery: deploy(750_000),
    speedLoss: (d) => (d > 3250 ? Math.min(10, (d - 3250) * 0.03) : 0),
  });
  const { tips } = compareLaps(a, lap("b", { battery: deploy(1_500_000) }));
  assert.deepEqual(
    tips.map((tip) => tip.category),
    ["Braking", "Battery"],
  );
  assert.ok(Math.abs(tips[1].timeS) > Math.abs(tips[0].timeS));
});

test("a flat-out difference with equal battery gets no driving advice", () => {
  const a = lap("a", { speedLoss: (d) => (d > 3000 && d < 3900 ? 6 : 0) });
  const comparison = compareLaps(a, lap("b"));
  assert.equal(comparison.tips.length, 1);
  assert.equal(comparison.tips[0].kind, "note");
  assert.equal(comparison.tips[0].category, "Straight");
  const rival = compareLaps(a, lap("b", {}, { team: "Ferrari '26" }));
  assert.equal(rival.tips[0].strength, "observation");
});

test("a slower straight after a corner never puts the corner's time down to the car", () => {
  // Braking 25 m early costs about 0.155 s; the straight after costs more.
  const a = lap("a", {
    corners: [{ apex: 1000, minKmh: 120, brakeFor: 175 }, CORNERS[1]],
    speedLoss: (d) => (d > 1300 && d < 2200 ? 6 : 0),
  });
  const [tip] = compareLaps(a, lap("b")).tips;
  assert.doesNotMatch(tip.evidence, /no driving fix/);
  assert.match(tip.evidence, /0\.1[56]\d s lost on the way in/);
});

test("a fast corner taken with a lift is a corner, and a late pick-up is blamed there", () => {
  // The car keeps scrubbing speed after the throttle is back, so the slowest
  // point (1800 m) comes after both laps are flat again. A is back on the
  // throttle 30 m later and slower until the slowest point.
  const dip = (extra: number) => (d: number) =>
    Math.max(0, 30 - Math.abs(d - 1800) * 0.3) +
    (d > 1720 && d < 1820 ? extra : 0);
  const liftUntil = (until: number) => (channels: SyntheticChannels) => {
    channels.lap_distance.forEach((d, i) => {
      if (d >= 1700 && d < until) channels.throttle[i] = 0;
    });
  };
  const a = lap("a", { speedLoss: dip(15) }, {}, liftUntil(1790));
  const b = lap("b", { speedLoss: dip(0) }, {}, liftUntil(1760));
  const comparison = compareLaps(a, b, {
    corners: [{ number: 4, distanceM: 1780 }],
  });
  const unit = comparison.units.find((entry) => entry.name === "Turn 4");
  assert.equal(unit?.kind, "corner");
  assert.ok(unit && Math.abs(unit.from - 1700) <= 4, `from ${unit?.from}`);
  assert.equal(comparison.tips.length, 1);
  const [tip] = comparison.tips;
  assert.match(tip.advice ?? "", /earlier throttle pickup/);
  assert.match(tip.summary, /full throttle 30 m later/i);
});

test("a corner names the later turn when the time goes on its exit", () => {
  // Both laps lift again for a second turn after a 30 m stab of throttle, so
  // neither is flat until past it: the corner is "Turns 3–4", not "Turn 3".
  const secondLift = (channels: SyntheticChannels) => {
    channels.lap_distance.forEach((d, i) => {
      if (d >= 1090 && d < 1160) channels.throttle[i] = 40;
    });
  };
  const { units } = compareLaps(
    lap("a", {}, {}, secondLift),
    lap("b", {}, {}, secondLift),
    {
      corners: [
        { number: 3, distanceM: 985 },
        { number: 4, distanceM: 1150 },
      ],
    },
  );
  assert.equal(units[1].name, "Turns 3–4");
});

test("time won on the brakes and handed back on the exit still gets a note", () => {
  // A brakes 25 m later into the 1 km corner and is slower out of it by about
  // as much: under the floor net, but far too big a swing to hide.
  const a = lap("a", {
    corners: [{ apex: 1000, minKmh: 120, brakeFor: 125 }, CORNERS[1]],
    speedLoss: (d) => (d > 1000 && d < 1300 ? 4.5 : 0),
  });
  const comparison = compareLaps(a, lap("b"));
  assert.equal(comparison.tips.length, 1);
  const [tip] = comparison.tips;
  assert.ok(Math.abs(tip.timeS) < TIP_FLOOR_S, `net ${tip.timeS}`);
  assert.equal(tip.kind, "note");
  assert.equal(tip.strength, "observation");
  assert.match(tip.evidence, /gained on the way in.*lost/);
  // The gap is stored as 32-bit floats, good to about a microsecond.
  assert.ok(Math.abs(sumOfParts(comparison) - comparison.totalS) < 1e-5);
});

test("a saving and a later depletion are observations, not proof of a transfer", () => {
  // A is slower through the 1 km corner and spends 0.4 MJ less out of it. On
  // the straight after the 2.5 km corner that energy keeps A from running dry.
  const store = (keptJ: number) => (d: number) => {
    const afterFirst =
      2_000_000 - Math.min(Math.max(d - 1000, 0) / 300, 1) * (800_000 - keptJ);
    return d < 2800
      ? afterFirst
      : Math.max(0, afterFirst - ((d - 2800) / 900) * 1_500_000);
  };
  const a = lap("a", {
    corners: [{ apex: 1000, minKmh: 112 }, CORNERS[1]],
    battery: store(400_000),
  });
  const b = lap("b", {
    battery: store(0),
    speedLoss: (d) => (d > 3550 ? Math.min(10, (d - 3550) * 0.03) : 0),
  });
  const { tips } = compareLaps(a, b);
  assert.equal(tips.length, 2);
  assert.ok(tips.every((t) => t.strength === "observation"));
  assert.match(tips[0].evidence, /less battery/);
  assert.match(tips[1].evidence, /Lap B ran out of battery/);
});

test("another driver's lap A is described, not advised", () => {
  const options = {
    corners: [{ apex: 1000, minKmh: 120, brakeFor: 175 }, CORNERS[1]],
  };
  const comparison = compareLaps(
    lap("a", options, {
      driverName: "LECLERC",
      isPlayer: false,
      team: "Ferrari '26",
    }),
    lap("b"),
  );
  assert.equal(comparison.advice, false);
  assert.equal(comparison.tips[0].strength, "observation");
  assert.match(comparison.tips[0].evidence, /^Leclerc braked/);
  assert.deepEqual(
    comparison.comparability.find((item) => item.id === "car"),
    { id: "car", label: "Ferrari '26 vs Mercedes '26", tone: "differs" },
  );
});

test("only three distinct comparable wins support keeping a brake mark", () => {
  const early = lap("early", {
    corners: [{ ...CORNERS[0], brakeFor: 175 }, CORNERS[1]],
  });
  const a = lap("a");
  const b = lap("b");
  const c = lap("c");
  const check = (...loadedLaps: PreparedLap[]) =>
    compareLaps(a, early, { loadedLaps }).tips[0];
  assert.equal(check().strength, "observation");
  assert.equal(
    check(a, b, b, early, lap("wet", {}, { weather: "Rain" })).strength,
    "observation",
  );
  const repeated = check(b, c);
  assert.equal(repeated.strength, "keep");
  assert.equal(repeated.check?.compare, "atMost");
  assert.ok(repeated.check && repeated.check.value < 0);
  assert.equal(compareLaps(early, a).tips[0].strength, "experiment");
  for (const context of [
    { valid: false },
    { pitInLap: true },
    { pitOutLap: true },
    { standingStart: true },
    { team: "Other" },
    { formula: "F2" },
    { compound: "Hard" },
    { weather: undefined },
    { restricted: true },
    { sessionType: "Race" },
    { setupId: "different" },
  ]) {
    const other = lap("other", {}, { setupId: "same", ...context });
    early.context.setupId = "same";
    const tip = compareLaps(early, other).tips[0];
    assert.equal(tip.strength, "observation", JSON.stringify(context));
    assert.equal(tip.check, undefined);
  }
});

test("a later brake can cost more on the run than it wins on entry", () => {
  const late = lap("late", {
    corners: [{ ...CORNERS[0], brakeFor: 125 }, CORNERS[1]],
    speedLoss: (d) => (d > 990 && d < 1450 ? 9 : 0),
  });
  const clean = lap("clean");
  const [tip] = compareLaps(late, clean).tips;
  assert.ok(tip.timeS > TIP_FLOOR_S);
  assert.match(tip.advice ?? "", /earlier/i);
  assert.equal(compareLaps(clean, late).tips[0].strength, "observation");
});

test("peak alone, a transient speed deficit and an inherited approach never prescribe a brake mark", () => {
  const b = lap("b");
  for (const a of [
    lap(
      "peak",
      { speedLoss: (d) => (d > 900 && d < 1000 ? 10 : 0) },
      {},
      (c) => {
        c.brake = c.brake.map((v) => (v === 90 ? 65 : v));
      },
    ),
    lap("entry", { speedLoss: (d) => (d > 900 && d < 1000 ? 12 : 0) }),
    lap("arrival", {
      corners: [{ ...CORNERS[0], brakeFor: 175 }, CORNERS[1]],
      speedLoss: (d) => (d > 720 && d < 850 ? 10 : 0),
    }),
  ]) {
    assert.ok(compareLaps(a, b).tips.length);
    assert.ok(compareLaps(a, b).tips.every((t) => !t.advice));
  }
});

test("a downshift and early upshift can win despite a lower minimum", () => {
  const gear = (shift: boolean) => (c: SyntheticChannels) => {
    c.gear = c.lap_distance.map((d) => (shift && d > 965 && d < 1006 ? 3 : 4));
  };
  const a = lap(
    "a",
    {
      speedLoss: (d) =>
        d > 950 && d < 1010 ? 4 : d >= 1010 && d < 1290 ? -7 : 0,
    },
    {},
    gear(true),
  );
  const b = lap("b", {}, {}, gear(false));
  const corners = [
    { number: 1, distanceM: 1000 },
    { number: 3, distanceM: 2500 },
  ];
  const {
    tips: [win],
    units,
  } = compareLaps(a, b, { corners });
  assert.ok(units[1].phases.in > 0 && win.timeS < -TIP_FLOOR_S);
  assert.equal(win.strength, "observation");
  assert.equal(win.advice, undefined);
  assert.equal(win.check, undefined);

  const [loss] = compareLaps(b, a, { corners }).tips;
  assert.equal(loss.timeS, -win.timeS);
  assert.equal(loss.strength, "experiment");
  assert.match(loss.advice, /third.*fourth/);
  assert.doesNotMatch(loss.advice, /brake|speed|holding fourth/i);
  assert.equal(loss.check.fromM, loss.from);
  assert.equal(loss.check.toM, units[2].from);
  assert.equal(loss.check.compare, "atMost");
  // A needs to recover the lost time to match B over these gates.
  assert.equal(loss.check.value, 0);
  assert.equal(loss.check.label, `Gain ≥ ${loss.timeS.toFixed(3)} s by T3`);
  const repeated = compareLaps(a, b, {
    corners,
    loadedLaps: ["c", "d"].map((key) => ({
      ...a,
      context: { ...a.context, key },
    })),
  }).tips[0];
  assert.equal(repeated.strength, "keep");
  assert.match(repeated.advice, /third.*fourth/);
  assert.equal(repeated.check.value, win.timeS);
  const blip = lap(
    "blip",
    { speedLoss: (d) => (d >= 1010 && d < 1290 ? -7 : 0) },
    {},
    (c) => {
      c.gear = c.lap_distance.map((d) => (d === 1001 ? 3 : 4));
    },
  );
  assert.equal(compareLaps(blip, b).tips[0].strength, "observation");
});

test("linked turns get a single verdict with the ledger units left intact", () => {
  const corners = [
    { apex: 1000, minKmh: 120 },
    { apex: 1220, minKmh: 105 },
  ];
  const link = (c: SyntheticChannels) => {
    c.throttle = c.throttle.map((v, i) =>
      c.lap_distance[i] > 1000 && c.lap_distance[i] < 1220
        ? Math.min(v, 80)
        : v,
    );
  };
  const a = lap(
    "a",
    {
      corners,
      speedLoss: (d) =>
        d > 900 && d < 1050 ? 5 : d > 1200 && d < 1450 ? -7 : 0,
    },
    {},
    link,
  );
  const b = lap("b", { corners }, {}, link);
  const result = compareLaps(a, b);
  assert.equal(result.units.filter((u) => u.kind === "corner").length, 2);
  assert.equal(result.tips.length, 1);
  assert.equal(result.tips[0].to, result.units[2].to);
  assert.equal(result.tips[0].strength, "observation");
  assert.ok(Math.abs(sumOfParts(result) - result.totalS) < 1e-6);
});

test("a gear trial needs Boost at the same time on both laps", () => {
  const gear = (shift: boolean) => (c: SyntheticChannels) => {
    c.gear = c.lap_distance.map((d) => (shift && d > 965 && d < 1006 ? 3 : 4));
  };
  const boost = (from: number, to: number) => (d: number) =>
    d > from && d < to ? 3 : 0;
  const pair = (
    deployMode?: (d: number) => number,
    drop?: (channels: SyntheticChannels) => void,
  ) => {
    const quick = lap(
      "quick",
      {
        speedLoss: (d) =>
          d > 950 && d < 1010 ? 4 : d >= 1010 && d < 1290 ? -7 : 0,
        deployMode: boost(1005, 1200),
      },
      {},
      gear(true),
    );
    const slow = lap("slow", deployMode && { deployMode }, {}, (c) => {
      gear(false)(c);
      drop?.(c);
    });
    return compareLaps(slow, quick).tips[0];
  };
  assert.match(pair(boost(1015, 1210)).advice ?? "", /same Overtake timing/);
  assert.equal(pair(boost(0, 0)).advice, undefined);
  // Nor may Boost nobody recorded, over the whole lap or just that stretch.
  const mode = "ers.deploy_mode";
  for (const drop of [
    (c: SyntheticChannels) => delete (c as Partial<SyntheticChannels>)[mode],
    (c: SyntheticChannels) => {
      c[mode] = c[mode]!.map((v, i) =>
        c.lap_distance[i] > 1020 && c.lap_distance[i] < 1200 ? Number.NaN : v,
      );
    },
  ])
    assert.equal(pair(boost(1005, 1200), drop).advice, undefined);
});

test("samples or channels that were never recorded support no advice", () => {
  const slower = { speedLoss: (d: number) => (d > 970 && d < 1250 ? 6 : 0) };
  const tail = lap("tail", slower, {}, (c) => {
    c.brake = c.brake.map((v, i) =>
      c.lap_distance[i] > 1000 && c.lap_distance[i] < 1010 ? 25 : v,
    );
  });
  // Without B's steering, nobody knows how long B turned on the brakes.
  const blind = lap("blind", {}, {}, (c) => {
    delete (c as Partial<SyntheticChannels>).steering;
  });
  assert.doesNotMatch(compareLaps(tail, blind).tips[0].advice ?? "", /easing/);
  // Held across a gap, the steering would seem to unwind late.
  const late = (c: SyntheticChannels) => {
    c.throttle = c.throttle.map((v, i) =>
      c.lap_distance[i] >= 1000 && c.lap_distance[i] < 1060 ? 0 : v,
    );
  };
  const turning = (gap: boolean) => (c: SyntheticChannels) => {
    c.steering = c.lap_distance.map((d) =>
      gap && d > 1050 && d < 1090
        ? Number.NaN
        : d > 900 && d < 1100
          ? 60 * Math.sin((Math.PI * (d - 900)) / 200)
          : 0,
    );
  };
  const held = lap("held", slower, {}, (c) => {
    late(c);
    turning(true)(c);
  });
  assert.doesNotMatch(
    compareLaps(held, lap("known", {}, {}, turning(false))).tips[0].advice ??
      "",
    /unwind/,
  );

  // Both laps brake at the same place, but B's first 25 m of it are missing.
  const early = lap("early", {
    speedLoss: (d) => (d > 890 && d < 980 ? 10 : 0),
  });
  const patchy = lap("patchy", {}, {}, (c) => {
    c.brake = c.brake.map((v, i) =>
      c.lap_distance[i] >= 850 && c.lap_distance[i] < 875 ? Number.NaN : v,
    );
  });
  const [braking] = compareLaps(early, patchy).tips;
  assert.equal(braking.advice, undefined);
  assert.doesNotMatch(JSON.stringify(braking), /braked/i);
});

test("brake overlap, coasting and slow throttle build require a surviving speed loss", () => {
  const slower = { speedLoss: (d: number) => (d > 970 && d < 1250 ? 6 : 0) };
  const b = lap("b");
  const tail = lap("tail", slower, {}, (c) => {
    c.brake = c.brake.map((v, i) =>
      c.lap_distance[i] > 1000 && c.lap_distance[i] < 1010 ? 25 : v,
    );
  });
  assert.match(compareLaps(tail, b).tips[0].advice ?? "", /easing|release/);
  const coast = (c: SyntheticChannels) => {
    c.throttle = c.throttle.map((v, i) =>
      c.lap_distance[i] >= 1000 && c.lap_distance[i] < 1020 ? 0 : v,
    );
  };
  assert.match(
    compareLaps(lap("coast", slower, {}, coast), b).tips[0].advice ?? "",
    /coast/,
  );
  const recovery = lap(
    "regen",
    { ...slower, battery: (d) => (d > 1000 ? 2200000 : 2000000) },
    {},
    coast,
  );
  assert.equal(compareLaps(recovery, b).tips[0].strength, "observation");
  const ramp = lap("ramp", slower, {}, (c) => {
    c.throttle = c.throttle.map((v, i) =>
      c.lap_distance[i] >= 1000 && c.lap_distance[i] < 1090 ? 40 : v,
    );
  });
  assert.match(compareLaps(ramp, b).tips[0].advice ?? "", /squeeze|build/);
});

test("an energy difference after most of the loss gets no spending advice", () => {
  const a = lap("a", {
    speedLoss: (d) => (d > 2800 && d < 3200 ? 7 : d > 3800 ? 4 : 0),
  });
  const b = lap("b", {
    deployMode: (d) => (d >= 3800 ? 3 : 0),
    battery: (d) => 2000000 - Math.max(0, d - 3800) * 1000,
  });
  const [tip] = compareLaps(a, b).tips;
  assert.equal(tip.strength, "observation");
  assert.match(tip.evidence, /Overtake use differed.* lost .* before that/);
  assert.equal(tip.check, undefined);
  a.ersRecorded.store = false;
  const missing = compareLaps(a, b);
  assert.doesNotMatch(
    JSON.stringify(missing.tips),
    /(same|equal|matching) (battery|charge|deployment)/i,
  );
  assert.equal(missing.tips[0].strength, "observation");
});

test("the deployment trial needs charge to spare, matched starts and no wing zone", () => {
  const slower = { speedLoss: (d: number) => (d > 3000 ? 9 : 0) };
  const b = lap("b", {
    deployMode: (d) => (d >= 2980 ? 3 : 0),
    battery: (d) => 2_000_000 - Math.min(250, Math.max(0, d - 2980)) * 1000,
  });
  const a = lap("a", slower);
  const [tip] = compareLaps(a, b).tips;
  assert.equal(tip.strength, "experiment");
  assert.equal(tip.check?.toM, TRACK_LENGTH);
  assert.equal(tip.check?.value, 0);
  assert.equal(
    compareLaps(a, b, { wingZones: [{ startM: 3200, endM: 100 }] }).tips[0]
      .strength,
    "observation",
  );
  for (const other of [
    lap("empty", { ...slower, battery: (d) => (d >= 3900 ? 0 : 2_000_000) }),
    lap("starts", { ...slower, battery: () => 2_500_000 }),
    lap("low", {
      ...slower,
      battery: (d) => (d >= 3900 ? 200_000 : 2_000_000),
    }),
    lap("missing", slower, {}, (c) => {
      delete c["ers.deploy_mode"];
    }),
  ])
    assert.equal(
      compareLaps(other, b).tips[0].strength,
      "observation",
      other.context.key,
    );
});

test("steering unwind and the recorded path qualify a pickup experiment", () => {
  const slower = { speedLoss: (d: number) => (d > 970 && d < 1250 ? 6 : 0) };
  const steering = (c: SyntheticChannels) => {
    c.steering = c.steering.map((v, i) =>
      c.lap_distance[i] >= 1050 && c.lap_distance[i] < 1090 ? 30 : v,
    );
    c.throttle = c.throttle.map((v, i) =>
      c.lap_distance[i] >= 1000 && c.lap_distance[i] < 1030 ? 10 : v,
    );
  };
  const b = lap("b");
  const a = lap("a", slower, {}, steering);
  assert.match(compareLaps(a, b).tips[0].advice ?? "", /unwind/);
  const position = (offset: number) => (c: SyntheticChannels) => {
    c["motion.position.x"] = c.lap_distance;
    c["motion.position.z"] = c.lap_distance.map(() => offset);
  };
  const different = lap("line", slower, {}, (c) => {
    steering(c);
    position(4)(c);
  });
  const [tip] = compareLaps(different, lap("same", {}, {}, position(0))).tips;
  assert.equal(tip.strength, "observation");
  assert.match(tip.evidence, /lines/);
  assert.doesNotMatch(compareLaps(a, b).tips[0].evidence, /lines/);
});

test("missing channels, an incomplete trace and large clock drift block coaching", () => {
  const early = { corners: [{ ...CORNERS[0], brakeFor: 175 }, CORNERS[1]] };
  const b = lap("b");
  const drifted = lap("drifted", early);
  drifted.clockDriftS = 1;
  for (const a of [
    drifted,
    lap("gap", early, {}, (c) => {
      for (const key of Object.keys(c)) c[key] = c[key].slice(50);
    }),
    lap("missing", early, {}, (c) => {
      c.brake.fill(NaN);
    }),
    lap("restricted", early, { restricted: true }),
    lap("invalid", early, { valid: false }),
    lap("wear", early, {}, (c) => c["tyre_wear.fl"].fill(30)),
  ]) {
    const comparison = compareLaps(a, b);
    assert.ok(comparison.tips.length);
    assert.ok(
      comparison.tips.every((t) => t.strength === "observation" && !t.advice),
    );
    assert.ok(Math.abs(sumOfParts(comparison) - comparison.totalS) < 1e-6);
  }
});

test("excess revs through pickup need a clean same-gear pull and no nearby shift", () => {
  const gear =
    (g: number, shift = false) =>
    (c: SyntheticChannels) => {
      c.gear = c.lap_distance.map((d) =>
        shift && d > 1010 && d < 1045 ? 5 : g,
      );
      c.engine_rpm = c.speed.map(
        (v, i) =>
          v * (c.lap_distance[i] > 1000 && c.lap_distance[i] < 1040 ? 55 : 40),
      );
    };
  const slow = {
    speedLoss: (d: number) =>
      d > 970 && d < 1250 ? 6 + Math.min(12, Math.max(0, d - 1000) * 0.55) : 0,
  };
  const b = lap("b", {}, {}, gear(4));
  const [tip] = compareLaps(lap("a", slow, {}, gear(3)), b).tips;
  assert.match(tip.evidence, /revs/i);
  assert.match(tip.advice ?? "", /fourth/);
  const [shift] = compareLaps(lap("shift", slow, {}, gear(3, true)), b).tips;
  assert.doesNotMatch(shift.evidence, /revs/i);
  assert.equal(shift.strength, "observation");
});

test("a second lift with opposite lock is distinguished from late pickup", () => {
  const tweak = (correction: boolean) => (c: SyntheticChannels) => {
    c.gear.fill(4);
    if (!correction) return;
    c.lap_distance.forEach((d, i) => {
      if (d > 1018 && d < 1040) {
        c.throttle[i] = 15;
        c.steering[i] = -15;
      }
    });
  };
  const b = lap("b", {}, {}, tweak(false));
  const slow = { speedLoss: (d: number) => (d > 1018 && d < 1250 ? 7 : 0) };
  const [clean] = compareLaps(lap("plain", slow, {}, tweak(false)), b).tips;
  const [corrected] = compareLaps(
    lap("corrected", slow, {}, tweak(true)),
    b,
  ).tips;
  assert.equal(clean.strength, "observation");
  assert.match(corrected.advice ?? "", /squeeze/);
  assert.doesNotMatch(corrected.evidence, /slide|wheelspin/i);
});

test("two deployment trials cannot both claim the same finishing charge", () => {
  const first = (d: number) => d >= 1500 && d < 1950;
  const last = (d: number) => d >= 3000 && d < 3450;
  const a = lap("a", {
    speedLoss: (d) => (first(d - 20) || last(d - 20) ? 9 : 0),
    battery: () => 350_000,
  });
  const b = lap("b", {
    deployMode: (d) => (first(d) || last(d) ? 3 : 0),
    battery: (d) =>
      350_000 - Math.max(0, Math.min(250, d - (d < 2200 ? 1500 : 3000))) * 1000,
  });
  const result = compareLaps(a, b);
  assert.equal(result.tips.length, 2);
  assert.deepEqual(
    result.tips.map((t) => t.strength),
    ["experiment", "observation"],
  );
  assert.ok(Math.abs(sumOfParts(result) - result.totalS) < 1e-6);
});

// --- Selection -------------------------------------------------------------

const recording = (slug: string, playerIndex = 21): LapRecordingSummary => ({
  id: slug,
  type: "Race",
  trackName: "Melbourne",
  date: "2026-10-05T17:00:04",
  trackLengthM: 5276,
  playerIndex,
  completeLapCount: 0,
  drivers: [],
});

function candidate(
  slug: string,
  driverIndex: number,
  lapNumber: number,
  lapTimeMs: number,
  extra: Partial<LapCandidate> = {},
): LapCandidate {
  return {
    ref: { recordingSlug: slug, driverIndex, lapNumber },
    lapTimeMs,
    driverName: `D${driverIndex}`,
    isPlayer: driverIndex === 21,
    isFriend: false,
    recording: recording(slug),
    eligible: true,
    valid: true,
    pitLap: false,
    standingStart: false,
    ...extra,
  };
}

test("default laps: focused driver first, then the rival, else the session's quickest", () => {
  const pool = [
    candidate("race", 21, 2, 92_741),
    candidate("race", 16, 2, 92_405),
    candidate("race", 14, 2, 92_490),
    candidate("race", 21, 1, 103_467, { eligible: false, standingStart: true }),
    candidate("race", 16, 1, 101_492, { eligible: false, standingStart: true }),
  ];
  const a = defaultLapA(pool, { recordingSlug: "race", driverIndex: 21 })!;
  assert.deepEqual(a.ref, {
    recordingSlug: "race",
    driverIndex: 21,
    lapNumber: 2,
  });
  const session = { scope: "session" } as const;
  assert.equal(defaultComparison(a, pool, session)?.ref.driverIndex, 16);
  assert.equal(
    defaultComparison(a, pool, { ...session, rivalDriverIndex: 14 })?.ref
      .driverIndex,
    14,
  );
  // A standing start is only compared with another standing start.
  assert.deepEqual(defaultComparison(pool[3], pool, session)?.ref, pool[4].ref);
  // A rival without a recorded start leaves the fastest other start.
  assert.deepEqual(
    defaultComparison(pool[3], pool, { ...session, rivalDriverIndex: 14 })?.ref,
    pool[4].ref,
  );
});

test("on a track page, quali compares with your other runs and races pick nothing", () => {
  const pool = [
    candidate("q-2049", 21, 1, 77_164),
    // The same session saved again: an identical lap, not another run.
    candidate("q-2049-resave", 21, 1, 77_164),
    candidate("q-2053", 21, 1, 77_268),
    candidate("q-2049", 3, 1, 77_666),
  ];
  const a = defaultLapA(pool, {})!;
  assert.equal(a.lapTimeMs, 77_164);
  assert.equal(
    defaultComparison(a, pool, { scope: "track", kind: "qualifying" })
      ?.lapTimeMs,
    77_268,
  );
  // A friend's lap opens against your best just the same.
  const friend = candidate("friend-file", 4, 2, 76_900, { isFriend: true });
  assert.equal(
    defaultComparison(friend, [...pool, friend], {
      scope: "track",
      kind: "qualifying",
    })?.lapTimeMs,
    77_164,
  );
  // Laps from different races differ in fuel and traffic, not just driving.
  assert.equal(
    defaultComparison(a, pool, { scope: "track", kind: "race" }),
    undefined,
  );
  // Your other run is one tap away even where it is not picked by itself.
  assert.equal(
    resolvePresets(a, pool).find((p) => p.id === "my-other-run")?.candidate
      ?.lapTimeMs,
    77_268,
  );
  // The bests land on lap A's own copy, so one disabled button says so;
  // the other run is still offered.
  assert.deepEqual(
    resolvePresets(pool[1], pool).map((p) => [p.id, p.reason]),
    [
      ["session-best", "already lap A"],
      ["my-other-run", undefined],
    ],
  );
});

test("presets landing on the same lap are offered once", () => {
  const pool = [
    candidate("race", 21, 2, 92_741),
    candidate("race", 3, 4, 90_100),
    candidate("race", 16, 2, 92_405),
  ];
  // The session best is also the fastest lap anywhere.
  assert.deepEqual(
    resolvePresets(pool[2], pool).map((p) => p.id),
    ["session-best", "my-best"],
  );
  // Lap A is the fastest anywhere: one disabled button says so, not two.
  assert.deepEqual(
    resolvePresets(pool[1], pool).map((p) => [p.id, p.reason]),
    [
      ["session-best", "already lap A"],
      ["my-best", undefined],
    ],
  );
  // Picking lap A anchors on lap B instead.
  assert.deepEqual(
    resolvePresets(pool[1], pool, "B").map((p) => [p.id, p.reason]),
    [
      ["session-best", "already lap B"],
      ["my-best", undefined],
    ],
  );
});

test("lap refs in the URL ignore junk and duplicates", () => {
  assert.deepEqual(
    parseLapRefs(
      "race-a~21~2,race-a~21~2,../x~1~1,race-b~3~x,race-b~~,race-b~0x3~1,race-b~3~1",
    ),
    [
      { recordingSlug: "race-a", driverIndex: 21, lapNumber: 2 },
      { recordingSlug: "race-b", driverIndex: 3, lapNumber: 1 },
    ],
  );
});

test("a lone lap round-trips as solo; an entry-point ref does not", () => {
  const a = { recordingSlug: "race-a", driverIndex: 21, lapNumber: 2 };
  const solo = serializeLapRefs([a]);
  assert.equal(solo, "race-a~21~2,solo");
  assert.deepEqual(parseLapRefs(solo), [a]);
  assert.ok(isSoloSelection(solo));
  assert.ok(!isSoloSelection("race-a~21~2"));
  assert.ok(!isSoloSelection(serializeLapRefs([a, { ...a, lapNumber: 3 }])));
});

test("the lap analyzer link carries A then B, and skips imported recordings", () => {
  const a = candidate("race-a", 21, 2, 92_741);
  const b = candidate("race-a", 16, 2, 92_405);
  const friend = candidate("imported-friend", 21, 1, 91_000, {
    recording: { ...recording("imported-friend"), imported: true },
  });
  assert.equal(
    lapAnalyzerUrl([a, b], "/lap-analyzer/"),
    "/lap-analyzer/?laps=race-a~21~2,race-a~16~2",
  );
  assert.equal(
    lapAnalyzerUrl([a, friend], "/lap-analyzer/"),
    "/lap-analyzer/?laps=race-a~21~2",
  );
  assert.equal(lapAnalyzerUrl([friend], "/lap-analyzer/"), null);
  assert.equal(lapAnalyzerUrl([], "/lap-analyzer/"), null);
  // Standalone build: no analyzer to link to.
  assert.equal(lapAnalyzerUrl([a, b], undefined), null);
  assert.equal(lapAnalyzerUrl([a, b], ""), null);
});

const completeLap = (lapNumber: number, lapTimeMs: number): RecordedLap => ({
  lapNumber,
  lapTime: lapTimeMs,
  valid: true,
  pitInLap: false,
  pitOutLap: false,
  sampleCount: 2_900,
  startDistanceM: 1,
  endDistanceM: 5_806,
  maxGapM: 3,
  standingStart: null,
  complete: true,
});

// A friend's Suzuka file. The player index stands in for a paired session
// JSON: it is the friend's car, so it must never read as the viewer's.
const friendFile: LapRecordingManifest = {
  id: "short-qualifying-suzuka-2026-10-17-18-14-02",
  fileName: "Short_Qualifying_Suzuka_2026_10_17_18_14_02.pngt",
  type: "Short Qualifying",
  trackName: "Suzuka",
  formula: "F1 26",
  gameYear: 25,
  date: "2026-10-17T18:14:02",
  trackLengthM: 5_807,
  playerIndex: 21,
  drivers: [
    { index: 21, name: "HAMILTON", laps: [completeLap(1, 88_767)] },
    { index: 10, name: "PÉREZ", laps: [completeLap(1, 89_864)] },
  ],
};

const ownSuzuka = (
  slug: string,
  sessionType: string,
  lapTimeMs: number,
): LapRecordingSummary => ({
  id: slug,
  type: sessionType,
  trackName: "Suzuka",
  formula: "F1 26",
  gameYear: 25,
  date: "2026-10-17T10:34:13",
  trackLengthM: 5_807,
  playerIndex: 3,
  completeLapCount: 1,
  drivers: [
    { index: 3, name: "RUSSELL", best: { lapNumber: 4, lapTime: lapTimeMs } },
  ],
});

test("lap tracks group aliases in calendar order and offer only kinds with an eligible lap in scope", () => {
  const race = ownSuzuka("race", "Race", 93_000);
  const tracks = recordedLapTracks(
    [
      race,
      { ...race, id: "other", formula: "F1 25", trackName: "Imola" },
      { ...race, id: "partial", trackName: "Monza", drivers: [] },
      { ...race, id: "import", trackName: "China", type: "Short Qualifying" },
      { ...race, id: "alias", trackName: "Shanghai" },
      { ...race, id: "duplicate", trackName: "Shanghai" },
    ],
    "f1-26",
    [],
  );
  assert.deepEqual(tracks, [
    { id: "shanghai", kinds: ["qualifying", "race"], referenceOnly: false },
    { id: "suzuka", kinds: ["race"], referenceOnly: false },
  ]);
});

test("a friend's imported laps carry their name and never count as yours", () => {
  const slug = "imported-friend";
  const friend = summarizeLapRecording(
    applyImportOwner(friendFile, slug, { driverIndex: 21, name: "Marco" }),
  );
  const theirs = bestLapCandidates([friend]).find(
    (c) => c.ref.driverIndex === 21,
  )!;
  assert.equal(friend.playerIndex, undefined);
  assert.equal(theirs.driverName, "Marco");
  assert.equal(theirs.isPlayer, false);
  // Only the friend's car is theirs; the rest of the file is their session.
  assert.equal(theirs.isFriend, true);
  assert.equal(
    bestLapCandidates([friend]).find((c) => c.ref.driverIndex === 10)?.isFriend,
    false,
  );

  // Faster than your lap, yet "My best here" stays yours.
  const race = ownSuzuka("race-suzuka", "Race", 91_577);
  const pool = bestLapCandidates([race, friend]);
  // It resolves to lap A, which the session-best preset already says.
  assert.equal(
    resolvePresets(pool[0], pool).find((preset) => preset.id === "my-best"),
    undefined,
  );

  // Your same-kind best opens as A, even when a race lap is quicker.
  const quali = ownSuzuka(
    "short-qualifying-suzuka",
    "Short Qualifying",
    88_950,
  );
  const fastRace = ownSuzuka("race-suzuka", "Race", 88_500);
  assert.deepEqual(importedLapRefs(friend, 21, [fastRace, quali, friend]), [
    { recordingSlug: quali.id, driverIndex: 3, lapNumber: 4 },
    { recordingSlug: slug, driverIndex: 21, lapNumber: 1 },
  ]);
  // Without a qualifying lap of yours, your race lap stands in.
  assert.equal(
    importedLapRefs(friend, 21, [fastRace, friend])[0]?.recordingSlug,
    fastRace.id,
  );

  // Marked as your own, the file's car is you and opens alone.
  const mine = summarizeLapRecording(
    applyImportOwner(friendFile, slug, { driverIndex: 21, name: null }),
  );
  assert.equal(mine.playerIndex, 21);
  assert.deepEqual(importedLapRefs(mine, 21, [quali, mine]), [
    { recordingSlug: slug, driverIndex: 21, lapNumber: 1 },
  ]);
});

// --- Track outline -----------------------------------------------------------

function polygonOutline(corners: [number, number][], count: number) {
  const segments = corners.map(
    (point, i) => [point, corners[(i + 1) % corners.length]] as const,
  );
  const lengths = segments.map(([p, q]) =>
    Math.hypot(q[0] - p[0], q[1] - p[1]),
  );
  const total = lengths.reduce((sum, value) => sum + value, 0);
  const points = [];
  for (let i = 0; i < count; i += 1) {
    let along = (i / count) * total;
    let s = 0;
    while (along > lengths[s]) along -= lengths[s++];
    const [p, q] = segments[s];
    const w = along / lengths[s];
    points.push({ x: p[0] + (q[0] - p[0]) * w, y: p[1] + (q[1] - p[1]) * w });
  }
  return { points, total, lengths };
}

test("the outline lines up with the lap's slow points, or admits it cannot", () => {
  // An irregular circuit: corners at uneven spacing.
  const { points, total, lengths } = polygonOutline(
    [
      [0, 0],
      [400, 0],
      [460, 180],
      [200, 260],
      [120, 420],
      [0, 300],
    ],
    600,
  );
  const cornerFractions = lengths.map(
    (_, i) => lengths.slice(0, i + 1).reduce((a, b) => a + b, 0) / total,
  );
  // The start line sits 20% of the way round; the lap runs the same direction.
  const startOffset = 0.2;
  const speed = Array.from({ length: points.length }, (_, j) => {
    const at = (startOffset + j / points.length) % 1;
    const near = Math.min(
      ...cornerFractions.map((f) =>
        Math.min(Math.abs(at - f), 1 - Math.abs(at - f)),
      ),
    );
    return 300 - 180 * Math.exp(-((near / 0.02) ** 2));
  });
  const calibration = calibrateOutline(points, speed);
  assert.equal(calibration.direction, 1);
  assert.ok(
    Math.abs(calibration.offset - startOffset * points.length) <= 6,
    `offset ${calibration.offset}`,
  );
  assert.equal(calibration.confident, true);
  // In lap order the line is index 0 and fractions read straight off.
  const ordered = orderByLap(points, calibration);
  assert.equal(ordered[0], points[calibration.offset]);
  assert.equal(
    outlinePointAt(ordered, 0.5),
    points[(calibration.offset + 300) % 600],
  );

  // A square is symmetric: four alignments fit equally well, so no map.
  const square = polygonOutline(
    [
      [0, 0],
      [100, 0],
      [100, 100],
      [0, 100],
    ],
    400,
  );
  const squareSpeed = Array.from({ length: 400 }, (_, j) => {
    const at = j / 400;
    const near = Math.min(
      ...[0.25, 0.5, 0.75, 1].map((f) =>
        Math.min(Math.abs(at - f), 1 - Math.abs(at - f)),
      ),
    );
    return 300 - 180 * Math.exp(-((near / 0.02) ** 2));
  });
  assert.equal(calibrateOutline(square.points, squareSpeed).confident, false);
});

test("a reference-lap path is walked evenly from the line, closing the lap", () => {
  // A 300 x 100 rectangle driven from its top-left corner: 800 round.
  const outline = outlineFromPath([0, 0, 300, 0, 300, 100, 0, 100], 8);
  assert.deepEqual(outline, [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 200, y: 0 },
    { x: 300, y: 0 },
    { x: 300, y: 100 },
    { x: 200, y: 100 },
    { x: 100, y: 100 },
    { x: 0, y: 100 },
  ]);
  assert.deepEqual(outlinePointAt(outline, 0.25), { x: 200, y: 0 });
  assert.deepEqual(outlinePointAt(outline, 1), { x: 0, y: 0 });
});

test("the cockpit meets the white lines at official gate distances, including the seam", () => {
  assert.equal(cockpit.edges.length, austria.trackLengthM);
  for (const [i, f] of austria.frac.entries()) {
    const r = roadSection(cockpit.edges, f * austria.trackLengthM);
    for (const sign of [-1, 1]) {
      const edge = sign === 1 ? austria.left : austria.right;
      assert.ok(
        Math.hypot(
          r.x + (r.nx * sign * r.width) / 2 - edge[i * 2],
          r.z + (r.nz * sign * r.width) / 2 - edge[i * 2 + 1],
        ) < 0.25,
      );
    }
  }
});

test("every circuit's white lines pass through the game's own points", () => {
  // The maps round to 10 cm, and to a hundred-thousandth of a lap.
  const maps = new URL("../src/assets/track-maps/", import.meta.url);
  const circuits = new URL("../src/assets/cockpit/", import.meta.url);
  for (const file of readdirSync(circuits)) {
    const { edges } = JSON.parse(readFileSync(new URL(file, circuits), "utf8"));
    const map = JSON.parse(readFileSync(new URL(file, maps), "utf8"));
    for (const [i, f] of map.frac.entries()) {
      const r = roadSection(edges, f * edges.length);
      for (const [side, line] of [
        [1, map.left],
        [-1, map.right],
      ])
        assert.ok(
          Math.hypot(
            r.x + (r.nx * side * r.width) / 2 - line[i * 2],
            r.z + (r.nz * side * r.width) / 2 - line[i * 2 + 1],
          ) < 0.15,
          `${file} at ${Math.round(f * edges.length)} m`,
        );
    }
  }
});

test("the inside of a hairpin bends one way, without a kink", () => {
  // La Source, whose kerb once doubled back on itself.
  const inside = spa.edges.slice(360, 414).map((edge) => [edge[3], edge[5]]);
  const headings = inside
    .slice(1)
    .map(([x, z], i) => Math.atan2(z - inside[i][1], x - inside[i][0]));
  const turns = headings.slice(1).map((heading, i) => {
    const turn = heading - headings[i];
    return (Math.atan2(Math.sin(turn), Math.cos(turn)) * 180) / Math.PI;
  });
  assert.ok(Math.min(...turns) > -1);
  assert.ok(Math.max(...turns) < 8);
});

/** A lap driven along the middle of the drawn road. */
function middleLine(grid: ArrayLike<number>, recorded = true): LapLine {
  const road = Array.from(grid, (d) =>
    roadSection(cockpit.edges, (d * cockpit.edges.length) / TRACK_LENGTH),
  );
  return {
    recorded,
    x: Float32Array.from(road, (r) => r.x),
    y: Float32Array.from(road, (r) => r.z),
    across: Float32Array.from(road, () => 0.5),
    widthM: Float32Array.from(road, (r) => r.width),
  };
}

test("Lap Coach follows each clock through the finish and keeps the HUD at equal distance", () => {
  const series = buildLapSeries([lap("a", {}), lap("b", {})]);
  const lines = series.laps.map(() => middleLine(series.grid));
  const [a, b] = series.laps;
  series.grid.forEach((d, i) => {
    a.clock[i] = d / 80;
    b.clock[i] = d / 64;
    b.channels.throttle[i] = d / 40;
    a.channels.rpm[i] = 9000 + d;
  });
  let coach = buildLapCoach(series, lines, cockpit.edges, 4);
  const start = coach.sample(0, 0);
  assert.ok(start.ghost!.opacity < 0.01);
  assert.equal(coach.sample(800, 0).ghost?.behind, true);
  const frame = coach.sample(800, 2);
  // Two seconds ahead of 10 s at 64 m/s, on the same line as the other car.
  const there = coach.sample(768, 0).car;
  assert.ok(Math.abs(frame.ghost!.x - there.x) < 0.05);
  assert.ok(Math.abs(frame.ghost!.z - there.z) < 0.05);
  assert.equal(frame.reference?.throttle, 0.2);
  assert.equal(frame.rpm, 9800);
  assert.equal(frame.delta, coach.sample(800, 0).delta);
  b.clock.set(a.clock);
  coach = buildLapCoach(series, lines, cockpit.edges, 4);
  assert.ok(
    Math.abs(coach.sample(3960, 1).ghost!.z - coach.sample(40, 0).car.z) <
      0.001,
  );
  // At 80 m/s: the ghost goes only where the cars coincide, is solid from
  // about two metres, and counts as behind once its nose is out of view.
  const ghostAt = (metres: number) => coach.sample(800, metres / 80).ghost!;
  assert.equal(ghostAt(0).opacity, 0);
  assert.ok(ghostAt(1).opacity > 0.4 && ghostAt(1).opacity < 1);
  assert.equal(ghostAt(3).opacity, 1);
  assert.equal(ghostAt(-2).behind, false);
  assert.equal(ghostAt(-4).behind, true);
});

test("a replay moves steadily through samples that mix two game frames", () => {
  // 60 m/s: a metre a frame. Every third clock and every fourth position is
  // a frame late, as Pits n' Giggles records them.
  const late = (d: number, every: number) =>
    Math.round(d) % every === 0 ? Math.max(0, d - 1) : d;
  const prepared = lap("a", {}, {}, (channels) => {
    const d = channels.lap_distance;
    channels.speed = d.map(() => 216);
    channels.lap_time_ms = d.map((m) => (late(m, 3) / 60) * 1000);
    channels["motion.position.x"] = d.map((m) => late(m, 4));
    channels["motion.position.z"] = d.map(() => 10);
  });
  const { grid, laps } = buildLapSeries([prepared]);
  const end = laps[0].clock.at(-1)!;
  assert.equal(end, laps[0].time.at(-1));
  const step = end / 60 / (TRACK_LENGTH / 60);
  let before = -1;
  for (let t = 1; t < end - 1; t += step) {
    const x = valueAt(
      grid,
      laps[0].position!.x,
      valueAt(laps[0].clock, grid, t),
    );
    if (before >= 0)
      assert.ok(Math.abs(x - before - 1) < 0.1, `${t}: ${x - before}`);
    before = x;
  }
});

test("a replay of a race's first lap leaves the grid and never freezes", () => {
  // The clock starts at lights out, wherever past the line the grid slot is.
  for (const slot of [9, 250]) leavesFrom(slot);
});

function leavesFrom(slot: number) {
  const seconds = Array.from({ length: 4000 }, (_, i) => (i + 1) / 60);
  const distance = seconds.map(
    (s) => slot + (s < 6 ? 5 * s * s : 60 * s - 180),
  );
  const lapTimeMs = 1000 * (6 + (TRACK_LENGTH - slot - 180) / 60);
  const start = prepareLap(
    Object.fromEntries(
      Object.entries({
        lap_distance: distance,
        lap_time_ms: seconds.map((s) => s * 1000),
        speed: seconds.map((s) => Math.min(60, 10 * s) * 3.6),
        "motion.position.x": distance,
        "motion.position.z": distance.map(() => 10),
      }).map(([name, values]) => [name, Float32Array.from(values)]),
    ),
    {
      key: "start",
      driverName: "RUSSELL",
      isPlayer: true,
      sessionType: "Race",
      standingStart: true,
      lapNumber: 1,
      lapTimeMs,
    },
    TRACK_LENGTH,
  );
  for (const s of [1, 5, 10, 30, 60]) {
    const x = valueAt(start.clock, start.position!.x, s);
    const expected = slot + (s < 6 ? 5 * s * s : 60 * s - 180);
    assert.ok(Math.abs(x - expected) < 2, `${s} s: ${x} m, not ${expected}`);
  }
}

test("a lap out of the pits is known by where it was driven", () => {
  const series = buildLapSeries([lap("a", {}), lap("b", {})]);
  const racing = middleLine(series.grid),
    pits = middleLine(series.grid),
    borrowed = { ...pits, borrowed: true };
  series.grid.forEach((d, i) => {
    if (d > 400) return;
    const m = (d * cockpit.edges.length) / TRACK_LENGTH;
    const { nx, nz, width } = roadSection(cockpit.edges, m);
    pits.x[i] += nx * (width / 2 + 8);
    pits.y[i] += nz * (width / 2 + 8);
  });
  const out = (lines: LapLine[]) =>
    buildLapCoach(series, lines, cockpit.edges, 4).pitOut;
  assert.deepEqual(out([racing, pits]), [false, true]);
  assert.deepEqual(out([pits, borrowed]), [true, false]);
});

test("a comparison lap without position is a distance along the road, never a car", () => {
  const series = buildLapSeries([lap("a", {}), lap("b", {})]);
  const [a, b] = series.laps;
  series.grid.forEach((d, i) => {
    a.clock[i] = d / 80;
    b.clock[i] = d / 64;
  });
  // Where the map draws a lap without position must not reach the replay.
  const unknown = middleLine(series.grid, false);
  unknown.x.fill(1e6);
  const coach = buildLapCoach(
    series,
    [middleLine(series.grid), unknown],
    cockpit.edges,
    4,
  );
  assert.deepEqual(coach.traced, [0]);
  const metres = cockpit.edges.length / TRACK_LENGTH;
  for (const [d, lead, reached] of [
    [800, 2, 768],
    [800, 4, 896],
    // Over the line and into the next lap: still just ahead.
    [3990, 12.7, 4004.8],
  ]) {
    const { ghost, marker } = coach.sample(d, lead);
    assert.equal(ghost, null);
    const road = roadSection(cockpit.edges, reached * metres);
    assert.ok(Math.hypot(marker!.x - road.x, marker!.z - road.z) < 1.5);
    assert.ok(Math.abs(marker!.aheadM - (reached - d) * metres) < 1.5);
  }
  assert.equal(
    buildLapCoach(
      series,
      [middleLine(series.grid), middleLine(series.grid)],
      cockpit.edges,
      4,
    ).sample(800, 2).marker,
    null,
  );
});

test("the onboard matches the car, battery and shift lights to the recorded formula", () => {
  const onboard = (rpm: number, formula: string, ers: boolean) => {
    const series = buildLapSeries([
      // F2 recordings carry the ERS channels too, as zeros.
      lap("a", ers ? {} : { battery: () => 0 }, { formula }, (channels) => {
        channels.engine_rpm = channels.lap_distance.map(() => rpm);
      }),
    ]);
    const lines = [middleLine(series.grid)];
    return buildLapCoach(series, lines, cockpit.edges, 4);
  };
  const race = onboard(8100, "F2", false);
  assert.equal(race.spec.model, "dallara");
  const f2 = race.sample(800, 0);
  assert.equal(f2.battery, null);
  assert.equal(f2.energy, null);
  assert.equal(f2.ersMode, null);
  assert.equal(f2.lights, 15);
  const qualifying = onboard(10000, "F1 26", true);
  assert.equal(qualifying.spec.model, "f1");
  const f1 = qualifying.sample(800, 0);
  assert.ok(f1.battery! > 0);
  assert.notEqual(f1.ersMode, null);
  assert.equal(f1.lights, 5);
});

test("the F2 display can distinguish missing channels from neutral at rest", () => {
  const availability = (value: number) => {
    const series = buildLapSeries([
      lap("a", {}, { formula: "Formula 2" }, (channels) => {
        channels.gear.fill(value);
        channels.speed.fill(value);
      }),
    ]);
    const coach = buildLapCoach(
      series,
      [middleLine(series.grid)],
      cockpit.edges,
      4,
    );
    return coach.recorded;
  };
  assert.deepEqual(availability(NaN), { gear: false, speed: false });
  assert.deepEqual(availability(0), { gear: true, speed: true });
});

test("the wheel's energy bars add up what the battery took back and gave up since the line", () => {
  const series = buildLapSeries([lap("a", {})]);
  const [a] = series.laps;
  const at = (energyMj?: number) =>
    buildLapCoach(
      series,
      [middleLine(series.grid)],
      cockpit.edges,
      4,
      energyMj,
    ).sample(3000, 0).energy;
  a.ersRecorded = { store: true, mode: true };
  // Down 2 MJ over the first 1000 m, back up 1 by 2000 m, then down 1 more
  // for every 1000 m to the line.
  series.grid.forEach((d, i) => {
    a.channels.ersMj[i] =
      d < 1000 ? 4 - d / 500 : d < 2000 ? 1 + d / 1000 : 5 - d / 1000;
  });
  const energy = at(8)!;
  assert.ok(Math.abs(energy.recovered - 1 / 8) < 0.001);
  assert.ok(Math.abs(energy.left - 5 / 8) < 0.001);
  // More than a lap may spend leaves an empty bar, never a negative one.
  assert.equal(at(2)!.left, 0);
  a.ersRecorded = { store: false, mode: false };
  assert.equal(at(8), null);
  // A car without ERS records a store that never leaves zero: no full bar.
  a.ersRecorded = { store: true, mode: true };
  a.channels.ersMj.fill(0);
  assert.equal(at(8), null);
});

test("a lap saved without position drives a borrowed line at its own pace, never painted as its own", () => {
  const series = buildLapSeries([lap("a", {}), lap("b", {})]);
  const [a, b] = series.laps;
  series.grid.forEach((d, i) => {
    a.clock[i] = d / 80;
    b.clock[i] = d / 64;
  });
  a.channels.steering.fill(30);
  const own = middleLine(series.grid);
  const coach = buildLapCoach(
    series,
    [{ ...own, borrowed: true }, own],
    cockpit.edges,
    4,
  );
  assert.deepEqual(coach.traced, [1]);
  const { car, time } = coach.sample(800, 0);
  const road = roadSection(
    cockpit.edges,
    (800 * cockpit.edges.length) / TRACK_LENGTH,
  );
  assert.ok(Math.hypot(car.x - road.x, car.z - road.z) < 0.5);
  assert.ok(Math.abs(time - 10) < 0.01);
  assert.ok(Math.abs(car.steer - 0.3) < 0.01);
});

test("easing keeps steady movement exact up to both ends, and a stop still", () => {
  const t = [0, 0.02, 0.05, 0.07, 0.1, 0.12, 5, 5.02, 5.04, 5.07];
  const steady = eased(
    t.map((s) => 3 + 60 * s),
    t,
    0.06,
  );
  steady.forEach((v, i) => assert.ok(Math.abs(v - 3 - 60 * t[i]) < 1e-9));
  const moved = [0, 1, 2, 3, 4, 5, 5, 6, 7, 8];
  const read = curveThrough(t, moved);
  moved.forEach((v, i) => assert.ok(Math.abs(read(t[i]) - v) < 1e-9));
  for (let s = 0.12; s <= 5; s += 0.1) assert.ok(Math.abs(read(s) - 5) < 1e-9);
});

test("a replay never steps back at the finish, whatever the last samples hold", () => {
  const finish = (
    key: string,
    speed: (d: number) => number,
    lastPosition: number,
  ) =>
    lap(key, {}, { lapTimeMs: (TRACK_LENGTH / 60) * 1000 }, (channels) => {
      // A sample a metre, up to 2 m before the line.
      const d = Array.from({ length: TRACK_LENGTH - 2 }, (_, i) => i + 1);
      channels.lap_distance = d;
      const at = (value: (m: number) => number) =>
        d.map((m) => (m > lastPosition ? NaN : value(m)));
      channels.speed = d.map(speed);
      channels.lap_time_ms = d.map((m) => (m / 60) * 1000);
      channels["motion.position.x"] = at((m) => m);
      channels["motion.position.z"] = at(() => 10);
    });
  for (const { clock, position } of [
    finish("lost", () => 216, TRACK_LENGTH - 13),
    finish("slow", (m) => (m > TRACK_LENGTH - 16 ? 72 : 216), TRACK_LENGTH),
  ])
    for (let i = 1; i < clock.length; i += 1) {
      assert.ok(clock[i] >= clock[i - 1], `clock at sample ${i}`);
      assert.ok(position!.x[i] >= position!.x[i - 1], `car at sample ${i}`);
    }
});

test("every tyre stays on the drawn road, with one always touching it", () => {
  const series = buildLapSeries([lap("a", {})]);
  const line = middleLine(series.grid);
  // At a crawl, so easing over time doesn't blend one bit of road into the next.
  series.grid.forEach((d, i) => (series.laps[0].clock[i] = d / 2));
  const coach = buildLapCoach(series, [line], cockpit.edges, 4);
  const metres = cockpit.edges.length / TRACK_LENGTH;
  for (let d = 10; d < TRACK_LENGTH - 10; d += 7) {
    const { car } = coach.sample(d, 0);
    const roll = Math.atan(car.bank);
    const gaps = coach.spec.tyres.map(([right, ahead]) => {
      const along = ahead * Math.cos(car.pitch),
        across = right * Math.cos(roll);
      const x =
          car.x +
          along * Math.cos(car.heading) -
          across * Math.sin(car.heading),
        z =
          car.z +
          along * Math.sin(car.heading) +
          across * Math.cos(car.heading);
      const height =
        car.y +
        ahead * Math.sin(car.pitch) -
        right * Math.sin(roll) * Math.cos(car.pitch);
      // The gate square to this tyre, found by stepping along the road.
      let gate = d * metres + along;
      let road = roadSection(cockpit.edges, gate);
      for (let k = 0; k < 4; k += 1) {
        gate += (z - road.z) * road.nx - (x - road.x) * road.nz;
        road = roadSection(cockpit.edges, gate);
      }
      const offset = (x - road.x) * road.nx + (z - road.z) * road.nz;
      return height - (road.y + offset * road.bank);
    });
    const lowest = Math.min(...gaps);
    assert.ok(Math.abs(lowest) < 0.02, `${d} m: ${lowest} m off the road`);
  }
});

function coachTip(
  from: number,
  timeS: number,
  strength: LapTip["strength"],
  to = from + 100,
): LapTip {
  const base = {
    id: String(from),
    title: "Test corner",
    marker: "",
    category: "Exit" as const,
    summary: "",
    headline: "",
    evidence: "",
    from,
    to,
    timeS,
    unitIndex: 0,
  };
  const check: LapTipCheck = {
    channel: "gapChange",
    compare: "atMost",
    unit: "s",
    fromM: from,
    toM: to,
    value: Math.min(0, timeS),
    label: "Gain by the next corner",
  };
  if (strength === "observation") return { ...base, strength, kind: "note" };
  if (strength === "experiment")
    return {
      ...base,
      strength,
      kind: "tip",
      advice: "Try an earlier pickup",
      check,
    };
  return {
    ...base,
    strength,
    kind: "keep",
    advice: "Keep the earlier pickup",
    check,
  };
}

test("Coach prioritises experiments and keeps together, fills from observations, then plays in lap order", () => {
  const tips = [
    coachTip(100, 0.6, "observation"),
    coachTip(300, -0.045, "keep"),
    coachTip(500, -0.7, "observation"),
    coachTip(700, 0.08, "experiment"),
  ];
  const comparison = { ...compareLaps(lap("a"), lap("b")), units: [], tips };
  assert.deepEqual(
    coachStops(comparison).map((s) => s.distance),
    [350, 550, 750],
  );
  tips.push(coachTip(900, -0.06, "keep"), coachTip(1100, 0.04, "experiment"));
  assert.deepEqual(
    coachStops(comparison).map((s) => s.distance),
    [350, 750, 950],
  );
  assert.deepEqual(
    tips.map((t) => t.from),
    [100, 300, 500, 700, 900, 1100],
  );
});

test("live checks measure only the current stretch, use the tips’ 20 m average and re-evaluate at the finish", () => {
  const series = buildLapSeries([lap("a"), lap("b")]);
  const [a, b] = series.laps;
  series.grid.forEach((m, i) => {
    b.time[i] = m / 64;
    a.time[i] =
      b.time[i] + 0.5 + (m === 150 ? -0.21 : m >= 180 && m <= 230 ? 0.125 : 0);
  });
  const experiment = coachTip(100, 0.125, "experiment", 200);
  const keep = coachTip(200, -0.125, "keep", 300);
  const { at: read, ends } = buildCoachChecks(series, [
    coachTip(0, 0.1, "observation"),
    experiment,
    keep,
  ]);
  assert.deepEqual(ends, [200, 300]);
  assert.equal(read(99), null);
  assert.equal(read(100)?.marginS, 0);
  const mid = read(150)!;
  // A 0.01 s gain against a zero target leaves 0.01 s in hand.
  assert.ok(Math.abs(mid.marginS - 0.01) < 0.00001);
  assert.equal(mid.met, true);
  assert.equal(mid.complete, false);
  // Finishing a check takes precedence at a shared gate.
  assert.deepEqual(read(200), {
    label: experiment.check!.label,
    marginS: -0.125,
    met: false,
    complete: true,
  });
  assert.equal(read(220)?.met, false);
  assert.deepEqual(read(300), {
    label: keep.check!.label,
    marginS: 0,
    met: true,
    complete: true,
  });
  assert.equal(read(301), null);
  assert.equal(
    buildCoachChecks({ ...series, gaps: [] }, [experiment]).at(150),
    null,
  );
  series.gaps[0].totalS = -0.1;
  const line = buildCoachChecks(series, [
    coachTip(0, -0.1, "keep", TRACK_LENGTH),
  ]);
  assert.equal(line.at(TRACK_LENGTH)?.marginS, 0);
  assert.equal(line.at(TRACK_LENGTH)?.met, true);
});

test("gear changes are numbered once, by the gear the corner is taken in", () => {
  const grid = Float64Array.from({ length: 30 }, (_, i) => i * 2);
  // 8th, neutral on the way to 7th, then 6th and 5th within a few metres.
  const gears = Float32Array.from(grid, (d) =>
    d < 10 ? 8 : d < 14 ? 0 : d < 40 ? 7 : d < 46 ? 6 : 5,
  );
  assert.deepEqual(gearShifts(grid, gears), [
    { distance: 14, gear: 7 },
    { distance: 46, gear: 5 },
  ]);
  // Neutral and back is no change at all.
  gears.fill(8).fill(0, 5, 7);
  assert.deepEqual(gearShifts(grid, gears), []);
});
