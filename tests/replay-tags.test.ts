import assert from "node:assert/strict";
import test from "node:test";
import {
  tagLayout,
  type PlacedTag,
  type TagView,
} from "../src/components/session-replay/tagLayout";

const view: TagView = { width: 1200, height: 800, overhead: false, taken: [] };
const FRAME_MS = 1000 / 60;

/** Twelve cars off the line in two weaving files, seen from the car behind. */
const pack = (atS: number) =>
  Array.from({ length: 12 }, (_, index) => {
    const awayM = 9 + index * 8 + 3 * Math.sin(atS * 1.7 + index * 2.1);
    const side = (index % 2 ? 1 : -1) * 3 + 2.5 * Math.sin(atS * 1.3 + index);
    return {
      index,
      awayM,
      x: 0.5 + side / awayM,
      y: 0.42 + 0.9 / awayM + 0.002 * Math.sin(atS * 9 + index),
    };
  }).filter((car) => car.x >= 0 && car.x <= 1);

/** Plays the pack, and says when each tag came and went. */
function play(seconds: number, layout = tagLayout()) {
  const changes = new Map<number, number[]>();
  const overlaps: number[] = [];
  let up = new Set<number>();
  for (let ms = 0; ms < seconds * 1000; ms += FRAME_MS) {
    const placed = layout(pack(ms / 1000), view, ms, true);
    const now = new Set(placed.map((tag) => tag.index));
    for (let index = 0; index < 12; index++)
      if (now.has(index) !== up.has(index))
        changes.set(index, [...(changes.get(index) ?? []), ms]);
    up = now;
    overlaps.push(covered(placed.filter((tag) => tag.opacity > 0.5)));
  }
  return { changes, overlaps };
}

function covered(tags: PlacedTag[]) {
  const boxes = tags.map(({ x, y, full, scale }) => {
    const width = (full ? 148 : 116) * scale,
      height = (full ? 42 : 21) * scale;
    return { l: x - width / 2, r: x + width / 2, t: y - height, b: y };
  });
  return boxes.filter((a, i) =>
    boxes.some(
      (b, k) =>
        k < i &&
        a.l < b.r - 2 &&
        a.r > b.l + 2 &&
        a.t < b.b - 2 &&
        a.b > b.t + 2,
    ),
  ).length;
}

test("tags in a pack stay up, or away, long enough to be read", () => {
  const { changes, overlaps } = play(20);
  const brief = [...changes.values()].flatMap((at) =>
    at.slice(1).filter((ms, i) => ms - at[i] < 400),
  );
  assert.deepEqual(brief, []);
  const total = [...changes.values()].flat().length;
  assert.ok(total <= 40, `${total} changes in 20 s`);
  const lying = overlaps.filter(Boolean).length / overlaps.length;
  assert.ok(lying < 0.2, `tags over each other in ${lying} of the frames`);
});

test("a still picture shows all that fits at once, apart", () => {
  const apart = Array.from({ length: 6 }, (_, index) => ({
    index,
    awayM: 60 + index,
    x: 0.1 + index * 0.15,
    y: 0.5,
  }));
  assert.equal(tagLayout()(apart, view, 0, true).length, 0);
  const all = tagLayout()(apart, view, 0, false);
  assert.equal(all.length, 6);
  assert.ok(all.every((tag) => tag.opacity === 1));
  const layout = tagLayout();
  const placed = layout(pack(3), view, 0, false);
  assert.deepEqual(layout(pack(3), view, FRAME_MS, false), placed);
  assert.equal(covered(placed), 0);
  assert.ok(placed.some((tag) => tag.index === pack(3)[0].index));
});

test("pausing keeps the tags that were up", () => {
  const layout = tagLayout();
  play(5, layout);
  const playing = layout(pack(5), view, 5000, true);
  const steady = playing.filter((tag) => tag.opacity === 1);
  const still = layout(pack(5), view, 5000 + FRAME_MS, false);
  assert.ok(steady.length > 0);
  for (const { index } of steady)
    assert.ok(
      still.some((tag) => tag.index === index),
      `car ${index}`,
    );
});

test("pausing names a nearer car that had to wait", () => {
  const overhead = { ...view, overhead: true };
  const near = { index: 1, awayM: 8, x: 0.47, y: 0.245 };
  const far = { index: 2, awayM: 9, x: 0.54, y: 0.21625 };
  const layout = tagLayout();
  layout([far], overhead, 0, false);
  layout([near, far], overhead, FRAME_MS, true);
  const still = layout([near, far], overhead, 2 * FRAME_MS, false);
  assert.deepEqual(still.map((tag) => tag.index).sort(), [1, 2]);
});

test("time in a background tab doesn't count as time on screen", () => {
  const layout = tagLayout();
  const car = [{ index: 1, awayM: 60, x: 0.5, y: 0.5 }];
  layout(car, view, 0, true);
  assert.equal(layout(car, view, 30_000, true).length, 0);
  let ms = 30_000;
  while (ms < 30_400) layout(car, view, (ms += FRAME_MS), true);
  assert.equal(layout(car, view, ms + FRAME_MS, true).length, 1);
});

test("a car on its way out of the picture isn't named", () => {
  const across = (perS: number) => {
    const layout = tagLayout();
    let seen = false;
    for (let ms = 0; ms < 900; ms += FRAME_MS)
      seen ||= !!layout(
        [{ index: 1, awayM: 60, x: 0.3 + (perS * ms) / 1000, y: 0.5 }],
        view,
        ms,
        true,
      ).length;
    return seen;
  };
  assert.equal(across(0.1), true);
  assert.equal(across(0.7), false);
});

test("a tag follows its car exactly and glides only when its place changes", () => {
  const layout = tagLayout();
  const car = (x: number) => ({ index: 1, awayM: 60, x, y: 0.5 });
  layout([car(0.4)], view, 0, false);
  const [moved] = layout([car(0.45)], view, FRAME_MS, true);
  assert.equal(moved.x, 0.45 * view.width);
  // Something nearer takes its place: it climbs, but not in a single frame.
  const nearer = { index: 2, awayM: 20, x: 0.45, y: 0.5 };
  layout([car(0.45), nearer], view, 2 * FRAME_MS, false);
  const settled = layout([car(0.45), nearer], view, 3 * FRAME_MS, true);
  const up = settled.find((tag) => tag.index === 1)!;
  assert.ok(up.stem > 40);
  const [first] = layout([car(0.45)], view, 4 * FRAME_MS, true);
  assert.ok(first.stem < up.stem && first.stem > up.stem / 2);
});
