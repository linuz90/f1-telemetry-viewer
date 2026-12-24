import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import {
  bestLapCandidates,
  defaultLapA,
  lapAnalyzerUrl,
  parseLapRefs,
  recordedLapTracks,
  referenceCandidate,
  resolvePresets,
  serializeLapRefs,
} from "../src/analysis/lapTelemetrySelection";
import { prepareLap } from "../src/analysis/lapTelemetryAnalysis";
import {
  buildLapLine,
  buildTrackMapGeometry,
  type TrackMapData,
} from "../src/analysis/trackMap";
import {
  openReferenceLap,
  REFERENCE_LAPS,
  referenceTrace,
  referenceTrackId,
  type ReferenceLapData,
} from "../src/utils/lapRecording/referenceLap";
import type { LapRecordingSummary } from "../src/utils/lapRecording/types";

const ASSETS = new URL("../src/assets/", import.meta.url);
const read = <T>(path: string): T =>
  JSON.parse(readFileSync(new URL(path, ASSETS), "utf8")) as T;
const KEY = "f1-26";

function recording(
  overrides: Partial<LapRecordingSummary> = {},
): LapRecordingSummary {
  return {
    id: "short-qualifying-austria-2026-12-01-20-00-00",
    type: "Short Qualifying",
    trackName: "Austria",
    formula: "F1 26",
    date: "2026-12-01T20:00:00",
    trackLengthM: 4323,
    playerIndex: 3,
    completeLapCount: 2,
    drivers: [
      { index: 3, name: "ME", best: { lapNumber: 2, lapTime: 66_000 } },
      { index: 5, name: "RIVAL", best: { lapNumber: 4, lapTime: 60_000 } },
    ],
    ...overrides,
  };
}

for (const file of readdirSync(new URL("reference-laps/", ASSETS))) {
  if (file === "index.json") continue;
  const trackId = file.replace(".json", "");
  const data = read<ReferenceLapData>(`reference-laps/${file}`);

  test(`${trackId}: the file is listed, whole and holds nothing but the lap`, () => {
    const listed = REFERENCE_LAPS.find((lap) => lap.trackName === trackId);
    assert.equal(listed?.drivers[0].best?.lapTime, data.lapTimeMs);
    assert.equal(listed?.trackLengthM, data.trackLengthM);
    const { lapTimeMs, trackLengthM, ...rows } = data;
    // A source's name, date or file must never ship.
    assert.deepEqual(Object.keys(rows).sort(), [
      "brake",
      "gear",
      "speed",
      "steering",
      "throttle",
      "timeMs",
      "x",
      "z",
    ]);
    for (const [name, row] of Object.entries(rows)) {
      assert.equal(row.length, data.timeMs.length, name);
      assert.ok(row.every(Number.isInteger), name);
    }
    assert.ok(trackLengthM / data.timeMs.length < 2.1);
    assert.ok(data.timeMs.every((t, i) => i === 0 || t > data.timeMs[i - 1]));
    assert.ok(data.timeMs.at(-1)! < lapTimeMs);
  });

  test(`${trackId}: the car covers its line at its speed, on the road`, () => {
    const trace = referenceTrace(data);
    const lap = prepareLap(
      trace,
      {
        key: trackId,
        driverName: "Reference",
        isPlayer: false,
        sessionType: "Qualifying",
        lapNumber: 1,
        lapTimeMs: data.lapTimeMs,
      },
      data.trackLengthM,
    );
    assert.ok(lap.position);
    const { x, z } = lap.position;
    let driven = 0;
    let line = 0;
    for (let i = 1; i < lap.d.length; i += 1) {
      line += Math.hypot(x[i] - x[i - 1], z[i] - z[i - 1]);
      driven +=
        ((lap.speed[i] + lap.speed[i - 1]) / 7.2) * (lap.t[i] - lap.t[i - 1]);
    }
    assert.ok(Math.abs(driven / line - 1) < 0.006, `${driven} m, ${line} m`);

    const geometry = buildTrackMapGeometry(
      read<TrackMapData>(`track-maps/${trackId}.json`),
    );
    const { across, widthM } = buildLapLine(
      geometry,
      lap.d,
      data.trackLengthM,
      { x: Float32Array.from(x), z: Float32Array.from(z) },
    );
    // A car keeps a wheel inside the white line: its middle stays within 1 m.
    across.forEach((at, i) => {
      const past = (Math.abs(at - 0.5) - 0.5) * widthM[i];
      assert.ok(
        past < 1,
        `${past.toFixed(2)} m past the line at ${lap.d[i]} m`,
      );
    });
    assert.ok(existsSync(new URL(`cockpit/${trackId}.json`, ASSETS)));
  });

  test(`${trackId}: the wheel turns like a driver's, not back and forth`, () => {
    // Changes of direction worth more than 6% of lock. A lap has about one
    // per corner; steering that shakes has hundreds.
    let turns = 0;
    let way = 0;
    let furthest = data.steering[0];
    for (const at of data.steering) {
      const moved = at - furthest;
      if (way !== 0 && Math.sign(moved) !== -way) furthest = at;
      else if (Math.abs(moved) > 6) {
        if (way !== 0) turns += 1;
        way = Math.sign(moved);
        furthest = at;
      }
    }
    assert.ok(turns >= 8 && turns <= 30, `${turns} changes of direction`);
    // Flat out at speed a car runs almost straight.
    data.steering.forEach((at, i) => {
      if (data.throttle[i] < 99 || data.speed[i] < 2700) return;
      assert.ok(Math.abs(at) <= 25, `${at}% at ${data.speed[i] / 10} km/h`);
    });
  });
}

test("a reference lap opens like a recording and serves only its one lap", async () => {
  const data = read<ReferenceLapData>("reference-laps/spielberg.json");
  const opened = openReferenceLap("spielberg", data);
  const { ref } = referenceCandidate("Austria", KEY)!;
  assert.equal(opened.manifest.id, ref.recordingSlug);
  assert.equal(referenceTrackId(ref.recordingSlug), "spielberg");
  // A file somebody named after it stays a recording.
  assert.equal(referenceTrackId("reference-lap-spielberg"), undefined);
  assert.deepEqual(parseLapRefs(serializeLapRefs([ref])), [ref]);
  assert.ok(await opened.readLap(ref.driverIndex, ref.lapNumber));
  assert.equal(await opened.readLap(1, 1), undefined);
});

test("the reference stands in only where the player has no lap", () => {
  const reference = referenceCandidate("Austria", KEY)!;
  const mine = bestLapCandidates([recording()]);
  assert.equal(defaultLapA(mine, { reference })?.isPlayer, true);
  // Someone else's lap is not yours, however quick.
  const theirs = bestLapCandidates([recording({ playerIndex: undefined })]);
  assert.equal(defaultLapA(theirs, { reference }), reference);
  assert.equal(defaultLapA([], { reference }), reference);
  assert.equal(referenceCandidate("Austria", "f1-25"), undefined);
});

test("the reference is offered last and never as the fastest driven lap", () => {
  const reference = referenceCandidate("Austria", KEY)!;
  const pool = bestLapCandidates([recording()]);
  const me = pool.find((lap) => lap.isPlayer)!;
  const presets = resolvePresets(me, pool, "A", reference);
  assert.equal(presets.at(-1)?.candidate, reference);
  assert.equal(
    presets.filter((preset) => preset.candidate === reference).length,
    1,
  );
  assert.ok(
    resolvePresets(reference, pool, "A", reference).every(
      (preset) => preset.id !== "reference",
    ),
  );
  assert.equal(lapAnalyzerUrl([reference], "/lap-analyzer/"), null);
});

test("a track without laps is listed for its reference, others keep their kinds", () => {
  const race = recording({ type: "Race" });
  const tracks = recordedLapTracks([race], KEY);
  assert.deepEqual(
    tracks.find(({ id }) => id === "spielberg"),
    { id: "spielberg", kinds: ["race"], referenceOnly: false },
  );
  assert.deepEqual(
    tracks.find(({ id }) => id === "spa"),
    { id: "spa", kinds: ["qualifying"], referenceOnly: true },
  );
  assert.deepEqual(recordedLapTracks([], "f1-25"), []);
});
