import type { CarTag } from "../lap-telemetry/cockpit/replay";

export type Box = { left: number; right: number; top: number; bottom: number };

export interface TagView {
  width: number;
  height: number;
  overhead: boolean;
  /** What lies over the scene already: the camera buttons and the map. */
  taken: readonly Box[];
}

/** Where a tag goes this frame, in px from the view's top left. */
export interface PlacedTag {
  index: number;
  /** With its telemetry. */
  full: boolean;
  /** The middle of its foot. */
  x: number;
  y: number;
  scale: number;
  /** From its foot down to the car, and how far to the side that is. */
  stem: number;
  lean: number;
  opacity: number;
  awayM: number;
}

/** Close enough to read what the driver is doing, metres. A tag that shows it
 * keeps it a little longer, so it never flickers at the edge. */
const CLOSE_M = 45;
export const KEEP_M = 52;
/** Room between a tag and the car it names, px. */
const STEM = 10;
/** Views narrower than this have room for names alone, px. */
const ROOMY_PX = 600;

// In a pack every car crosses in front of others all the time, so tags chosen
// for each frame alone come and go several times a second. While the picture
// moves, one that is up has the advantage over one that isn't.

/** The most a tag climbs to clear another, px, and the room left between them:
 * for a new one, and for one that is up already or in a still picture. */
const CLIMB = 74;
const HOLD_CLIMB = 150;
const NEW_GAP = 10;
const HOLD_GAP = 4;
/** Cars without a tag choose as if they were this many times as far away. */
const NEWCOMER = 1.4;
/** A tag comes up once it has had room for this long, ms, and only for a car
 * that isn't about to cross the picture's edge. */
const APPEAR_MS = 300;
const LEAVING_MS = 1200;
/** One that runs out of room stays this long, in case it is only passing, but
 * dimmed, since it can lie over others. */
const GRACE_MS = 300;
const DIMMED = 0.35;
/** Its telemetry opens once there has been room for it this long, ms. */
const OPEN_MS = 600;
/** How long a tag takes to fade, and about how long to glide where its place
 * over the car jumps, ms. */
const FADE_MS = 140;
const GLIDE_MS = 70;

interface Held {
  on: boolean;
  full: boolean;
  opacity: number;
  /** Where it belongs over its car, and how far it is still drawn from there. */
  climb: number;
  lean: number;
  offClimb: number;
  offLean: number;
  /** Since when it has had room without being up, or none while it is, and how
   * far across the view it was then. */
  waiting?: { since: number; x: number };
  /** Since when its telemetry would have fitted. */
  roomy?: number;
}
const unseen = (): Held => ({
  on: false,
  full: false,
  opacity: 0,
  climb: 0,
  lean: 0,
  offClimb: 0,
  offLean: 0,
});

/** How long until something at `x`, 0 to 1 across the view, leaves it, ms. */
function leavesIn(
  x: number,
  { since, x: before }: { since: number; x: number },
  now: number,
) {
  const speed = (x - before) / (now - since);
  return speed ? ((speed > 0 ? 1 : 0) - x) / speed : Infinity;
}

/**
 * Names the cars in view. The nearest chooses first, the others climb clear of
 * it on their stems, then give up their telemetry, then go. It remembers what
 * it last showed, so while the picture moves a tag stays, or stays away, long
 * enough to be read. A still picture shows all that fits at once.
 */
export function tagLayout() {
  let held = new Map<number, Held>();
  let last = 0;
  // Its own clock, so that time in a background tab isn't time on screen.
  let clock = 0;
  return (
    points: readonly CarTag[],
    view: TagView,
    now: number,
    moving: boolean,
  ): PlacedTag[] => {
    const dt = Math.min(100, Math.max(0, now - last));
    last = now;
    clock += dt;
    const cars = points.map((point) => ({
      ...point,
      tag: held.get(point.index) ?? unseen(),
    }));
    held = new Map(cars.map(({ index, tag }) => [index, tag]));
    const turn = ({ awayM, tag }: (typeof cars)[number]) =>
      awayM * (tag.on || !moving ? 1 : NEWCOMER);
    cars.sort((a, b) => turn(a) - turn(b));
    const occupied: Box[] = [...view.taken];
    return cars.flatMap(({ index, x, y, awayM, tag }) => {
      const at = x * view.width;
      // From overhead the point is the driver's helmet: tags stand off the nose.
      const foot = y * view.height - (view.overhead ? view.height * 0.12 : 0);
      // Far cars are named smaller, like everything else about them.
      const scale = 1 - 0.22 * Math.min(1, Math.max(0, (awayM - 30) / 130));
      const base = foot - STEM * scale;
      const gap = tag.on || !moving ? HOLD_GAP : NEW_GAP;
      const fit = (full: boolean) => {
        const width = (full ? 148 : 116) * scale,
          height = (full ? 42 : 21) * scale;
        let bottom = base;
        // Beside the view's edge, its buttons or its map a tag leans off its
        // stem, while the stem still reaches it.
        let left = Math.min(
          Math.max(at - width / 2, 6),
          view.width - 6 - width,
        );
        for (const box of view.taken)
          if (
            left < box.right + 5 &&
            left + width > box.left - 5 &&
            bottom > box.top - 5 &&
            bottom - height < box.bottom + 5
          )
            left =
              at < (box.left + box.right) / 2
                ? box.left - 5 - width
                : box.right + 5;
        const lean = at - (left + width / 2);
        if (Math.abs(lean) > width * 0.44) return;
        for (let pass = 0; pass < occupied.length; pass++) {
          const hit = occupied.find(
            (box) =>
              left < box.right + gap &&
              left + width > box.left - gap &&
              bottom > box.top - gap &&
              bottom - height < box.bottom + gap,
          );
          if (!hit) break;
          bottom = hit.top - gap - 1;
        }
        const climb = base - bottom;
        if (
          climb > (tag.on || !moving ? HOLD_CLIMB : CLIMB) ||
          bottom - height < 6
        )
          return;
        const box = { left, right: left + width, top: bottom - height, bottom };
        return { full, climb, lean, box };
      };
      const close =
        view.width >= ROOMY_PX &&
        awayM < (tag.on && tag.full ? KEEP_M : CLOSE_M);
      const open = close ? fit(true) : undefined;
      tag.roomy = open && (tag.roomy ?? clock);
      const opens =
        !moving || !tag.on || tag.full || clock - tag.roomy! >= OPEN_MS;
      const place = open && opens ? open : fit(false);

      const fits = !!place;
      if (!moving) tag.on = fits;
      if (fits === tag.on) tag.waiting = undefined;
      else {
        tag.waiting ??= { since: clock, x };
        const waited = clock - tag.waiting.since;
        const turns = tag.on
          ? waited >= GRACE_MS
          : waited >= APPEAR_MS &&
            leavesIn(x, tag.waiting, clock) >= LEAVING_MS;
        if (turns) {
          tag.on = fits;
          tag.waiting = undefined;
        }
      }
      if (tag.on && place) {
        occupied.push(place.box);
        tag.full = place.full;
      }

      const gliding = moving && tag.opacity > 0;
      const visible = !tag.on ? 0 : place ? 1 : DIMMED;
      const step = moving ? dt / FADE_MS : 1;
      tag.opacity +=
        Math.sign(visible - tag.opacity) *
        Math.min(step, Math.abs(visible - tag.opacity));
      if (tag.opacity === 0) return [];
      const { climb, lean } = place ?? tag;
      const left = gliding ? Math.exp(-dt / GLIDE_MS) : 0;
      tag.offClimb = (tag.offClimb + tag.climb - climb) * left;
      tag.offLean = (tag.offLean + tag.lean - lean) * left;
      tag.climb = climb;
      tag.lean = lean;
      const up = climb + tag.offClimb,
        aside = lean + tag.offLean;
      return {
        index,
        full: tag.full,
        x: at - aside,
        y: base - up,
        scale,
        stem: STEM * scale + up,
        lean: aside,
        opacity: tag.opacity,
        awayM,
      };
    });
  };
}
