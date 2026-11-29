import { useSyncExternalStore } from "react";

/**
 * Cursor distance shared by the trace panes, the readout and the track map.
 * A tiny external store keeps pointer moves from re-rendering the
 * (expensive) static traces: only subscribers update.
 *
 * Three sources feed the cursor: the pointer hover, the playback head and a
 * resting point. While playing the head wins, so stray pointer moves cannot
 * fight the animation; while paused the pointer wins, then a parked head,
 * then the resting point: the tip in focus, so the readouts and the cars on
 * the map always show a moment that matters.
 */
export interface HoverStore {
  /** Cursor distance, or null when nothing is hovered, parked or resting. */
  get(): number | null;
  /** Pointer hover. */
  set(distance: number | null): void;
  getPlayhead(): number | null;
  /** Move the playback head without changing play state. */
  seek(distance: number | null): void;
  isPlaying(): boolean;
  setPlaying(playing: boolean): void;
  setRest(distance: number | null): void;
  /** True while the cursor shows the resting point. */
  isResting(): boolean;
  subscribe(listener: () => void): () => void;
}

export function createHoverStore(): HoverStore {
  let hover: number | null = null;
  let playhead: number | null = null;
  let rest: number | null = null;
  let playing = false;
  let cursor: number | null = null;
  let resting = false;
  const listeners = new Set<() => void>();
  const update = (force = false) => {
    const held = playing ? playhead : (hover ?? playhead);
    const next = held ?? rest;
    const nextResting = held === null && rest !== null;
    if (!force && next === cursor && nextResting === resting) return;
    cursor = next;
    resting = nextResting;
    for (const listener of listeners) listener();
  };
  return {
    get: () => cursor,
    set(distance) {
      if (distance === hover) return;
      hover = distance;
      update();
    },
    getPlayhead: () => playhead,
    seek(distance) {
      playhead = distance;
      update();
    },
    isPlaying: () => playing,
    setPlaying(next) {
      if (next === playing) return;
      playing = next;
      // Play state is read by the controls even when the cursor stays put.
      update(true);
    },
    setRest(distance) {
      rest = distance;
      update();
    },
    isResting: () => resting,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export function useHoverDistance(store: HoverStore): number | null {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

export function useIsResting(store: HoverStore): boolean {
  return useSyncExternalStore(
    store.subscribe,
    store.isResting,
    store.isResting,
  );
}
