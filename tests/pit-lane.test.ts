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
import { pitStopLaps, type PitDrive } from "../src/analysis/pitStops";
import type { Circuit } from "../src/components/lap-telemetry/cockpit/circuit";
import { fitPitLane } from "../src/components/lap-telemetry/cockpit/pitFit";
import {
  garages,
  laneFloor,
  laneGround,
  lanePath,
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

const canBeDriven = (circuits: { name: string; detail: Circuit }[]) => {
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
};
test("every circuit's pit lane can be driven", () => canBeDriven(circuits));

const wallsKeepOff = (circuits: { name: string; detail: Circuit }[]) => {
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
};
test("no pit wall stands across its lane", () => wallsKeepOff(circuits));

/** How far something beside the road reaches into the pit lane, metres. */
const overLane = (
  { pitLanes, length }: Circuit,
  thing: readonly [number, "L" | "R", number, number, number, ...unknown[]],
) => {
  const [m, side, near, long, depth] = thing;
  let most = -Infinity;
  for (const lane of pitLanes!) {
    if (lane.side !== side) continue;
    const half = (lane.width ?? 4) / 2;
    for (const { m: at, out } of lanePath(lane)) {
      const past = (((at - m) % length) + 1.5 * length) % length;
      if (Math.abs(past - length / 2) > long / 2 || out < half) continue;
      most = Math.max(
        most,
        Math.min(out + half - near, near + depth - out + half),
      );
    }
  }
  return most;
};

/** The legs of each gantry as `circuit.ts` puts them: middle of the road to
 * the middle of the leg, 0.95 m wide, or 4 m under a bridge. */
const legs = ({ gantries, edges }: Circuit) =>
  gantries.map(([m, span, , , kind, pier]) => {
    if (kind === "wing" || kind === "arch" || kind === "bow") return [];
    const { width } = roadSection(edges, m);
    const arm = kind === "arm" ? 1 : kind === "rightArm" ? -1 : 0;
    const own = typeof pier === "number" ? pier : arm < 0 ? 1.36 : undefined;
    const wide = kind === "bridge" ? 4 : 0.95;
    const reach =
      kind === "bridge"
        ? span / 2 + 1.6
        : arm && own !== undefined
          ? width / 2 + own
          : span / 2 - 0.24;
    const sides = arm ? [arm] : kind === "lights" ? [1] : [1, -1];
    return sides.map((side) => {
      const x = side * reach;
      const out = Math.abs(x) - width / 2 - wide / 2;
      return [m, x > 0 ? "L" : "R", out, 2, wide] as const;
    });
  });

/** Where the game might really have a lane: off the drawn one by up to so
 * much, to either side in turn. */
const elsewhere = (detail: Circuit, byM: number): Circuit => ({
  ...detail,
  pitLanes: detail.pitLanes!.map((lane) => ({
    ...lane,
    path: lane.path.map(([m, out]) => [
      m,
      // Never onto the track, nor off a joint with another piece.
      out < 3.5
        ? out
        : Math.max(
            3.5,
            out + byM * Math.sin(m / 70) * Math.min(1, (out - 3.5) / 2),
          ),
    ]),
  })),
});

/** A car down that lane, with a stop at a box so far out. */
const driveThrough = (detail: Circuit, boxM: number, boxOut: number) => {
  const place = placeOn(detail);
  const rows: [number, number, number, number][] = [];
  let t = 0;
  for (const lane of detail.pitLanes!) {
    const points = laneGround(lane, detail.length, place);
    const away = ({ m }: { m: number }) => Math.abs(m - boxM);
    const box = points.reduce((a, b) => (away(b) < away(a) ? b : a));
    for (const { m, p, out } of points) {
      const near = lane.boxes ? Math.max(0, 1 - Math.abs(m - boxM) / 25) : 0;
      const aside = near * near * (3 - 2 * near) * (boxOut - out);
      const road = roadSection(detail.edges, m);
      const way = lane.side === "L" ? 1 : -1;
      const x = p.x + way * road.nx * aside,
        z = p.z + way * road.nz * aside;
      const lap = 7 * detail.length + m;
      rows.push([lap, x, z, (t += 0.045)]);
      if (near > 0.9 && m === box.m) rows.push([lap, x, z, (t += 2.4)]);
    }
  }
  const column = (k: number) => Float64Array.from(rows, (row) => row[k]);
  return {
    m: column(0),
    x: column(1),
    z: column(2),
    t: column(3),
  } satisfies PitDrive;
};

test("one recorded stop puts a lane drawn metres off where cars drove", () => {
  const fitted: typeof circuits = [];
  for (const { name, detail } of circuits)
    // Spa's trees stand far enough back to be in the way only of more.
    for (const byM of [2.5, name === "spa" ? -4 : -2.5]) {
      const lane = detail.pitLanes!.find((l) => l.boxes)!;
      const real = elsewhere(detail, byM);
      const bay = garages(lane)[3].middle + 1.5;
      const stop = (lane.stop ?? lane.boxes![2] - 3) + 1.2;
      const result = fitPitLane(detail, [driveThrough(real, bay, stop)]);
      const at = `${name} ${byM}`;
      fitted.push({ name: at, detail: result });
      const place = placeOn(detail);
      for (const [k, to] of result.pitLanes!.entries()) {
        const drawn = laneGround(to, detail.length, place);
        // Next to a tunnel the lane stays with its walls.
        const own = laneGround(real.pitLanes![k], detail.length, place).filter(
          ({ out }, i) =>
            i % 5 === 0 && out > 1.5 && !detail.pitLanes!.some((l) => l.tunnel),
        );
        for (const { m, p } of own) {
          const off = Math.min(
            ...drawn.map((q) => Math.hypot(q.p.x - p.x, q.p.z - p.z)),
          );
          // With this much its wheels are still on the lane.
          assert.ok(
            off < 1,
            `${at}: ${off.toFixed(1)} m off at ${m.toFixed(0)} m`,
          );
        }
      }
      const boxes = result.pitLanes!.find((l) => l.boxes)!;
      assert.ok(Math.abs(boxes.stop! - stop) < 0.3, `${at}: box to the side`);
      assert.ok(
        garages(boxes).some(({ middle }) => Math.abs(middle - bay) < 0.7),
        `${at}: no garage where it stopped`,
      );
    }
  canBeDriven(fitted);
  wallsKeepOff(fitted);
  for (const [i, { name, detail }] of fitted.entries())
    for (const kind of ["buildings", "stands", "screens"] as const)
      for (const [k, thing] of detail[kind].entries()) {
        const drawn = circuits[i >> 1].detail;
        assert.equal(detail[kind].length, drawn[kind].length);
        const before = overLane(drawn, drawn[kind][k]);
        // Some span the lane, high over it.
        if (before > 0.3) continue;
        assert.ok(
          overLane(detail, thing) < Math.max(0, before) + 0.1,
          `${name}: one of the ${kind} at ${thing[0]} m stands in the lane`,
        );
      }
  for (const [i, { name, detail }] of fitted.entries()) {
    const drawn = circuits[i >> 1].detail;
    const [now, old] = [detail, drawn].map((of) => [
      ...legs(of).flat(),
      ...[...(of.banks ?? []), ...of.forest].map(
        ([side, from, to, out]) =>
          [(from + to) / 2, side, out, to - from, 4] as const,
      ),
    ]);
    for (const [k, thing] of now.entries()) {
      const before = overLane(drawn, old[k]);
      if (before > 0.3) continue;
      assert.ok(
        overLane(detail, thing) < Math.max(0, before) + 0.1,
        `${name}: a leg, a bank or trees at ${thing[0]} m stand in the lane`,
      );
    }
  }
});

/** The same drive, with the car held for a while where it passes a metre. */
const heldAt = (
  drive: PitDrive,
  detail: Circuit,
  m: number,
  seconds: number,
) => {
  const k = drive.m.findIndex((at) => at > 7 * detail.length + m);
  const again = (values: Float64Array, later = 0) =>
    Float64Array.from([
      ...values.slice(0, k + 1),
      ...values.slice(k).map((v) => v + later),
    ]);
  return {
    m: again(drive.m),
    x: again(drive.x),
    z: again(drive.z),
    t: again(drive.t, seconds),
  };
};

test("a car held at the pit exit isn't at its box", () => {
  const { detail } = circuits.find(({ name }) => name === "suzuka")!;
  const real = elsewhere(detail, 2.5);
  const [{ bays, stop }] = detail.pitLanes!;
  const wait = (boxM: number) =>
    fitPitLane(detail, [
      heldAt(driveThrough(real, boxM, stop! + 2.5), detail, 380, 20),
    ]);
  const [lane] = wait(bays![3]).pitLanes!;
  assert.ok(Math.abs(lane.stop! - stop! - 2.5) < 0.3);
  assert.equal(lane.bays!.length, bays!.length);
  assert.equal(wait(9999), detail);
});

test("a car that spun off elsewhere isn't at its box either", () => {
  const { detail } = circuits.find(({ name }) => name === "spielberg")!;
  const { stop, bays, side } = detail.pitLanes![0];
  const { m, x, z, t } = driveThrough(detail, bays![3], stop!);
  // The lap goes on, and ends for a while in the gravel.
  const end = t[t.length - 1];
  const off = [1950, 2000, 2050, 2050, 2100, 2150].map((at, i) => {
    const p = placeOn(detail)(at, side, at === 2050 ? 9 : -4);
    return [7 * detail.length + at, p.x, p.z, end + 20 + i * 9];
  });
  const more = (values: Float64Array, k: number) =>
    Float64Array.from([...values, ...off.map((row) => row[k])]);
  const spun = { m: more(m, 0), x: more(x, 1), z: more(z, 2), t: more(t, 3) };
  const [lane] = fitPitLane(detail, [spun]).pitLanes!;
  assert.equal(lane.bays!.length, bays!.length);
  assert.ok(Math.abs(lane.stop! - stop!) < 0.3);
});

test("a box is found where the lane was drawn over it", () => {
  for (const [name, byM] of [
    ["monaco", 3.5],
    ["miami", -4],
  ] as const) {
    const { detail } = circuits.find((c) => c.name === name)!;
    const real = {
      ...detail,
      pitLanes: detail.pitLanes!.map((lane) => ({
        ...lane,
        path: lane.path.map(([m, out]): [number, number] => [
          m,
          out + byM * Math.min(1, Math.max(0, (out - 3) / 3)),
        ]),
      })),
    };
    const lane = detail.pitLanes!.find((l) => l.boxes)!;
    const drive = driveThrough(real, garages(lane)[3].middle, lane.stop! + byM);
    const boxes = fitPitLane(detail, [drive]).pitLanes!.find((l) => l.boxes)!;
    assert.ok(Math.abs(boxes.stop! - lane.stop! - byM) < 0.3, name);
  }
});

test("a twelfth team gets a garage of its own beside the other eleven", () => {
  const { detail } = circuits.find(({ name }) => name === "suzuka")!;
  const { stop, bays } = detail.pitLanes![0];
  // Where a player's own team stopped, a box before the first of the others.
  const own = driveThrough(detail, 52, stop! + 3);
  const { pitLanes, buildings } = fitPitLane(detail, [own]);
  const [lane] = pitLanes!;
  assert.equal(lane.bays!.length, bays!.length + 1);
  assert.ok(Math.abs(lane.bays![0] - 52) < 0.7);
  const [from, , front] = lane.boxes!;
  assert.ok(from < 45, "no ground in front of it");
  const hidden = buildings.filter(
    ([m, side, out]) =>
      side === "R" && Math.abs(m - 52) < 8 && out > lane.stop! && out < front,
  );
  assert.deepEqual(hidden, []);
});

test("a stop is found whichever lap is listed with the new tyres", () => {
  const race = (newFrom: number) => ({
    drivers: ["Ferrari", "Ferrari", "Alpine", "Haas"].map((team, index) => ({
      index,
      team,
      laps: [90, 91, 90, 112, 94, 90].map((seconds, i) => ({
        lapNumber: i + 1,
        lapTime: seconds * 1000,
        tyreCompound: i + 1 < newFrom ? "Medium" : "Hard",
      })),
    })),
  });
  // The stop is on lap 4, whose list changes there or a lap late.
  for (const newFrom of [4, 5])
    assert.deepEqual(pitStopLaps(race(newFrom) as never), [
      { driverIndex: 0, lapNumbers: [3, 4, 5] },
      { driverIndex: 2, lapNumbers: [3, 4, 5] },
      { driverIndex: 3, lapNumbers: [4] },
    ]);
  // Nobody stopped where a lap was saved without its tyres' age.
  const gappy = race(4);
  for (const { laps } of gappy.drivers) Object.assign(laps[0], { tyreLaps: 3 });
  assert.deepEqual(pitStopLaps(gappy as never)[0].lapNumbers, [3, 4, 5]);
});

test("a race without a recorded stop leaves the lane as drawn", () => {
  const { detail } = circuits.find(({ name }) => name === "suzuka")!;
  const past = driveThrough(detail, 9999, 0);
  assert.equal(fitPitLane(detail, []), detail);
  assert.equal(fitPitLane(detail, [past]), detail);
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
