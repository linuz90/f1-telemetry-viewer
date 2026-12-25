import { useEffect, useLayoutEffect } from "react";
import { useLocation, useNavigationType } from "react-router-dom";
import { SCROLL_POSITIONS_STORAGE_KEY } from "../constants/storage";
import { readStoredString, writeStoredString } from "../utils/storage";

/**
 * Window scroll positions by history entry, so Back from a session lands on
 * the same spot in the log. The browser's own restoration runs before React
 * renders the previous page, so it is switched off and done here. A reload
 * keeps them: the page under Lap telemetry still has its place on Exit.
 */
const scrollPositions = readScrollPositions();
/** The first view of a visit opens at its top. Shared, so Back also works
 *  between the landing page and the pages under `Layout`. */
let loaded = false;

function readScrollPositions() {
  try {
    return new Map<string, number>(
      JSON.parse(
        readStoredString(SCROLL_POSITIONS_STORAGE_KEY, "session") ?? "[]",
      ),
    );
  } catch {
    return new Map<string, number>();
  }
}

/** For whatever owns a whole window: `Layout`, and the landing page. */
export function useScrollMemory() {
  const location = useLocation();
  const navigationType = useNavigationType();

  useEffect(() => {
    if ("scrollRestoration" in history) history.scrollRestoration = "manual";
    const save = () =>
      writeStoredString(
        SCROLL_POSITIONS_STORAGE_KEY,
        JSON.stringify([...scrollPositions]),
        "session",
      );
    window.addEventListener("pagehide", save);
    return () => window.removeEventListener("pagehide", save);
  }, []);

  // A layout effect, so the entry being left stops listening before the
  // scroll to the top below could overwrite its place.
  useLayoutEffect(() => {
    const remember = () => scrollPositions.set(location.key, window.scrollY);
    const saved = scrollPositions.get(location.key);
    let frame = 0;
    let release = () => {};
    if (loaded && navigationType === "POP" && saved != null) {
      // The page may still be loading, as after a reload inside Lap telemetry:
      // it goes back to its place once it is tall enough, unless the reader
      // has moved on by then.
      const growth = new ResizeObserver(() => {
        window.scrollTo(0, saved);
        if (Math.abs(window.scrollY - saved) < 1) release();
      });
      const taken = ["wheel", "touchstart", "keydown", "pointerdown"] as const;
      release = () => {
        cancelAnimationFrame(frame);
        growth.disconnect();
        for (const type of taken) window.removeEventListener(type, release);
      };
      for (const type of taken)
        window.addEventListener(type, release, { passive: true });
      // Two frames: the restored page may grow its log after the first paint.
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => growth.observe(document.body));
      });
    } else {
      if (navigationType !== "REPLACE") window.scrollTo(0, 0);
      remember();
    }
    loaded = true;
    window.addEventListener("scroll", remember, { passive: true });
    return () => {
      release();
      window.removeEventListener("scroll", remember);
    };
  }, [location.key, navigationType]);
}
