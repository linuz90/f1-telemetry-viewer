import assert from "node:assert/strict";
import test from "node:test";
import {
  affords,
  LEVELS,
  pickLevel,
  slowdown,
} from "../src/components/lap-telemetry/cockpit/quality";

const top = LEVELS.length - 1;
const at60 = 1000 / 60;
const at120 = 1000 / 120;
/** A machine whose frame takes these ms at each level. */
const machine = (interval: number, ...ms: number[]) => {
  const tried: number[] = [];
  const fits = (level: number) => {
    tried.push(level);
    return affords(interval, () => ms[level]);
  };
  return { tried, fits };
};

test("a slow machine stays on the first level after one try above it", () => {
  const slow = machine(at60, 9, 14, 20, 30);
  assert.equal(pickLevel(0, top, slow.fits), 0);
  assert.deepEqual(slow.tried, [1]);
});

test("a fast machine climbs, but not past what its screen allows", () => {
  const ms = [3, 4, 6, 8];
  assert.equal(pickLevel(0, top, machine(at60, ...ms).fits), 3);
  assert.equal(pickLevel(0, top, machine(at120, ...ms).fits), 1);
});

test("a bigger window brings a settled level back down", () => {
  assert.equal(pickLevel(3, top, machine(at60, 5, 8, 13, 18).fits), 1);
  assert.equal(pickLevel(3, top, machine(at60, 20, 30, 40, 50).fits), 0);
  // Never above the level that already proved too much.
  assert.equal(pickLevel(3, 1, machine(at60, 1, 1, 1, 1).fits), 1);
});

test("levels that look alike on a small screen are not tried", () => {
  const small = machine(at60, 1, 1, 1, 1);
  assert.equal(
    pickLevel(0, top, small.fits, (l) => l > 1),
    1,
  );
  assert.deepEqual(small.tried, [1]);
});

test("a graphics card gets time to wake up, unless it is far too slow", () => {
  const frames = (...ms: number[]) => {
    let i = 0;
    const time = () => ms[Math.min(i++, ms.length - 1)];
    return { time, drawn: () => i };
  };
  assert.equal(affords(at60, frames(60, 14, 13, 11, 8, 8).time), true);
  // One lucky frame is not enough.
  assert.equal(affords(at60, frames(60, 14, 8, 14).time), false);
  const hopeless = frames(200, 90);
  assert.equal(affords(at60, hopeless.time), false);
  assert.equal(hopeless.drawn(), 2);
});

test("only a lasting slowdown while playing steps the picture down", () => {
  const run = (gap: number, frames: number, playing = true) => {
    const slowed = slowdown();
    let now = 0,
      hits = 0;
    for (let i = 0; i < frames; i++) if (slowed((now += gap), playing)) hits++;
    return hits;
  };
  assert.equal(run(at60, 600), 0);
  assert.equal(run(30, 60), 0);
  assert.ok(run(30, 200) >= 1);
  assert.equal(run(30, 200, false), 0);
  // A hidden tab gets a frame a second, which says nothing about speed.
  assert.equal(run(1000, 200), 0);
});
