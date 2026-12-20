import { useLayoutEffect, useRef, useState } from "react";

/** Live content width of an element, so SVG charts draw at real pixels.
 *  `min` keeps a chart's scales sane while it lays out; a measure for
 *  fitting labels passes 0 to get the true width. */
export function useElementWidth<T extends HTMLElement>(
  fallback = 720,
  min = 240,
) {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setWidth(Math.max(min, Math.round(el.clientWidth)));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [min]);
  return [ref, width] as const;
}
