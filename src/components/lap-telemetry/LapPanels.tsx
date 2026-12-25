import { PanelLeft, PanelRight, type LucideIcon } from "lucide-react";
import {
  createContext,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { cn } from "../../utils/cn";
import { ScrollArea } from "../ui/ScrollArea";
import { useLapHeaderSlot } from "./LapTelemetryFrame";
import { useLapPanels } from "./lapView";

/** The narrowest the traces get beside the panels. */
const TRACES_MIN_PX = 600;
const PANEL_GAP_PX = 16;
const TOOLBAR_HEIGHT = "3rem";
/** Where the window is too short to fit, the page scrolls past the panels. */
const PANEL_MAX_HEIGHT = `calc(100dvh - ${TOOLBAR_HEIGHT} - 5rem)`;
/** A window with room for the cockpit and a few traces fits without scrolling. */
const FIT_QUERY = "(min-width: 64rem) and (min-height: 40rem)";
/** The cockpit and the traces both keep at least this much of the split. */
const COCKPIT_MIN_PX = 180;
const TRACES_MIN_HEIGHT_PX = 220;
/** The transport and the gap around it, over the traces. */
const TRANSPORT_PX = 58;
const TRANSPORT_ALONE_PX = 48;

/** The height the traces scroll in; null where they scroll with the page. */
export const TracesRoomContext = createContext<number | null>(null);

/** A panel fades in as its toggle opens it, so the traces making room reads as
 *  its doing. One already open as the laps arrive just stays. */
const panelFadeClass =
  "transition-opacity duration-150 ease-out starting:opacity-0";

function panelWidths(width: number) {
  return width >= 1600 ? { tips: 384, track: 400 } : { tips: 352, track: 352 };
}

/**
 * Lap telemetry's arrangement. The traces stay in the middle; the tips open
 * in a panel on the left, the track map and both drivers' readouts in one on
 * the right, each from its own toggle. Track starts open when there is room;
 * Tips starts closed, its toggle lit with the count, so comparing two laps
 * never narrows the traces unasked. With room for only one, the one opened
 * last stays. Too narrow for any beside the traces, both start closed and open
 * above the traces, so a phone sees the traces first.
 *
 * In Lap telemetry's own window it fits the height too: the cockpit and the
 * transport stay put, and the panels and the traces each scroll on their own.
 * A handle splits the middle between cockpit and traces, and its share is
 * kept per browser.
 */
export function LapPanels({
  summary,
  tips,
  tipCount,
  tools,
  stage,
  cockpit,
  traces,
  track,
}: {
  /** The gap at the line: in the header, or above the toolbar without one. */
  summary: ReactNode;
  /** The tips and the battery ledger; null without a lap B, which drops the Tips panel. */
  tips: ReactNode | null;
  /** Absent while the laps load; the toggle keeps its place for it. */
  tipCount?: number;
  /** Zoom presets, the pane menu and help, between the two panel toggles. */
  tools: ReactNode;
  /** The Onboard cockpit and the transport. */
  stage: ReactNode;
  /** The stage shows the cockpit, so it shares the height with the traces. */
  cockpit: boolean;
  traces: ReactNode;
  /** The track map and both drivers' readouts. */
  track: ReactNode;
}) {
  const [ref, { width }] = useElementSize<HTMLDivElement>();
  const [middleRef, middle] = useElementSize<HTMLDivElement>();
  const slot = useLapHeaderSlot();
  const [stored, setStored] = useLapPanels();
  const sizes = panelWidths(width);
  const side = width >= sizes.track + PANEL_GAP_PX + TRACES_MIN_PX;
  const both =
    width >= sizes.tips + sizes.track + 2 * PANEL_GAP_PX + TRACES_MIN_PX;
  const hasTips = tips !== null;
  const roomy = useMediaQuery(FIT_QUERY);
  const fit = !!slot && side && roomy;
  const wantTips = hasTips && (stored.tips ?? false);
  const wantTrack = stored.track ?? side;
  const crowded = side && !both && wantTips && wantTrack;
  const tipsOpen = wantTips && (!crowded || stored.last === "tips");
  const trackOpen = wantTrack && (!crowded || stored.last !== "tips");
  const [toggled, setToggled] = useState(false);
  const panelClass = cn("min-w-0", toggled && panelFadeClass);
  const toggle = (panel: "tips" | "track") => {
    setToggled(true);
    const open = panel === "tips" ? tipsOpen : trackOpen;
    setStored({
      ...stored,
      [panel]: !open,
      last: open ? stored.last : panel,
    });
  };
  // By default an even split, the cockpit no taller than its own 2:1 shape.
  const cockpitMax = middle.height - TRANSPORT_PX - TRACES_MIN_HEIGHT_PX;
  const cockpitHeight = Math.round(
    Math.max(
      COCKPIT_MIN_PX,
      Math.min(
        cockpitMax,
        stored.split === null
          ? Math.min(middle.height * 0.5, middle.width / 2)
          : middle.height * stored.split,
      ),
    ),
  );
  const columns = [
    tipsOpen && `${sizes.tips}px`,
    "minmax(0,1fr)",
    trackOpen && `${sizes.track}px`,
  ]
    .filter(Boolean)
    .join(" ");

  // Known before the first frame, so what is inside is only ever laid out at
  // its real width.
  if (!width) return <div ref={ref} />;

  const panelStyle = side && !fit ? { maxHeight: PANEL_MAX_HEIGHT } : undefined;

  return (
    <div ref={ref} className={fit ? "h-full" : "space-y-4"}>
      {slot ? createPortal(summary, slot) : summary}
      <div className={cn(fit && "flex h-full flex-col")}>
        <div
          className={cn(
            "flex items-center gap-x-4 gap-y-2",
            side ? "sticky top-0 z-20 shrink-0 bg-tone-900" : "flex-wrap pb-3",
          )}
          style={side ? { height: TOOLBAR_HEIGHT } : undefined}
        >
          {hasTips && (
            <div
              className="shrink-0"
              style={side && tipsOpen ? { width: sizes.tips } : undefined}
            >
              <PanelToggle
                icon={PanelLeft}
                label="Tips"
                meta={tipCount ?? <span className="inline-block w-4.5" />}
                lit={!!tipCount}
                open={tipsOpen}
                onClick={() => toggle("tips")}
              />
            </div>
          )}
          <div
            className={cn(
              "flex min-w-0 items-center gap-3",
              side ? "flex-1" : "order-last basis-full flex-wrap",
            )}
          >
            {tools}
          </div>
          <div
            className={cn("flex shrink-0 justify-end", !side && "ml-auto")}
            style={side && trackOpen ? { width: sizes.track } : undefined}
          >
            <PanelToggle
              icon={PanelRight}
              label="Track"
              open={trackOpen}
              onClick={() => toggle("track")}
            />
          </div>
        </div>
        <div
          className={cn(
            "grid gap-4",
            fit && "min-h-0 flex-1 grid-rows-[minmax(0,1fr)]",
          )}
          style={side ? { gridTemplateColumns: columns } : undefined}
        >
          {tipsOpen && (
            <aside
              aria-label="Tips"
              className={cn(
                panelClass,
                fit ? "h-full" : side && "sticky top-12 self-start",
              )}
            >
              <ScrollArea
                tone="subtle"
                className={cn("space-y-6 pr-2", fit && "h-full pb-4")}
                style={panelStyle}
              >
                {tips}
              </ScrollArea>
            </aside>
          )}
          <div
            ref={middleRef}
            data-split={fit ? "" : undefined}
            className={cn(
              "min-w-0",
              fit ? "flex h-full flex-col" : "space-y-2",
              !side && "order-last",
            )}
            style={{ "--stage-height": `${cockpitHeight}px` } as CSSProperties}
          >
            {stage}
            {fit ? (
              <>
                {cockpit ? (
                  <SplitHandle
                    height={cockpitHeight}
                    max={cockpitMax}
                    onResize={(height) =>
                      setStored({
                        ...stored,
                        split:
                          height === null
                            ? null
                            : Math.min(
                                cockpitMax,
                                Math.max(COCKPIT_MIN_PX, height),
                              ) / middle.height,
                      })
                    }
                  />
                ) : (
                  <div className="h-2 shrink-0" />
                )}
                <ScrollArea
                  tone="subtle"
                  className="min-h-0 flex-1 overscroll-contain"
                >
                  <TracesRoomContext
                    value={
                      middle.height -
                      (cockpit
                        ? cockpitHeight + TRANSPORT_PX
                        : TRANSPORT_ALONE_PX)
                    }
                  >
                    <div className="space-y-3 pb-4">{traces}</div>
                  </TracesRoomContext>
                </ScrollArea>
              </>
            ) : (
              traces
            )}
          </div>
          {trackOpen && (
            <aside
              aria-label="Track"
              className={cn(
                panelClass,
                fit ? "h-full" : side && "sticky top-12 self-start",
              )}
            >
              <ScrollArea
                tone="subtle"
                className={cn("space-y-2", fit && "h-full pb-4")}
                style={panelStyle}
              >
                {track}
              </ScrollArea>
            </aside>
          )}
        </div>
      </div>
    </div>
  );
}

/** Drag to share the height between the cockpit and the traces; double-click resets. */
function SplitHandle({
  height,
  max,
  onResize,
}: {
  height: number;
  max: number;
  onResize: (height: number | null) => void;
}) {
  const start = useRef<{ y: number; height: number } | null>(null);
  const end = () => {
    start.current = null;
  };
  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label="Resize the onboard view"
      aria-valuenow={height}
      aria-valuemin={COCKPIT_MIN_PX}
      aria-valuemax={max}
      tabIndex={0}
      title="Drag to resize, double-click to reset"
      className="group flex h-3 shrink-0 cursor-row-resize touch-none items-center justify-center focus:outline-none"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        start.current = { y: event.clientY, height };
      }}
      onPointerMove={(event) => {
        const from = start.current;
        if (from) onResize(from.height + event.clientY - from.y);
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={() => onResize(null)}
      onKeyDown={(event) => {
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
        event.preventDefault();
        onResize(height + (event.key === "ArrowDown" ? 16 : -16));
      }}
    >
      <div className="h-1 w-10 rounded-full bg-tone-700 transition-[width,background-color] duration-150 group-hover:w-16 group-hover:bg-tone-500 group-focus-visible:w-16 group-focus-visible:bg-tone-500 group-active:bg-tone-400" />
    </div>
  );
}

/** Opens or closes one of the panels; its glyph shows which side. */
export function PanelToggle({
  icon: Icon,
  label,
  meta,
  lit = false,
  open,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  meta?: ReactNode;
  /** Draws the eye while closed: there is something inside worth opening. */
  lit?: boolean;
  open: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={open}
      onClick={onClick}
      className={cn(
        "flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-tone-600",
        open
          ? "bg-tone-800 text-tone-100"
          : lit
            ? "bg-active/10 text-active ring-1 ring-inset ring-active/30 hover:bg-active/20"
            : "bg-tone-900/60 text-tone-400 ring-1 ring-inset ring-tone-800 hover:text-tone-100",
      )}
    >
      <Icon className={cn("size-3.5", !open && !lit && "opacity-70")} />
      {label}
      {meta !== undefined && (
        <span
          className={cn(
            "tabular-nums",
            open
              ? "text-tone-400"
              : lit
                ? "-my-0.5 min-w-4.5 rounded-full bg-active px-1 text-center font-semibold text-tone-950"
                : "text-tone-500",
          )}
        >
          {meta}
        </span>
      )}
    </button>
  );
}

/** An element's size, right from the first frame that shows. */
function useElementSize<T extends HTMLElement>() {
  const element = useRef<T | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const update = useCallback(() => {
    const el = element.current;
    if (!el) return;
    const width = Math.floor(el.clientWidth);
    const height = Math.floor(el.clientHeight);
    setSize((last) =>
      last.width === width && last.height === height ? last : { width, height },
    );
  }, []);
  // The observer alone tells a frame late, and that frame would show the
  // cockpit at the wrong height.
  useLayoutEffect(update);
  const ref = useCallback(
    (node: T) => {
      element.current = node;
      const observer = new ResizeObserver(update);
      observer.observe(node);
      return () => {
        observer.disconnect();
        element.current = null;
      };
    },
    [update],
  );
  return [ref, size] as const;
}
