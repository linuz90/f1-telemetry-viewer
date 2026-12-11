import assert from "node:assert/strict";
import test from "node:test";
import {
  buildSessionLog,
  sessionLogOrder,
  sessionPaceMs,
} from "../src/analysis/sessionLog";
import type { SessionSummary } from "../src/types/telemetry";

const save = (
  slug: string,
  track: string,
  date: string,
  isOnline = false,
): SessionSummary => ({
  relativePath: `${slug}.json`,
  slug,
  sessionType: "Race",
  track,
  date,
  validLapCount: 5,
  isOnline,
});

test("a day across several circuits lists each circuit's sessions under it, newest circuit first", () => {
  const sessions = [
    save("monza-practice", "Monza", "2026-11-24T21:00:00"),
    save("baku-online", "Baku", "2026-11-24T20:00:00", true),
    save("monza-online", "Monza", "2026-11-24T18:00:00", true),
    save("baku-practice", "Baku", "2026-11-24T22:00:00"),
    save("suzuka-practice", "Suzuka", "2026-11-23T10:00:00"),
  ];
  const [today, yesterday] = buildSessionLog(sessions);
  assert.deepEqual(
    today.tracks.map((track) => [
      track.track,
      track.groups.map((group) => group.sessions.map((s) => s.slug)),
    ]),
    [
      // Online event first within its circuit, even when practice came after.
      ["Baku", [["baku-online"], ["baku-practice"]]],
      ["Monza", [["monza-online"], ["monza-practice"]]],
    ],
  );
  assert.deepEqual(
    yesterday.tracks.map((track) => track.track),
    ["Suzuka"],
  );
  // ‹ › stepping follows the order the log shows.
  assert.deepEqual(
    sessionLogOrder([today, yesterday]).map((s) => s.slug),
    [
      "baku-online",
      "baku-practice",
      "monza-online",
      "monza-practice",
      "suzuka-practice",
    ],
  );
});

test("a save with no player car sits in its own block and never counts as the driver's run", () => {
  const quali = (
    slug: string,
    date: string,
    bestLapTimeMs: number,
    extra: Partial<SessionSummary> = {},
  ): SessionSummary => ({
    ...save(slug, "Imola", date),
    sessionType: "Short Qualifying",
    bestLapTimeMs,
    ...extra,
  });
  const [day] = buildSessionLog([
    quali("my-run", "2026-11-28T19:30:00", 74_263),
    quali("rival-lap", "2026-11-28T12:00:00", 74_091, {
      isSpectator: true,
      spectatedDriver: "Rival",
    }),
    quali("spectated-online", "2026-11-28T21:00:00", 73_900, {
      isSpectator: true,
      isOnline: true,
    }),
  ]);
  const [practice, spectator] = day.groups;
  assert.equal(day.groups.length, 2);
  assert.deepEqual(
    practice.sessions.map((s) => s.slug),
    ["my-run"],
  );
  assert.equal(practice.counts.qualifying, 1);
  assert.equal(practice.bestMs.qualifying, 74_263);
  // Online or not, spectated saves share one block after the driver's own.
  assert.equal(spectator.spectator, true);
  assert.equal(spectator.online, false);
  assert.deepEqual(
    spectator.sessions.map((s) => s.slug),
    ["spectated-online", "rival-lap"],
  );
});

test("a long run carries its pace, and its group the quickest one", () => {
  const run = (
    slug: string,
    date: string,
    lapMs: number[],
  ): SessionSummary => ({
    ...save(slug, "Monza", date),
    stintLaps: {
      raceLaps: 29,
      stints: [
        {
          compound: "Medium",
          startLap: 1,
          lapMs,
          // The standing start never counts.
          counted: lapMs.map((_, age) => age > 0),
          bestMs: Math.min(...lapMs),
          wear: lapMs.map(() => null),
          fuelKg: lapMs.map(() => null),
          wearPerLap: 0,
          lifeLaps: 0,
        },
      ],
    },
  });
  const quick = run(
    "quick",
    "2026-11-24T21:00:00",
    [95_000, 90_000, 90_200, 90_400],
  );
  const slow = run(
    "slow",
    "2026-11-24T20:00:00",
    [95_000, 91_000, 91_000, 91_000],
  );
  // Two clean laps are under the three any pace needs.
  const brief = run("brief", "2026-11-24T19:00:00", [95_000, 89_000, 89_000]);
  assert.equal(sessionPaceMs(quick), 90_200);
  assert.equal(sessionPaceMs(brief), undefined);
  // Summaries built elsewhere carry no laps to average.
  assert.equal(
    sessionPaceMs(save("png", "Monza", "2026-11-24T18:00:00")),
    undefined,
  );
  const [day] = buildSessionLog([slow, quick, brief]);
  assert.equal(day.groups[0].longRunPaceMs, 90_200);
});
