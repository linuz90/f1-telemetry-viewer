import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  blendReferenceLap,
  LAPS_PER_SECTION,
} from "../scripts/reference-lap-blend";
import { collectDonations } from "../scripts/reference-lap-donations";
import {
  prepareLap,
  type PreparedLap,
} from "../src/analysis/lapTelemetryAnalysis";
import {
  syntheticLap,
  type SyntheticChannels,
} from "../src/utils/lapRecording/syntheticLap";
import { buildPngt, type FixtureLap } from "./lapRecordingFixtures";

const TRACK_LENGTH = 3000;
/** Two corners with long straights between them. */
const APEXES = [800, 2200];
const BRAKE_FOR = 150;

interface Driver {
  /** Slowest speed in each corner; quicker through it is a quicker section. */
  minKmh?: [number, number];
  /** Metres each corner's braking and apex sit later than everyone's. */
  laterM?: number;
  /** Metres to the outside of the road's middle. */
  wideM?: number;
  /** How long the game says the lap is. */
  trackLengthM?: number;
  tweak?: (channels: SyntheticChannels) => void;
}

/** A lap of a circular road, so its line and its distance are known exactly. */
function drive({
  minKmh = [120, 120],
  laterM = 0,
  wideM = 0,
  trackLengthM = TRACK_LENGTH,
  tweak,
}: Driver = {}) {
  const { channels, lapTimeMs } = syntheticLap({
    trackLengthM,
    corners: APEXES.map((apex, i) => ({
      apex: apex + laterM,
      minKmh: minKmh[i],
      brakeFor: BRAKE_FOR,
    })),
  });
  const radius = TRACK_LENGTH / (2 * Math.PI) + wideM;
  const angle = (d: number) => (d / trackLengthM) * 2 * Math.PI;
  channels["motion.position.x"] = channels.lap_distance.map(
    (d) => radius * Math.cos(angle(d)),
  );
  channels["motion.position.z"] = channels.lap_distance.map(
    (d) => radius * Math.sin(angle(d)),
  );
  tweak?.(channels);
  return { channels, lapTimeMs };
}

function lap(driver: Driver = {}): PreparedLap {
  const { channels, lapTimeMs } = drive(driver);
  return prepareLap(
    Object.fromEntries(
      Object.entries(channels).map(([name, values]) => [
        name,
        Float32Array.from(values),
      ]),
    ),
    {
      key: "lap",
      driverName: "DRIVER",
      isPlayer: true,
      sessionType: "Short Qualifying",
      lapNumber: 1,
      lapTimeMs,
    },
    driver.trackLengthM ?? TRACK_LENGTH,
  );
}

/** How far the line moves from one row to the next, in metres. */
const stepsOf = ({ x, z }: { x: number[]; z: number[] }) =>
  x.map(
    (value, i) =>
      Math.hypot(x[(i + 1) % x.length] - value, z[(i + 1) % x.length] - z[i]) /
      100,
  );

/** Where the brake passes `level` going up, in metres. */
const brakesAt = ({ brake }: { brake: number[] }, level: number) =>
  brake.flatMap((value, i) =>
    value >= level && brake[i - 1] < level
      ? [(i * TRACK_LENGTH) / brake.length]
      : [],
  );

test("drivers who brake in different places give one sharp brake point between them", () => {
  const { data } = blendReferenceLap(
    [-20, 0, 20].map((laterM) => lap({ laterM })),
  );
  const starts = brakesAt(data, 20);
  const firm = brakesAt(data, 70);
  assert.equal(starts.length, 2);
  starts.forEach((at, i) => {
    assert.ok(Math.abs(at - (APEXES[i] - BRAKE_FOR)) <= 4, `brakes at ${at}`);
    assert.ok(firm[i] - at <= 6, `takes ${firm[i] - at} m to brake firmly`);
  });
});

test("hovering at half throttle before a corner does not drag its brake point", () => {
  // One driver sinks through half throttle well before braking, two only then.
  const hover = (dipM: number) => (channels: SyntheticChannels) => {
    channels.lap_distance.forEach((d, i) => {
      const before = APEXES[1] - BRAKE_FOR - d;
      if (before > 0 && before < 60)
        channels.throttle[i] = before < dipM ? 48 : 52;
    });
  };
  const { data } = blendReferenceLap(
    [40, 0, 0].map((dipM) => lap({ tweak: hover(dipM) })),
  );
  const at = brakesAt(data, 20)[1];
  assert.ok(Math.abs(at - (APEXES[1] - BRAKE_FOR)) <= 4, `brakes at ${at}`);
});

test("each corner comes from the laps quickest through it, not the quickest laps", () => {
  const early = Array.from({ length: LAPS_PER_SECTION }, () =>
    lap({ minKmh: [160, 90], wideM: 3 }),
  );
  const late = Array.from({ length: LAPS_PER_SECTION }, () =>
    lap({ minKmh: [90, 150], wideM: -3 }),
  );
  const laps = [...early, ...late];
  const { data, sections } = blendReferenceLap(laps);
  const slowest = (from: number, to: number) =>
    Math.min(
      ...data.speed.slice(
        Math.round((from / TRACK_LENGTH) * data.speed.length),
        Math.round((to / TRACK_LENGTH) * data.speed.length),
      ),
    ) / 10;
  assert.ok(Math.abs(slowest(700, 900) - 160) < 3);
  assert.ok(Math.abs(slowest(2100, 2300) - 150) < 3);
  assert.ok(
    data.lapTimeMs < Math.min(...laps.map((l) => l.context.lapTimeMs)) - 500,
  );
  assert.equal(sections.length, 2);

  // The line moves from one group's to the other's without a step.
  const radii = data.x.map((x, i) => Math.hypot(x, data.z[i]) / 100);
  const middle = TRACK_LENGTH / (2 * Math.PI);
  const at = (m: number) =>
    radii[Math.round((m / TRACK_LENGTH) * radii.length)] - middle;
  assert.ok(Math.abs(at(800) - 3) < 0.05 && Math.abs(at(2200) + 3) < 0.05);
  radii.forEach((radius, i) => {
    const step = Math.abs(radius - radii.at(i - 1)!);
    assert.ok(step < 0.2, `${step.toFixed(2)} m sideways at row ${i}`);
  });
});

test("the lap takes the time its laps took and closes on the line", () => {
  const laps = [0, 0, 0].map((_, i) =>
    lap({
      // Crosses the line 2 m wider than it started, as a real lap can.
      tweak: (channels) =>
        channels.lap_distance.forEach((d, k) => {
          const drift = 1 + (2 * Math.max(d, 0)) / TRACK_LENGTH / 477.5;
          channels["motion.position.x"][k] *= drift;
          channels["motion.position.z"][k] *= drift;
        }),
      laterM: i * 4,
    }),
  );
  const { data } = blendReferenceLap(laps);
  const average =
    laps.reduce((sum, l) => sum + l.context.lapTimeMs, 0) / laps.length;
  assert.ok(Math.abs(data.lapTimeMs - average) < 3);
  assert.ok(data.timeMs.every((t, i) => i === 0 || t > data.timeMs[i - 1]));
  const steps = stepsOf(data);
  assert.ok(Math.abs(steps.at(-1)! - steps.at(-2)!) < 0.1);
});

test("laps whose game measured the track a little differently still close", () => {
  const laps = [3000, 3004, 3000].map((trackLengthM) => lap({ trackLengthM }));
  const { data } = blendReferenceLap(laps);
  const steps = stepsOf(data);
  assert.ok(Math.max(...steps) - Math.min(...steps) < 0.1);
  const average =
    laps.reduce((sum, l) => sum + l.context.lapTimeMs, 0) / laps.length;
  assert.ok(Math.abs(data.lapTimeMs - average) < 3);
});

test("a driver who brakes early leaves no brake on the straight before", () => {
  // Quickest everywhere but through the second corner, where they brake early.
  const early = lap({
    minKmh: [140, 119],
    tweak: ({ lap_distance, brake, throttle }) =>
      lap_distance.forEach((d, i) => {
        const before = APEXES[1] - BRAKE_FOR - d;
        if (before < 0 || before > 30) return;
        brake[i] = 90;
        throttle[i] = 0;
      }),
  });
  const { data } = blendReferenceLap([
    early,
    ...Array.from({ length: 4 }, () => lap()),
  ]);
  const at = (m: number) => Math.round((m / TRACK_LENGTH) * data.brake.length);
  const straight = data.brake.slice(at(1300), at(APEXES[1] - BRAKE_FOR - 4));
  assert.equal(Math.max(...straight), 0);
});

/** One car's laps as a file holds them, numbered from 2: a race's first is special. */
const carWith = (index: number, name: string, drivers: Driver[]) => ({
  index,
  name,
  laps: drivers.map((driver, i): FixtureLap => {
    const { channels, lapTimeMs } = drive(driver);
    return { lapNumber: i + 2, lapTimeMs, channels };
  }),
});

test("donations take only the recorder's own quickest whole dry lap", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "reference-donations-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const own = { playerIndex: 3, trackLengthM: TRACK_LENGTH };
  const save = async (
    file: string,
    options: Partial<Parameters<typeof buildPngt>[0]>,
  ) => {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(
      path.join(root, file),
      await buildPngt({ recordedBy: own, drivers: [], ...options }),
    );
  };
  const steady = [carWith(3, "ANN", [{}])];
  const missing =
    (names: string[], from: number, to: number): Driver["tweak"] =>
    (channels) =>
      channels.lap_distance.forEach((d, i) => {
        if (d < from || d > to) return;
        for (const name of names) channels[name][i] = Number.NaN;
      });
  const position = ["motion.position.x", "motion.position.z"];

  // Someone else in Ann's session is quicker, and none of Ann's business.
  await save("ann/Short_Qualifying_Melbourne_2027_01_04_20_00_00.pngt", {
    sessionUid: "11",
    drivers: [
      carWith(1, "STRANGER", [{ minKmh: [180, 180] }]),
      carWith(3, "ANN", [{}, { minKmh: [130, 130] }, { minKmh: [125, 125] }]),
    ],
  });
  // Saved again later with a quicker lap, and passed on to Ben.
  await save("ann/Short_Qualifying_Melbourne_2027_01_04_20_20_00.pngt", {
    sessionUid: "11",
    drivers: [carWith(3, "ANN", [{ minKmh: [150, 150] }])],
  });
  await save("ben/from ann.pngt", { sessionUid: "11", drivers: steady });
  await save("race.pngt", {
    sessionUid: "12",
    sessionType: "Race",
    drivers: steady,
  });
  await save("old.pngt", {
    sessionUid: "13",
    recordedBy: undefined,
    drivers: steady,
  });
  await save("gap.pngt", {
    sessionUid: "14",
    drivers: [carWith(3, "CAT", [{ tweak: missing(position, 1000, 1120) }])],
  });
  await save("parked.pngt", {
    sessionUid: "15",
    drivers: [
      carWith(3, "DAN", [
        {
          tweak: (channels) =>
            position.forEach((name) => channels[name].fill(0)),
        },
      ]),
    ],
  });
  await save("stopped clock.pngt", {
    sessionUid: "16",
    drivers: [
      carWith(3, "EVE", [
        { tweak: (channels) => channels.lap_time_ms.fill(5000) },
      ]),
    ],
  });
  await save("rain.pngt", {
    sessionUid: "17",
    weather: { frame_id: [0], weather: [3] },
    drivers: [
      carWith(3, "FAY", [
        {
          tweak: (channels) => {
            channels.frame_id = channels.lap_distance.map((_, i) => i);
          },
        },
      ]),
    ],
  });
  await save("two cars.pngt", {
    sessionUid: "18",
    sessionData: {
      path: "session_data/two cars.json",
      text: JSON.stringify({
        "session-info": { "track-length": TRACK_LENGTH },
        "classification-data": [{ index: 5, "is-player": true }],
      }),
    },
    drivers: steady,
  });
  await writeFile(path.join(root, "broken.pngt"), "not a recording");

  const { laps, unused } = await collectDonations(root);
  const donated = [...laps.values()].flat();
  assert.deepEqual(
    donated.map(({ driver, lap: { context } }) => [driver, context.lapTimeMs]),
    [["ann", drive({ minKmh: [150, 150] }).lapTimeMs]],
  );
  const reasons = Object.fromEntries(
    unused.map(({ file, reason }) => [path.basename(file), reason]),
  );
  for (const [file, reason] of [
    ["from ann.pngt", /ann's session/],
    ["race.pngt", /Race/],
    ["old.pngt", /whose car/],
    ["gap.pngt", /gaps/],
    ["parked.pngt", /follow the track/],
    ["stopped clock.pngt", /clock/],
    ["rain.pngt", /dry/],
    ["two cars.pngt", /two different cars/],
    ["broken.pngt", /can't be read/],
  ] as const)
    assert.match(reasons[file] ?? "used", reason, file);
  assert.equal(unused.length, 9);
});
