import { useEffect, useRef, useState } from "react";
import type { TrackMapGeometry } from "../../analysis/trackMap";
import { cn } from "../../utils/cn";
import {
  carPath,
  carSize,
  MapText,
  path,
  Road,
  StartLine,
} from "../lap-telemetry/RoadMapLayers";

/** How much road the view spans across, at most: the battle and its run-in. */
const VIEW_WIDTH_M = 220;
/** A narrow map shows less road rather than shrinking the cars past this. */
const MIN_PX_PER_M = 2.4;
const MIN_VIEW_WIDTH_M = 120;
const VIEW_ASPECT = 16 / 10;
/** A car stays this big on screen however far the view is out. */
const CAR_MIN_LENGTH_PX = 14;
const CAR_MIN_WIDTH_PX = 7;

/** A car on the map at the replay head, in map-frame metres. */
export interface MapCar {
  key: string;
  label: string;
  color: string;
  /** Named in the message: drawn on top, and the view follows it. */
  involved: boolean;
  x: number;
  y: number;
  /** Radians, along +x at 0. */
  angle: number;
  /** Where it drove over the last seconds, oldest first. */
  trail: { x: number[]; y: number[] };
  labelBelow?: boolean;
}

const LABEL_SIZE_PX = 10.5;
/** A label's centre sits this far above (or below) its car. */
const LABEL_OFFSET_PX = 16;
/** Rough width of one character at the label size, for overlap. */
const LABEL_CHAR_PX = 6;

/**
 * Car names that stay readable in a pack: the involved cars' always (the
 * second one's below its car, since the two are usually side by side), any
 * other's only where it clears the names already placed.
 */
function placeLabels(cars: readonly MapCar[], pxPerM: number) {
  const placed: {
    key: string;
    text: string;
    involved: boolean;
    x: number;
    y: number;
    halfWidthPx: number;
  }[] = [];
  const byPriority = [...cars].sort(
    (a, b) => Number(b.involved) - Number(a.involved),
  );
  for (const car of byPriority) {
    const y = car.y + ((car.labelBelow ? 1 : -1) * LABEL_OFFSET_PX) / pxPerM;
    const halfWidthPx = (car.label.length * LABEL_CHAR_PX) / 2 + 3;
    const clashes = placed.some(
      (other) =>
        Math.abs(other.x - car.x) * pxPerM < other.halfWidthPx + halfWidthPx &&
        Math.abs(other.y - y) * pxPerM < LABEL_SIZE_PX + 2,
    );
    if (clashes && !car.involved) continue;
    placed.push({
      key: car.key,
      text: car.label,
      involved: car.involved,
      x: car.x,
      y,
      halfWidthPx,
    });
  }
  return placed;
}

function useElementWidth<T extends Element>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) =>
      setWidth(entry.contentRect.width),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/**
 * The road around an incident, following the involved cars, with every car
 * near them at the replay head. Cars are drawn to scale, as Lap telemetry's
 * map draws them, and the spot of the message is ringed.
 */
export function IncidentMap({
  geometry,
  cars,
  spot,
  recording,
  className,
}: {
  geometry: TrackMapGeometry;
  cars: readonly MapCar[];
  /** The spot of the message, map-frame metres. */
  spot: { x: number; y: number };
  /** Formula and year, for the cars' size. */
  recording: { formula?: string; gameYear?: number };
  className?: string;
}) {
  const [ref, widthPx] = useElementWidth<SVGSVGElement>();
  const viewWidthM =
    widthPx > 0
      ? Math.min(
          VIEW_WIDTH_M,
          Math.max(MIN_VIEW_WIDTH_M, widthPx / MIN_PX_PER_M),
        )
      : VIEW_WIDTH_M;
  const pxPerM = widthPx > 0 ? widthPx / viewWidthM : 3;
  const followed = cars.filter((car) => car.involved);
  const [cx, cy] =
    followed.length > 0
      ? [
          followed.reduce((sum, car) => sum + car.x, 0) / followed.length,
          followed.reduce((sum, car) => sum + car.y, 0) / followed.length,
        ]
      : [spot.x, spot.y];
  const heightM = viewWidthM / VIEW_ASPECT;
  const size = carSize(recording);
  const length = Math.max(CAR_MIN_LENGTH_PX, size.lengthM * pxPerM);
  const width = Math.max(CAR_MIN_WIDTH_PX, size.widthM * pxPerM);
  // Involved cars last, so they draw over the others.
  const ordered = [...cars].sort(
    (a, b) => Number(a.involved) - Number(b.involved),
  );

  return (
    <svg
      ref={ref}
      viewBox={`${cx - viewWidthM / 2} ${cy - heightM / 2} ${viewWidthM} ${heightM}`}
      className={cn("block w-full", className)}
      style={{ aspectRatio: VIEW_ASPECT }}
      role="img"
      aria-label="Map of the incident"
    >
      <Road geometry={geometry} edges />
      <StartLine geometry={geometry} pxPerM={pxPerM} />
      <circle
        cx={spot.x}
        cy={spot.y}
        r={9 / pxPerM}
        fill="none"
        className="stroke-tone-300"
        strokeWidth={1.5}
        strokeDasharray="3 3"
        vectorEffect="non-scaling-stroke"
      />
      {ordered.map((car) => (
        <path
          key={`${car.key}-trail`}
          d={path(car.trail.x, car.trail.y, false)}
          fill="none"
          stroke={car.color}
          strokeWidth={car.involved ? 2 : 1.5}
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity={car.involved ? 0.7 : 0.45}
          vectorEffect="non-scaling-stroke"
        />
      ))}
      {ordered.map((car) => (
        <path
          key={car.key}
          d={carPath(length, width)}
          transform={`translate(${car.x.toFixed(2)} ${car.y.toFixed(2)}) rotate(${((car.angle * 180) / Math.PI).toFixed(1)}) scale(${(1 / pxPerM).toFixed(5)})`}
          fill={car.color}
          stroke="var(--color-tone-950)"
          strokeWidth={1.5}
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      ))}
      {placeLabels(cars, pxPerM).map((label) => (
        <MapText
          key={`${label.key}-label`}
          x={label.x}
          y={label.y}
          sizePx={LABEL_SIZE_PX}
          pxPerM={pxPerM}
          className={label.involved ? "fill-tone-100" : "fill-tone-400"}
        >
          {label.text}
        </MapText>
      ))}
    </svg>
  );
}
