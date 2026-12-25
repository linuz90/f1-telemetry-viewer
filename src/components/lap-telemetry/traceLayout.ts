import type { LapSpans } from "../../analysis/overtakeMode";
import type {
  LapLine,
  TrackMapGeometry,
  TrackMarkers,
} from "../../analysis/trackMap";

/** Shared geometry of the stacked trace panes: every pane plots between the same gutters. */
export const GUTTER_LEFT = 52;
export const GUTTER_RIGHT = 8;

export function plotWidthOf(width: number): number {
  return Math.max(1, width - GUTTER_LEFT - GUTTER_RIGHT);
}

/** Lap distance to x for a pane `width` wide showing `domain`. */
export function distanceScale(width: number, domain: [number, number]) {
  const plotWidth = plotWidthOf(width);
  return (d: number) =>
    GUTTER_LEFT + ((d - domain[0]) / (domain[1] - domain[0])) * plotWidth;
}

/** Inputs for the track, deploy and racing line panes. */
export interface TraceExtras {
  /** Corners, boards and zones, when the game data covers this layout. */
  markers?: TrackMarkers;
  geometry?: TrackMapGeometry;
  /** One per series lap, in the same order. */
  lines?: readonly LapLine[];
  /** 2026 cars call the manual deploy mode Boost. */
  is2026: boolean;
  /** Where on each series lap Overtake Mode was unlocked, in the same order. */
  overtake: readonly (LapSpans | undefined)[];
}

/** Brake boards cross every pane as hairlines once the view is this short. */
export const BOARD_HAIRLINE_SPAN_M = 1500;
