import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  acrossRoad,
  bendAt,
  buildLapLine,
  buildTrackMapGeometry,
  buildTrackMarkers,
  headingBetween,
  rotatePoint,
  stretchBox,
  toMapFrame,
  type TrackMapData,
} from "../src/analysis/trackMap";

const WIDTH = 10;

/** A layout from a centre line: `at(s)` gives position and heading at distance `s`. */
function layout(
  lengthM: number,
  at: (s: number) => { x: number; y: number; heading: number },
  extra: Partial<TrackMapData> = {},
): TrackMapData {
  const gates = Math.round(lengthM / 10);
  const frac: number[] = [];
  const left: number[] = [];
  const right: number[] = [];
  for (let i = 0; i < gates; i += 1) {
    const s = (i / gates) * lengthM;
    const { x, y, heading } = at(s);
    // With y down, the driver's left is (sin, -cos) of the heading.
    const lx = Math.sin(heading);
    const ly = -Math.cos(heading);
    frac.push(i / gates);
    left.push(x + (lx * WIDTH) / 2, y + (ly * WIDTH) / 2);
    right.push(x - (lx * WIDTH) / 2, y - (ly * WIDTH) / 2);
  }
  return {
    circuit: 0,
    sourceYear: 25,
    trackLengthM: lengthM,
    rotation: 0,
    mirror: false,
    frac,
    left,
    right,
    corners: [],
    brakeBoards: [],
    aeroZones: [],
    drsZones: [],
    ...extra,
  };
}

const RADIUS = 200;
const CIRCLE_LENGTH = 2 * Math.PI * RADIUS;
/** A circle driven clockwise on screen: a constant right-hand bend. */
const circle = (extra: Partial<TrackMapData> = {}) =>
  layout(
    CIRCLE_LENGTH,
    (s) => {
      const angle = s / RADIUS;
      return {
        x: RADIUS * Math.cos(angle),
        y: RADIUS * Math.sin(angle),
        heading: angle + Math.PI / 2,
      };
    },
    extra,
  );

test("a point's place across the road is measured from the left line", () => {
  const geometry = buildTrackMapGeometry(circle());
  const fraction = 0.3;
  const angle = fraction * 2 * Math.PI;
  // Left is the outside of a right-hand bend.
  for (const [fromLeftM, expected] of [
    [0, 0],
    [2.5, 0.25],
    [5, 0.5],
    [10, 1],
    [12, 1.2],
    [-3, -0.3],
  ]) {
    const r = RADIUS + WIDTH / 2 - fromLeftM;
    const { across, widthM } = acrossRoad(
      geometry,
      r * Math.cos(angle),
      r * Math.sin(angle),
      fraction,
    );
    assert.ok(
      Math.abs(across - expected) < 0.02,
      `${fromLeftM} m from the left line read as ${across}`,
    );
    assert.ok(Math.abs(widthM - WIDTH) < 0.1);
  }
  assert.equal(bendAt(geometry, fraction), 1);
});

test("a car past the white line is not matched to the road running alongside", () => {
  // A paperclip: two straights 14 m apart joined by hairpins, so the far
  // straight's centre is nearer than this one's to a car 2 m off the road.
  const straight = 300;
  const turn = Math.PI * 7;
  const total = 2 * straight + 2 * turn;
  const data = layout(total, (s) => {
    if (s < straight) return { x: s, y: 0, heading: 0 };
    if (s < straight + turn) {
      const a = (s - straight) / 7;
      return {
        x: straight + 7 * Math.sin(a),
        y: 7 - 7 * Math.cos(a),
        heading: a,
      };
    }
    if (s < 2 * straight + turn) {
      return { x: straight - (s - straight - turn), y: 14, heading: Math.PI };
    }
    const a = (s - 2 * straight - turn) / 7;
    return {
      x: -7 * Math.sin(a),
      y: 7 + 7 * Math.cos(a),
      heading: Math.PI + a,
    };
  });
  const geometry = buildTrackMapGeometry(data);
  // 150 m down the first straight, 8 m to the right of its centre line.
  const { across } = acrossRoad(geometry, 150, 8, 150 / total);
  assert.ok(Math.abs(across - 1.3) < 0.03, `read as ${across}`);
});

test("a recorded lap is placed through the layout's turn into the map frame", () => {
  const rotation = 0.6;
  const geometry = buildTrackMapGeometry(circle({ rotation }));
  const grid = Float64Array.from({ length: 200 }, (_, i) => i * 6);
  // World positions that land 3 m from the left line once turned.
  const x = new Float32Array(grid.length);
  const z = new Float32Array(grid.length);
  grid.forEach((d, i) => {
    const angle = d / RADIUS;
    const r = RADIUS + WIDTH / 2 - 3;
    const mapX = r * Math.cos(angle);
    const mapY = r * Math.sin(angle);
    // Undo the turn `toMapFrame` applies.
    x[i] = mapX * Math.cos(rotation) + mapY * Math.sin(rotation);
    z[i] = -mapX * Math.sin(rotation) + mapY * Math.cos(rotation);
  });
  const [backX, backY] = toMapFrame({ rotation, mirror: false }, x[10], z[10]);
  assert.ok(Math.abs(Math.hypot(backX, backY) - (RADIUS + 2)) < 0.01);

  const line = buildLapLine(geometry, grid, CIRCLE_LENGTH, { x, z });
  assert.equal(line.recorded, true);
  for (const across of line.across) {
    assert.ok(Math.abs(across - 0.3) < 0.02, `read as ${across}`);
  }
  // Without a position the lap runs down the middle of the road.
  const lane = buildLapLine(geometry, grid, CIRCLE_LENGTH, undefined);
  assert.equal(lane.recorded, false);
  assert.ok(Math.abs(Math.hypot(lane.x[20], lane.y[20]) - RADIUS) < 0.1);
});

test("a stretch can be framed turned to the direction of travel", () => {
  const geometry = buildTrackMapGeometry(circle());
  const [from, to] = [0.2, 0.25];
  const heading = headingBetween(geometry, from, to);
  const upright = stretchBox(geometry, from, to, 0);
  const turned = stretchBox(geometry, from, to, 0, heading);
  // Turned, the stretch lies along x: wider and flatter than any other way up.
  assert.ok(turned[2] > upright[2]);
  assert.ok(turned[3] < upright[3]);
  const [x, y] = rotatePoint(...rotatePoint(12, -7, heading), -heading);
  assert.ok(Math.abs(x - 12) < 1e-9 && Math.abs(y + 7) < 1e-9);
});

test("markers follow the car: active aero and overtake in 2026, DRS before", () => {
  const data = circle({
    aeroZones: [
      { mode: "full", startM: 1100, endM: 200 },
      { mode: "partial", startM: 1150, endM: 200 },
    ],
    drsZones: [{ detectionM: 900, activation: [{ startM: 1000, endM: 150 }] }],
    overtake: { detectionM: 950, activationM: 1050 },
    speedTrapM: 100,
  });
  const next = buildTrackMarkers(data, true, data.trackLengthM);
  assert.equal(next.wingLabel, "Active aero");
  // A zone across the timing line becomes two plain stretches; partial zones stay out.
  assert.deepEqual(next.wingZones, [
    { startM: 1100, endM: data.trackLengthM },
    { startM: 0, endM: 200 },
  ]);
  assert.deepEqual(
    next.points.map((point) => point.kind),
    ["speed-trap", "detection", "activation"],
  );
  const before = buildTrackMarkers(data, false, data.trackLengthM);
  assert.equal(before.wingLabel, "DRS");
  assert.deepEqual(
    before.points.map((point) => point.label),
    ["Speed trap", "DRS detection"],
  );

  // A recording a little shorter than the data: marks keep their lap
  // fraction, and a zone still ends exactly on the recording's line.
  const shorter = data.trackLengthM - 6;
  const scaled = buildTrackMarkers(data, true, shorter);
  assert.equal(scaled.wingZones[0].endM, shorter);
  assert.ok(
    Math.abs(scaled.points[0].atM / shorter - 100 / data.trackLengthM) < 1e-9,
  );
});

test("every bundled layout is a closed road with its left line on the driver's left", () => {
  const dir = fileURLToPath(
    new URL("../src/assets/track-maps/", import.meta.url),
  );
  const files = readdirSync(dir).filter((file) => file.endsWith(".json"));
  assert.ok(files.length >= 28);
  for (const file of files) {
    const data = JSON.parse(readFileSync(dir + file, "utf8")) as TrackMapData;
    const gates = data.frac.length;
    assert.equal(data.left.length, gates * 2, file);
    assert.equal(data.right.length, gates * 2, file);
    assert.equal(data.frac[0], 0, file);
    for (let i = 1; i < gates; i += 1) {
      assert.ok(data.frac[i] > data.frac[i - 1] && data.frac[i] < 1, file);
    }
    const geometry = buildTrackMapGeometry(data);
    let onLeft = 0;
    for (let i = 0; i < geometry.count; i += 1) {
      const j = (i + 1) % geometry.count;
      const width = geometry.width[i];
      assert.ok(width > 4 && width < 45, `${file}: ${width.toFixed(1)} m wide`);
      const dx =
        (geometry.leftX[j] +
          geometry.rightX[j] -
          geometry.leftX[i] -
          geometry.rightX[i]) /
        2;
      const dy =
        (geometry.leftY[j] +
          geometry.rightY[j] -
          geometry.leftY[i] -
          geometry.rightY[i]) /
        2;
      const acrossX = geometry.leftX[i] - geometry.rightX[i];
      const acrossY = geometry.leftY[i] - geometry.rightY[i];
      if (acrossX * dy - acrossY * dx > 0) onLeft += 1;
    }
    assert.ok(
      onLeft > geometry.count * 0.97,
      `${file}: ${onLeft}/${geometry.count}`,
    );
    for (const corner of data.corners) {
      assert.ok(corner.startM >= 0 && corner.endM <= data.trackLengthM, file);
    }

    // Any point of the road reads as where it is, hairpins included, even
    // when the lap distance that came with it is 18 m out. (Past about 30 m
    // out, a handful of hairpin points match the other leg.)
    for (let i = 0; i < geometry.count; i += 2) {
      const at = (across: number): [number, number] => [
        geometry.leftX[i] + (geometry.rightX[i] - geometry.leftX[i]) * across,
        geometry.leftY[i] + (geometry.rightY[i] - geometry.leftY[i]) * across,
      ];
      for (const slipM of [0, 18, -18]) {
        for (const across of [0, 0.05, 0.5, 0.95, 1]) {
          const read = acrossRoad(
            geometry,
            ...at(across),
            geometry.frac[i] + slipM / data.trackLengthM,
          ).across;
          assert.ok(
            Math.abs(read - across) < 0.02,
            `${file} point ${i}, ${slipM} m out: ${across} across read ${read.toFixed(3)}`,
          );
        }
      }
      // A car 3 m wide of either line is measured from its own road, not
      // from a hairpin's other leg or a road running alongside.
      for (const across of [
        -3 / geometry.width[i],
        1 + 3 / geometry.width[i],
      ]) {
        const read = acrossRoad(
          geometry,
          ...at(across),
          geometry.frac[i],
        ).across;
        assert.ok(
          Math.abs(read - across) < 0.05,
          `${file} point ${i}: ${across.toFixed(2)} across read ${read.toFixed(2)}`,
        );
      }
    }
  }
});
