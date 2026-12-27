import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import * as T from "three";
import {
  carOnRoad,
  roadSection,
  SHOULDER_M,
  slopeOn,
} from "../src/analysis/lapCoach";
import { LAP_START_M, startsInPits } from "../src/analysis/pitExit";
import type { Circuit } from "../src/components/lap-telemetry/cockpit/circuit";
import {
  laneFloor,
  laneGround,
  laneRuns,
  type Place,
} from "../src/components/lap-telemetry/cockpit/pitLane";
import { cutRamps } from "../src/components/lap-telemetry/cockpit/pitTunnel";

const folder = new URL("../src/assets/cockpit/", import.meta.url);
const circuits = readdirSync(folder).map((file) => ({
  name: file.replace(".json", ""),
  detail: JSON.parse(readFileSync(new URL(file, folder), "utf8")) as Circuit,
}));

/** The ground as `buildCircuit` draws it. */
const placeOn =
  ({ edges, bankedRunoff }: Pick<Circuit, "edges" | "bankedRunoff">): Place =>
  (m, side, out, y = 0) => {
    const road = roadSection(edges, m);
    const way = side === "L" ? 1 : -1;
    const across = way * (road.width / 2 + out);
    const over = Math.max(0, out - SHOULDER_M);
    const sloped = out - over + over * slopeOn(bankedRunoff, side, m);
    return new T.Vector3(
      road.x + road.nx * across,
      road.y + y + way * (road.width / 2 + sloped) * road.bank,
      road.z + road.nz * across,
    );
  };

const settleOn = (detail: Circuit) => {
  const place = placeOn(detail);
  const lanes = laneRuns(detail.pitLanes ?? [], detail.length, place);
  const settle = laneFloor(lanes, detail.length, place);
  const car = (d: number, x: number, z: number, heading: number) =>
    carOnRoad(
      detail.edges,
      detail.length,
      { d, x, z, heading, steer: 0, speed: 80 },
      detail.bankedRunoff,
    );
  return { lanes, settle, car };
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

test("a lap that leaves through a tunnel shows it by its first metres", () => {
  const tunnels = circuits.filter(({ detail }) =>
    detail.pitLanes?.some((lane) => lane.tunnel),
  );
  assert.ok(tunnels.length);
  for (const { name, detail } of tunnels) {
    const start = settleOn(detail)
      .lanes.flatMap(({ points }) => points)
      .filter(({ m }) => m >= 0 && m < LAP_START_M);
    assert.ok(startsInPits(start.map(({ out }) => out)), name);
  }
});

test("a pit lane never moves a car that is on the track", () => {
  for (const { name, detail } of circuits) {
    const { settle, car } = settleOn(detail);
    for (let m = 0; m < detail.length; m += 5) {
      const road = roadSection(detail.edges, m);
      for (const across of [-1, -0.7, 0, 0.7, 1]) {
        const off = across * (road.width / 2);
        const on = car(
          m,
          road.x + road.nx * off,
          road.z + road.nz * off,
          Math.atan2(road.nx, -road.nz),
        );
        const { y, pitch, bank } = settle(on);
        const moved =
          Math.abs(y - on.y) +
          Math.abs(pitch - on.pitch) +
          Math.abs(bank - on.bank);
        assert.ok(moved < 0.005, `${name} at ${m} m, ${off.toFixed(1)} across`);
      }
    }
  }
});

test("a car drives through every pit lane without a jolt", () => {
  for (const { name, detail } of circuits) {
    const { lanes, settle, car } = settleOn(detail);
    for (const { points, half } of lanes)
      // Down the middle, and with its wheels on either edge.
      for (const aside of [0, 1 - half, half - 1]) {
        let last: ReturnType<typeof car> | undefined;
        for (let i = 0; i + 1 < points.length; i++)
          for (let k = 0; k < 2; k++) {
            const [a, b] = [points[i], points[i + 1]];
            const heading = Math.atan2(b.p.z - a.p.z, b.p.x - a.p.x);
            const p = a.p.clone().lerp(b.p, k / 2);
            const m = a.m + ((b.m - a.m) * k) / 2;
            const now = settle(
              car(
                m,
                p.x - aside * Math.sin(heading),
                p.z + aside * Math.cos(heading),
                heading,
              ),
              true,
            );
            const at = `${name} at ${m.toFixed(1)} m, ${aside.toFixed(1)} aside`;
            if (last) {
              const height = Math.abs(now.y - last.y),
                nose = Math.abs(now.pitch - last.pitch),
                roll = Math.abs(now.bank - last.bank);
              assert.ok(
                height < 0.18,
                `${at}: ${height.toFixed(2)} m up or down`,
              );
              assert.ok(nose < 0.07, `${at}: nose jumps ${nose.toFixed(2)}`);
              assert.ok(roll < 0.07, `${at}: rolls by ${roll.toFixed(2)}`);
            }
            if (a.out > half + 1.5 && !aside)
              assert.ok(Math.abs(now.y - p.y) < 0.03, `${at}: off the lane`);
            last = now;
          }
      }
  }
});

test("the pit exit runs under Turn 1, even when lap distance jumps", () => {
  const { detail } = circuits.find(({ name }) => name === "yas-marina")!;
  const { lanes, settle, car } = settleOn(detail);
  const points = lanes.flatMap((l) => l.points);
  const under = points.filter((p) => p.passage?.covered);
  const coveredM = under
    .slice(1)
    .reduce((sum, { p }, i) => sum + p.distanceTo(under[i].p), 0);
  assert.ok(Math.abs(coveredM - 57) < 3, "missing or truncated covered road");
  let crossings = 0;
  let previous: ReturnType<typeof car> | undefined;
  for (const [i, { m, p, passage }] of points.entries()) {
    if (!passage) continue;
    const next = points[i + 1].p;
    const heading = Math.atan2(next.z - p.z, next.x - p.x);
    const pit = settle(car(i % 2 ? m : m + 22, p.x, p.z, heading), true);
    assert.ok(Math.abs(pit.y - p.y) < 0.01, "pit car above the road");
    if (previous) {
      assert.ok(Math.hypot(pit.x - previous.x, pit.z - previous.z) < 1.1);
      assert.ok(Math.abs(pit.y - previous.y) < 0.1);
      assert.ok(Math.abs(pit.pitch - previous.pitch) < 0.03);
    }
    previous = pit;
    if (!passage.covered) continue;
    const road = roadSection(detail.edges, m);
    const offset = (p.x - road.x) * road.nx + (p.z - road.z) * road.nz;
    if (Math.abs(offset) > road.width / 2) continue;
    // At the same map point, even a spinning car facing down the tunnel
    // stays on the upper road unless this is a recorded exit.
    const above = car(m, p.x, p.z, heading);
    assert.deepEqual(settle(above), above);
    assert.ok(above.y - pit.y > 4);
    crossings++;
  }
  assert.ok(crossings > 10);
});

test("the ground opens over each ramp but still spans the covered road", () => {
  const { detail } = circuits.find(({ name }) => name === "yas-marina")!;
  const { lanes } = settleOn(detail);
  const patches: T.Triangle[] = [];
  const ground = cutRamps(lanes, (a, b, c, d) => {
    patches.push(new T.Triangle(a, b, c), new T.Triangle(a, c, d));
  });
  for (const lane of lanes) {
    const slope = lane.points.filter((p) => p.passage);
    const i = Math.floor(slope.length / 2);
    const p = slope[i].p.clone().setY(0);
    const direction = slope[i + 1].p.clone().setY(0).sub(p).normalize();
    const across = new T.Vector3(-direction.z, 0, direction.x);
    const at = (d: number, m: number) =>
      p.clone().addScaledVector(across, d).addScaledVector(direction, m);
    patches.length = 0;
    ground(at(-7, -3), at(7, -3), at(7, 3), at(-7, 3), "grass");
    for (const off of [-5, -2, 0, 2, 5]) {
      const covered = patches.some((t) => t.containsPoint(at(off, 0.25)));
      assert.equal(covered, !!lane.covered || Math.abs(off) > 4);
    }
  }
});

test("a car on banked run-off stands on its slope", () => {
  const { detail } = circuits.find(({ name }) => name === "zandvoort")!;
  const { car } = settleOn(detail);
  const [side, from, to] = detail.bankedRunoff![0];
  const m = (from + to) / 2;
  const road = roadSection(detail.edges, m);
  const p = placeOn(detail)(m, side, 10);
  const { y } = car(m, p.x, p.z, Math.atan2(road.nx, -road.nz));
  assert.ok(Math.abs(road.bank) > 0.05);
  assert.ok(Math.abs(y - p.y) < 0.02);
});
