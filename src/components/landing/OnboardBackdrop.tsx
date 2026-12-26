import { useEffect, useMemo, useRef, useState } from "react";
import still from "../../assets/landing/onboard.avif";
import stillSmall from "../../assets/landing/onboard-small.avif";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { cn } from "../../utils/cn";
import {
  VIEW_HALF_HEIGHT,
  VIEW_HALF_WIDTH,
} from "../lap-telemetry/cockpit/view";
import {
  createHoverStore,
  useHoverDistance,
  type HoverStore,
} from "../lap-telemetry/hoverStore";
import { LapHud } from "../lap-telemetry/LapHud";
import { useLapPlayback } from "../lap-telemetry/useLapPlayback";
import {
  LANDING_START_M,
  useLandingLap,
  type LandingLap,
} from "./useLandingLap";

/**
 * What the still shows either side and above, metres per metre ahead. Wider
 * and taller than any window, so one picture lines up with the live view in
 * all of them. `/ui-debug` takes a new one.
 */
export const STILL_HALF_WIDTH = 1.1;
export const STILL_HALF_HEIGHT = 0.886;

const savesData = () =>
  !!(navigator as { connection?: { saveData?: boolean } }).connection?.saveData;

/**
 * A lap of Spielberg at sunrise, chasing the ghost, behind the landing page's
 * pitch. A light still shows first and stays for good where the live
 * lap is unwanted (reduced motion, data saver) or can't draw; elsewhere the
 * lap loads after it and fades in on the same frame.
 */
export function OnboardBackdrop({
  paused,
  onLive,
  className,
}: {
  paused: boolean;
  /** Whether the live lap is on, so there is something to pause. */
  onLive: (live: boolean) => void;
  className?: string;
}) {
  const calm = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [stillShown, setStillShown] = useState(false);
  return (
    <div
      aria-hidden
      className={cn(
        "lap-coach pointer-events-none overflow-hidden bg-zinc-950 select-none",
        className,
      )}
    >
      {/* Not `coach-view`: on phones that moves the HUD out of the picture. */}
      <div className="absolute inset-0 [container-type:size]">
        <picture>
          <source media="(max-width: 639px)" srcSet={stillSmall} />
          <img
            src={still}
            alt=""
            fetchPriority="high"
            decoding="async"
            onLoad={() => setStillShown(true)}
            onError={() => setStillShown(true)}
            className={cn(
              "absolute top-1/2 left-1/2 max-w-none -translate-1/2 transition-opacity duration-300",
              !stillShown && "opacity-0",
            )}
            // The renderer fits its view the same way: by width in a window
            // that is narrow for it, by height in a wide one.
            style={{
              width: `min(${(STILL_HALF_WIDTH / VIEW_HALF_WIDTH) * 100}cqw, ${(STILL_HALF_WIDTH / VIEW_HALF_HEIGHT) * 100}cqh)`,
              aspectRatio: STILL_HALF_WIDTH / STILL_HALF_HEIGHT,
            }}
          />
        </picture>
        {stillShown && !calm && !savesData() && (
          <LiveLap paused={paused} onLive={onLive} />
        )}
      </div>
    </div>
  );
}

interface LiveProps {
  paused: boolean;
  onLive: (live: boolean) => void;
}

function LiveLap(props: LiveProps) {
  const lap = useLandingLap();
  return lap ? <Lap lap={lap} {...props} /> : null;
}

function Lap({ lap, paused, onLive }: LiveProps & { lap: LandingLap }) {
  const { series, sample, interval, createView } = lap;
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [store] = useState(() => {
    const created = createHoverStore();
    created.seek(LANDING_START_M);
    return created;
  });
  const [drawn, setDrawn] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [seen, setSeen] = useState(false);

  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) =>
      setSeen(entry.isIntersecting),
    );
    observer.observe(root.current!);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const el = canvas.current!;
    let view: ReturnType<typeof createView> | undefined;
    let settling = 0;
    const frame = () => sample(store.get() ?? 0);
    const draw = () => view?.draw(frame(), true, store.isPlaying());
    const resize = () => {
      if (!view || !el.clientWidth || !el.clientHeight) return;
      view.resize(el.clientWidth, el.clientHeight);
      draw();
      clearTimeout(settling);
      settling = window.setTimeout(() => {
        view?.tune(frame(), true, interval);
        draw();
        setDrawn(true);
      }, 100);
    };
    // The still behind it takes over again.
    const stop = () => {
      clearTimeout(settling);
      setDrawn(false);
      setRevealed(false);
      view?.dispose();
      view = undefined;
    };
    const observer = new ResizeObserver(resize);
    // After Strict Mode's trial mount.
    const id = requestAnimationFrame(() => {
      try {
        view = createView(el);
        resize();
        observer.observe(el);
      } catch {
        stop();
      }
    });
    const release = store.subscribe(draw);
    el.addEventListener("webglcontextlost", stop);
    return () => {
      cancelAnimationFrame(id);
      release();
      observer.disconnect();
      el.removeEventListener("webglcontextlost", stop);
      stop();
    };
  }, [sample, createView, interval, store]);

  const range = useMemo(
    (): [number, number] => [0, series.trackLengthM],
    [series],
  );
  useLapPlayback({
    store,
    grid: series.grid,
    time: series.laps[0].clock,
    range,
    loop: range,
  });
  // It holds the still's own frame until it has faded in over it.
  const playing = revealed && seen && !paused;
  useEffect(() => {
    store.setPlaying(playing);
  }, [store, playing]);
  useEffect(() => {
    onLive(drawn);
    return () => onLive(false);
  }, [onLive, drawn]);

  return (
    <div
      ref={root}
      data-live={drawn || undefined}
      onTransitionEnd={(event) => {
        if (event.target === event.currentTarget) setRevealed(drawn);
      }}
      className={cn(
        "absolute inset-0 transition-opacity duration-700",
        !drawn && "opacity-0",
      )}
    >
      <canvas ref={canvas} className="absolute inset-0 size-full" />
      <Hud lap={lap} store={store} />
    </div>
  );
}

function Hud({ lap, store }: { lap: LandingLap; store: HoverStore }) {
  const at = useHoverDistance(store) ?? 0;
  const frame = lap.sample(at);
  return (
    <LapHud
      frame={{ ...frame, speed: frame.car.speed }}
      series={lap.series}
      at={at}
      is2026
      movable={false}
    />
  );
}
