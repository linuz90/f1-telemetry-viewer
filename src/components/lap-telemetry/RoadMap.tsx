import { Crosshair, Maximize, Minus, Plus } from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  valueAt,
  type LapSeriesSet,
  type LapTip,
} from "../../analysis/lapTelemetryAnalysis";
import {
  headingBetween,
  roadAt,
  rotatePoint,
  stretchBox,
  type LapLine,
  type MapBox,
  type TrackMapGeometry,
  type TrackMarkers,
} from "../../analysis/trackMap";
import type { LabFlags } from "../../lab/flags";
import { cn } from "../../utils/cn";
import type { HoverStore } from "./hoverStore";
import { layerLegend, type MapLayer } from "./mapLayers";
import {
  Cursors,
  Furniture,
  LapLines,
  Road,
  RoadStretch,
  StartLine,
  TipStretches,
  type Drawn,
} from "./RoadMapLayers";
import type { SlotLap } from "./types";

// --- Tuning ------------------------------------------------------------------

/** Room around the whole circuit, for labels that sit off the road. */
const WHOLE_PAD_M = 70;
/** The closest the view zooms: about four car lengths across. */
const MIN_VIEW_M = 40;
const WHEEL_ZOOM = 0.85;
const BUTTON_ZOOM = 0.6;
const VIEW_TWEEN_MS = 260;
/**
 * Below this many pixels per metre the road is a few pixels wide, too narrow
 * to tell two lines apart, so the laps are drawn side by side along its
 * centre instead of on their recorded lines.
 */
const DRIVEN_LINE_MIN_PX_PER_M = 0.8;
/** The inset is small and already framed on one corner, so it shows them sooner. */
const INSET_DRIVEN_LINE_MIN_PX_PER_M = 0.45;
/** White lines appear once the road is wide enough to hold them. */
const EDGE_MIN_PX_PER_M = 0.7;
/** The pointer scrubs the lap when it is within this of the road. */
const SCRUB_RANGE_PX = 36;

type Variant = "side" | "inset" | "view";

/** Grow a box to an aspect ratio (width / height) around its centre. */
function fitBox(box: MapBox, aspect: number): MapBox {
  const [x, y, w, h] = box;
  if (w / h > aspect) {
    const height = w / aspect;
    return [x, y - (height - h) / 2, w, height];
  }
  const width = h * aspect;
  return [x - (width - w) / 2, y, width, h];
}

function useElementSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      setSize({
        width: Math.round(entry.contentRect.width),
        height: Math.round(entry.contentRect.height),
      });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, size] as const;
}

/** The centre line and the unit vector across the road, at every grid point. */
function useCentre(
  geometry: TrackMapGeometry,
  grid: Float64Array,
  trackLengthM: number,
) {
  return useMemo(() => {
    const n = grid.length;
    const x = new Float32Array(n);
    const y = new Float32Array(n);
    const nx = new Float32Array(n);
    const ny = new Float32Array(n);
    for (let i = 0; i < n; i += 1) {
      const road = roadAt(geometry, grid[i] / trackLengthM);
      x[i] = (road.leftX + road.rightX) / 2;
      y[i] = (road.leftY + road.rightY) / 2;
      nx[i] = (road.rightX - road.leftX) / (road.widthM || 1);
      ny[i] = (road.rightY - road.leftY) / (road.widthM || 1);
    }
    return { x, y, nx, ny };
  }, [geometry, grid, trackLengthM]);
}

export interface RoadMapProps {
  geometry: TrackMapGeometry;
  /** Corners, boards and zones; drawn where `flags.mapFurniture` allows. */
  markers?: TrackMarkers;
  series: LapSeriesSet;
  slots: readonly SlotLap[];
  /** One per series lap, in the same order. */
  lines: readonly LapLine[];
  tips: readonly LapTip[];
  /** A stretch to light up on the road, whatever the layer: a hovered row. */
  highlight?: { from: number; to: number } | null;
  activeTipId: string | null;
  onSelectTip: (tip: LapTip | null) => void;
  onHoverTip: (tip: LapTip | null) => void;
  hoverStore: HoverStore;
  sectorStarts?: [number, number];
  layer: MapLayer;
  /** The stretch to frame; without one the whole circuit is. */
  focus?: { from: number; to: number } | null;
  /** "side" beside the tips, "inset" its close-up, "view" the Map view's main surface. */
  variant: Variant;
  flags: LabFlags;
  is2026: boolean;
  className?: string;
  /** Width over height, for a map whose height should follow its width. */
  aspect?: number;
}

/**
 * The circuit drawn from the game's own road: both white lines, to scale.
 * Laps run on it along their recorded positions once the view is close enough
 * to tell them apart, and as two lanes along the road before that. Moving the
 * pointer along the road scrubs the lap, the same cursor the traces share.
 */
export function RoadMap({
  geometry,
  markers,
  series,
  slots,
  lines,
  tips,
  highlight,
  activeTipId,
  onSelectTip,
  onHoverTip,
  hoverStore,
  sectorStarts,
  layer,
  focus,
  variant,
  flags,
  is2026,
  className,
  aspect: fixedAspect,
}: RoadMapProps) {
  const interactive = variant === "view";
  const [containerRef, size] = useElementSize<HTMLDivElement>();
  const svgRef = useRef<SVGSVGElement>(null);
  const { trackLengthM, grid } = series;
  const centre = useCentre(geometry, grid, trackLengthM);

  const whole = useMemo<MapBox>(() => {
    const [x, y, w, h] = geometry.bounds;
    return [
      x - WHOLE_PAD_M,
      y - WHOLE_PAD_M,
      w + 2 * WHOLE_PAD_M,
      h + 2 * WHOLE_PAD_M,
    ];
  }, [geometry]);
  // The inset can be turned so the lap runs left to right, the way the
  // traces read; then the driver's left is at the top, as in the Line lane.
  const rotation = useMemo(
    () =>
      variant === "inset" && flags.closeUpRotate && focus
        ? headingBetween(
            geometry,
            focus.from / trackLengthM,
            focus.to / trackLengthM,
          )
        : 0,
    [
      variant,
      flags.closeUpRotate,
      focus?.from,
      focus?.to,
      geometry,
      trackLengthM,
    ],
  );
  const rotationDeg = (rotation * 180) / Math.PI;
  const target = useMemo<MapBox>(
    () =>
      focus
        ? stretchBox(
            geometry,
            focus.from / trackLengthM,
            focus.to / trackLengthM,
            flags.closeUpSpan,
            rotation,
          )
        : whole,
    [
      focus?.from,
      focus?.to,
      geometry,
      trackLengthM,
      whole,
      flags.closeUpSpan,
      rotation,
    ],
  );

  // The view is the box on screen before it is fitted to the element's shape.
  const [view, setView] = useState<MapBox>(target);
  const viewRef = useRef(view);
  viewRef.current = view;
  const animation = useRef(0);
  const [follow, setFollow] = useState(false);
  useEffect(() => {
    cancelAnimationFrame(animation.current);
    setFollow(false);
    // A turned view has no path to glide along between two headings.
    if (variant === "inset") {
      setView(target);
      return;
    }
    // A new stretch to frame glides there, so the eye keeps its bearings.
    const from = viewRef.current;
    const started = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - started) / VIEW_TWEEN_MS);
      const eased = 1 - (1 - t) ** 3;
      setView(
        from.map((value, i) => value + (target[i] - value) * eased) as MapBox,
      );
      if (t < 1) animation.current = requestAnimationFrame(step);
    };
    animation.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(animation.current);
  }, [target, variant]);

  const aspect =
    size.width > 0 && size.height > 0 ? size.width / size.height : 1;
  const box = fitBox(view, aspect);
  const pxPerM = size.width > 0 ? size.width / box[2] : 0;
  const px = (pixels: number) => (pxPerM > 0 ? pixels / pxPerM : pixels);

  const setUserView = (next: MapBox) => {
    cancelAnimationFrame(animation.current);
    setView(next);
  };
  /** Zoom by `k` (under 1 closes in) keeping `point` where it is on screen. */
  const zoomAbout = (point: [number, number], k: number) => {
    const [x, y, w, h] = box;
    // The widest the view gets is the whole circuit fitted to this element.
    const widest = fitBox(whole, aspect)[2];
    const width = Math.min(Math.max(w * k, MIN_VIEW_M), widest);
    if (width >= widest) {
      setFollow(false);
      setUserView(whole);
      return;
    }
    const scale = width / w;
    setUserView([
      point[0] - (point[0] - x) * scale,
      point[1] - (point[1] - y) * scale,
      w * scale,
      h * scale,
    ]);
  };
  const toMap = (clientX: number, clientY: number): [number, number] => {
    const rect = svgRef.current!.getBoundingClientRect();
    // Back out of the turned view into the map frame.
    return rotatePoint(
      box[0] + ((clientX - rect.left) / rect.width) * box[2],
      box[1] + ((clientY - rect.top) / rect.height) * box[3],
      -rotation,
    );
  };

  // Wheel zoom needs a non-passive listener to keep the page from scrolling.
  // By default only a pinch (ctrl + wheel) zooms, so a wheel still scrolls
  // past the map.
  const wheelState = useRef({ zoomAbout, toMap, plain: flags.mapWheelZoom });
  wheelState.current = { zoomAbout, toMap, plain: flags.mapWheelZoom };
  const mounted = size.width > 0;
  useEffect(() => {
    const element = svgRef.current;
    if (!element || !interactive) return;
    const onWheel = (event: WheelEvent) => {
      const state = wheelState.current;
      if (!state.plain && !event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      state.zoomAbout(
        state.toMap(event.clientX, event.clientY),
        event.deltaY < 0 ? WHEEL_ZOOM : 1 / WHEEL_ZOOM,
      );
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
    // The svg mounts once the container has been measured.
  }, [interactive, mounted]);

  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  /** Lap distance of the road nearest a pointer, when it is close enough to mean it. */
  const distanceNear = (clientX: number, clientY: number): number | null => {
    const [mx, my] = toMap(clientX, clientY);
    let best = Infinity;
    let index = -1;
    for (let i = 0; i < centre.x.length; i += 1) {
      const d2 = (centre.x[i] - mx) ** 2 + (centre.y[i] - my) ** 2;
      if (d2 < best) {
        best = d2;
        index = i;
      }
    }
    return index >= 0 && Math.sqrt(best) <= px(SCRUB_RANGE_PX)
      ? grid[index]
      : null;
  };
  const onPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.button !== 0) return;
    drag.current = { x: event.clientX, y: event.clientY, moved: false };
  };
  const onPointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    // A press released outside the map never reported its release here.
    if (drag.current && !(event.buttons & 1)) drag.current = null;
    const start = drag.current;
    if (start && interactive) {
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      if (!start.moved) {
        if (Math.hypot(dx, dy) < 4) return;
        // Captured only once it is a pan, so a plain click still reaches the
        // tip under the pointer.
        event.currentTarget.setPointerCapture(event.pointerId);
      }
      drag.current = { x: event.clientX, y: event.clientY, moved: true };
      setFollow(false);
      setUserView([box[0] - px(dx), box[1] - px(dy), box[2], box[3]]);
      return;
    }
    hoverStore.set(distanceNear(event.clientX, event.clientY));
  };
  const onPointerUp = (event: ReactPointerEvent<SVGSVGElement>) => {
    const start = drag.current;
    drag.current = null;
    if (!start || start.moved) return;
    // A click on a tip selects it; that is not also a seek.
    if ((event.target as Element).closest("[data-tip]")) return;
    // A plain click parks the playback head there, as on the traces.
    const distance = distanceNear(event.clientX, event.clientY);
    if (distance !== null) hoverStore.seek(distance);
  };

  // Laps as drawn at this zoom: on their recorded line, or as a lane.
  const zoomedIn =
    pxPerM >=
    (variant === "inset"
      ? INSET_DRIVEN_LINE_MIN_PX_PER_M
      : DRIVEN_LINE_MIN_PX_PER_M);
  const laneOffsetM =
    series.laps.length > 1
      ? px(Math.min(flags.mapLineWidth, variant === "view" ? 6 : 2) * 0.75)
      : 0;
  // Rounded so a pan or a small zoom step does not rebuild every path.
  const laneKey = Math.round(laneOffsetM * 4) / 4;
  const drawn = useMemo<Drawn[]>(
    () =>
      series.laps.map((_, index) => {
        const line = lines[index];
        if (line?.recorded && zoomedIn) {
          return { x: line.x, y: line.y, driven: true };
        }
        const offset = index === 0 ? -laneKey : laneKey;
        const n = centre.x.length;
        const x = new Float32Array(n);
        const y = new Float32Array(n);
        for (let i = 0; i < n; i += 1) {
          x[i] = centre.x[i] + centre.nx[i] * offset;
          y[i] = centre.y[i] + centre.ny[i] * offset;
        }
        return { x, y, driven: false };
      }),
    [series.laps, lines, zoomedIn, laneKey, centre],
  );

  // The path lap A's dot is drawn on, which at close zoom is its own line.
  const cursorLine = layer === "time" ? centre : (drawn[0] ?? centre);
  // Follow keeps lap A's cursor in the middle of a zoomed view. Subscribed
  // here rather than read with a hook, so the map only re-renders on every
  // cursor move while it is actually following. It runs again when the dot's
  // path changes (another layer, another zoom), so the view re-centres then.
  useEffect(() => {
    if (!follow) return;
    const centreOnCursor = () => {
      const distance = hoverStore.get();
      if (distance === null) return;
      const current = viewRef.current;
      setView([
        valueAt(grid, cursorLine.x, distance) - current[2] / 2,
        valueAt(grid, cursorLine.y, distance) - current[3] / 2,
        current[2],
        current[3],
      ]);
    };
    // A cursor already parked is followed at once, not on its next move.
    centreOnCursor();
    return hoverStore.subscribe(centreOnCursor);
  }, [follow, hoverStore, grid, cursorLine]);

  const activeTip = tips.find((tip) => tip.id === activeTipId);
  const highlightIsActiveTip =
    layer === "time" &&
    !!highlight &&
    activeTip?.from === highlight.from &&
    activeTip?.to === highlight.to;

  const speedRange = useMemo<[number, number]>(() => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const lap of series.laps) {
      for (const value of lap.channels.speed) {
        lo = Math.min(lo, value);
        hi = Math.max(hi, value);
      }
    }
    return [lo, hi];
  }, [series.laps]);

  // Only modes a lap recorded, which are the ones the map draws.
  const usedModes = useMemo(() => {
    const modes = new Set<number>();
    for (const lap of series.laps) {
      if (!lap.ersRecorded.mode) continue;
      for (const mode of lap.channels.ersMode) modes.add(Math.round(mode));
    }
    return modes;
  }, [series.laps]);
  const legend = layerLegend(layer, is2026, speedRange, usedModes);
  const anyRecorded = lines.some((line) => line.recorded);
  const anySimulated = lines.some((line) => line.simulated);
  const modeMissing =
    layer === "deploy" && series.laps.some((lap) => !lap.ersRecorded.mode);
  const allDriven = drawn.every((entry) => entry.driven);
  const showFurniture = flags.mapFurniture && variant !== "side";
  const note =
    layer === "time"
      ? null
      : !anyRecorded
        ? "Lanes, not driven lines: no car position recorded"
        : !allDriven
          ? zoomedIn
            ? "The lane is a lap without car position"
            : "Zoom in for the driven lines"
          : anySimulated
            ? "Simulated lines, not recorded ones"
            : null;

  const lineWidth =
    variant === "view" ? flags.mapLineWidth : Math.min(flags.mapLineWidth, 2);

  return (
    <div className={cn("flex flex-col select-none", className)}>
      <div
        ref={containerRef}
        className="relative min-h-0 flex-1 overflow-hidden"
        style={fixedAspect ? { aspectRatio: fixedAspect } : undefined}
      >
        {size.width > 0 && (
          <svg
            ref={svgRef}
            viewBox={box.map((value) => value.toFixed(2)).join(" ")}
            width={size.width}
            height={size.height}
            role="img"
            aria-label="Track map"
            className={cn(
              // Vertical swipes still scroll the page past the map.
              "block touch-pan-y",
              interactive
                ? "cursor-grab active:cursor-grabbing"
                : "cursor-crosshair",
            )}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={() => (drag.current = null)}
            onPointerLeave={() => {
              // An uncaptured press that leaves is over; a captured pan keeps
              // reporting here until it is released.
              if (drag.current && !drag.current.moved) drag.current = null;
              if (!drag.current) hoverStore.set(null);
            }}
            onDoubleClick={(event) => {
              if (interactive)
                zoomAbout(toMap(event.clientX, event.clientY), BUTTON_ZOOM);
            }}
          >
            <g transform={rotation ? `rotate(${-rotationDeg})` : undefined}>
              <Road geometry={geometry} edges={pxPerM >= EDGE_MIN_PX_PER_M} />
              {showFurniture && markers && (
                <Furniture
                  geometry={geometry}
                  markers={markers}
                  trackLengthM={trackLengthM}
                  sectorStarts={sectorStarts}
                  pxPerM={pxPerM}
                  upright={rotationDeg}
                  // Tip pills already name the corners that matter on the time layer.
                  corners={layer !== "time"}
                />
              )}
              {/* On the time layer the active tip already lights its own stretch. */}
              {highlight && !highlightIsActiveTip && (
                <RoadStretch
                  geometry={geometry}
                  from={highlight.from / trackLengthM}
                  to={highlight.to / trackLengthM}
                />
              )}
              <StartLine geometry={geometry} pxPerM={pxPerM} />
              {layer === "time" ? (
                <TipStretches
                  tips={tips}
                  centre={centre}
                  grid={grid}
                  activeTipId={activeTipId}
                  onSelectTip={onSelectTip}
                  onHoverTip={onHoverTip}
                  pxPerM={pxPerM}
                  box={box}
                />
              ) : (
                <LapLines
                  series={series}
                  slots={slots}
                  drawn={drawn}
                  layer={layer}
                  speedRange={speedRange}
                  width={lineWidth}
                />
              )}
              <Cursors
                store={hoverStore}
                series={series}
                slots={slots}
                drawn={
                  layer === "time" ? [{ ...centre, driven: false }] : drawn
                }
                ghost={flags.mapGhost}
                radius={px(variant === "side" ? 5 : 6)}
              />
            </g>
          </svg>
        )}

        {interactive && (
          <>
            <div className="absolute top-2 right-2 flex items-center gap-1">
              <MapButton
                label="Zoom in"
                onClick={() => zoomAbout(centreOf(box), BUTTON_ZOOM)}
              >
                <Plus className="size-3.5" />
              </MapButton>
              <MapButton
                label="Zoom out"
                onClick={() => zoomAbout(centreOf(box), 1 / BUTTON_ZOOM)}
              >
                <Minus className="size-3.5" />
              </MapButton>
              <MapButton
                label="Fit the whole circuit"
                onClick={() => {
                  setFollow(false);
                  setUserView(whole);
                }}
              >
                <Maximize className="size-3.5" />
              </MapButton>
              <MapButton
                label="Follow lap A's cursor"
                pressed={follow}
                onClick={() => {
                  // Following the whole circuit would do nothing: close in first.
                  if (!follow && box[2] > 600) {
                    const c = centreOf(box);
                    setUserView([c[0] - 150, c[1] - 150, 300, 300]);
                  }
                  setFollow(!follow);
                }}
              >
                <Crosshair className="size-3.5" />
              </MapButton>
            </div>
            <span className="pointer-events-none absolute top-2.5 left-3 font-mono text-2xs tabular-nums text-tone-500">
              {pxPerM > 0 ? `${Math.round(box[2])} m across` : ""}
            </span>
          </>
        )}
      </div>
      {variant !== "side" && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 pt-1 pb-2 text-2xs text-tone-400">
          {layer === "laps"
            ? slots.map((slot) => (
                <span key={slot.key} className="flex items-center gap-1.5">
                  <span
                    className="h-0.5 w-3.5 rounded-full"
                    style={{ backgroundColor: slot.color }}
                  />
                  {slot.slot} {slot.label}
                </span>
              ))
            : legend.map((entry) => (
                <span key={entry.label} className="flex items-center gap-1.5">
                  <span
                    className="size-2 rounded-sm"
                    style={{ backgroundColor: entry.color }}
                  />
                  {entry.label}
                </span>
              ))}
          {layer !== "time" && layer !== "laps" && slots.length > 1 && (
            <span className="text-tone-500">
              {drawn[0]?.driven ? "" : "Left lane A, right lane B"}
            </span>
          )}
          {note && <span className="text-tone-500">{note}</span>}
          {modeMissing && (
            <span className="text-tone-500">
              A plain line is a lap without deploy mode recorded
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function centreOf(box: MapBox): [number, number] {
  return [box[0] + box[2] / 2, box[1] + box[3] / 2];
}

function MapButton({
  label,
  pressed,
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={pressed}
      onClick={onClick}
      className="rounded-md bg-tone-800/80 p-1.5 text-tone-300 ring-1 ring-tone-0/[0.06] transition-colors ring-inset hover:bg-tone-700 hover:text-tone-50 aria-pressed:bg-tone-100 aria-pressed:text-tone-900"
    >
      {children}
    </button>
  );
}
