/**
 * How much the picture spends. The first level is for every machine; each one
 * after it is tried only where the last left room to spare.
 */
export interface Quality {
  /** Pixels drawn at most, however large the screen. */
  pixels: number;
  /** Shade where things meet, thicker grass that reaches further, and finer
   * shadows near the camera, softer the further they fall. */
  rich: boolean;
}

export const LEVELS: Quality[] = [
  { pixels: 3_000_000, rich: false },
  { pixels: 3_000_000, rich: true },
  { pixels: 5_000_000, rich: true },
  { pixels: 8_300_000, rich: true },
];

/** The share of the time between two frames a frame may take. The rest goes to
 * the page, busier corners and a warm laptop. */
const SHARE = 0.7;
/** A 120 Hz screen, in ms: the one to expect when it can't be measured. */
const FAST_MS = 1000 / 120;

/** How long this screen shows each frame, in ms. */
export function screenInterval() {
  return new Promise<number>((resolve) => {
    // A hidden tab draws nothing, so it never gets to measure.
    const giveUp = setTimeout(() => resolve(FAST_MS), 1500);
    const times: number[] = [];
    const next = (now: number) => {
      if (times.push(now) < 13) return void requestAnimationFrame(next);
      clearTimeout(giveUp);
      const gaps = times.slice(1).map((t, i) => t - times[i]);
      // The shorter ones are true: the page is busy loading in the others.
      const gap = gaps.sort((a, b) => a - b)[3];
      resolve(Math.min(1000 / 60, Math.max(4, gap)));
    };
    requestAnimationFrame(next);
  });
}

/** Playing slower than this for a while means a level is too much. */
const SLOW_MS = 1000 / 50;
const WATCH_FRAMES = 90;
/** Longer than this between frames is a pause or a hidden tab. */
const STALL_MS = 250;

/**
 * Whether a machine can afford a level. Browsers don't say how fast a graphics
 * card is, so `time` draws a real frame and says how many ms it took. A card
 * that was resting needs several frames to get up to speed.
 */
export function affords(interval: number, time: () => number) {
  const budget = interval * SHARE;
  // The first frame at a level also sets it up.
  time();
  for (let tries = 0, held = 0; tries < 10; tries++) {
    const ms = time();
    if (ms <= budget && ++held === 2) return true;
    if (ms > budget * 3) return false;
  }
  return false;
}

/**
 * The best level `fits` says yes to, starting from the one in use: down until
 * one does, or up while the next still does. The first always fits. `same`
 * skips a level that would look like the one below it.
 */
export function pickLevel(
  from: number,
  ceiling: number,
  fits: (level: number) => boolean,
  same: (level: number) => boolean = () => false,
) {
  let level = Math.min(from, ceiling);
  if (level > 0 && !fits(level)) {
    while (--level > 0 && !fits(level));
    return level;
  }
  for (let next = level + 1; next <= ceiling; next++) {
    if (same(next)) continue;
    if (!fits(next)) break;
    level = next;
  }
  return level;
}

/** Watches the lap play: call it every frame, and it says when to step down. */
export function slowdown() {
  let last = 0,
    total = 0,
    frames = 0;
  const reset = () => {
    total = frames = 0;
  };
  return (now: number, playing: boolean) => {
    const took = now - last;
    last = now;
    if (!playing || took > STALL_MS) {
      reset();
      return false;
    }
    total += took;
    if (++frames < WATCH_FRAMES) return false;
    const slow = total / frames > SLOW_MS;
    reset();
    return slow;
  };
}
