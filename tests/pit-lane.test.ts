import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import * as T from "three";
import { roadSection } from "../src/analysis/lapCoach";
import type { Circuit } from "../src/components/lap-telemetry/cockpit/circuit";
import {
  laneFloor,
  laneGround,
  type Place,
} from "../src/components/lap-telemetry/cockpit/pitLane";

const folder = new URL("../src/assets/cockpit/", import.meta.url);
const circuits = readdirSync(folder).map((file) => ({
  name: file.replace(".json", ""),
  detail: JSON.parse(readFileSync(new URL(file, folder), "utf8")) as Circuit,
}));

const placeOn =
  ({ edges }: Pick<Circuit, "edges">): Place =>
  (m, side, out, y = 0) => {
    const road = roadSection(edges, m);
    const across = (side === "L" ? 1 : -1) * (road.width / 2 + out);
    return new T.Vector3(
      road.x + road.nx * across,
      road.y + y,
      road.z + road.nz * across,
    );
  };

test("every circuit's pit lane can be driven", () => {
  for (const { name, detail } of circuits) {
    const lanes = detail.pitLanes ?? [];
    assert.ok(
      lanes.some((lane) => lane.boxes),
      `${name} has no garages`,
    );
    assert.ok(lanes[0].path[0][1] < 0, `${name}: entry off the track`);
    assert.ok(lanes.at(-1)!.path.at(-1)![1] < 0, `${name}: exit off the track`);
    for (const lane of lanes) {
      const metres = lane.path.map(([m]) => m);
      assert.deepEqual(
        metres,
        [...metres].sort((a, b) => a - b),
        `${name}: path runs backwards`,
      );
      if (lane.boxes) {
        const [from, to] = lane.boxes;
        assert.ok(from >= metres[0] && to <= metres.at(-1)!, `${name}: boxes`);
      }
      const points = laneGround(lane, detail.length, placeOn(detail));
      for (let i = 2; i < points.length; i++) {
        const [a, b, c] = [points[i - 2].p, points[i - 1].p, points[i].p];
        const at = `${name} at ${points[i].m.toFixed(0)} m`;
        // Interlagos drops the steepest, down the inside of the Senna S.
        assert.ok(Math.abs(c.y - b.y) < 0.3, `${at}: a step in the lane`);
        assert.ok(
          Math.abs(c.y - 2 * b.y + a.y) < 0.12,
          `${at}: a bump in the lane`,
        );
        const turn =
          Math.atan2(c.z - b.z, c.x - b.x) - Math.atan2(b.z - a.z, b.x - a.x);
        // Spa's hairpin exit is the tightest, with a radius of 4 m.
        assert.ok(
          Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) < 0.27,
          `${at}: a kink in the lane`,
        );
      }
    }
  }
});

test("no pit wall stands across its lane", () => {
  for (const { name, detail } of circuits)
    for (const lane of detail.pitLanes ?? []) {
      const half = (lane.width ?? 4) / 2;
      const wall = detail.walls[lane.side];
      for (const { m, out } of laneGround(
        lane,
        detail.length,
        placeOn(detail),
      )) {
        const at = ((m % detail.length) + detail.length) % detail.length;
        const i = wall.findIndex(([metre]) => metre > at);
        if (i < 1 || wall[i - 1][2] === "none") continue;
        const [a, u] = wall[i - 1],
          [b, v] = wall[i];
        const stands = u + ((v - u) * (at - a)) / (b - a);
        assert.ok(
          stands < out - half + 0.3 || stands > out + half - 0.3,
          `${name}: wall in the lane at ${m.toFixed(0)} m`,
        );
      }
    }
});

test("a car away from the track stands on the pit lane's own ground", () => {
  // A straight that climbs one in fifty, its lane 25 m out in the middle.
  const edges = Array.from({ length: 400 }, (_, m) => [
    6e3,
    m * 20,
    m * 1e3,
    -6e3,
    m * 20,
    m * 1e3,
  ]);
  const points = laneGround(
    {
      side: "L",
      path: [
        [20, -1.8],
        [120, 25],
        [260, 25],
        [360, -1.8],
      ],
    },
    400,
    placeOn({ edges }),
  );
  const floor = laneFloor([{ points, half: 2 }]);
  const middle = points.reduce((a, b) =>
    Math.abs(b.m - 190) < Math.abs(a.m - 190) ? b : a,
  );
  const under = floor(middle.p.x, middle.p.z)!;
  assert.ok(Math.abs(under.y - middle.p.y) < 0.02);
  assert.ok(Math.abs(under.grade - 0.02) < 0.003);
  // On the verge beside the track, and on the track, the road decides.
  assert.equal(floor(points[4].p.x, points[4].p.z), undefined);
  assert.equal(floor(0, 190), undefined);
});
