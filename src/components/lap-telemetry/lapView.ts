import { useSyncExternalStore } from "react";
import {
  LAP_MAP_LAYER_STORAGE_KEY,
  LAP_VIEW_STORAGE_KEY,
} from "../../constants/storage";
import { readStoredString, writeStoredString } from "../../utils/storage";
import { MAP_LAYERS, type MapLayer } from "./mapLayers";

/** Traces lead with the tip list and stacked traces; Map makes the circuit the main surface. */
export type LapView = "traces" | "map";

/**
 * Which view Lap telemetry opens in, and the Map view's colour layer. Both
 * are a driver's habit rather than a property of the laps, so they outlive a
 * lap selection and are shared by the section header's switch and the view.
 */
let view: LapView =
  readStoredString(LAP_VIEW_STORAGE_KEY) === "map" ? "map" : "traces";
const storedLayer = readStoredString(LAP_MAP_LAYER_STORAGE_KEY);
// Deploy first: it answers "where does each driver use the battery" with
// laps that have no car position, which is every lap recorded so far.
let layer: MapLayer =
  MAP_LAYERS.find((entry) => entry.value === storedLayer)?.value ?? "deploy";
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emit() {
  for (const listener of listeners) listener();
}

export function useLapView() {
  const current = useSyncExternalStore(
    subscribe,
    () => view,
    () => view,
  );
  const set = (next: LapView) => {
    view = next;
    writeStoredString(LAP_VIEW_STORAGE_KEY, next);
    emit();
  };
  return [current, set] as const;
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
