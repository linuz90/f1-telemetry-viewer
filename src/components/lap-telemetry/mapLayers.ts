import { shownErsMode } from "../../analysis/lapEnergy";
import type { LapSeries } from "../../analysis/lapTelemetryAnalysis";
import { inSpans, type LapSpans } from "../../analysis/overtakeMode";
import { CHART_THEME, ERS_MODE_COLORS } from "../../constants/colors";
import { deployModeLegend } from "./ers";

/**
 * What the map's lap lines are coloured by. "time" is the tips' own view:
 * the stretches where lap A lost or gained, with no lap lines.
 */
export type MapLayer = "time" | "laps" | "inputs" | "deploy" | "speed";

export const MAP_LAYERS: readonly { value: MapLayer; label: string }[] = [
  { value: "time", label: "Time" },
  { value: "laps", label: "Lines" },
  { value: "inputs", label: "Pedals" },
  { value: "deploy", label: "Deploy" },
  { value: "speed", label: "Speed" },
];

export interface LayerLegendEntry {
  label: string;
  color: string;
}

// --- Tuning ------------------------------------------------------------------
// Pedal thresholds match the analysis's reading of a trace: under 2% brake is
// sensor noise, 98% throttle is flat.
const BRAKING_PCT = 2;
const FLAT_PCT = 98;
/** Below this the driver is off the throttle: lifting or coasting. */
const COAST_PCT = 10;

const INPUT_COLORS = [
  "var(--color-tone-400)", // coasting
  CHART_THEME.behind, // braking
  "#86efac", // part throttle
  CHART_THEME.ahead, // flat
];
const INPUT_LABELS = ["Coasting", "Braking", "Part throttle", "Flat out"];

/** Slow to fast: a ramp that stays readable on the grey road in both themes. */
const SPEED_COLORS = [
  "#5b21b6",
  "#9333ea",
  "#db2777",
  "#f97316",
  "#facc15",
  "#fef08a",
];

const UNRECORDED_COLOR = "var(--color-tone-600)";

const DEPLOY_COLORS = [
  // None: Pits n' Giggles' own dark grey disappears into the road.
  "var(--color-tone-500)",
  ERS_MODE_COLORS[1],
  ERS_MODE_COLORS[2],
  ERS_MODE_COLORS[3],
  ERS_MODE_COLORS[4],
];

export interface LayerColoring {
  /** Palette index at each grid point. */
  keys: Uint8Array;
  palette: readonly string[];
}

/**
 * Colour one lap for a layer. `speedRange` is shared by the laps on the map,
 * so the same colour is the same speed on both.
 */
export function colorLap(
  layer: Exclude<MapLayer, "time">,
  lap: LapSeries,
  slotColor: string,
  speedRange: [number, number],
  grid: Float64Array,
  /** Where Overtake Mode was unlocked, which gives Boost its own colour. */
  overtake: LapSpans | undefined,
): LayerColoring {
  const n = lap.time.length;
  const keys = new Uint8Array(n);
  if (layer === "laps") return { keys, palette: [slotColor] };
  const { throttle, brake, speed, ersMode } = lap.channels;
  if (layer === "inputs") {
    for (let i = 0; i < n; i += 1) {
      keys[i] =
        brake[i] > BRAKING_PCT
          ? 1
          : throttle[i] >= FLAT_PCT
            ? 3
            : throttle[i] > COAST_PCT
              ? 2
              : 0;
    }
    return { keys, palette: INPUT_COLORS };
  }
  if (layer === "deploy") {
    // An unrecorded mode is drawn plain, never as None.
    if (!lap.ersRecorded.mode) return { keys, palette: [UNRECORDED_COLOR] };
    for (let i = 0; i < n; i += 1) {
      keys[i] = shownErsMode(
        Math.min(3, Math.max(0, ersMode[i])),
        inSpans(overtake, grid[i]),
      );
    }
    return { keys, palette: DEPLOY_COLORS };
  }
  const [lo, hi] = speedRange;
  const steps = SPEED_COLORS.length;
  for (let i = 0; i < n; i += 1) {
    keys[i] = Math.min(
      steps - 1,
      Math.max(0, Math.floor(((speed[i] - lo) / (hi - lo || 1)) * steps)),
    );
  }
  return { keys, palette: SPEED_COLORS };
}

/** Consecutive grid points that share a colour, as index ranges that overlap by one point. */
export function colorRuns(
  keys: Uint8Array,
): { key: number; from: number; to: number }[] {
  const runs: { key: number; from: number; to: number }[] = [];
  let start = 0;
  for (let i = 1; i <= keys.length; i += 1) {
    if (i === keys.length || keys[i] !== keys[start]) {
      // Run on to the next point so neighbouring runs meet without a gap.
      runs.push({
        key: keys[start],
        from: start,
        to: Math.min(i, keys.length - 1),
      });
      start = i;
    }
  }
  return runs;
}

export function layerLegend(
  layer: MapLayer,
  is2026: boolean,
  speedRange: [number, number],
  /** Modes either lap showed, so the legend lists no colour that is not on the map. */
  usedModes: ReadonlySet<number>,
): LayerLegendEntry[] {
  switch (layer) {
    case "time":
      return [
        { label: "A lost time", color: CHART_THEME.behind },
        { label: "A gained time", color: CHART_THEME.ahead },
      ];
    case "laps":
      return [];
    case "inputs":
      return [1, 0, 2, 3].map((key) => ({
        label: INPUT_LABELS[key],
        color: INPUT_COLORS[key],
      }));
    case "deploy":
      return [
        ...deployModeLegend(is2026)
          .filter(({ mode }) => usedModes.has(mode))
          .map(({ label, color }) => ({ label, color })),
        ...(usedModes.has(0)
          ? [{ label: "None", color: DEPLOY_COLORS[0] }]
          : []),
      ];
    case "speed":
      return [
        { label: `${Math.round(speedRange[0])} km/h`, color: SPEED_COLORS[0] },
        {
          label: `${Math.round((speedRange[0] + speedRange[1]) / 2)}`,
          color: SPEED_COLORS[3],
        },
        {
          label: `${Math.round(speedRange[1])} km/h`,
          color: SPEED_COLORS[SPEED_COLORS.length - 1],
        },
      ];
  }
}
