import { useQuery } from "@tanstack/react-query";
import {
  Check,
  X,
  ChevronLeft,
  ChevronRight,
  Maximize,
  Minimize,
  Repeat,
  Route,
  Keyboard,
} from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  buildLapCoach,
  type CoachCheck,
  type CoachFrame,
  type coachStops,
  tracedLaps,
} from "../../analysis/lapCoach";
import type { LapSeriesSet } from "../../analysis/lapTelemetryAnalysis";
import type { LapLine } from "../../analysis/trackMap";
import { cn } from "../../utils/cn";
import { Tooltip } from "../Tooltip";
import { SegmentedControl } from "../ui/SegmentedControl";
import { Skeleton } from "../ui/Skeleton";
import type { Circuit } from "./cockpit/circuit";
import { clock, sessionTime } from "./cockpit/sun";
import type { createRenderer as rendererFactory } from "./cockpit/renderer";
import { useHoverDistance, type HoverStore } from "./hoverStore";
import { useLapFullScreen } from "./LapTelemetryFrame";
import { signed } from "./LapTipsList";
import { iconButton, PlaybackControls } from "./PlaybackControls";
import type { LapPlayback } from "./useLapPlayback";
import "./cockpit/coach.css";

const circuits = import.meta.glob<Circuit>("../../assets/cockpit/*.json", {
  import: "default",
});
const circuitPath = (id: string) => `../../assets/cockpit/${id}.json`;
export const hasCockpit = (id: string) => circuitPath(id) in circuits;
const leads = [0, 0.5, 1, 2];
type Range = [number, number];
type Mode = "Coach" | "Free";
type Corner = { distanceM: number; number: number };
type Stops = ReturnType<typeof coachStops>;

/** A text toggle in the transport, beside the icon buttons. */
const transportButton =
  "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-tone-400 transition-colors hover:bg-tone-800 hover:text-tone-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-tone-600";

/** Words that give their room to the scrubber beside the side panels. */
const wideLabel = "@min-[520px]:@max-3xl:sr-only";
/**
 * The cockpit is twice as wide as tall, or as tall as `LapPanels` splits it
 * from the traces. An explicit width keeps max-height from shrinking the
 * width through the aspect ratio on short windows.
 */
const viewSize =
  "aspect-[2/1] max-h-[52dvh] w-full in-data-split:aspect-auto in-data-split:h-(--stage-height) in-data-split:max-h-none";

interface Props {
  layout: string;
  /** The cockpit is shown: the layout has one and the stage is not folded. */
  open: boolean;
  /** The game's clock (minutes) and weather for lap A, which light the scene. */
  timeOfDay?: number;
  weather?: string;
  /** The recorded clock through lap A, which the readout follows. */
  clockMarks?: { distance: number; timeOfDay: number }[];
  /** Colours the sidewalls of its tyres. */
  compound?: string;
  series: LapSeriesSet;
  lines: LapLine[];
  batteryMj: number;
  name: string;
  store: HoverStore;
  playback: LapPlayback;
  range: Range;
  mode: Mode;
  setMode: (mode: Mode) => void;
  stops: Stops;
  picked: Stops[number] | null;
  checkAt: (distance: number) => CoachCheck | null;
  corners: Corner[];
  loop: Range | null;
  setLoop: (loop: Range | null) => void;
  onLeaveZoom: () => void;
  onReady: (ready: boolean) => void;
  /** Whose line lap A follows, when it was saved without its own. */
  lineFrom?: string;
  /** Over the cockpit, or in its place: what this lap was saved without. */
  notice?: ReactNode;
}

/**
 * The Onboard stage over the traces: the cockpit replay where the layout has
 * one, and under it the one transport for the lap, which plays the traces,
 * the map and the cockpit together. Folded, or at a layout without a
 * cockpit, the transport stays on its own. Drive takes both full screen.
 */
export function LapStage(props: Props) {
  const {
    open,
    name,
    lines,
    store,
    playback,
    range,
    mode,
    setMode,
    stops,
    corners,
    loop,
    setLoop,
    onLeaveZoom,
    series,
  } = props;
  const ref = useRef<HTMLDivElement>(null);
  const [drive, setDrive] = useState(false);
  const tabbed = useRef(false);
  const [lead, setLead] = useState(0);
  const [showLines, setShowLines] = useState(true);
  const driving = drive && open;
  useLapFullScreen(driving, ref);
  const traced = tracedLaps(lines);
  const [from, to] = loop ?? range;
  const d = useHoverDistance(store) ?? from;

  const cycle = () => setLead(leads[(leads.indexOf(lead) + 1) % leads.length]);
  function seek(m: number) {
    store.set(null);
    store.seek(m);
  }
  function jump(next: boolean) {
    const m = store.get() ?? from;
    const target = next
      ? (corners.find((c) => c.distanceM > m + 1) ?? corners[0])
      : ([...corners].reverse().find((c) => c.distanceM < m - 1) ??
        corners.at(-1));
    if (!target) return;
    setLoop(null);
    if (target.distanceM < range[0] || target.distanceM > range[1])
      onLeaveZoom();
    seek(target.distanceM);
  }
  function toggleLoop() {
    if (loop) {
      setLoop(null);
      return;
    }
    const m = store.get() ?? from;
    const corner =
      corners.find((c) => c.distanceM >= m - 110) ?? corners.at(-1);
    if (!corner) return;
    const start = Math.max(0, corner.distanceM - 190),
      end = Math.min(series.trackLengthM, corner.distanceM + 120);
    if (start < range[0] || end > range[1]) onLeaveZoom();
    setLoop([start, end]);
    seek(start);
  }
  // The keys work while the middle column, stage and traces, is in view.
  const key = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey
    )
      return;
    const target = event.target;
    if (
      target instanceof HTMLElement &&
      (target.isContentEditable ||
        target.closest(
          'input:not([type="range"]),textarea,select,[role="textbox"],[role="menu"],[role="dialog"],[role="combobox"],[role="listbox"]',
        ))
    )
      return;
    if (event.key === "Tab") tabbed.current = true;
    // Space presses the button Tab reached; after a click it still plays.
    if (
      event.key === " " &&
      tabbed.current &&
      target instanceof HTMLElement &&
      target.closest("button,a")
    )
      return;
    const column = driving ? ref.current : ref.current?.parentElement;
    const bounds = column?.getBoundingClientRect();
    if (!bounds || bounds.bottom < 0 || bounds.top > innerHeight) return;
    switch (event.key.toLowerCase()) {
      case "escape":
        if (!driving) return;
        setDrive(false);
        break;
      case " ":
        if (!event.repeat) playback.toggle();
        break;
      case "arrowleft":
        playback.skip(-2);
        break;
      case "arrowright":
        playback.skip(2);
        break;
      case "arrowup":
        jump(false);
        break;
      case "arrowdown":
        jump(true);
        break;
      case "l":
        toggleLoop();
        break;
      case "[":
        playback.stepSpeed(-1);
        break;
      case "]":
        playback.stepSpeed(1);
        break;
      case "g":
        if (!open || !name) return;
        cycle();
        break;
      case "r":
        if (!open || !traced.length) return;
        setShowLines(!showLines);
        break;
      default:
        return;
    }
    event.preventDefault();
  });
  useEffect(() => {
    const clicked = () => {
      tabbed.current = false;
    };
    document.addEventListener("keydown", key);
    document.addEventListener("pointerdown", clicked);
    return () => {
      document.removeEventListener("keydown", key);
      document.removeEventListener("pointerdown", clicked);
    };
  }, []);

  const shortcuts = [
    "Space play/pause",
    "← → 2 s",
    ...(corners.length ? ["↑ ↓ corner", "L loop"] : []),
    "[ ] speed",
    ...(open && name ? ["G ghost"] : []),
    ...(open && traced.length ? ["R lines"] : []),
  ].join(" · ");

  return (
    <div
      ref={ref}
      className={cn(
        "@container",
        // Drive keeps the instruments dark, the transport included.
        driving
          ? "lap-coach fixed inset-0 left-(--lap-window-left) z-50 m-0! flex flex-col bg-zinc-950 text-white"
          : "shrink-0 space-y-1.5",
      )}
      role="region"
      aria-label="Onboard"
    >
      {!driving && props.notice}
      {open && (
        <LapCockpit
          {...props}
          d={d}
          lead={lead}
          showLines={showLines}
          drive={driving}
        />
      )}
      <div
        className={cn(
          "coach-controls flex items-center gap-1",
          driving ? "px-2" : "rounded-xl bg-tone-950/40 px-1.5",
        )}
      >
        <PlaybackControls playback={playback} />
        {corners.length > 0 && (
          <>
            <button
              className={iconButton}
              aria-label="Previous corner"
              title="Previous corner (↑)"
              onClick={() => jump(false)}
            >
              <ChevronLeft className="size-3.5" />
            </button>
            <button
              className={cn(
                iconButton,
                "aria-pressed:bg-tone-800 aria-pressed:text-chart-you",
              )}
              aria-label="Loop corner"
              title="Loop corner (L)"
              aria-pressed={!!loop}
              onClick={toggleLoop}
            >
              <Repeat className="size-3.5" />
            </button>
            <button
              className={iconButton}
              aria-label="Next corner"
              title="Next corner (↓)"
              onClick={() => jump(true)}
            >
              <ChevronRight className="size-3.5" />
            </button>
          </>
        )}
        <input
          className="coach-scrub mx-1 h-8 min-w-0 flex-1 cursor-pointer"
          style={{ "--at": (d - from) / (to - from) } as CSSProperties}
          type="range"
          min={from}
          max={to}
          step="any"
          value={d}
          aria-label="Lap distance"
          aria-valuetext={Math.round(d) + " metres"}
          onChange={(e) => seek(e.currentTarget.valueAsNumber)}
        />
        <span className="coach-readout w-14 shrink-0 text-right font-mono text-2xs text-tone-500 tabular-nums">
          {Math.round(d)} m
        </span>
        {open && (
          <div className="flex shrink-0 items-center gap-0.5 pl-1">
            {!!stops.length && (
              <SegmentedControl<Mode>
                ariaLabel="Playback mode"
                size="sm"
                options={[
                  { value: "Coach", label: "Coach" },
                  { value: "Free", label: "Free" },
                ]}
                value={mode}
                onChange={setMode}
              />
            )}
            {name && (
              <button
                className={cn(transportButton, "tabular-nums")}
                onClick={cycle}
                title="Cycle ghost lead (G)"
              >
                <span className="size-1.5 rounded-full bg-chart-compare" />
                <span>
                  <span className={wideLabel}>Ghost </span>
                  {lead ? `+${lead}` : 0} s
                </span>
              </button>
            )}
            {traced.length > 0 && (
              <button
                className={transportButton}
                onClick={() => setShowLines(!showLines)}
                aria-pressed={showLines}
                title="Show racing lines (R)"
              >
                <span className="flex gap-0.5">
                  {traced.map((i) => (
                    <span
                      key={i}
                      className={cn(
                        "h-2.5 w-0.5 rounded-full",
                        i ? "bg-chart-compare" : "bg-chart-you",
                        !showLines && "opacity-35",
                      )}
                    />
                  ))}
                </span>
                <span className={wideLabel}>Lines</span>
              </button>
            )}
            <button
              className={iconButton}
              onClick={() => setDrive(!driving)}
              aria-label={driving ? "Exit full screen" : "Drive full screen"}
              title={driving ? "Exit (Esc)" : "Drive full screen"}
            >
              {driving ? (
                <Minimize className="size-3.5" />
              ) : (
                <Maximize className="size-3.5" />
              )}
            </button>
          </div>
        )}
        <Tooltip text={shortcuts}>
          <button
            className={cn(iconButton, "coach-help")}
            aria-label="Keyboard shortcuts"
          >
            <Keyboard className="size-3.5" />
          </button>
        </Tooltip>
      </div>
    </div>
  );
}

type CockpitProps = Props & {
  d: number;
  lead: number;
  showLines: boolean;
  drive: boolean;
};

/** Loads the layout's circuit and the WebGL renderer, then the cockpit. */
function LapCockpit(props: CockpitProps) {
  const { layout } = props;
  const query = useQuery({
    queryKey: ["lap-coach", layout],
    queryFn: async () => {
      const [track, { createRenderer }] = await Promise.all([
        circuits[circuitPath(layout)](),
        import("./cockpit/renderer"),
      ]);
      return { track, createRenderer };
    },
    staleTime: Infinity,
    retry: false,
  });
  if (query.isError)
    return (
      <div className="p-3 text-xs text-tone-400">
        Couldn’t load the onboard view.{" "}
        <button className="underline" onClick={() => void query.refetch()}>
          Retry
        </button>
      </div>
    );
  if (!query.data) return <Skeleton className={cn(viewSize, "rounded-xl")} />;
  return <Cockpit {...props} {...query.data} />;
}

function Cockpit({
  layout,
  timeOfDay,
  weather,
  clockMarks,
  compound,
  track,
  createRenderer,
  series,
  lines,
  batteryMj,
  name,
  store,
  playback,
  mode,
  stops,
  picked,
  checkAt,
  onReady,
  d,
  lead,
  showLines,
  drive,
  lineFrom,
}: CockpitProps & { track: Circuit; createRenderer: typeof rendererFactory }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const tag = useRef<HTMLSpanElement>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const model = useMemo(
    () => buildLapCoach(series, lines, track.edges, batteryMj),
    [series, lines, track, batteryMj],
  );
  const frame = model.sample(d, lead);
  const check = checkAt(d);
  const stop =
    !playback.playing && mode === "Coach" && store.getPlayhead() === d
      ? picked?.distance === d
        ? picked
        : stops.find((stop) => stop.distance === d)
      : null;
  const renderer = useRef<ReturnType<typeof createRenderer> | null>(null);
  const latest = useRef({ frame, showLines, moving: false });
  useLayoutEffect(() => {
    latest.current = { frame, showLines, moving: playback.playing };
    draw();
  });
  function draw() {
    const view = renderer.current;
    if (!view || !tag.current) return;
    const { frame, showLines, moving } = latest.current;
    const marker = view.draw(frame, showLines, moving);
    const el = tag.current;
    el.hidden = !marker;
    if (marker) {
      el.textContent = name + (marker.arrow ? " " + marker.arrow : "");
      // A long name stays whole at the edge of a phone.
      const half = el.offsetWidth / 2 + 6;
      el.style.left = `clamp(${half}px, ${marker.x * 100}%, 100% - ${half}px)`;
      el.style.top = marker.y * 100 + "%";
      el.style.opacity = String(marker.opacity);
    }
  }
  useEffect(() => {
    const el = canvas.current!;
    const lost = (event: Event) => {
      event.preventDefault();
      store.setPlaying(false);
      onReady(false);
      setError("Graphics paused. Waiting for WebGL to recover.");
    };
    const restored = () => {
      setError("");
      setRetry((r) => r + 1);
    };
    el.addEventListener("webglcontextlost", lost);
    el.addEventListener("webglcontextrestored", restored);
    const resize = () => {
      if (!el.clientWidth || !el.clientHeight) return;
      renderer.current?.resize(el.clientWidth, el.clientHeight);
      draw();
    };
    const observer = new ResizeObserver(resize);
    // Defer setup until after mount, including Strict Mode's trial mount.
    const id = requestAnimationFrame(() => {
      try {
        renderer.current = createRenderer(el, track, model, {
          layout,
          timeOfDay,
          weather,
          compound,
        });
        setError("");
        resize();
        observer.observe(el);
        onReady(true);
      } catch {
        // A first frame that fails would fail on every render after it.
        renderer.current?.dispose();
        renderer.current = null;
        setError(
          "The onboard view needs WebGL 2. Check hardware acceleration.",
        );
      }
    });
    return () => {
      onReady(false);
      cancelAnimationFrame(id);
      observer.disconnect();
      el.removeEventListener("webglcontextlost", lost);
      el.removeEventListener("webglcontextrestored", restored);
      renderer.current?.dispose();
      renderer.current = null;
    };
  }, [
    createRenderer,
    model,
    track,
    store,
    retry,
    onReady,
    layout,
    timeOfDay,
    weather,
    compound,
  ]);
  const session = sessionTime(layout, timeOfDay);
  // The scene stays lit for the lap's start; only the readout moves.
  const now =
    clockMarks?.filter(({ distance }) => distance <= d).at(-1)?.timeOfDay ??
    session.minutes;
  return (
    <div
      className={cn(
        "lap-coach overflow-hidden bg-zinc-950 text-white",
        drive ? "flex min-h-0 flex-1 flex-col" : "relative rounded-xl",
      )}
    >
      <div
        className={cn(
          "coach-view relative",
          drive ? "min-h-0 flex-1" : viewSize,
        )}
      >
        <canvas
          key={retry}
          ref={canvas}
          className="absolute inset-0 size-full"
          aria-label="Cockpit replay"
        />
        <span
          ref={tag}
          hidden
          className="coach-tag whitespace-nowrap pointer-events-none absolute -translate-x-1/2 -translate-y-full rounded-md bg-zinc-950/85 px-2 py-0.5 text-xs font-semibold text-white"
        />
        <div className="coach-top pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-1">
          <div className="min-w-0">
            {stop && (
              <button
                type="button"
                className="coach-tip coach-panel pointer-events-auto rounded-xl text-left"
                onClick={playback.toggle}
              >
                <span className="flex items-baseline justify-between gap-4 text-zinc-400">
                  {stop.tip.title}
                  <span className="capitalize">{stop.tip.strength}</span>
                </span>
                <span className="mt-1 block font-medium text-white">
                  {stop.tip.advice ?? stop.tip.summary}
                </span>
                {stop.tip.check && (
                  <span className="mt-1 flex items-center justify-between gap-3 text-zinc-300">
                    {stop.tip.check.label}
                    {check && <CheckValue check={check} />}
                  </span>
                )}
                <span className="mt-2 block text-[.85em] text-zinc-500">
                  Continue
                  <span className="hidden pointer-fine:inline"> · Space</span>
                </span>
              </button>
            )}
          </div>
          <div className="pointer-events-auto grid shrink-0 justify-items-end gap-2">
            <Tooltip
              text={`${
                session.recorded
                  ? clockMarks
                    ? "The time as recorded. The scene is lit for when this lap began."
                    : "Lit for the time this lap began, counted back from when the session was saved."
                  : "No time of day recorded: lit for the race's usual start."
              }${weather ? "" : " Its weather wasn't recorded, so the sky is drawn clear."}`}
            >
              <div className="rounded bg-zinc-950/70 px-2 py-1 text-2xs tabular-nums">
                {clock(now)}
                {session.recorded ? "" : " race time"}
                {" · "}
                {weather ?? "weather not recorded"}
              </div>
            </Tooltip>
            {lineFrom && (
              <Tooltip text="This lap was saved without the car's position. Its speed, pedals, steering and timing are its own, but where it drives on the road is that lap's.">
                <div className="flex items-center gap-1.5 rounded bg-zinc-950/70 px-2 py-1 text-2xs">
                  <Route className="size-3 text-amber-300" />
                  Borrowed line: {lineFrom}
                </div>
              </Tooltip>
            )}
            {frame.marker && (
              <Tooltip text="This lap has no car position. The line shows how far round it was, not where on the road.">
                <div className="flex items-center gap-1.5 rounded bg-zinc-950/70 px-2 py-1 text-2xs">
                  <span className="h-0.5 w-3 rounded-full bg-chart-compare" />
                  {name}: distance only
                </div>
              </Tooltip>
            )}
          </div>
        </div>
        <Hud frame={frame} name={name} check={stop?.tip.check ? null : check} />
        {error && (
          <div className="absolute inset-x-0 top-1/3 bg-zinc-900 p-4 text-center text-xs">
            {error}{" "}
            <button className="underline" onClick={() => setRetry(retry + 1)}>
              Retry
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * The running result in the label's own terms: how much of the gain is still
 * short, or how much is in hand. Its slot keeps one width, so the chip
 * centred above the HUD holds still as the words change.
 */
function CheckValue({ check }: { check: CoachCheck }) {
  const ms = Math.round(Math.abs(check.marginS) * 1000);
  const Icon = check.met ? Check : X;
  return (
    <span
      className={cn(
        "coach-check-value inline-flex shrink-0 items-center justify-end gap-[.3em] font-semibold tabular-nums",
        check.met ? "text-ahead" : "text-behind",
      )}
    >
      <Icon
        aria-label={check.met ? "Target met" : "Target missed"}
        aria-hidden={!check.complete}
        className={cn("size-[1.1em]", !check.complete && "invisible")}
      />
      {!check.met
        ? `${(Math.max(ms, 1) / 1000).toFixed(3)} s short`
        : ms
          ? `${(ms / 1000).toFixed(3)} s spare`
          : "on target"}
    </span>
  );
}

function Hud({
  frame: f,
  name,
  check,
}: {
  frame: CoachFrame;
  name: string;
  check: CoachCheck | null;
}) {
  const delta = f.delta;
  return (
    <div className="coach-hud coach-panel pointer-events-none absolute left-1/2 flex -translate-x-1/2 items-center rounded-xl font-semibold text-white tabular-nums">
      {check && (
        <span className="coach-check coach-panel absolute bottom-full left-1/2 flex -translate-x-1/2 items-center rounded-lg font-medium whitespace-nowrap text-zinc-300">
          {check.label}
          <CheckValue check={check} />
        </span>
      )}
      {f.battery !== null && (
        <div className="relative grid size-[3.2em] place-items-center">
          <svg
            viewBox="0 0 40 40"
            className="absolute inset-0 rotate-[135deg]"
            fill="none"
            strokeWidth="2.5"
            strokeLinecap="round"
          >
            <circle
              cx="20"
              cy="20"
              r="18"
              stroke="#42474f"
              pathLength="100"
              strokeDasharray="75 100"
            />
            <circle
              cx="20"
              cy="20"
              r="18"
              className="stroke-chart-you"
              pathLength="100"
              strokeDasharray={75 * f.battery + " 100"}
            />
          </svg>
          <span className="text-[.94em]">{Math.round(f.battery * 100)}%</span>
          <span className="absolute bottom-0 text-[.62em] text-zinc-300">
            ERS
          </span>
        </div>
      )}
      <span className="w-[.7em] text-center text-[2.6em] font-bold">
        {f.gear < 0 ? "R" : f.gear || "N"}
      </span>
      <span className="grid w-[2.1em] text-center text-[1.65em]">
        {Math.round(f.car.speed)}
        <span className="text-[.48em] text-zinc-400">km/h</span>
      </span>
      <div className="grid gap-[.42em]">
        {(["throttle", "brake"] as const).map((key) => (
          <div key={key} className="flex items-center gap-[.35em]">
            <span className="w-[2.3em] text-[.72em] text-zinc-300">
              {key === "throttle" ? "THR" : "BRK"}
            </span>
            <div className="grid w-[5.2em] gap-[.14em]">
              <div className="h-[.5em] overflow-hidden rounded-sm bg-zinc-700">
                <div
                  className="h-full bg-chart-you"
                  style={{ width: f.pedals[key] * 100 + "%" }}
                />
              </div>
              {f.reference && (
                <div className="h-[.24em] overflow-hidden rounded-sm bg-zinc-700">
                  <div
                    className="h-full bg-chart-compare"
                    style={{ width: f.reference[key] * 100 + "%" }}
                  />
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
      {delta !== null && (
        <div className="grid min-w-[6.5em] gap-[.14em] text-right">
          <span className="text-[.78em] text-zinc-400">Δ vs {name}</span>
          <span
            className={cn(
              "text-[1.52em]",
              delta < 0 ? "text-ahead" : delta > 0 && "text-behind",
            )}
          >
            {signed(delta, " s")}
          </span>
        </div>
      )}
    </div>
  );
}
