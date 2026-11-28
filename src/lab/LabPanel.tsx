import { Switch } from "@base-ui/react/switch";
import { FlaskConical, RotateCcw, X } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { SegmentedControl } from "../components/ui/SegmentedControl";
import { ScrollArea } from "../components/ui/ScrollArea";
import { floatingSurface } from "../components/ui/surfaces";
import { LAB_PANEL_STORAGE_KEY } from "../constants/storage";
import { cn } from "../utils/cn";
import { readStoredString, writeStoredString } from "../utils/storage";
import {
  LAB_FLAG_IDS,
  LAB_FLAGS,
  resetLabFlags,
  setLabFlag,
  useLabFlags,
  useLabOverrides,
  type LabFlagId,
  type LabFlags,
  type LabFlagSpec,
  type LabGroup,
} from "./flags";

interface PanelState {
  open: boolean;
  /** Offset from the bottom-right corner, px. */
  right: number;
  bottom: number;
}

const DEFAULT_STATE: PanelState = { open: false, right: 16, bottom: 16 };
const PANEL_WIDTH = 304;
/** About what the collapsed pill takes, for keeping it on screen. */
const PILL_WIDTH = 88;
const PILL_HEIGHT = 32;
/** The panel's height cap in px; keep in step with its `max-h` class (42rem). */
const PANEL_MAX_HEIGHT = 672;

function readPanelState(): PanelState {
  try {
    const stored: unknown = JSON.parse(
      readStoredString(LAB_PANEL_STORAGE_KEY) ?? "{}",
    );
    const state = (stored && typeof stored === "object" ? stored : {}) as {
      [K in keyof PanelState]?: unknown;
    };
    return {
      open: typeof state.open === "boolean" ? state.open : DEFAULT_STATE.open,
      right:
        typeof state.right === "number" ? state.right : DEFAULT_STATE.right,
      bottom:
        typeof state.bottom === "number" ? state.bottom : DEFAULT_STATE.bottom,
    };
  } catch {
    return DEFAULT_STATE;
  }
}

const GROUPS = [
  ...new Set(LAB_FLAG_IDS.map((id) => LAB_FLAGS[id].group)),
] as LabGroup[];

/**
 * Floating panel that overrides the lab flags for this browser, so a choice
 * can be judged on real laps before it is settled. Drag it by its header; it
 * collapses to a pill that stays out of the way.
 */
export default function LabPanel() {
  const flags = useLabFlags();
  const overrides = useLabOverrides();
  const [state, setState] = useState(readPanelState);
  const drag = useRef<{
    x: number;
    y: number;
    right: number;
    bottom: number;
  } | null>(null);
  const changed = Object.keys(overrides).length;

  useEffect(() => {
    writeStoredString(LAB_PANEL_STORAGE_KEY, JSON.stringify(state));
  }, [state]);

  const [viewport, setViewport] = useState(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
  }));
  useEffect(() => {
    const onResize = () =>
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const onDragStart = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest("button"))
      return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY, right, bottom };
  };
  const onDragMove = (event: PointerEvent<HTMLElement>) => {
    const start = drag.current;
    if (!start) return;
    setState((current) => ({
      ...current,
      right: start.right - (event.clientX - start.x),
      bottom: start.bottom - (event.clientY - start.y),
    }));
  };
  const onDragEnd = () => {
    drag.current = null;
  };

  // Kept on screen at render, so a panel parked near an edge of a wide
  // window can still be grabbed after the window shrinks.
  const fit = (value: number, room: number) =>
    Math.min(Math.max(8, value), Math.max(8, room));
  const right = fit(
    state.right,
    viewport.width - (state.open ? PANEL_WIDTH : PILL_WIDTH) - 8,
  );
  // The open panel always fills its height cap, and its header, the drag
  // handle, is at the top: leave room for all of it.
  const height = state.open
    ? Math.min(PANEL_MAX_HEIGHT, viewport.height - 32)
    : PILL_HEIGHT;
  const bottom = fit(state.bottom, viewport.height - height - 8);

  if (!state.open) {
    return (
      <button
        type="button"
        onClick={() => setState((current) => ({ ...current, open: true }))}
        className={cn(
          floatingSurface,
          "fixed z-50 flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-tone-300 transition-colors hover:text-tone-50",
        )}
        style={{ right, bottom }}
        title="Lab: try the UI choices still being tuned"
      >
        <FlaskConical className="size-3.5" />
        Lab
        {changed > 0 && (
          <span className="rounded-full bg-active/20 px-1.5 font-mono text-2xs tabular-nums text-active">
            {changed}
          </span>
        )}
      </button>
    );
  }

  return (
    <aside
      aria-label="Lab flags"
      className={cn(
        floatingSurface,
        "fixed z-50 flex max-h-[min(42rem,calc(100dvh-2rem))] flex-col rounded-2xl",
      )}
      style={{ right, bottom, width: PANEL_WIDTH }}
    >
      <header
        className="flex cursor-grab touch-none items-center justify-between gap-2 border-b border-tone-800 px-3.5 py-2.5 select-none active:cursor-grabbing"
        onPointerDown={onDragStart}
        onPointerMove={onDragMove}
        onPointerUp={onDragEnd}
        onPointerCancel={onDragEnd}
      >
        <span className="flex items-center gap-2 text-sm font-semibold text-tone-100">
          <FlaskConical className="size-4 text-tone-400" />
          Lab
          <span className="text-xs font-normal text-tone-500">
            {changed > 0 ? `${changed} changed` : "defaults"}
          </span>
        </span>
        <span className="flex items-center gap-1">
          <button
            type="button"
            onClick={resetLabFlags}
            disabled={changed === 0}
            className="flex items-center gap-1 rounded-md px-1.5 py-1 text-xs text-tone-400 transition-colors hover:bg-tone-800 hover:text-tone-100 disabled:pointer-events-none disabled:opacity-40"
          >
            <RotateCcw className="size-3" />
            Reset
          </button>
          <button
            type="button"
            aria-label="Collapse the Lab panel"
            onClick={() => setState((current) => ({ ...current, open: false }))}
            className="rounded-md p-1 text-tone-400 transition-colors hover:bg-tone-800 hover:text-tone-100"
          >
            <X className="size-3.5" />
          </button>
        </span>
      </header>
      <ScrollArea tone="subtle" className="min-h-0 flex-1 px-3.5 py-3">
        <div className="space-y-5">
          {GROUPS.map((group) => (
            <section key={group} className="space-y-3">
              <h3 className="font-mono text-2xs font-semibold tracking-wider text-tone-500 uppercase">
                {group}
              </h3>
              {LAB_FLAG_IDS.filter((id) => LAB_FLAGS[id].group === group).map(
                (id) => (
                  <FlagRow
                    key={id}
                    id={id}
                    value={flags[id]}
                    changed={id in overrides}
                  />
                ),
              )}
            </section>
          ))}
        </div>
      </ScrollArea>
    </aside>
  );
}

function FlagRow<K extends LabFlagId>({
  id,
  value,
  changed,
}: {
  id: K;
  value: LabFlags[K];
  changed: boolean;
}) {
  const spec: LabFlagSpec = LAB_FLAGS[id];
  const set = (next: unknown) => setLabFlag(id, next as LabFlags[K]);
  const label = (
    <span className="flex items-center gap-1.5 text-xs font-medium text-tone-200">
      {spec.label}
      {changed && (
        <button
          type="button"
          onClick={() => set(spec.default)}
          title="Back to the default"
          aria-label={`Reset ${spec.label}`}
          className="size-1.5 rounded-full bg-active"
        />
      )}
    </span>
  );
  return (
    <div className="space-y-1.5">
      {spec.kind === "toggle" ? (
        <label className="flex cursor-pointer items-center justify-between gap-3 select-none">
          {label}
          <Switch.Root
            checked={value as boolean}
            onCheckedChange={set}
            className="relative inline-flex h-4 w-7 shrink-0 items-center rounded-full bg-tone-800 transition-colors focus-visible:ring-1 focus-visible:ring-tone-600 focus-visible:outline-none data-checked:bg-active"
          >
            {/* White in both themes, as in FocusToggle. */}
            <Switch.Thumb className="inline-block size-3 translate-x-0.5 rounded-full bg-white shadow-sm transition-transform data-checked:translate-x-3.5" />
          </Switch.Root>
        </label>
      ) : spec.kind === "choice" ? (
        <>
          {label}
          <SegmentedControl
            ariaLabel={spec.label}
            size="sm"
            fullWidth
            // The shared container fill is the panel's own, so it needs a darker one here.
            className="bg-tone-950/60"
            value={value as string}
            onChange={set}
            options={spec.options}
          />
        </>
      ) : (
        <>
          <span className="flex items-center justify-between gap-3">
            {label}
            <span className="font-mono text-2xs tabular-nums text-tone-400">
              {value as number}
              {spec.unit ? ` ${spec.unit}` : ""}
            </span>
          </span>
          <input
            type="range"
            aria-label={spec.label}
            min={spec.min}
            max={spec.max}
            step={spec.step}
            value={value as number}
            onChange={(event) => set(Number(event.target.value))}
            className="h-1 w-full cursor-pointer appearance-none rounded-full bg-tone-800 accent-active"
          />
        </>
      )}
      {spec.hint && <p className="text-2xs/snug text-tone-500">{spec.hint}</p>}
    </div>
  );
}
