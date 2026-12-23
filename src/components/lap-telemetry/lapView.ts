import { useSyncExternalStore } from "react";
import {
  LAP_MAP_LAYER_STORAGE_KEY,
  LAP_PANELS_STORAGE_KEY,
} from "../../constants/storage";
import { readStoredString, writeStoredString } from "../../utils/storage";
import { MAP_LAYERS, type MapLayer } from "./mapLayers";

/**
 * The map's colour layer and which side panels are open. Both are a driver's
 * habit rather than a property of the laps, so they outlive a lap selection.
 */
const storedLayer = readStoredString(LAP_MAP_LAYER_STORAGE_KEY);
// Time first: it draws the tips beside it as stretches on the road, under the
// same labels as the Tips panel.
let layer: MapLayer =
  MAP_LAYERS.find((entry) => entry.value === storedLayer)?.value ?? "time";

/**
 * The Tips and Track panels and the Onboard stage. Until toggled (`null`),
 * Track follows the window and Tips stays closed; `last` is the one opened most
 * recently, which stays when the window has room for only one beside the
 * traces. The stage opens wherever there is a cockpit until it is folded.
 */
export interface LapPanels {
  tips: boolean | null;
  track: boolean | null;
  last: "tips" | "track" | null;
  onboard: boolean | null;
  /** The cockpit's share of the middle column, 0 to 1; null for the default. */
  split: number | null;
}
let panels: LapPanels = readPanels();

function readPanels(): LapPanels {
  try {
    const stored = JSON.parse(readStoredString(LAP_PANELS_STORAGE_KEY) ?? "");
    const flag = (value: unknown) =>
      typeof value === "boolean" ? value : null;
    return {
      tips: flag(stored?.tips),
      track: flag(stored?.track),
      last:
        stored?.last === "tips" || stored?.last === "track"
          ? stored.last
          : null,
      onboard: flag(stored?.onboard),
      split: typeof stored?.split === "number" ? stored.split : null,
    };
  } catch {
    return { tips: null, track: null, last: null, onboard: null, split: null };
  }
}

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emit() {
  for (const listener of listeners) listener();
}

export function useMapLayer() {
  const current = useSyncExternalStore(
    subscribe,
    () => layer,
    () => layer,
  );
  const set = (next: MapLayer) => {
    layer = next;
    writeStoredString(LAP_MAP_LAYER_STORAGE_KEY, next);
    emit();
  };
  return [current, set] as const;
}

export function useLapPanels() {
  const current = useSyncExternalStore(
    subscribe,
    () => panels,
    () => panels,
  );
  const set = (next: LapPanels) => {
    panels = next;
    writeStoredString(LAP_PANELS_STORAGE_KEY, JSON.stringify(next));
    emit();
  };
  return [current, set] as const;
}
