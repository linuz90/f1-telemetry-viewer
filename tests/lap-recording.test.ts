import { open as openPngt } from "@pits_n_giggles/pngt";
import assert from "node:assert/strict";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  createLapRecordingIndex,
  resolveLapRecordingRequest,
} from "../src/plugin/lap-recording-index";
import {
  buildRecordingPairing,
  judgeLapCoverage,
  openLapArchive,
  openLapRecording,
  parseLapTrace,
  recordingPairKey,
  resolvePairKey,
  stringifyLapTrace,
} from "../src/utils/lapRecording/reader";
import type {
  LapRecordingManifest,
  LapRecordingSummary,
} from "../src/utils/lapRecording/types";
import { range, syntheticLap } from "../src/utils/lapRecording/syntheticLap";
import { lapRefKey, parseLapRefs } from "../src/analysis/lapTelemetrySelection";
import { openDroppedFile } from "../src/context/lapImports";
import { loadEmbeddedSessions } from "../src/context/zipLoader";
import { toSlug } from "../src/utils/parseFilename";
import { buildPngt } from "./lapRecordingFixtures";

const TRACK_LENGTH = 4000;
const fullLap = syntheticLap({
  trackLengthM: TRACK_LENGTH,
  corners: [{ apex: 1000, minKmh: 120 }],
});

function withDistance(distance: number[]) {
  return { ...fullLap.channels, lap_distance: distance };
}

test("completeness comes from distance coverage, never the exporter's is_good", async () => {
  const bytes = await buildPngt({
    drivers: [
      {
        index: 21,
        name: "RUSSELL",
        laps: [
          {
            lapNumber: 1,
            lapTimeMs: fullLap.lapTimeMs,
            channels: fullLap.channels,
          },
          // Flagged good by the exporter but recorded from 3,430 m only.
          {
            lapNumber: 2,
            lapTimeMs: 76_822,
            isGood: true,
            channels: withDistance([-5, ...range(3430, TRACK_LENGTH - 1, 2)]),
          },
          {
            lapNumber: 3,
            lapTimeMs: 77_000,
            channels: withDistance([
              ...range(1, 1500, 2),
              ...range(1560, TRACK_LENGTH - 1, 2),
            ]),
          },
          { lapNumber: 4, lapTimeMs: null, channels: fullLap.channels },
          // One Shot Qualifying stub: ten samples before the line, then nothing.
          {
            lapNumber: 5,
            lapTimeMs: 81_000,
            channels: withDistance(range(-100, -10, 10)),
          },
        ],
      },
    ],
  });
  const { manifest } = await openLapRecording(bytes, {
    fileName: "Short_Qualifying_Melbourne_2026_10_05_20_49_14.pngt",
    pairing: { sessionSlug: "x", trackLengthM: TRACK_LENGTH },
  });
  const laps = manifest.drivers[0].laps;
  assert.deepEqual(
    laps.map((lap) => [lap.lapNumber, lap.complete, lap.incompleteReason]),
    [
      [1, true, undefined],
      [2, false, "last 570 m only"],
      [3, false, "60 m gap in the trace"],
      [4, false, "no lap time"],
      [5, false, "not recorded past the line"],
    ],
  );
});

test("coverage the exporter stored in laps.json stands in for decoding the trace", async () => {
  // The stored values disagree with the trace on purpose: only a reader that
  // skips the decode judges lap 1 complete.
  const midLapTrace = withDistance(range(2000, TRACK_LENGTH - 1, 2));
  // Stored with nothing past the line reads like a missing key, so it is
  // measured, to the same verdict.
  const beforeLineTrace = withDistance(range(-100, -10, 10));
  const bytes = await buildPngt({
    drivers: [
      {
        index: 0,
        name: "OCON",
        laps: [
          {
            lapNumber: 1,
            lapTimeMs: fullLap.lapTimeMs,
            channels: midLapTrace,
            stored: { startM: 1, endM: TRACK_LENGTH - 2, maxGapM: 2 },
          },
          {
            lapNumber: 2,
            lapTimeMs: fullLap.lapTimeMs,
            channels: beforeLineTrace,
            stored: { startM: null, endM: null, maxGapM: null },
          },
          // A pre-beta.3 lap in the same file is still measured from its trace.
          {
            lapNumber: 3,
            lapTimeMs: fullLap.lapTimeMs,
            channels: midLapTrace,
          },
        ],
      },
    ],
  });
  const { manifest } = await openLapRecording(bytes, {
    fileName: "Short_Qualifying_Melbourne_2026_11_15_10_52_44.pngt",
    pairing: { sessionSlug: "x", trackLengthM: TRACK_LENGTH },
  });
  assert.deepEqual(
    manifest.drivers[0].laps.map((lap) => [
      lap.lapNumber,
      lap.complete,
      lap.incompleteReason,
    ]),
    [
      [1, true, undefined],
      [2, false, "not recorded past the line"],
      [3, false, "last 2000 m only"],
    ],
  );
});

test("a restarted index reuses persisted recordings and re-reads changed ones", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "lap-recording-index-"));
  const cache = await mkdtemp(path.join(tmpdir(), "lap-recording-cache-"));
  t.after(() =>
    Promise.all([
      rm(root, { recursive: true, force: true }),
      rm(cache, { recursive: true, force: true }),
    ]),
  );
  const file = path.join(
    root,
    "2026_11_15",
    "Race_Miami_2026_11_15_11_24_56.pngt",
  );
  await mkdir(path.dirname(file), { recursive: true });
  const lap = (lapNumber: number) => ({
    lapNumber,
    lapTimeMs: fullLap.lapTimeMs + lapNumber,
    channels: fullLap.channels,
  });
  await writeFile(
    file,
    await buildPngt({
      sessionType: "Race",
      drivers: [{ index: 0, name: "OCON", laps: [lap(2)] }],
    }),
  );

  const parses: string[] = [];
  const open = () =>
    createLapRecordingIndex({
      telemetryDir: root,
      indexFile: path.join(cache, "lap-index.json"),
      logger: { info: (line: string) => parses.push(line), warn() {} },
    });

  const first = await open().list();
  assert.equal(first[0].completeLapCount, 1);
  assert.equal(parses.length, 1);

  // A new process: everything comes from the persisted index.
  assert.deepEqual(await open().list(), first);
  assert.equal(parses.length, 1);

  // The exporter rewrote the file with another lap.
  await writeFile(
    file,
    await buildPngt({
      sessionType: "Race",
      drivers: [{ index: 0, name: "OCON", laps: [lap(2), lap(3)] }],
    }),
  );
  const [changed] = await open().list();
  assert.equal(changed.completeLapCount, 2);
  assert.match(parses[1], /parsed=1/);

  // A cache entry that no longer summarizes is rebuilt, not served or thrown.
  const indexFile = path.join(cache, "lap-index.json");
  const persisted = JSON.parse(await readFile(indexFile, "utf8"));
  delete persisted.entries[0][1].manifest.drivers[0].laps;
  await writeFile(indexFile, JSON.stringify(persisted));
  const [rebuilt] = await open().list();
  assert.equal(rebuilt.completeLapCount, 2);
});

test("a session JSON that could not be read is paired once it can, across restarts", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "lap-recording-index-"));
  const cache = await mkdtemp(path.join(tmpdir(), "lap-recording-cache-"));
  t.after(() =>
    Promise.all([
      rm(root, { recursive: true, force: true }),
      rm(cache, { recursive: true, force: true }),
    ]),
  );
  const day = path.join(root, "2026_11_15");
  await mkdir(day, { recursive: true });
  await writeFile(
    path.join(day, "Race_Miami_2026_11_15_11_24_56.pngt"),
    await buildPngt({
      sessionType: "Race",
      drivers: [{ index: 0, name: "OCON", laps: [] }],
    }),
  );
  const json = path.join(day, "Race_Miami_2026_11_15_11_24_56.json");
  await writeFile(
    json,
    JSON.stringify({
      "session-info": { "track-length": TRACK_LENGTH },
      "classification-data": [{ index: 0, "is-player": true }],
    }),
  );
  const open = () =>
    createLapRecordingIndex({
      telemetryDir: root,
      indexFile: path.join(cache, "lap-index.json"),
      logger: { info() {}, warn() {} },
    });

  // Permissions change neither size nor mtime, so only a retry can recover.
  await chmod(json, 0o000);
  assert.equal((await open().list())[0].playerIndex, undefined);
  await chmod(json, 0o644);
  assert.equal((await open().list())[0].playerIndex, 0);
});

test("recordings keep the 64-bit session UID and reject unknown format versions", async () => {
  const drivers = [{ index: 0, name: "OCON", laps: [] }];
  const { manifest } = await openLapRecording(
    await buildPngt({ sessionUid: "14519567076918017992", drivers }),
    { fileName: "Race_Melbourne_2026_10_05_17_00_04.pngt" },
  );
  assert.equal(manifest.sessionUid, "14519567076918017992");
  assert.equal(manifest.id, "race-melbourne-2026-10-05-17-00-04");

  await assert.rejects(
    openLapRecording(await buildPngt({ version: 3, drivers }), {
      fileName: "x.pngt",
    }),
    /Unsupported pngt version 3/,
  );
});

/** A shared .pngt sample file (Pits n' Giggles' tests/pngt_sample_data) and its expected values. */
async function sampleFile(name: string) {
  const dir = new URL("./fixtures/pngt/", import.meta.url);
  const [bytes, expected] = await Promise.all([
    readFile(new URL(`${name}.pngt`, dir)),
    readFile(new URL(`${name}.json`, dir), "utf8"),
  ]);
  return {
    bytes: new Uint8Array(bytes),
    expected: JSON.parse(expected) as {
      telemetry: Record<string, Record<string, { bound?: number }>>;
    },
  };
}

test("version 1 and version 2 recordings of the same lap read alike", async () => {
  const v1 = await sampleFile("same_lap_v1");
  const v2 = await sampleFile("same_lap_v2");
  const open = (bytes: Uint8Array) =>
    openLapRecording(bytes, {
      fileName: "Race_Spa_2026_12_04_10_00_00.pngt",
    });
  const [a, b] = await Promise.all([open(v1.bytes), open(v2.bytes)]);
  assert.deepEqual(b.manifest, a.manifest);
  // Driver 1's telemetry is restricted: no folder, so no row.
  assert.deepEqual(
    a.manifest.drivers.map((driver) => driver.index),
    [0],
  );
  assert.equal(a.manifest.sessionUid, "8723641095837261824");

  const [traceA, traceB] = await Promise.all([
    a.readLap(0, 1),
    b.readLap(0, 1),
  ]);
  assert.ok(traceA && traceB);
  assert.deepEqual(Object.keys(traceB).sort(), Object.keys(traceA).sort());
  for (const [channel, values] of Object.entries(traceA)) {
    const bound = v2.expected.telemetry["0/1"][channel].bound ?? 0;
    values!.forEach((value, i) => {
      const other = traceB[channel]![i];
      assert.ok(
        Number.isNaN(value)
          ? Number.isNaN(other)
          : Math.abs(other - value) <= bound + Math.abs(value) * 2 ** -23,
        `${channel}[${i}]: ${value} vs ${other}`,
      );
    });
  }
  assert.equal(await a.readLap(0, 9), undefined);
});

test("a served version 2 lap reads as the library's own decode", async () => {
  const { bytes } = await sampleFile("same_lap_v2");
  const archive = await openLapArchive(bytes);
  const served = archive.readLap(0, 1);
  assert.ok(served);
  const trace = parseLapTrace(JSON.parse(stringifyLapTrace(served)));
  const own = (await openPngt(bytes)).lap(0, 1);
  assert.ok(Object.keys(trace).length > 0);
  for (const [channel, values] of Object.entries(trace)) {
    assert.deepEqual([...values!], [...own.getSensor(channel)!], channel);
  }
  assert.equal(archive.readLap(0, 9), undefined);
});

test("a missing sample is sent as null and read back as NaN", () => {
  const json = stringifyLapTrace({ speed: Float32Array.of(287, NaN, 0.1) });
  assert.equal(json, `{"speed":[287,null,${Math.fround(0.1)}]}`);
  assert.deepEqual(
    [...parseLapTrace(JSON.parse(json)).speed!],
    [287, NaN, Math.fround(0.1)],
  );
});

test("a renamed friend's file imports with a working lap link and its real date", async () => {
  const bytes = await buildPngt({
    timestamp: "2026-10-17T18:14:02.956423+02:00",
    drivers: [
      {
        index: 21,
        name: "HAMILTON",
        laps: [
          {
            lapNumber: 1,
            lapTimeMs: fullLap.lapTimeMs,
            channels: fullLap.channels,
          },
        ],
      },
    ],
  });
  // A browser's duplicate download, then a chat app's rename.
  for (const name of [
    "Short_Qualifying_Suzuka_2026_10_17_18_14_02 (1).pngt",
    "marco suzuka lap.pngt",
  ]) {
    const entry = await openDroppedFile(
      new File([new Uint8Array(bytes)], name),
    );
    const ref = { recordingSlug: entry.slug, driverIndex: 21, lapNumber: 1 };
    assert.deepEqual(parseLapRefs(lapRefKey(ref)), [ref], name);
    assert.equal(entry.recording.manifest.date, "2026-10-17T18:14:02", name);
  }
});

test("a recording pairs with its Just_in_case session JSON", () => {
  assert.equal(
    recordingPairKey("Short_Qualifying_Melbourne_2026_10_05_20_49_14.pngt"),
    recordingPairKey(
      "race-info/Short_Qualifying_Melbourne_Just_in_case_2026_10_05_20_49_14.json",
    ),
  );
  const pairing = buildRecordingPairing(
    "Short_Qualifying_Melbourne_Just_in_case_2026_10_05_20_49_14.json",
    {
      "session-info": {
        "track-length": 5276,
        // Beta exports write sector starts as strings.
        "sector-2-lap-distance-start": "1757.05",
        "sector-3-lap-distance-start": "3178.6",
        weather: "Clear",
      },
      "classification-data": [
        {
          index: 3,
          "is-player": false,
          "car-status": {},
          "session-history": {
            "lap-history-data": [
              {
                "lap-time-in-ms": 81_250,
                "sector-1-time-in-ms": 27_100,
                "sector-2-time-in-ms": 21_400,
              },
              {
                "lap-time-in-ms": 95_000,
                "sector-1-time-in-ms": 2_000,
                "sector-1-time-minutes": 1,
                "sector-2-time-in-ms": 20_000,
              },
              // A partial lap: PnG copies its one sector into the lap time.
              { "lap-time-in-ms": 27_900, "sector-1-time-in-ms": 27_900 },
            ],
          },
        },
        {
          index: 21,
          "is-player": true,
          "car-status": { "ers-max-capacity": 4_000_000 },
        },
      ],
    },
  );
  assert.deepEqual(pairing, {
    sessionSlug: "short-qualifying-melbourne-just-in-case-2026-10-05-20-49-14",
    playerIndex: 21,
    trackLengthM: 5276,
    sectorStartsM: [1757.05, 3178.6],
    weather: "Clear",
    ersMaxCapacityJ: 4_000_000,
    lapTimings: {
      3: [
        { lapTime: 81_250, sectorEndsMs: [27_100, 48_500] },
        { lapTime: 95_000, sectorEndsMs: [62_000, 82_000] },
        { lapTime: 27_900 },
      ],
      21: [],
    },
  });

  // A Manual save stamped a few seconds after its recording still pairs, across
  // a minute rollover too, unless another recording owns that save outright.
  const sessions = new Set([
    recordingPairKey("Race_Suzuka_Manual_2026_10_17_10_34_14.json"),
    recordingPairKey("Race_Suzuka_Manual_2026_10_18_10_41_00.json"),
  ]);
  const pair = (fileName: string, recordings: string[] = [fileName]) =>
    resolvePairKey(
      fileName,
      (key) => sessions.has(key),
      new Set(recordings.map(recordingPairKey)),
    );
  assert.equal(
    pair("Race_Suzuka_2026_10_17_10_34_13.pngt"),
    "race_suzuka_2026_10_17_10_34_14",
  );
  assert.equal(
    pair("Race_Suzuka_2026_10_18_10_40_59.pngt"),
    "race_suzuka_2026_10_18_10_41_00",
  );
  assert.equal(
    pair("Race_Suzuka_2026_10_17_10_34_13.pngt", [
      "Race_Suzuka_2026_10_17_10_34_13.pngt",
      "Race_Suzuka_2026_10_17_10_34_14.pngt",
    ]),
    undefined,
  );
  assert.equal(
    pair("Race_Suzuka_2026_10_17_10_34_11.pngt"),
    "race_suzuka_2026_10_17_10_34_14",
  );
  assert.equal(pair("Race_Suzuka_2026_10_17_10_34_08.pngt"), undefined);
});

test("an all-in-one save pairs its laps with its own session, and a dropped one opens it", async (t) => {
  const stem = "Short_Qualifying_Zandvoort_2026_02_07_11_33_48";
  const sessionText = await readFile(
    new URL(
      "./fixtures/session-index/short-qualifying-zandvoort-2026-02-07-11-33-48.json",
      import.meta.url,
    ),
    "utf8",
  );
  const own = buildRecordingPairing(`${stem}.pngt`, JSON.parse(sessionText));
  const bytes = await buildPngt({
    track: "Zandvoort",
    sessionData: { path: `session_data/${stem}.json`, text: sessionText },
    drivers: [
      {
        index: 19,
        name: "RUSSELL",
        laps: [
          {
            lapNumber: 1,
            lapTimeMs: fullLap.lapTimeMs,
            channels: fullLap.channels,
          },
        ],
      },
    ],
  });

  const root = await mkdtemp(path.join(tmpdir(), "lap-recording-aio-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "2026_02_07"));
  await writeFile(path.join(root, "2026_02_07", `${stem}.pngt`), bytes);
  // A sidecar that would pair by name loses to the archive's own session.
  await writeFile(
    path.join(
      root,
      "2026_02_07",
      stem.replace("Zandvoort", "Zandvoort_Manual") + ".json",
    ),
    JSON.stringify({ "session-info": { "track-length": 9999 } }),
  );
  const index = createLapRecordingIndex({
    telemetryDir: root,
    indexFile: path.join(root, ".cache", "lap-index.json"),
    logger: { info() {}, warn() {} },
  });
  const [summary] = await index.list();
  assert.equal(summary.sessionSlug, toSlug(`${stem}.pngt`));
  assert.equal(summary.playerIndex, 19);
  assert.equal(summary.trackLengthM, own.trackLengthM);
  const manifest = await index.manifest(summary.id);
  assert.equal(manifest?.weather, "Clear");

  // Dropped in the browser, its session opens too, unless its JSON came along.
  const file = { fileName: `${stem}.pngt`, data: bytes };
  const dropped = await loadEmbeddedSessions([file], new Set());
  assert.deepEqual(
    dropped.sessions.map((session) => session.slug),
    [summary.sessionSlug],
  );
  assert.ok(dropped.sessionData.has(summary.sessionSlug!));
  const withJson = await loadEmbeddedSessions(
    [file],
    new Set([summary.sessionSlug!]),
  );
  assert.equal(withJson.sessions.length, 0);
  // Two saves sharing a name, one per folder of a zip: the first wins.
  const twice = await loadEmbeddedSessions(
    [file, { fileName: `copy/${stem}.pngt`, data: bytes }],
    new Set(),
  );
  assert.equal(twice.sessions.length, 1);
  assert.equal(twice.sessions[0].relativePath, `${stem}.pngt`);
  const lapOnly = await loadEmbeddedSessions(
    [{ fileName: `${stem}.pngt`, data: await buildPngt({ drivers: [] }) }],
    new Set(),
  );
  assert.equal(lapOnly.sessions.length, 0);
});

test("the API lists, describes and serves recorded laps from a telemetry folder", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "lap-recording-index-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const day = path.join(root, "2026_10_05");
  await mkdir(path.join(day, "telemetry"), { recursive: true });
  await mkdir(path.join(day, "race-info"), { recursive: true });
  await writeFile(
    path.join(
      day,
      "telemetry",
      "Short_Qualifying_Melbourne_2026_10_05_20_49_14.pngt",
    ),
    await buildPngt({
      drivers: [
        {
          index: 3,
          name: "OCON",
          team: "Haas '26",
          laps: [
            {
              lapNumber: 1,
              lapTimeMs: fullLap.lapTimeMs + 500,
              channels: fullLap.channels,
            },
          ],
        },
        {
          index: 21,
          name: "RUSSELL",
          laps: [
            {
              lapNumber: 1,
              lapTimeMs: fullLap.lapTimeMs,
              channels: fullLap.channels,
            },
          ],
        },
      ],
    }),
  );
  await writeFile(
    path.join(
      day,
      "race-info",
      "Short_Qualifying_Melbourne_Just_in_case_2026_10_05_20_49_14.json",
    ),
    JSON.stringify({
      "session-info": { "track-length": TRACK_LENGTH },
      "classification-data": [{ index: 21, "is-player": true }],
    }),
  );
  const cache = await mkdtemp(path.join(tmpdir(), "lap-recording-cache-"));
  t.after(() => rm(cache, { recursive: true, force: true }));
  const index = createLapRecordingIndex({
    telemetryDir: root,
    indexFile: path.join(cache, "lap-index.json"),
    logger: { info() {}, warn() {} },
  });

  const list = await resolveLapRecordingRequest(
    "/lap-analyzer/api/v1/sessions/summaries",
    index,
  );
  const [summary] = JSON.parse(list.body as string) as LapRecordingSummary[];
  assert.equal(
    summary.sessionSlug,
    "short-qualifying-melbourne-just-in-case-2026-10-05-20-49-14",
  );
  assert.equal(summary.playerIndex, 21);
  assert.equal(summary.completeLapCount, 2);
  assert.deepEqual(
    summary.drivers.map((driver) => [driver.name, driver.best?.lapTime]),
    [
      ["OCON", fullLap.lapTimeMs + 500],
      ["RUSSELL", fullLap.lapTimeMs],
    ],
  );

  const manifest = await resolveLapRecordingRequest(
    `/lap-analyzer/api/v1/sessions/${summary.id}`,
    index,
  );
  assert.equal(
    (JSON.parse(manifest.body as string) as LapRecordingManifest).trackLengthM,
    TRACK_LENGTH,
  );

  const lap = await resolveLapRecordingRequest(
    `/lap-analyzer/api/v1/telemetry/${summary.id}/21/1`,
    index,
  );
  assert.equal(lap.contentType, "application/json");
  const trace = parseLapTrace(JSON.parse(lap.body));
  for (const [channel, values] of Object.entries(fullLap.channels)) {
    assert.deepEqual(
      [...trace[channel]!],
      [...Float32Array.from(values)],
      channel,
    );
  }

  for (const missing of [
    `/lap-analyzer/api/v1/telemetry/${summary.id}/21/9`,
    `/lap-analyzer/api/v1/telemetry/${summary.id}/21`,
    // Number() would read these as driver 21, lap 1.
    `/lap-analyzer/api/v1/telemetry/${summary.id}/0x15/1`,
    `/lap-analyzer/api/v1/telemetry/${summary.id}/21/1e0`,
    "/lap-analyzer/api/v1/sessions/..%2Fsecret",
    "/lap-analyzer/api/v1/sessions/no-such-recording",
  ]) {
    assert.equal(
      (await resolveLapRecordingRequest(missing, index)).status,
      404,
      missing,
    );
  }
});

test("judgeLapCoverage matches the shared completeness cases", async () => {
  const { readFile } = await import("node:fs/promises");
  const { cases } = JSON.parse(
    await readFile(
      new URL("./fixtures/lap-completeness-cases.json", import.meta.url),
      "utf8",
    ),
  );
  for (const c of cases) {
    const verdict = judgeLapCoverage(
      c.lapTimeMs,
      {
        sampleCount: 1,
        startDistanceM: c.start,
        endDistanceM: c.end,
        maxGapM: c.gap,
      },
      c.trackLengthM,
    );
    assert.equal(verdict.complete, c.complete, JSON.stringify(c));
    assert.equal(verdict.incompleteReason ?? null, c.reason, JSON.stringify(c));
  }
});
