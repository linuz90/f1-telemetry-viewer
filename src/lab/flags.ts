import { useSyncExternalStore } from "react";
import {
  LAB_ENABLED_STORAGE_KEY,
  LAB_FLAGS_STORAGE_KEY,
} from "../constants/storage";
import {
  readStoredBoolean,
  readStoredString,
  writeStoredBoolean,
  writeStoredString,
} from "../utils/storage";

/**
 * Lab flags: UI choices that are still being tuned. Every flag ships with a
 * default, the current recommendation, so the app behaves the same for
 * everyone; the floating Lab panel (`LabPanel`) overrides them per browser.
 *
 * A flag is temporary. Once its choice is settled, delete the flag and inline
 * the winner, so this registry only ever lists open questions.
 */

export type LabGroup = "Boost" | "Track markers" | "Racing line" | "Map";

interface FlagBase {
  group: LabGroup;
  label: string;
  /** What changes, in a few words, shown under the control. */
  hint?: string;
}

interface ToggleFlag extends FlagBase {
  kind: "toggle";
  default: boolean;
}

interface ChoiceFlag<T extends string> extends FlagBase {
  kind: "choice";
  options: readonly { value: T; label: string }[];
  default: T;
}

interface RangeFlag extends FlagBase {
  kind: "range";
  min: number;
  max: number;
  step: number;
  unit?: string;
  default: number;
}

export type LabFlagSpec = ToggleFlag | ChoiceFlag<string> | RangeFlag;

function choice<const T extends string>(
  spec: FlagBase & {
    options: readonly { value: T; label: string }[];
    default: NoInfer<T>;
  },
): ChoiceFlag<T> {
  return { kind: "choice", ...spec };
}

function toggle(spec: FlagBase & { default: boolean }): ToggleFlag {
  return { kind: "toggle", ...spec };
}

function range(spec: Omit<RangeFlag, "kind">): RangeFlag {
  return { kind: "range", ...spec };
}

/** Every open choice, in the order the panel lists them. */
export const LAB_FLAGS = {
  // --- Boost ---------------------------------------------------------------
  deployLanes: choice({
    group: "Boost",
    label: "Deploy lanes",
    hint: "Where each lap's ERS mode is on, on the trace distance axis",
    options: [
      { value: "off", label: "Off" },
      { value: "pane", label: "Own pane" },
      { value: "battery", label: "In Battery" },
    ],
    default: "pane",
  }),
  deployColors: choice({
    group: "Boost",
    label: "Lane colours",
    hint: "Mode uses Pits n' Giggles' HUD palette; driver uses A and B",
    options: [
      { value: "mode", label: "Mode" },
      { value: "driver", label: "Driver" },
    ],
    default: "mode",
  }),
  deployLabels: choice({
    group: "Boost",
    label: "Block labels",
    options: [
      { value: "none", label: "None" },
      { value: "energy", label: "MJ" },
      { value: "metres", label: "Metres" },
    ],
    default: "energy",
  }),
  deployDiff: toggle({
    group: "Boost",
    label: "Difference row",
    hint: "A strip between the lanes where only one lap is deploying",
    default: true,
  }),
  deployLaneHeight: range({
    group: "Boost",
    label: "Lane height",
    min: 8,
    max: 28,
    step: 1,
    unit: "px",
    default: 16,
  }),
  energyLedger: choice({
    group: "Boost",
    label: "Energy ledger",
    hint: "Energy each lap deployed per stretch, beside the time it moved",
    options: [
      { value: "off", label: "Off" },
      { value: "bars", label: "Bars" },
      { value: "table", label: "Table" },
    ],
    default: "bars",
  }),
  ledgerRows: choice({
    group: "Boost",
    label: "Ledger rows",
    hint: "Every stretch, or only where the laps differ by 0.05 MJ or more",
    options: [
      { value: "differs", label: "Differences" },
      { value: "all", label: "All" },
    ],
    default: "differs",
  }),

  // --- Track markers ---------------------------------------------------------
  trackLane: toggle({
    group: "Track markers",
    label: "Corner strip",
    hint: "Corner spans and names above the traces",
    default: true,
  }),
  cornerLabels: choice({
    group: "Track markers",
    label: "Corner labels",
    options: [
      { value: "numbers", label: "T4" },
      { value: "names", label: "Names" },
    ],
    default: "names",
  }),
  brakeBoards: toggle({
    group: "Track markers",
    label: "Brake boards",
    hint: "150, 100 and 50 m boards as hairlines once zoomed in",
    default: true,
  }),
  trackZones: toggle({
    group: "Track markers",
    label: "Zones and lines",
    hint: "Active aero or DRS zones, overtake lines and the speed trap",
    default: true,
  }),

  // --- Racing line -----------------------------------------------------------
  linePane: toggle({
    group: "Racing line",
    label: "Line lane",
    hint: "The track unrolled: each lap's position across the road",
    default: true,
  }),
  lineScale: choice({
    group: "Racing line",
    label: "Lane scale",
    hint: "Road keeps both edges straight; metres shows the real width",
    options: [
      { value: "road", label: "Road" },
      { value: "metres", label: "Metres" },
    ],
    default: "road",
  }),
  lineFlip: toggle({
    group: "Racing line",
    label: "Right edge on top",
    default: false,
  }),
  lineFill: toggle({
    group: "Racing line",
    label: "Shade the difference",
    hint: "Fills between the two lines where they are apart",
    default: true,
  }),
  lineApexMarks: toggle({
    group: "Racing line",
    label: "Inside-of-corner marks",
    hint: "A tick on the edge that is the inside of each corner",
    default: true,
  }),

  simulateLine: toggle({
    group: "Racing line",
    label: "Simulated line (demo)",
    hint: "Draws a made-up line for laps recorded without car position, to try the lane and the close-ups",
    default: false,
  }),

  // --- Map -------------------------------------------------------------------
  mapSource: choice({
    group: "Map",
    label: "Side map",
    hint: "Game uses the real track edges; classic is the old outline",
    options: [
      { value: "game", label: "Game" },
      { value: "classic", label: "Classic" },
    ],
    default: "game",
  }),
  mapCloseUp: choice({
    group: "Map",
    label: "Corner close-up",
    hint: "Follows the active tip: zoom the side map, or add an inset",
    options: [
      { value: "off", label: "Off" },
      { value: "zoom", label: "Zoom" },
      { value: "inset", label: "Inset" },
    ],
    default: "inset",
  }),
  closeUpLayer: choice({
    group: "Map",
    label: "Close-up shows",
    hint: "Auto is the driven lines when recorded, else each lap's pedals",
    options: [
      { value: "auto", label: "Auto" },
      { value: "laps", label: "Lines" },
      { value: "inputs", label: "Pedals" },
      { value: "deploy", label: "Deploy" },
    ],
    default: "auto",
  }),
  closeUpRotate: toggle({
    group: "Map",
    label: "Turn the inset to the lap",
    hint: "The inset is turned so the lap runs left to right, like the traces",
    default: true,
  }),
  closeUpSpan: range({
    group: "Map",
    label: "Close-up margin",
    hint: "Track shown either side of the stretch",
    min: 0,
    max: 150,
    step: 5,
    unit: "m",
    default: 25,
  }),
  mapView: toggle({
    group: "Map",
    label: "Map view",
    hint: "A Traces or Map switch; Map makes the circuit the main surface",
    default: true,
  }),
  mapHeight: range({
    group: "Map",
    label: "Map view height",
    min: 360,
    max: 760,
    step: 20,
    unit: "px",
    default: 520,
  }),
  mapWheelZoom: toggle({
    group: "Map",
    label: "Scroll to zoom",
    hint: "Off: the wheel scrolls the page and a pinch or ctrl + wheel zooms",
    default: false,
  }),
  mapGhost: choice({
    group: "Map",
    label: "Lap B's dot",
    hint: "At the cursor's distance, or where B was at the same moment",
    options: [
      { value: "distance", label: "Same place" },
      { value: "time", label: "Same time" },
    ],
    default: "time",
  }),
  mapLineWidth: range({
    group: "Map",
    label: "Line width",
    min: 1,
    max: 6,
    step: 0.5,
    unit: "px",
    default: 2.5,
  }),
  mapFurniture: toggle({
    group: "Map",
    label: "Track furniture",
    hint: "Corner numbers, sector lines, zones and brake boards on the map",
    default: true,
  }),
} as const satisfies Record<string, LabFlagSpec>;

export type LabFlagId = keyof typeof LAB_FLAGS;

type FlagValue<S> = S extends { kind: "toggle" }
  ? boolean
  : S extends { kind: "range" }
    ? number
    : S extends { options: readonly { value: infer V }[] }
      ? V
      : never;

export type LabFlags = {
  -readonly [K in LabFlagId]: FlagValue<(typeof LAB_FLAGS)[K]>;
};

export const LAB_FLAG_IDS = Object.keys(LAB_FLAGS) as LabFlagId[];

const DEFAULTS = Object.fromEntries(
  LAB_FLAG_IDS.map((id) => [id, LAB_FLAGS[id].default]),
) as LabFlags;

function isValid(spec: LabFlagSpec, value: unknown): boolean {
  switch (spec.kind) {
    case "toggle":
      return typeof value === "boolean";
    case "range":
      return (
        typeof value === "number" && value >= spec.min && value <= spec.max
      );
    case "choice":
      return spec.options.some((option) => option.value === value);
  }
}

/** Stored overrides that still name a flag and one of its values. */
function readOverrides(): Partial<LabFlags> {
  let stored: unknown;
  try {
    stored = JSON.parse(readStoredString(LAB_FLAGS_STORAGE_KEY) ?? "{}");
  } catch {
    stored = {};
  }
  const entries = Object.entries(
    stored && typeof stored === "object" ? stored : {},
  ).filter(
    ([id, value]) =>
      id in LAB_FLAGS &&
      isValid(LAB_FLAGS[id as LabFlagId], value) &&
      value !== DEFAULTS[id as LabFlagId],
  );
  return Object.fromEntries(entries) as Partial<LabFlags>;
}

let overrides = readOverrides();
let values: LabFlags = { ...DEFAULTS, ...overrides };
const listeners = new Set<() => void>();

function commit(next: Partial<LabFlags>) {
  overrides = next;
  values = { ...DEFAULTS, ...overrides };
  writeStoredString(LAB_FLAGS_STORAGE_KEY, JSON.stringify(overrides));
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Every flag's current value. Read anywhere a tuned choice is rendered. */
export function useLabFlags(): LabFlags {
  return useSyncExternalStore(
    subscribe,
    () => values,
    () => values,
  );
}

/** Flags changed from their defaults in this browser. */
export function useLabOverrides(): Partial<LabFlags> {
  return useSyncExternalStore(
    subscribe,
    () => overrides,
    () => overrides,
  );
}

export function setLabFlag<K extends LabFlagId>(id: K, value: LabFlags[K]) {
  const next = { ...overrides };
  if (value === DEFAULTS[id]) delete next[id];
  else next[id] = value;
  commit(next);
}

export function resetLabFlags() {
  commit({});
}

/**
 * Whether the floating panel shows. Always in dev; elsewhere it is opted into
 * with `?lab=1` (and out with `?lab=0`), which sticks for this browser, so a
 * self-hosted or embedded build can be tuned too without showing it to anyone
 * who did not ask.
 */
export function isLabEnabled(): boolean {
  if (typeof window !== "undefined") {
    const param = new URLSearchParams(window.location.search).get("lab");
    if (param === "1" || param === "0") {
      writeStoredBoolean(LAB_ENABLED_STORAGE_KEY, param === "1");
    }
  }
  return readStoredBoolean(
    LAB_ENABLED_STORAGE_KEY,
    "local",
    import.meta.env.DEV,
  );
}
