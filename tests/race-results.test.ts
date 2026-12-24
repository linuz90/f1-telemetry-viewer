import assert from "node:assert/strict";
import test from "node:test";
import {
  buildRaceDriverStats,
  buildStintComparisonRows,
  listRacePaceCompounds,
} from "../src/analysis/resultsAnalysis";
import { buildDriverHistory } from "../src/analysis/driverHistory";
import type { SessionSpeedAnalysis } from "../src/analysis/speedAnalysis";
import type {
  DriverData,
  LapHistoryEntry,
  SessionSummary,
  TelemetrySession,
} from "../src/types/telemetry";

function lap(timeMs: number): LapHistoryEntry {
  return {
    "lap-time-in-ms": timeMs,
    "lap-time-str": "",
    "sector-1-time-in-ms": 30_000,
    "sector-1-time-str": "",
    "sector-2-time-in-ms": 45_000,
    "sector-2-time-str": "",
    "sector-3-time-in-ms": timeMs - 75_000,
    "sector-3-time-str": "",
    "lap-valid-bit-flags": 15,
  };
}

interface StintSpec {
  compound: string;
  timesMs: number[];
}

/** Lap 1 is a slow standing start; each stint follows with its own laps. */
function driver(index: number, stints: StintSpec[]): DriverData {
  const laps = [lap(110_000)];
  const compact: { "tyre-visual-compound": string; "end-lap": number }[] = [];
  for (const stint of stints) {
    laps.push(...stint.timesMs.map(lap));
    compact.push({
      "tyre-visual-compound": stint.compound,
      "end-lap": laps.length,
    });
  }
  return {
    index,
    "driver-name": `Driver ${index}`,
    team: "Test Team",
    "is-player": index === 0,
    "session-history": {
      "num-laps": laps.length,
      "num-tyre-stints": stints.length,
      "best-lap-time-lap-num": 0,
      "best-sector-1-lap-num": 0,
      "best-sector-2-lap-num": 0,
      "best-sector-3-lap-num": 0,
      "lap-history-data": laps,
      "tyre-stints-history-data": compact.map((entry) => ({
        "tyre-actual-compound": "C3",
        ...entry,
      })),
    },
    "per-lap-info": [],
  } as unknown as DriverData;
}

const noSpeed = { profiles: new Map() } as unknown as SessionSpeedAnalysis;

function race(drivers: DriverData[]): TelemetrySession {
  return { "classification-data": drivers } as unknown as TelemetrySession;
}

const session = race([
  driver(0, [
    { compound: "Medium", timesMs: [92_000, 92_200, 92_400, 92_600, 92_800] },
  ]),
  driver(1, [
    { compound: "Soft", timesMs: [91_000, 91_200, 91_400, 91_600, 91_800] },
  ]),
  driver(2, [
    { compound: "Medium", timesMs: [92_500, 92_700, 92_900, 93_100, 93_300] },
  ]),
]);

const player = driver(0, []);
const namedRival: DriverData = {
  ...driver(1, []),
  "driver-name": "Apex Hunter",
  "participant-data": {
    "show-online-names": true,
    "ai-controlled": false,
  },
};

function onlineRace(drivers: DriverData[]): TelemetrySession {
  const session = race(drivers);
  return {
    ...session,
    "session-info": {
      ...session["session-info"],
      "network-game": 1,
      "session-type": "Race",
    },
  };
}

function sharedRace(
  slug: string,
  playerPosition: number,
  rivalPosition: number,
): SessionSummary {
  return {
    relativePath: slug + ".json",
    slug,
    sessionType: "Race",
    track: "Bahrain",
    date: "2026-10-25",
    validLapCount: 12,
    isOnline: true,
    playerRaceResult: {
      position: playerPosition,
      status: "FINISHED",
      playerLaps: 12,
      fieldSize: 10,
    },
    rivals: [
      {
        key: "apex hunter",
        name: "APEX\u00a0HUNTER",
        isTeammate: false,
        position: rivalPosition,
        status: "FINISHED",
        validLapCount: 12,
        compoundMatchedPaceDeltaMs: 200,
        overtakes: 0,
        overtakesOnPlayer: 0,
        overtakesByPlayer: 0,
        isAi: false,
      },
    ],
  };
}

test("head-to-head counts distinct races with two reliable finishes", () => {
  const one = sharedRace("one", 4, 6);
  one.sessionUid = "race-one";
  const two = sharedRace("two", 7, 5);
  const base = sharedRace("base", 4, 6);
  const [rival] = base.rivals!;
  const result = base.playerRaceResult!;
  const invalid = [
    { isOnline: false },
    { isSpectator: true },
    { isSynthetic: true },
    { sessionType: "Short Qualifying" },
    { playerRaceResult: undefined },
    { playerRaceResult: { ...result, status: undefined } },
    { playerRaceResult: { ...result, position: 0 } },
    { playerRaceResult: { ...result, position: 6 } },
    { rivals: [{ ...rival, status: "DID_NOT_FINISH" }] },
    { rivals: [{ ...rival, position: undefined }] },
    { rivals: [{ ...rival, position: 11 }] },
    { rivals: [{ ...rival, isAi: true }] },
    { rivals: [{ ...rival, isAi: undefined }] },
    { rivals: [rival, { ...rival, name: "Apex Hunter", position: 8 }] },
    { rivals: [rival, { ...rival, key: "other", name: "Other" }] },
  ];
  const history = buildDriverHistory(
    onlineRace([player, namedRival]),
    namedRival,
    [
      one,
      { ...one, slug: "another-save-of-one" },
      two,
      ...invalid.map((overrides, i) => ({
        ...base,
        ...overrides,
        slug: `invalid-${i}`,
      })),
    ],
  );
  assert.deepEqual(history.sharedFinishes, { ahead: 1, total: 2 });
  assert.equal(history.racesTogether, invalid.length + 3);
  assert.equal(history.usualPaceGapMs, 200);
});

test("a finish comparison needs two races and an identifiable current rival", () => {
  const one = sharedRace("one", 4, 6);
  const two = sharedRace("two", 7, 5);
  const current = onlineRace([player, namedRival]);
  assert.equal(
    buildDriverHistory(current, namedRival, [one]).sharedFinishes,
    null,
  );
  assert.equal(
    buildDriverHistory(
      onlineRace([player, namedRival, { ...namedRival, index: 2 }]),
      namedRival,
      [one, two],
    ).sharedFinishes,
    null,
  );
  assert.equal(
    buildDriverHistory(onlineRace([namedRival]), namedRival, [one, two])
      .sharedFinishes,
    null,
  );
  for (const flags of [
    { "show-online-names": false, "ai-controlled": false },
    { "show-online-names": true, "ai-controlled": true },
  ]) {
    const rival = { ...namedRival, "participant-data": flags };
    assert.equal(
      buildDriverHistory(onlineRace([player, rival]), rival, [one, two])
        .sharedFinishes,
      null,
    );
  }
});

test("classification compounds are those someone could get a Race Pace on, softest first", () => {
  assert.deepEqual(listRacePaceCompounds(session), ["Soft", "Medium"]);
  // A two-lap stint is not enough to filter by.
  const short = race([
    driver(0, [{ compound: "Hard", timesMs: [93_000, 93_100] }]),
    driver(1, [{ compound: "Medium", timesMs: [92_000, 92_100, 92_200] }]),
  ]);
  assert.deepEqual(listRacePaceCompounds(short), ["Medium"]);
});

test("a selected compound scopes Best Lap and Race Pace to that compound's laps", () => {
  const all = buildRaceDriverStats(session, noSpeed);
  assert.ok((all.get(1)?.racePace ?? 0) > 0);

  const medium = buildRaceDriverStats(session, noSpeed, "Medium");
  const player = medium.get(0)!;
  const softRunner = medium.get(1)!;
  const rival = medium.get(2)!;

  assert.equal(player.bestLap, 92_000);
  assert.equal(rival.bestLap, 92_500);
  assert.ok(player.racePace > 0 && rival.racePace > 0);
  assert.equal(rival.racePace - player.racePace, 500);
  // The Soft runner has nothing on Mediums: no value, so no misleading rank.
  assert.equal(softRunner.bestLap, 0);
  assert.equal(softRunner.racePace, 0);
  assert.equal(softRunner.racePaceLapCount, 0);
  assert.equal(softRunner.racePaceRankEligible, false);
});

test("a late stop's out-lap is not a best lap on the new compound", () => {
  const lateStop = race([
    driver(0, [{ compound: "Hard", timesMs: [93_000, 93_100, 93_200] }]),
    driver(1, [
      { compound: "Soft", timesMs: [91_000, 91_100, 91_200, 91_300] },
      { compound: "Hard", timesMs: [112_000] },
    ]),
  ]);
  const hard = buildRaceDriverStats(lateStop, noSpeed, "Hard");
  assert.equal(hard.get(0)?.bestLap, 93_000);
  assert.equal(hard.get(1)?.bestLap, 0);
});

test("a stint keeps its own pace and meets the field over the laps both drivers ran", () => {
  // The player fades 0.1 s a lap from lap 3, after a slow lap 2 that only
  // the whole stint counts.
  const player = driver(0, [
    {
      compound: "Medium",
      timesMs: Array.from(
        { length: 10 },
        (_, i) => 92_000 + i * 100 + (i === 0 ? 500 : 0),
      ),
    },
  ]);
  // Stops early for Mediums and shares laps 6-11 once the pit laps are out.
  const steady = driver(1, [
    { compound: "Soft", timesMs: Array(2).fill(91_000) },
    { compound: "Medium", timesMs: Array(8).fill(92_250) },
  ]);
  // Fits Mediums late and flies on three light-fuel laps (9-11): under half
  // the stint's laps, so not the reference while someone shares more.
  const late = driver(2, [
    { compound: "Soft", timesMs: Array(5).fill(91_000) },
    { compound: "Medium", timesMs: Array(5).fill(90_000) },
  ]);
  const [row] = buildStintComparisonRows({
    player,
    allDrivers: [player, steady, late],
  });
  assert.equal(row.bestDriverName, "Driver 1");
  assert.deepEqual(row.comparedLaps, [6, 7, 8, 9, 10, 11]);
  // The pace and fade are the whole stint's, laps 2-11, as the Stints table
  // has it: the slow lap 2 lifts the mean and flattens the trend.
  assert.equal(row.playerPaceMs, 92_500);
  assert.ok(Math.abs(row.playerFadeSPerLap! - 0.8 / 11) < 1e-9);
  // The deltas cover the six shared laps: 92.65 s against 92.25 s, and a
  // 0.1 s a lap fade against none.
  assert.equal(row.paceDeltaMs, 400);
  assert.ok(Math.abs(row.fadeDeltaS! - 0.1) < 1e-9);

  // Alone on the compound, a stint keeps its own pace and no delta.
  const [alone] = buildStintComparisonRows({ player, allDrivers: [player] });
  assert.equal(alone.playerPaceMs, 92_500);
  assert.equal(alone.paceDeltaMs, null);
  assert.equal(alone.bestDriverName, undefined);
});
