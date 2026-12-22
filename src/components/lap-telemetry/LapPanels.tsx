import { PanelLeft, PanelRight, type LucideIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "../../utils/cn";
import { pageTabsBottom } from "../ui/pageTabs";
import { ScrollArea } from "../ui/ScrollArea";
import { useLapFrameChrome } from "./LapTelemetryFrame";
import { useLapPanels } from "./lapView";

/** The narrowest the traces get beside the panels. */
const TRACES_MIN_PX = 600;
const PANEL_GAP_PX = 16;
/**
 * Where the toolbar sticks: flush under the page's stuck tab bar, or at the
 * top of the window in full screen, where `LapTelemetryFrame` sets the
 * variable.
 */
const TOOLBAR_TOP = `var(--lap-sticky-top, ${pageTabsBottom})`;
const TOOLBAR_HEIGHT = "3rem";
const PANEL_TOP = `calc(${TOOLBAR_TOP} + ${TOOLBAR_HEIGHT})`;

/** A panel fades in as it opens, so the traces making room reads as its doing. */
const panelClass =
  "min-w-0 transition-opacity duration-150 ease-out starting:opacity-0";

function panelWidths(width: number) {
  return width >= 1600 ? { tips: 384, track: 400 } : { tips: 352, track: 352 };
}

/**
 * Lap telemetry's arrangement. The traces stay in the middle; the tips open
 * in a panel on the left, the track map and both drivers' readouts in one on
 * the right, each from its own toggle. Both start open when there is room for
 * them; with room for only one, Track starts open and the one opened last
 * stays. Too narrow for any beside the traces, both start closed and open
 * above the traces, so a phone sees the traces first.
 */
export function LapPanels({
  summary,
  after,
  tips,
  tipCount,
  tools,
  traces,
  track,
}: {
  /** The lap chips and the gap at the line, above the toolbar. */
  summary: ReactNode;
  /** Under the summary row, such as suggestions for a lap B. */
  after?: ReactNode;
  /** The tips and the battery ledger; null without a lap B, which drops the Tips panel. */
  tips: ReactNode | null;
  tipCount: number;
  /** Zoom presets, the pane menu and help, between the two panel toggles. */
  tools: ReactNode;
  traces: ReactNode;
  /** The track map and both drivers' readouts. */
  track: ReactNode;
}) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const chrome = useLapFrameChrome();
  const [stored, setStored] = useLapPanels();
  const sizes = panelWidths(width);
  const side = width >= sizes.track + PANEL_GAP_PX + TRACES_MIN_PX;
  const both =
    width >= sizes.tips + sizes.track + 2 * PANEL_GAP_PX + TRACES_MIN_PX;
  const hasTips = tips !== null;
  const wantTips = hasTips && (stored.tips ?? both);
  const wantTrack = stored.track ?? side;
  const crowded = side && !both && wantTips && wantTrack;
  const tipsOpen = wantTips && (!crowded || stored.last === "tips");
  const trackOpen = wantTrack && (!crowded || stored.last !== "tips");
  const toggle = (panel: "tips" | "track") => {
    const open = panel === "tips" ? tipsOpen : trackOpen;
    setStored({
      ...stored,
      [panel]: !open,
      last: open ? stored.last : panel,
    });
  };
  const columns = [
    tipsOpen && `${sizes.tips}px`,
    "minmax(0,1fr)",
    trackOpen && `${sizes.track}px`,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div ref={ref} className="space-y-4">
      {(summary || chrome) && (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          {chrome?.leading}
          {summary}
          {chrome?.controls}
        </div>
      )}
      {after}
      <div>
        <div
          className={cn(
            "flex items-center gap-x-4 gap-y-2",
            side ? "sticky z-20 bg-tone-900" : "flex-wrap pb-3",
          )}
          style={
            side ? { top: TOOLBAR_TOP, height: TOOLBAR_HEIGHT } : undefined
          }
        >
          {hasTips && (
            <div
              className="shrink-0"
              style={side && tipsOpen ? { width: sizes.tips } : undefined}
            >
              <PanelToggle
                icon={PanelLeft}
                label="Tips"
                meta={tipCount}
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
          className="grid gap-4"
          style={side ? { gridTemplateColumns: columns } : undefined}
        >
          {tipsOpen && (
            <aside
              aria-label="Tips"
              className={cn(panelClass, side && "sticky self-start")}
              style={side ? { top: PANEL_TOP } : undefined}
            >
              <ScrollArea
                tone="subtle"
                className="space-y-6 pr-2"
                style={
                  side
                    ? { maxHeight: `calc(100dvh - ${PANEL_TOP} - 1rem)` }
                    : undefined
                }
              >
                {tips}
              </ScrollArea>
            </aside>
          )}
          <div className={cn("min-w-0 space-y-2", !side && "order-last")}>
            {traces}
          </div>
          {trackOpen && (
            <aside
              aria-label="Track"
              className={cn(
                panelClass,
                "space-y-2",
                side && "sticky self-start",
              )}
              style={side ? { top: PANEL_TOP } : undefined}
            >
              {track}
            </aside>
          )}
        </div>
      </div>
    </div>
  );
}

/** Opens or closes one of the panels; its glyph shows which side. */
export function PanelToggle({
  icon: Icon,
  label,
  meta,
  open,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  meta?: number;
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
          : "bg-tone-900/60 text-tone-400 ring-1 ring-inset ring-tone-800 hover:text-tone-100",
      )}
    >
      <Icon className={cn("size-3.5", !open && "opacity-70")} />
      {label}
      {meta !== undefined && (
        <span
          className={cn(
            "tabular-nums",
            open ? "text-tone-400" : "text-tone-500",
          )}
        >
          {meta}
        </span>
      )}
    </button>
  );
}

function useElementWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setWidth(Math.floor(el.clientWidth));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}
