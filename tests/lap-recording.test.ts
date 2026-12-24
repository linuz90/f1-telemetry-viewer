import assert from "node:assert/strict";
import JSZip from "jszip";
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
  isAllInOneSave,
  isEligibleBestLap,
  judgeLapCoverage,
  openLapRecording,
  parseLapTrace,
  readEmbeddedSession,
  recordingPairKey,
  resolvePairKey,
  stringifyLapTrace,
  summarizeLapRecording,
  withRecordingConditions,
} from "../src/utils/lapRecording/reader";
import type {
  LapRecordingManifest,
  LapRecordingSummary,
} from "../src/utils/lapRecording/types";
import { range, syntheticLap } from "../src/utils/lapRecording/syntheticLap";
import {
  lapRefKey,
  manifestCandidates,
  parseLapRefs,
} from "../src/analysis/lapTelemetrySelection";
import { lapConditions } from "../src/analysis/lapConditions";
import { fetchApiConditions } from "../src/queries/apiConditions";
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

test("laps.json standing_start marks restarts, and a race's lap 1 stands whatever it says", async () => {
  const lap = (
    lapNumber: number,
    startM: number,
    standingStart?: boolean | null,
  ) => ({
    lapNumber,
    lapTimeMs: fullLap.lapTimeMs,
    channels: fullLap.channels,
    stored: { startM, endM: TRACK_LENGTH - 2, maxGapM: 2 },
    standingStart,
  });
  const bytes = await buildPngt({
    sessionType: "Race",
    drivers: [
      {
        index: 0,
        name: "OCON",
        laps: [
          lap(1, 10, false), // grid 10 m past the line, the start lights missed
          lap(2, 1, false),
          lap(3, 160, true), // a red-flag restart
          lap(4, 3000, true), // flagged, but recorded only from 3 km in
        ],
      },
      // A file written before the flag existed: its grid sits 160 m past the line
      { index: 1, name: "GASLY", laps: [lap(1, 160)] },
    ],
  });
  const { manifest } = await openLapRecording(bytes, {
    fileName: "Race_Melbourne_2026_11_15_10_52_44.pngt",
    pairing: { sessionSlug: "x", trackLengthM: TRACK_LENGTH },
  });
  assert.deepEqual(
    manifest.drivers.map((driver) =>
      driver.laps.map((l) => [l.lapNumber, l.standingStart, l.complete]),
    ),
    [
      [
        [1, false, true],
        [2, false, true],
        [3, true, true],
        [4, true, false],
      ],
      [[1, null, true]],
    ],
  );
  assert.deepEqual(
    manifest.drivers.map((driver) =>
      driver.laps
        .filter((l) => isEligibleBestLap(l, manifest.type))
        .map((l) => l.lapNumber),
    ),
    [[2], []],
  );
  assert.deepEqual(
    manifestCandidates(manifest, summarizeLapRecording(manifest)).map((c) => [
      c.ref.driverIndex,
      c.ref.lapNumber,
      c.standingStart,
    ]),
    [
      [0, 1, true],
      [0, 2, false],
      [0, 3, true],
      [1, 1, true],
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

test("recordings keep the 64-bit session UID", async () => {
  const drivers = [{ index: 0, name: "OCON", laps: [] }];
  const { manifest } = await openLapRecording(
    await buildPngt({ sessionUid: "14519567076918017992", drivers }),
    { fileName: "Race_Melbourne_2026_10_05_17_00_04.pngt" },
  );
  assert.equal(manifest.sessionUid, "14519567076918017992");
  assert.equal(manifest.id, "race-melbourne-2026-10-05-17-00-04");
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
        "time-of-day": 977,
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
    timeOfDay: 977,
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

test("an all-in-one save whose laps the reader rejects still opens its session", async () => {
  const stem = "Short_Qualifying_Zandvoort_2026_02_07_11_33_48";
  const sessionText = await readFile(
    new URL(
      "./fixtures/session-index/short-qualifying-zandvoort-2026-02-07-11-33-48.json",
      import.meta.url,
    ),
    "utf8",
  );
  const zip = await JSZip.loadAsync(
    await buildPngt({
      sessionData: { path: `session_data/${stem}.json`, text: sessionText },
      drivers: [],
    }),
  );
  // A format version this reader doesn't know, as a newer Pits n' Giggles might write.
  const header = JSON.parse(await zip.file("header.json")!.async("text"));
  zip.file("header.json", JSON.stringify({ ...header, version: 99 }));
  const bytes = await zip.generateAsync({ type: "uint8array" });
  await assert.rejects(openLapRecording(bytes, { fileName: `${stem}.pngt` }));

  assert.equal(await isAllInOneSave(bytes), true);
  assert.equal(await readEmbeddedSession(bytes), sessionText);
  const dropped = await loadEmbeddedSessions(
    [{ fileName: `${stem}.pngt`, data: bytes }],
    new Set(),
  );
  assert.equal(dropped.sessions.length, 1);
});

test("the API lists, describes and serves recorded laps from a telemetry folder", async (t) => {
  // A sensor the viewer doesn't draw is still served, as Pits n' Giggles' API does.
  const channels: Record<string, number[]> = {
    ...fullLap.channels,
    "motion.position.x": fullLap.channels.lap_distance.map(
      (_, i) => -42 + i / 16,
    ),
    "motion.yaw": fullLap.channels.lap_distance.map((_, i) => Math.sin(i / 50)),
    fuel_in_tank: Array.from(fullLap.channels.lap_distance, (_, i) => i / 8),
  };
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
              channels,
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
              channels,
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
  const served = JSON.parse(lap.body) as Record<string, number[]>;
  assert.deepEqual(Object.keys(served).sort(), Object.keys(channels).sort());
  for (const [channel, values] of Object.entries(channels)) {
    assert.deepEqual(served[channel], [...Float32Array.from(values)], channel);
  }
  // The viewer keeps the channels it draws.
  const trace = parseLapTrace(served);
  assert.equal(trace.fuel_in_tank, undefined);
  for (const name of ["motion.position.x", "motion.yaw"] as const)
    assert.deepEqual(trace[name], Float32Array.from(channels[name]));
  assert.deepEqual([...trace.speed!], [...Float32Array.from(channels.speed)]);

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

test("each lap has the weather recorded while it was driven, and the clock when it began", async () => {
  const count = fullLap.channels.lap_distance.length;
  const lap = (lapNumber: number) => ({
    lapNumber,
    lapTimeMs: 90_000,
    channels: {
      ...fullLap.channels,
      // Laps back to back, a frame a sample.
      frame_id: Array.from(
        { length: count },
        (_, i) => 500 + (lapNumber - 1) * count + i,
      ),
    },
  });
  const recording = await openLapRecording(
    await buildPngt({
      sessionType: "Race",
      drivers: [{ index: 21, name: "ME", laps: [lap(1), lap(2), lap(3)] }],
      weather: {
        // Rain starts early in lap 2, a storm long after the last lap.
        frame_id: [400, 500, 500 + count, 510 + count, 520 + count, 9e6],
        weather: [0, 0, 0, 3, 3, 6],
      },
    }),
    {
      fileName: "Race_Melbourne_2026_12_24_20_00_00.pngt",
      pairing: { sessionSlug: "race", weather: "Clear", timeOfDay: 902 },
    },
  );
  const at = async (lapNumber: number) => {
    const ref = { driverIndex: 21, lapNumber };
    const trace = await recording.readLap(21, lapNumber);
    return lapConditions(recording.manifest, ref, trace?.frame_id);
  };
  assert.deepEqual(await at(1), { timeOfDay: 897.5, weather: "Clear" });
  assert.deepEqual(await at(2), { timeOfDay: 899, weather: "Light Rain" });
  assert.deepEqual(await at(3), { timeOfDay: 900.5, weather: "Light Rain" });
});

test("a recorded clock times each lap, unless the event never set it", async () => {
  const count = fullLap.channels.lap_distance.length;
  const open_ = async (time_of_day: number[]) => {
    const recording = await openLapRecording(
      await buildPngt({
        drivers: [
          {
            index: 21,
            name: "ME",
            laps: [
              {
                lapNumber: 1,
                lapTimeMs: 90_000,
                channels: {
                  ...fullLap.channels,
                  frame_id: Array.from({ length: count }, (_, i) => 500 + i),
                },
              },
            ],
          },
        ],
        weather: { frame_id: [400, 500, 501], weather: [0, 0, 0], time_of_day },
      }),
      {
        fileName: "Race_Melbourne_2026_12_24_20_00_00.pngt",
        pairing: { sessionSlug: "race", timeOfDay: 902 },
      },
    );
    const trace = await recording.readLap(21, 1);
    return lapConditions(
      recording.manifest,
      { driverIndex: 21, lapNumber: 1 },
      trace?.frame_id,
      trace?.lap_distance,
    );
  };
  // The sample in force at the lap's first frame.
  const recorded = await open_([720, 721, 722]);
  assert.equal(recorded.timeOfDay, 721);
  // The clock moves on where the next minute began.
  assert.deepEqual(
    recorded.clockMarks?.map((mark) => mark.timeOfDay),
    [720, 721, 722],
  );
  assert.ok(
    recorded.clockMarks![2].distance > recorded.clockMarks![1].distance,
  );
  // Zero until the game describes the session: the first real time instead.
  const early = await open_([0, 0, 722]);
  assert.equal(early.timeOfDay, 722);
  assert.deepEqual(
    early.clockMarks?.map((mark) => mark.timeOfDay),
    [722],
  );
  // All zero: worked back from the save instead.
  assert.equal((await open_([0, 0, 0])).timeOfDay, 900.5);
});

test("a retired car's laps are timed from the start it shared, not from the end of the race", () => {
  const driver = (index: number, count: number) => ({
    index,
    name: `D${index}`,
    laps: Array.from(
      { length: count },
      (_, i) =>
        ({
          lapNumber: i + 1,
          lapTime: 90_000,
        }) as LapRecordingManifest["drivers"][number]["laps"][number],
    ),
  });
  const at = (type: string, driverIndex: number, lapNumber: number) =>
    lapConditions(
      { type, timeOfDay: 960, drivers: [driver(0, 2), driver(1, 40)] },
      { driverIndex, lapNumber },
    ).timeOfDay;
  assert.equal(at("Race", 0, 1), 900);
  assert.equal(at("Race", 1, 1), 900);
  assert.equal(at("Race", 0, 2), 901.5);
  // A recording that missed a car's early laps doesn't mean it retired.
  const late = driver(2, 40);
  late.laps = late.laps.slice(20);
  assert.equal(
    lapConditions(
      { type: "Race", timeOfDay: 960, drivers: [driver(1, 40), late] },
      { driverIndex: 2, lapNumber: 40 },
    ).timeOfDay,
    958.5,
  );
  // In qualifying each car sets off on its own.
  assert.equal(at("Short Qualifying", 0, 1), 957);
});

test("tyres for the other kind of road leave a lap's weather unknown", () => {
  const conditions = (weather: string | undefined, tyreCompound: string) =>
    lapConditions(
      {
        type: "Race",
        weather,
        drivers: [
          {
            index: 0,
            name: "ME",
            laps: [
              {
                lapNumber: 1,
                lapTime: 90_000,
                tyreCompound,
              } as LapRecordingManifest["drivers"][number]["laps"][number],
            ],
          },
        ],
      },
      { driverIndex: 0, lapNumber: 1 },
    ).weather;
  // Shanghai, October 2026: six laps on Inters, saved once it had cleared.
  assert.equal(conditions("Clear", "Inters"), undefined);
  assert.equal(conditions("Light Rain", "Hard"), undefined);
  assert.equal(conditions("Overcast", "Hard"), "Overcast");
  assert.equal(conditions("Thunderstorm", "Wet"), "Thunderstorm");
  assert.equal(conditions("Clear", "Unknown"), "Clear");
  assert.equal(conditions(undefined, "Soft"), undefined);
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
      c.standingStart ?? null,
    );
    assert.equal(verdict.complete, c.complete, JSON.stringify(c));
    assert.equal(verdict.incompleteReason ?? null, c.reason, JSON.stringify(c));
  }
});

test("a lap API without conditions gets them from its samples and the paired session", () => {
  const session = {
    "session-info": { weather: "Light Rain", "time-of-day": 840 },
  };
  const filled = withRecordingConditions<
    Pick<
      LapRecordingManifest,
      "weather" | "timeOfDay" | "weatherLog" | "clockLog"
    >
  >(
    {},
    {
      frame_id: [10, 20, 30, 40],
      weather: [0, 0, null, 3],
      time_of_day: [838, 838, 839, null],
    },
    session,
  );
  assert.deepEqual(filled, {
    weather: "Light Rain",
    timeOfDay: 840,
    weatherLog: [
      { frame: 10, weather: "Clear" },
      { frame: 40, weather: "Light Rain" },
    ],
    clockLog: [
      { frame: 10, timeOfDay: 838 },
      { frame: 30, timeOfDay: 839 },
    ],
  });
  // A host without the route or without environment sensors leaves no log.
  assert.equal(withRecordingConditions(filled, {}).weatherLog?.length, 2);
  assert.equal(
    withRecordingConditions<typeof sent | Record<string, never>>({}, {})
      .weatherLog,
    undefined,
  );
  // What the server sent is kept.
  const sent = {
    weather: "Storm",
    timeOfDay: 60,
    weatherLog: [],
    clockLog: [],
  };
  assert.deepEqual(
    withRecordingConditions(sent, { frame_id: [10], weather: [0] }, session),
    sent,
  );
});

test("the lap API's conditions are requested only where the session lacks them", async (t) => {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  let routes: Record<string, () => Response> = {};
  const requested: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    requested.push(url);
    return routes[url]();
  });
  const get = async (session: Partial<LapRecordingManifest>) => {
    requested.length = 0;
    const filled = await fetchApiConditions(
      { sessionSlug: "race", ...session } as LapRecordingManifest,
      "/environment",
      async (slug) => (await fetch(`/sessions/${slug}`)).json(),
    );
    return [filled.weather, filled.weatherLog?.length, requested] as const;
  };
  const saved = () =>
    json({ "session-info": { weather: "Overcast", "time-of-day": 840 } });
  const samples = () => json({ frame_id: [10], weather: [0] });
  const both = ["/environment", "/sessions/race"];

  routes = { "/environment": samples, "/sessions/race": saved };
  assert.deepEqual(await get({}), ["Overcast", 1, both]);
  // A server that sent everything is not asked again.
  assert.deepEqual(
    await get({ weather: "Storm", timeOfDay: 60, weatherLog: [] }),
    ["Storm", 0, []],
  );
  // The viewer's own server, for a recording from before environment sensors.
  assert.deepEqual(await get({ weather: "Storm" }), ["Storm", undefined, []]);
  // No paired session to ask for.
  assert.deepEqual(await get({ sessionSlug: undefined }), [
    undefined,
    1,
    ["/environment"],
  ]);
  // A host without the route answers 404 or its SPA page, or the request fails.
  for (const missing of [
    () => json({ error: "no" }, 404),
    () => new Response("<html>", { headers: { "content-type": "text/html" } }),
    () => {
      throw new TypeError("offline");
    },
  ]) {
    routes = { "/environment": missing, "/sessions/race": saved };
    assert.deepEqual(await get({}), ["Overcast", undefined, both]);
    routes = { "/environment": samples, "/sessions/race": missing };
    assert.deepEqual(await get({}), [undefined, 1, both]);
  }
});
