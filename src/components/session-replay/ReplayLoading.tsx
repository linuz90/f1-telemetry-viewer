import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { TrackMapGeometry } from "../../analysis/trackMap";
import { useTrackMap } from "../../hooks/useTrackMap";
import { cn } from "../../utils/cn";
import { useLapHeaderSlot } from "../lap-telemetry/LapTelemetryFrame";
import "../lap-telemetry/cockpit/coach.css";
import { LoadingRegion, Skeleton } from "../ui/Skeleton";

/** The replay's parts, shared with the player so nothing moves as it opens. */
export const replayLayout = {
  grid: "grid min-h-0 gap-4 lg:flex-1 lg:py-4",
  withRail:
    "lg:grid-cols-[minmax(0,1fr)_18rem] xl:grid-cols-[minmax(0,1fr)_20rem] lg:grid-rows-[minmax(0,1fr)]",
  main: "flex min-h-0 min-w-0 flex-col gap-2 lg:gap-3",
  frame:
    "lap-coach flex min-h-0 flex-col overflow-hidden rounded-xl bg-canvas ring-1 ring-tone-800 lg:flex-1",
  view: "coach-view relative isolate min-h-52 max-lg:aspect-[16/10] lg:flex-1",
  rail: "flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl bg-canvas text-sm ring-1 ring-tone-800 max-lg:h-96",
};

const LAP_MS = 5000;
/** Places along the lap, evenly apart, so the car keeps one speed. */
const PLACES = 240;
/** What follows the car: each dot a little later and fainter than the last. */
const TAIL = Array.from({ length: 24 }, (_, i) => i);
const TAIL_GAP_MS = 15;

/** The circuit's outline, as shares of the box round it. */
function outline({ leftX, leftY, bounds: [x, y, w, h] }: TrackMapGeometry) {
  const n = leftX.length;
  const at = [0];
  for (let i = 1; i <= n; i++)
    at.push(
      at[i - 1] +
        Math.hypot(leftX[i % n] - leftX[i - 1], leftY[i % n] - leftY[i - 1]),
    );
  let k = 0;
  return Array.from({ length: PLACES }, (_, i) => {
    const wanted = (at[n] * i) / PLACES;
    while (at[k + 1] < wanted) k++;
    const t = (wanted - at[k]) / (at[k + 1] - at[k] || 1);
    const next = (k + 1) % n;
    return [
      (leftX[k] + t * (leftX[next] - leftX[k]) - x) / w,
      (leftY[k] + t * (leftY[next] - leftY[k]) - y) / h,
    ];
  });
}

/**
 * When each circuit first showed. A replay opens in steps, and each draws the
 * circuit anew: going by this, they all carry on with the same lap.
 */
const started = new WeakMap<TrackMapGeometry, number>();

/**
 * A car running laps of the circuit, over the picture until it is there. Only
 * transforms move, so it runs on while the page is busy building the scene.
 */
export function CircuitLoader({
  geometry,
  done = false,
}: {
  geometry: TrackMapGeometry | null | undefined;
  /** Fades out over whatever has loaded underneath. */
  done?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const places = useMemo(() => geometry && outline(geometry), [geometry]);
  const [gone, setGone] = useState(done);
  if (gone && !done) setGone(false);
  useLayoutEffect(() => {
    if (!geometry || !places || !box.current) return;
    const now = Number(document.timeline.currentTime ?? 0);
    const start = started.get(geometry) ?? now;
    started.set(geometry, start);
    const reveal = box.current.animate([{ opacity: 0 }, {}], {
      duration: 300,
      easing: "ease-out",
      fill: "backwards",
    });
    reveal.startTime = start;
    // Each dot's own box is a tenth of the circuit's.
    const lap = [...places, places[0]].map(([x, y]) => ({
      transform: `translate(${(x * 1000).toFixed(2)}%, ${(y * 1000).toFixed(2)}%)`,
    }));
    const runs = [...box.current.querySelectorAll("[data-dot]")].map(
      (dot, i) => {
        const run = dot.animate(lap, {
          duration: LAP_MS,
          iterations: Infinity,
          fill: "backwards",
        });
        run.startTime = start + i * TAIL_GAP_MS;
        return run;
      },
    );
    return () => [reveal, ...runs].forEach((run) => run.cancel());
  }, [geometry, places, gone]);
  if (gone) return null;
  const [, , w, h] = geometry?.bounds ?? [0, 0, 1, 1];
  return (
    <div
      aria-hidden
      className={cn(
        // On phones the instruments have a row of their own under the picture.
        "absolute inset-0 bottom-[calc(-1*var(--hud-height,0px))] grid place-items-center bg-canvas transition-opacity duration-300 ease-out",
        done && "pointer-events-none opacity-0",
      )}
      onTransitionEnd={() => setGone(done)}
    >
      {places && (
        <div
          ref={box}
          className="relative"
          style={{
            width: `min(56cqw, ${((56 * w) / h).toFixed(2)}cqh, 21rem)`,
            aspectRatio: `${w} / ${h}`,
          }}
        >
          <svg
            viewBox={`0 0 ${w} ${h}`}
            className="absolute inset-0 size-full overflow-visible"
          >
            <polygon
              points={places.map(([x, y]) => `${x * w},${y * h}`).join(" ")}
              fill="none"
              strokeWidth={2.5}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
              className="stroke-tone-700"
            />
          </svg>
          {TAIL.map((i) => (
            <span
              key={i}
              data-dot
              className="absolute top-0 left-0 size-1/10 motion-reduce:hidden"
            >
              <span
                className={cn(
                  "absolute -translate-1/2 rounded-full bg-tone-50",
                  i ? "size-[3px]" : "size-2",
                )}
                style={{ opacity: i ? 0.75 * (1 - i / TAIL.length) : 1 }}
              />
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** Holds still: the car is what moves. */
const quiet = "motion-safe:animate-none";
/** Pairs of names are never the same length. */
const NAMES = ["w-32", "w-44", "w-36", "w-40", "w-28"];

/**
 * The replay before its laps are here. Its steps (finding the recording, the
 * code, the timing) all show this one, and the player takes over in place.
 */
export function ReplayLoading({ track }: { track: string }) {
  const slot = useLapHeaderSlot();
  const geometry = useTrackMap(track || undefined);
  const controls = (
    <div className="flex h-9 items-center gap-2 lg:gap-3">
      <Skeleton className={cn(quiet, "h-9 max-w-60 max-lg:flex-1 lg:w-44")} />
      <Skeleton className={cn(quiet, "h-9 w-36")} />
    </div>
  );
  return (
    <LoadingRegion
      label="Opening the replay"
      immediate
      className={cn(replayLayout.grid, replayLayout.withRail)}
    >
      <div className={replayLayout.main}>
        {slot && createPortal(controls, slot)}
        <div className="lg:hidden">{controls}</div>
        <div className={replayLayout.frame}>
          <div className={replayLayout.view}>
            <CircuitLoader geometry={geometry} />
          </div>
        </div>
        <div className="space-y-2">
          <div className="flex h-8 items-center px-1.5">
            <Skeleton className={cn(quiet, "h-1 w-full rounded-full")} />
          </div>
          <div className="flex h-9 items-center justify-between">
            <Skeleton className={cn(quiet, "h-9 w-40")} />
            <Skeleton className={cn(quiet, "h-3 w-28")} />
          </div>
          <div className="flex h-4.5 items-center justify-between">
            <Skeleton className={cn(quiet, "h-3 w-36")} />
            <Skeleton className={cn(quiet, "h-3 w-16")} />
          </div>
        </div>
      </div>
      <div className={replayLayout.rail}>
        <div className="border-b border-tone-800 p-3">
          <Skeleton className={cn(quiet, "h-7")} />
        </div>
        <div className="min-h-0 flex-1 divide-y divide-tone-800/70 overflow-hidden">
          {Array.from({ length: 16 }, (_, i) => (
            <div key={i} className="space-y-2 px-3 py-3">
              <Skeleton className={cn(quiet, "h-2.5 w-24 rounded-sm")} />
              <Skeleton
                className={cn(quiet, "h-3 rounded-sm", NAMES[i % NAMES.length])}
              />
            </div>
          ))}
        </div>
      </div>
    </LoadingRegion>
  );
}
