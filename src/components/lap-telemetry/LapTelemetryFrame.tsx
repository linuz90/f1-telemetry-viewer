import { Maximize2, Minimize2 } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  type RefObject,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { LAP_TELEMETRY_ANCHOR } from "../../analysis/lapTelemetrySelection";
import { cn } from "../../utils/cn";
import { buttonVariants } from "../ui/Button";
import { scrollBelowPageTabsClass } from "../ui/pageTabs";
import { Panel } from "../ui/Panel";

/** Past this a line of traces is too long to read across. */
const FULL_BLEED_MAX_PX = 2560;

/**
 * What the frame hands the laps' own top row once they are shown: the
 * source picker on its left, the frame's actions and full screen on its
 * right, so the workspace opens on one row instead of a title over it.
 */
interface LapFrameChrome {
  leading?: ReactNode;
  controls: ReactNode;
}
const LapFrameChromeContext = createContext<LapFrameChrome | null>(null);
export const useLapFrameChrome = () => useContext(LapFrameChromeContext);

/**
 * The Lap telemetry workspace. It has no title, since the tab names it. On
 * the page it runs past the page column out to the app's gutters, since
 * traces read better long. Full screen, it covers the app, page header and
 * tabs included, and scrolls on its own. Both are the same elements
 * restyled, so the laps' zoom and picked tip survive the switch. The app is
 * measured by its root, not the window: Pits n' Giggles pins its own sidebar
 * beside it.
 */
export function LapTelemetryFrame({
  leading,
  summary,
  action,
  canExpand = false,
  children,
}: {
  /** Picks where the laps come from, such as qualifying or race. */
  leading?: ReactNode;
  /** The lap chips, beside the source picker until the laps draw them. */
  summary?: ReactNode;
  action?: ReactNode;
  /**
   * Laps are shown: offer full screen, and let their top row carry the
   * frame's controls (`useLapFrameChrome`).
   */
  canExpand?: boolean;
  children: ReactNode;
}) {
  const [full, setFull] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  /**
   * How far the card's own scroll fell short of the page's on the way in:
   * it cannot scroll above the card's top or past its end.
   */
  const entryShift = useRef(0);
  const appWidth = useSyncExternalStore(
    subscribeToResize,
    () => appRoot().clientWidth,
    () => 0,
  );
  const appLeft = useSyncExternalStore(
    subscribeToResize,
    () => appRoot().getBoundingClientRect().left,
    () => 0,
  );

  // What is in view stays where it is: the card's own scroll takes over
  // from the page's, and hands it back on the way out, so leaving without
  // scrolling puts the page back exactly. Full screen opens like a modal, a
  // quick fade up from just under full size; it closes at once, so the page
  // is never seen at its old scroll.
  const switchTo = (next: boolean) => {
    const frame = ref.current;
    if (!frame) return;
    const offset = next
      ? -frame.getBoundingClientRect().top
      : frame.scrollTop - entryShift.current;
    flushSync(() => setFull(next));
    if (!next) {
      window.scrollTo({
        top: window.scrollY + frame.getBoundingClientRect().top + offset,
        behavior: "instant",
      });
      return;
    }
    frame.scrollTop = offset;
    entryShift.current = frame.scrollTop - offset;
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      frame.animate(
        [
          { opacity: 0, transform: "scale(0.98)" },
          { opacity: 1, transform: "none" },
        ],
        { duration: 180, easing: "cubic-bezier(0.23, 1, 0.32, 1)" },
      );
    }
  };

  const exit = useCallback(() => switchTo(false), []);
  useLapFullScreen(full, ref, exit);

  // On the page, equal negative margins centre the card on the app, since
  // the page column is centred; the root's client width leaves out a classic
  // scrollbar, where 100vw would count it.
  const gutter = appWidth >= 640 ? 24 : 16;
  const width = Math.min(appWidth - 2 * gutter, FULL_BLEED_MAX_PX);
  // Full screen drops the margin the page's `space-y` gives the card, which
  // would leave a strip of page under it.
  const style: CSSProperties = full
    ? ({
        "--lap-sticky-top": "0px",
        margin: 0,
        left: appLeft,
      } as CSSProperties)
    : appWidth > 0
      ? { width, marginInline: `calc((100% - ${width}px) / 2)` }
      : {};

  const hosted = canExpand || full;
  const controls = (
    <span className="ml-auto flex shrink-0 items-center gap-2">
      {action}
      <button
        type="button"
        onClick={() => switchTo(!full)}
        title={full ? "Exit full screen (Esc)" : "Full screen"}
        aria-label={full ? "Exit full screen" : "Full screen"}
        className={buttonVariants({ variant: "ghost", size: "icon" })}
      >
        {full ? (
          <Minimize2 className="size-4" />
        ) : (
          <Maximize2 className="size-4" />
        )}
      </button>
    </span>
  );

  return (
    <div
      ref={ref}
      className={cn(
        full && "fixed inset-0 z-50 overflow-y-auto overscroll-contain",
      )}
      style={style}
    >
      <Panel
        id={LAP_TELEMETRY_ANCHOR}
        className={cn(
          "space-y-4",
          full ? "min-h-full rounded-none ring-0" : scrollBelowPageTabsClass,
        )}
      >
        {hosted ? (
          <LapFrameChromeContext.Provider value={{ leading, controls }}>
            {children}
          </LapFrameChromeContext.Provider>
        ) : (
          <>
            {(leading || summary || action) && (
              <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
                {leading}
                {summary}
                {action && <span className="ml-auto">{action}</span>}
              </div>
            )}
            {children}
          </>
        )}
      </Panel>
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

export function useLapFullScreen(
  full: boolean,
  ref: RefObject<HTMLElement | null>,
  exit: () => void,
) {
  useEffect(() => {
    if (!full) return;
    // The page behind keeps its place instead of scrolling under the card.
    const root = document.documentElement;
    const overflow = root.style.overflow;
    root.style.overflow = "hidden";
    // Esc leaves full screen only when nothing else claimed it, such as a
    // menu closing or the traces' zoom resetting, so the check waits until
    // every listener has run.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setTimeout(() => {
        if (!event.defaultPrevented) exit();
      });
    };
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
    window.addEventListener("keydown", onKeyDown);
    return () => {
      root.style.overflow = overflow;
      window.removeEventListener("keydown", onKeyDown);
      observer.disconnect();
      for (const element of covered) element.removeAttribute("inert");
    };
  }, [full, ref, exit]);
}
