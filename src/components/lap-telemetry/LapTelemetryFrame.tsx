import { ArrowLeft, Check, ChevronDown, PanelTop } from "lucide-react";
import {
  createContext,
  useContext,
  type CSSProperties,
  type RefObject,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  Link,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import {
  LAP_FOCUS_QUERY_PARAM,
  LAPS_QUERY_PARAM,
} from "../../analysis/lapTelemetrySelection";
import {
  INCIDENT_QUERY_PARAM,
  LAP_KIND_QUERY_PARAM,
  SESSION_TAB_QUERY_PARAM,
} from "../../constants/routes";
import { cn } from "../../utils/cn";
import { getTrackDisplayName, getTrackId } from "../../utils/tracks";
import { TrackFlag } from "../TrackFlag";
import { buttonVariants } from "../ui/Button";
import { Menu, MenuLinkItem, MenuPopup, MenuTrigger } from "../ui/Menu";
import { ScrollArea } from "../ui/ScrollArea";

/**
 * History state for a link or tab that opens Lap telemetry over its own page:
 * Exit then goes back to that page as it was. Without it (a shared link, a
 * link from another page), Exit opens the page's first tab.
 */
export const LAP_TELEMETRY_ENTRY = { lapTelemetryOverPage: true };

function useExit(exitTo?: string, replay?: boolean) {
  const location = useLocation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  return () => {
    if (location.state?.lapTelemetryOverPage) return navigate(-1);
    if (exitTo) return navigate(exitTo);
    const next = new URLSearchParams(params);
    for (const key of [
      SESSION_TAB_QUERY_PARAM,
      LAP_KIND_QUERY_PARAM,
      LAPS_QUERY_PARAM,
      LAP_FOCUS_QUERY_PARAM,
    ])
      next.delete(key);
    if (replay)
      for (const key of [
        INCIDENT_QUERY_PARAM,
        "time",
        "car",
        "camera",
        "orbit",
      ])
        next.delete(key);
    setParams(next, { replace: true });
  };
}

/** Where the laps put their verdict in the header, once they are compared. */
const LapHeaderSlotContext = createContext<HTMLElement | null>(null);
export const useLapHeaderSlot = () => useContext(LapHeaderSlotContext);

interface TrackOption {
  id: string;
  onboard: boolean;
  /** No lap is recorded here, only the built-in reference. */
  referenceOnly: boolean;
  to: string;
}

function LapTrackTitle({
  track,
  detail,
  tracks,
}: {
  track: string;
  detail?: string;
  tracks?: readonly TrackOption[];
}) {
  const location = useLocation();
  const current = getTrackId(track);
  const canSwitch = tracks?.some(({ id }) => id !== current);
  const title = (
    <>
      <span className="flex items-center gap-2 text-sm font-semibold text-tone-50">
        <TrackFlag track={track} className="shrink-0" />
        <span className="truncate">{getTrackDisplayName(track)}</span>
        {(canSwitch || !tracks) && (
          <ChevronDown
            aria-hidden
            className={cn(
              "size-3.5 shrink-0 text-tone-400",
              !tracks && "opacity-50",
            )}
          />
        )}
      </span>
      <span className="block truncate text-2xs text-tone-500">
        {detail ?? "Lap telemetry"}
      </span>
    </>
  );
  if (!tracks || !canSwitch) return <h1 className="min-w-0">{title}</h1>;
  return (
    <Menu>
      <h1 className="min-w-0">
        <MenuTrigger
          aria-label={`Switch track, ${getTrackDisplayName(track)}`}
          className="-mx-1.5 block max-w-[calc(100%+0.75rem)] rounded-lg px-1.5 py-0.5 text-left outline-none transition-colors hover:bg-tone-800 focus-visible:ring-2 focus-visible:ring-tone-600 data-popup-open:bg-tone-800 max-lg:-my-1.5 max-lg:min-h-12"
        >
          {title}
        </MenuTrigger>
      </h1>
      <MenuPopup
        aria-label="Tracks with laps"
        className="max-h-[min(34rem,var(--available-height))] w-68"
      >
        {tracks.map(({ id, onboard, referenceOnly, to }) => {
          const active = id === current;
          const name = getTrackDisplayName(id);
          return (
            <MenuLinkItem
              key={id}
              label={name}
              render={
                <Link
                  to={active ? location : to}
                  replace
                  state={location.state}
                />
              }
              aria-current={active ? "page" : undefined}
              className="gap-2.5 text-sm text-tone-200 max-lg:min-h-12"
            >
              <TrackFlag track={id} className="shrink-0" />
              <span className="flex-1 truncate">{name}</span>
              {referenceOnly && (
                <span className="text-2xs text-tone-500">Reference</span>
              )}
              {onboard && (
                <PanelTop
                  aria-label="Circuit supports Onboard"
                  className="size-3.5 text-tone-400"
                >
                  <title>Circuit supports Onboard</title>
                </PanelTop>
              )}
              <span className="size-3.5">
                {active && (
                  <Check aria-hidden className="size-3.5 text-active" />
                )}
              </span>
            </MenuLinkItem>
          );
        })}
      </MenuPopup>
    </Menu>
  );
}

/**
 * Lap telemetry's own window. It covers the app, top bar, page header and
 * tabs included, and works like an app of its own: a header with the way
 * out, the laps and the gap between them, over the workspace, which
 * `LapPanels` fits to the window. The page stays mounted behind it. The header
 * holds still from `lg` up; on smaller screens only the row with Exit does,
 * since the lap chips would take half a phone. It starts at the app root's
 * left edge, not the window's: Pits n' Giggles pins its own sidebar beside it.
 */
export function LapTelemetryFrame({
  track,
  replay,
  tracks,
  detail,
  exitTo,
  leading,
  summary,
  action,
  children,
}: {
  replay?: boolean;
  /** Exporter track name, for the title and flag. */
  track: string;
  tracks?: readonly TrackOption[];
  /** What the laps belong to, under the track's name. */
  detail?: string;
  /** Where Exit goes when no page is behind, as with a track's laps alone. */
  exitTo?: string;
  /** Picks where the laps come from, such as qualifying or race. */
  leading?: ReactNode;
  /** The lap chips. */
  summary?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const left = useSyncExternalStore(
    subscribeToResize,
    () => appRoot().getBoundingClientRect().left,
    () => 0,
  );
  const exit = useExit(exitTo, replay);
  const name = replay ? "Session replay" : "Lap telemetry";
  useLapFullScreen(true, ref);

  return (
    <div
      ref={ref}
      role="region"
      aria-label={name}
      tabIndex={-1}
      // It opens in one step, with no fade: the page behind has just dropped
      // the tab it was on, and would show through half empty.
      className="fixed inset-0 z-50 m-0 overflow-y-auto overscroll-contain bg-tone-900 outline-none lg:flex lg:flex-col lg:overflow-hidden"
      // Drive, inside, starts at the same edge.
      style={{ left, "--lap-window-left": `${left}px` } as CSSProperties}
    >
      <header className="max-lg:contents lg:flex lg:shrink-0 lg:items-center lg:gap-4 lg:border-b lg:border-tone-800 lg:bg-canvas lg:px-4 lg:py-2">
        <div className="flex shrink-0 items-center gap-3 max-lg:sticky max-lg:top-0 max-lg:z-30 max-lg:border-b max-lg:border-tone-800 max-lg:bg-canvas max-lg:px-4 max-lg:py-2">
          <button
            type="button"
            onClick={exit}
            title={`Exit ${name}`}
            className={cn(
              buttonVariants({ variant: "secondary", size: "sm" }),
              "h-9 pl-2.5",
            )}
          >
            <ArrowLeft className="size-3.5" />
            Exit
          </button>
          <LapTrackTitle
            track={track}
            detail={detail}
            tracks={replay ? [] : tracks}
          />
        </div>
        <div
          className={cn(
            "flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-3 max-lg:px-4 max-lg:pt-4",
            replay && "max-lg:hidden",
          )}
        >
          {leading}
          {summary}
          {/* Wide enough for the gap itself: it wraps before it is cut off. */}
          <div ref={setSlot} className="min-w-36 flex-1 empty:hidden" />
          {action && <div className="ml-auto shrink-0">{action}</div>}
        </div>
      </header>
      <ScrollArea
        tone="subtle"
        className={cn(
          "space-y-4 px-4 pt-4 pb-6 max-lg:overflow-visible lg:min-h-0 lg:flex-1 lg:overscroll-contain lg:py-0",
          replay && "lg:flex lg:flex-col",
        )}
      >
        <LapHeaderSlotContext.Provider value={slot}>
          {children}
        </LapHeaderSlotContext.Provider>
      </ScrollArea>
    </div>
  );
}

/** Where the app renders; the document when mounted elsewhere, as in tests. */
function appRoot(): HTMLElement {
  return document.getElementById("root") ?? document.documentElement;
}

function subscribeToResize(listener: () => void) {
  const observer = new ResizeObserver(listener);
  observer.observe(appRoot());
  window.addEventListener("resize", listener);
  return () => {
    observer.disconnect();
    window.removeEventListener("resize", listener);
  };
}

/** Drive covers the window that covers the page, and they can close together. */
let covers = 0;
let pageOverflow = "";

/**
 * Covers the app with the element at `ref`: the page behind stops scrolling
 * and goes inert, and focus moves in, then back to what opened it, or to the
 * page's tabs when that is gone (a link inside the tab the window replaced).
 */
export function useLapFullScreen(
  full: boolean,
  ref: RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    if (!full) return;
    // The page behind keeps its place instead of scrolling under the card.
    const root = document.documentElement;
    if (covers++ === 0) {
      pageOverflow = root.style.overflow;
      root.style.overflow = "hidden";
    }
    const opener = document.activeElement;
    const focus = !ref.current?.contains(opener);
    // The page under the card is out of reach while it covers it, for Tab
    // and screen readers alike: every branch of the app beside the card's
    // own ancestors goes inert, including one the page mounts meanwhile,
    // such as the lap picker an import adds. Menus and dialogs portal
    // outside the app root, so they still work.
    const app = document.getElementById("root");
    const path = new Set<Element>();
    for (
      let node: Element | null = ref.current;
      node && node !== app;
      node = node.parentElement
    )
      path.add(node);
    const parents = [...path].flatMap((node) => node.parentElement ?? []);
    const covered: Element[] = [];
    const cover = (parent: Element) => {
      for (const child of parent.children) {
        if (path.has(child) || child.hasAttribute("inert")) continue;
        child.setAttribute("inert", "");
        covered.push(child);
      }
    };
    parents.forEach(cover);
    const observer = new MutationObserver((records) =>
      records.forEach((record) => cover(record.target as Element)),
    );
    for (const parent of parents) observer.observe(parent, { childList: true });
    if (focus) ref.current?.focus({ preventScroll: true });
    return () => {
      if (--covers === 0) root.style.overflow = pageOverflow;
      observer.disconnect();
      for (const element of covered) element.removeAttribute("inert");
      if (!focus) return;
      const back =
        opener?.isConnected && opener !== document.body
          ? opener
          : document.querySelector('[role="tab"][aria-selected="true"]');
      if (back instanceof HTMLElement) back.focus({ preventScroll: true });
    };
  }, [full, ref]);
}
