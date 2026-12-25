import { useEffect, useState } from "react";
import type { LapSeriesChannel } from "../../analysis/lapTelemetryAnalysis";
import {
  LAP_TRACE_HEIGHTS_STORAGE_KEY,
  LAP_TRACE_PANES_STORAGE_KEY,
} from "../../constants/storage";
import { readStoredString, writeStoredString } from "../../utils/storage";

/**
 * The battery the Battery pane, the readout's gauge and the deploy blocks
 * read 100% against: 4 MJ in F1 25 and F1 26.
 */
export const BATTERY_GAUGE_MJ = 4;
const batteryPercent = (mj: number) =>
  `${Math.round((mj / BATTERY_GAUGE_MJ) * 100)}`;

export type PaneId =
  | "track"
  | "gap"
  | "speed"
  | "throttle"
  | "brake"
  | "gear"
  | "steering"
  | "line"
  | "ers"
  | "deploy"
  | "rpm";

/**
 * Panes drawn by their own renderer in `LapTraceCharts` rather than as one
 * line per lap: the corner strip, the racing line and the deploy lanes.
 */
export type CustomPaneId = "track" | "line" | "deploy";

export interface PaneSpec {
  label: string;
  /** Column header in the hover readout. */
  short: string;
  unit: string;
  channel?: LapSeriesChannel;
  fixed?: [number, number];
  symmetric?: boolean;
  step?: boolean;
  format: (value: number) => string;
  /** Readout value, when it needs more precision than the axis labels. */
  readout?: (value: number) => string;
  defaultVisible: boolean;
  /**
   * Set for a pane whose height follows its content (the corner strip, the
   * deploy lanes): it gets no resize handle.
   */
  fixedHeight?: boolean;
}

/** Every trace pane, in display order. */
export const PANE_SPECS: Record<PaneId, PaneSpec> = {
  track: {
    label: "Corners",
    short: "Track",
    unit: "",
    format: () => "",
    defaultVisible: true,
    fixedHeight: true,
  },
  gap: {
    label: "Gap",
    short: "Gap",
    unit: "s",
    format: (v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(2)}`,
    defaultVisible: true,
  },
  speed: {
    label: "Speed",
    short: "Speed",
    unit: "km/h",
    channel: "speed",
    format: (v) => `${Math.round(v)}`,
    defaultVisible: true,
  },
  throttle: {
    label: "Throttle",
    short: "Thr",
    unit: "%",
    channel: "throttle",
    fixed: [0, 100],
    format: (v) => `${Math.round(v)}`,
    defaultVisible: true,
  },
  brake: {
    label: "Brake",
    short: "Brk",
    unit: "%",
    channel: "brake",
    fixed: [0, 100],
    format: (v) => `${Math.round(v)}`,
    defaultVisible: true,
  },
  gear: {
    label: "Gear",
    short: "Gear",
    unit: "",
    channel: "gear",
    step: true,
    format: (v) => `${Math.round(v)}`,
    defaultVisible: true,
  },
  steering: {
    label: "Steering",
    short: "Steer",
    unit: "%",
    channel: "steering",
    symmetric: true,
    format: (v) => `${Math.round(v)}`,
    defaultVisible: true,
  },
  line: {
    label: "Line",
    short: "Line",
    unit: "",
    format: () => "",
    defaultVisible: true,
  },
  ers: {
    label: "Battery",
    short: "Batt",
    unit: "%",
    channel: "ersMj",
    fixed: [0, BATTERY_GAUGE_MJ],
    format: batteryPercent,
    readout: batteryPercent,
    defaultVisible: true,
  },
  deploy: {
    label: "Deploy",
    short: "Deploy",
    unit: "",
    format: () => "",
    defaultVisible: true,
    fixedHeight: true,
  },
  rpm: {
    label: "RPM",
    short: "RPM",
    unit: "",
    channel: "rpm",
    format: (v) => `${(v / 1000).toFixed(1)}k`,
    // Rarely explains a gap on its own, so it is opt-in.
    defaultVisible: false,
  },
};

export const PANE_IDS = Object.keys(PANE_SPECS) as PaneId[];

export type PaneVisibility = Record<PaneId, boolean>;

export const DEFAULT_PANE_VISIBILITY = Object.fromEntries(
  PANE_IDS.map((id) => [id, PANE_SPECS[id].defaultVisible]),
) as PaneVisibility;

/** Stored overrides over the defaults, so default changes still reach users. */
function readPaneVisibility(): PaneVisibility {
  let stored: unknown;
  try {
    stored = JSON.parse(readStoredString(LAP_TRACE_PANES_STORAGE_KEY) ?? "{}");
  } catch {
    stored = {};
  }
  const overrides = (
    stored && typeof stored === "object" ? stored : {}
  ) as Partial<Record<PaneId, unknown>>;
  return Object.fromEntries(
    PANE_IDS.map((id) => {
      const value = overrides[id];
      return [
        id,
        typeof value === "boolean" ? value : DEFAULT_PANE_VISIBILITY[id],
      ];
    }),
  ) as PaneVisibility;
}

/** What shows of the panes these laps can draw. A stored preference can hide
 *  every one, e.g. Gap alone and then a single lap: back to the defaults. */
export const shownPanes = (
  available: readonly PaneId[],
  stored: PaneVisibility,
) => (available.some((id) => stored[id]) ? stored : DEFAULT_PANE_VISIBILITY);

/** Visible trace panes, remembered across lap selections and visits. */
export function usePaneVisibility() {
  const [visibility, setVisibility] = useState(readPaneVisibility);
  const update = (next: PaneVisibility) => {
    setVisibility(next);
    const overrides = Object.fromEntries(
      PANE_IDS.filter((id) => next[id] !== DEFAULT_PANE_VISIBILITY[id]).map(
        (id) => [id, next[id]],
      ),
    );
    writeStoredString(LAP_TRACE_PANES_STORAGE_KEY, JSON.stringify(overrides));
  };
  return [visibility, update] as const;
}

/** Every pane starts the same height; drag-resize bounds keep the label and both axis ticks fitting. */
export const PANE_DEFAULT_HEIGHT = 120;
export const PANE_MIN_HEIGHT = 40;
export const PANE_MAX_HEIGHT = 360;

/** Only resized panes are stored, so default heights can still change. */
export type PaneHeights = Partial<Record<PaneId, number>>;

const clampHeight = (height: number) =>
  Math.round(Math.min(PANE_MAX_HEIGHT, Math.max(PANE_MIN_HEIGHT, height)));

function readPaneHeights(): PaneHeights {
  let stored: unknown;
  try {
    stored = JSON.parse(
      readStoredString(LAP_TRACE_HEIGHTS_STORAGE_KEY) ?? "{}",
    );
  } catch {
    stored = {};
  }
  const values = (
    stored && typeof stored === "object" ? stored : {}
  ) as Partial<Record<PaneId, unknown>>;
  return Object.fromEntries(
    PANE_IDS.flatMap((id) => {
      const value = values[id];
      return typeof value === "number" && Number.isFinite(value)
        ? [[id, clampHeight(value)]]
        : [];
    }),
  ) as PaneHeights;
}

export function paneHeight(
  heights: PaneHeights,
  id: PaneId,
  defaultHeight = PANE_DEFAULT_HEIGHT,
): number {
  return heights[id] ?? defaultHeight;
}

const FIT_PANES_MIN = 3;
const FIT_PANE_MIN_HEIGHT = 76;
/** Shows the next pane's label, so a full view still says there is more. */
const FIT_PEEK_PX = 20;

/**
 * The default height that fits whole panes, three or more, in `room` pixels,
 * with the next of `total` panes peeking in below them.
 */
export function fitPaneHeight(
  room: number,
  gap: number,
  total: number,
): number {
  const count = Math.max(
    FIT_PANES_MIN,
    Math.floor(room / (PANE_DEFAULT_HEIGHT + gap)),
  );
  const space = total > count ? room - FIT_PEEK_PX : room;
  return Math.max(FIT_PANE_MIN_HEIGHT, Math.floor(space / count) - gap);
}

/** Per-pane trace heights, remembered across lap selections and visits. */
export function usePaneHeights() {
  const [heights, setHeights] = useState(readPaneHeights);
  useEffect(() => {
    writeStoredString(LAP_TRACE_HEIGHTS_STORAGE_KEY, JSON.stringify(heights));
  }, [heights]);
  /** `null` restores the pane's default height. */
  const setPaneHeight = (id: PaneId, height: number | null) => {
    setHeights((current) => {
      const next = { ...current };
      if (height === null) delete next[id];
      else next[id] = clampHeight(height);
      return next;
    });
  };
  return [heights, setPaneHeight] as const;
}
