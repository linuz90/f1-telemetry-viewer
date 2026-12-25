import { memo, useMemo, type ReactNode } from "react";
import {
  valueAt,
  type LapSeriesSet,
  type LapTip,
} from "../../analysis/lapTelemetryAnalysis";
import type { LapSpans } from "../../analysis/overtakeMode";
import {
  bendAt,
  pointOnRoad,
  roadAt,
  type LapLine,
  type MapBox,
  type TrackMapGeometry,
  type TrackMarkers,
} from "../../analysis/trackMap";
import { CHART_THEME } from "../../constants/colors";
import { cn } from "../../utils/cn";
import { getFormulaKey } from "../../utils/sessionTypes";
import { isF126 } from "./ers";
import { useHoverDistance, type HoverStore } from "./hoverStore";
import { tipTone } from "./LapTipsList";
import { colorLap, colorRuns, type MapLayer } from "./mapLayers";
import type { SlotLap } from "./types";

/**
 * What `RoadMap` draws, back to front: the road, its furniture, the tips'
 * stretches or the laps' lines, and the cursors. Everything is in map-frame
 * metres; `pxPerM` sizes what should keep its size on screen.
 */

/** Brake boards, like the real ones, only matter once a corner fills the view. */
const BOARD_MIN_PX_PER_M = 1.2;
const POINT_LABEL_MIN_PX_PER_M = 0.5;
/** Labelled tips besides the active one, as on the classic map. */
const MAP_LABELS = 3;

export function path(
  xs: ArrayLike<number>,
  ys: ArrayLike<number>,
  close: boolean,
) {
  const parts: string[] = [];
  for (let i = 0; i < xs.length; i += 1) {
    parts.push(`${i === 0 ? "M" : "L"}${xs[i].toFixed(1)} ${ys[i].toFixed(1)}`);
  }
  return parts.join("") + (close ? "Z" : "");
}

/** One lap as drawn at the current zoom. */
export interface Drawn {
  x: Float32Array;
  y: Float32Array;
  /** False when this lap is drawn as a lane beside the centre line. */
  driven: boolean;
}

/**
 * The road itself. A stroke along the centre keeps it visible when the whole
 * circuit is on screen and the real road is two pixels wide; the true width
 * takes over as the view closes in.
 */
export const Road = memo(function Road({
  geometry,
  edges,
}: {
  geometry: TrackMapGeometry;
  edges: boolean;
}) {
  const shapes = useMemo(() => {
    const { count, leftX, leftY, rightX, rightY } = geometry;
    const centreX = new Float64Array(count);
    const centreY = new Float64Array(count);
    for (let i = 0; i < count; i += 1) {
      centreX[i] = (leftX[i] + rightX[i]) / 2;
      centreY[i] = (leftY[i] + rightY[i]) / 2;
    }
    const left = path(leftX, leftY, true);
    const right = path(rightX, rightY, true);
    return { left, right, centre: path(centreX, centreY, true) };
  }, [geometry]);
  return (
    <g>
      <path
        d={shapes.centre}
        fill="none"
        className="stroke-tone-700"
        strokeWidth={5}
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
      {/* Two closed loops: even-odd leaves only the band between them. */}
      <path
        d={shapes.left + shapes.right}
        fillRule="evenodd"
        className="fill-tone-700"
      />
      {edges &&
        [shapes.left, shapes.right].map((d, index) => (
          <path
            key={index}
            d={d}
            fill="none"
            className="stroke-tone-400"
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
          />
        ))}
    </g>
  );
});

/** A stretch of the road lit up, from one lap fraction to another. */
export function RoadStretch({
  geometry,
  from,
  to,
}: {
  geometry: TrackMapGeometry;
  from: number;
  to: number;
}) {
  const steps = Math.max(4, Math.ceil((to - from) * 600));
  const leftX: number[] = [];
  const leftY: number[] = [];
  const rightX: number[] = [];
  const rightY: number[] = [];
  for (let s = 0; s <= steps; s += 1) {
    const road = roadAt(geometry, from + ((to - from) * s) / steps);
    leftX.push(road.leftX);
    leftY.push(road.leftY);
    rightX.unshift(road.rightX);
    rightY.unshift(road.rightY);
  }
  return (
    <path
      d={path([...leftX, ...rightX], [...leftY, ...rightY], true)}
      className="pointer-events-none fill-tone-300 stroke-tone-300"
      // The stroke keeps the stretch visible when the road is a hairline.
      strokeWidth={5}
      strokeLinejoin="round"
      vectorEffect="non-scaling-stroke"
      opacity={0.5}
    />
  );
}

export function StartLine({
  geometry,
  pxPerM,
}: {
  geometry: TrackMapGeometry;
  pxPerM: number;
}) {
  const road = roadAt(geometry, 0);
  // At least 14 px long, so the line shows on the whole-circuit view.
  const reach = Math.max(0.25, pxPerM > 0 ? 7 / pxPerM / road.widthM : 0.25);
  const dx = road.rightX - road.leftX;
  const dy = road.rightY - road.leftY;
  return (
    <line
      x1={road.leftX - dx * reach}
      y1={road.leftY - dy * reach}
      x2={road.rightX + dx * reach}
      y2={road.rightY + dy * reach}
      className="stroke-tone-100"
      strokeWidth={2.5}
      strokeLinecap="round"
      vectorEffect="non-scaling-stroke"
    />
  );
}

/** Text that keeps its size on screen whatever the zoom, with a halo in the surface colour. */
export function MapText({
  x,
  y,
  sizePx,
  pxPerM,
  className,
  fill,
  children,
}: {
  x: number;
  y: number;
  sizePx: number;
  pxPerM: number;
  className?: string;
  /** A colour for the text itself, over the class's. */
  fill?: string;
  children: ReactNode;
}) {
  const size = sizePx / (pxPerM || 1);
  return (
    <text
      x={x}
      y={y}
      fontSize={size}
      textAnchor="middle"
      dominantBaseline="central"
      strokeWidth={size * 0.3}
      fill={fill}
      className={cn(
        "pointer-events-none stroke-tone-950 [paint-order:stroke] [stroke-linejoin:round]",
        className,
      )}
    >
      {children}
    </text>
  );
}

export const Furniture = memo(function Furniture({
  geometry,
  markers,
  trackLengthM,
  sectorStarts,
  pxPerM,
  corners,
}: {
  geometry: TrackMapGeometry;
  markers: TrackMarkers;
  trackLengthM: number;
  sectorStarts?: [number, number];
  pxPerM: number;
  corners: boolean;
}) {
  const scale = pxPerM || 1;
  const fraction = (d: number) => d / trackLengthM;
  /** A line across the road, reaching `pixels` past each white line. */
  const across = (d: number, pixels: number) => {
    const road = roadAt(geometry, fraction(d));
    const reach = pixels / scale / (road.widthM || 1);
    const dx = road.rightX - road.leftX;
    const dy = road.rightY - road.leftY;
    return {
      x1: road.leftX - dx * reach,
      y1: road.leftY - dy * reach,
      x2: road.rightX + dx * reach,
      y2: road.rightY + dy * reach,
    };
  };
  /** A point `pixels` off the road, on the outside of the bend when there is one. */
  const beside = (d: number, pixels: number, side?: -1 | 1) => {
    const bend = side ?? bendAt(geometry, fraction(d));
    // Outside of a right-hand bend is the left line.
    const left = bend > 0;
    return pointOnRoad(
      geometry,
      fraction(d),
      left ? 0 : 1,
      (left ? -1 : 1) * (pixels / scale),
    );
  };
  const zoneLine = (startM: number, endM: number) => {
    const steps = Math.max(2, Math.ceil((endM - startM) / 12));
    const xs: number[] = [];
    const ys: number[] = [];
    for (let s = 0; s <= steps; s += 1) {
      const [x, y] = pointOnRoad(
        geometry,
        fraction(startM + ((endM - startM) * s) / steps),
        0,
        -5 / scale,
      );
      xs.push(x);
      ys.push(y);
    }
    return path(xs, ys, false);
  };

  return (
    <g>
      {markers.wingZones.map((zone) => (
        <path
          key={`${zone.startM}-${zone.endM}`}
          d={zoneLine(zone.startM, zone.endM)}
          fill="none"
          className="stroke-tone-400"
          strokeWidth={2}
          strokeDasharray="1 5"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        >
          <title>{markers.wingLabel} zone</title>
        </path>
      ))}
      {(sectorStarts ?? []).map((d, index) => {
        const [lx, ly] = beside(d, 18);
        return (
          <g key={d}>
            <line
              {...across(d, 6)}
              className="stroke-tone-200"
              strokeWidth={1.5}
              strokeDasharray="3 2"
              vectorEffect="non-scaling-stroke"
            />
            <MapText
              x={lx}
              y={ly}
              sizePx={10}
              pxPerM={pxPerM}
              className="fill-tone-300 font-semibold"
            >
              S{index + 2}
            </MapText>
          </g>
        );
      })}
      {markers.points.map((point) => {
        const [lx, ly] = beside(point.atM, 20, 1);
        return (
          <g key={`${point.kind}-${point.atM}`}>
            <title>{point.label}</title>
            <line
              {...across(point.atM, 4)}
              className="stroke-tone-300"
              strokeWidth={1.25}
              strokeDasharray={point.kind === "activation" ? undefined : "2 2"}
              vectorEffect="non-scaling-stroke"
            />
            {pxPerM >= POINT_LABEL_MIN_PX_PER_M && (
              <MapText
                x={lx}
                y={ly}
                sizePx={8.5}
                pxPerM={pxPerM}
                className="fill-tone-400 font-mono"
              >
                {point.kind === "speed-trap"
                  ? "TRAP"
                  : point.kind === "detection"
                    ? "DET"
                    : "ACT"}
              </MapText>
            )}
          </g>
        );
      })}
      {pxPerM >= BOARD_MIN_PX_PER_M &&
        markers.brakeBoards.map((board) => {
          const [lx, ly] = beside(board.atM, 16);
          return (
            <g key={`${board.corner}-${board.distanceM}`}>
              <line
                {...across(board.atM, 3)}
                className="stroke-tone-200"
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
              <MapText
                x={lx}
                y={ly}
                sizePx={8.5}
                pxPerM={pxPerM}
                className="fill-tone-200 font-mono font-medium"
              >
                {board.distanceM}
              </MapText>
            </g>
          );
        })}
      {corners &&
        markers.corners.map((corner) => {
          const [lx, ly] = beside((corner.startM + corner.endM) / 2, 13);
          return (
            <g key={corner.number}>
              <title>
                {corner.name
                  ? `Turn ${corner.number} · ${corner.name}`
                  : `Turn ${corner.number}`}
              </title>
              <MapText
                x={lx}
                y={ly}
                sizePx={10}
                pxPerM={pxPerM}
                className="fill-tone-300 font-mono font-medium tabular-nums"
              >
                {corner.number}
              </MapText>
            </g>
          );
        })}
    </g>
  );
});

/** Lap A's gains and losses as coloured stretches with their turn labels, as on the classic map. */
export function TipStretches({
  tips,
  centre,
  grid,
  activeTipId,
  onSelectTip,
  onHoverTip,
  pxPerM,
  box,
}: {
  tips: readonly LapTip[];
  centre: { x: Float32Array; y: Float32Array };
  grid: Float64Array;
  activeTipId: string | null;
  onSelectTip: (tip: LapTip | null) => void;
  onHoverTip: (tip: LapTip | null) => void;
  pxPerM: number;
  box: MapBox;
}) {
  const scale = pxPerM || 1;
  const step = grid[1] - grid[0] || 1;
  const index = (d: number) =>
    Math.min(grid.length - 1, Math.max(0, Math.round(d / step)));
  const stretch = (tip: LapTip) => {
    const from = index(tip.from);
    const to = index(tip.to);
    return path(
      centre.x.subarray(from, to + 1),
      centre.y.subarray(from, to + 1),
      false,
    );
  };
  const color = (tip: LapTip) =>
    tipTone(tip) === "behind" ? CHART_THEME.behind : CHART_THEME.ahead;

  // Labels go to the active tip and the few worth most; one that would cover
  // a label already placed stays a dot.
  const placed: { x: number; y: number; half: number }[] = [];
  let labels = 0;
  const markersByPriority = [...tips]
    .sort(
      (a, b) =>
        Number(b.id === activeTipId) - Number(a.id === activeTipId) ||
        Math.abs(b.timeS) - Math.abs(a.timeS),
    )
    // A tip outside a zoomed view gets no marker: slid to the edge it would
    // name a corner that is not there.
    .filter((tip) => {
      const i = index((tip.from + tip.to) / 2);
      return (
        centre.x[i] >= box[0] &&
        centre.x[i] <= box[0] + box[2] &&
        centre.y[i] >= box[1] &&
        centre.y[i] <= box[1] + box[3]
      );
    })
    .map((tip) => {
      const active = tip.id === activeTipId;
      const i = index((tip.from + tip.to) / 2);
      const fontPx = 10;
      const halfPx = Math.max(9, (tip.marker.length * fontPx * 0.62) / 2 + 5);
      const half = halfPx / scale;
      const x = Math.min(
        Math.max(centre.x[i], box[0] + half),
        box[0] + box[2] - half,
      );
      const y = centre.y[i];
      const clear = !placed.some(
        (other) =>
          Math.abs(other.x - x) < other.half + half &&
          Math.abs(other.y - y) < 20 / scale,
      );
      const labelled =
        !!tip.marker && (active || (labels < MAP_LABELS && clear));
      if (labelled) {
        placed.push({ x, y, half });
        if (!active) labels += 1;
      }
      return {
        tip,
        active,
        labelled,
        x: labelled ? x : centre.x[i],
        y,
        half,
        fontPx,
      };
    })
    .reverse();

  return (
    <g>
      {[...tips]
        .sort(
          (a, b) => Number(a.id === activeTipId) - Number(b.id === activeTipId),
        )
        .map((tip) => {
          const active = tip.id === activeTipId;
          const d = stretch(tip);
          return (
            <g
              key={tip.id}
              data-tip
              className="cursor-pointer"
              opacity={activeTipId && !active ? 0.55 : 1}
              onClick={() => onSelectTip(tip)}
              onPointerEnter={() => onHoverTip(tip)}
              onPointerLeave={() => onHoverTip(null)}
            >
              <path
                d={d}
                fill="none"
                stroke={color(tip)}
                strokeWidth={active ? 7 : 5}
                strokeLinecap="round"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
              {/* Wide invisible stroke: a hit target bigger than the line. */}
              <path
                d={d}
                fill="none"
                stroke="transparent"
                strokeWidth={18}
                vectorEffect="non-scaling-stroke"
              />
            </g>
          );
        })}
      {markersByPriority.map(
        ({ tip, active, labelled, x, y, half, fontPx }) => {
          const r = (labelled ? 9 : active ? 4.5 : 3.5) / scale;
          const halfWidth = labelled ? half : r;
          return (
            <g
              key={`marker-${tip.id}`}
              data-tip
              className="cursor-pointer"
              opacity={activeTipId && !active ? 0.7 : 1}
              onClick={() => onSelectTip(tip)}
              onPointerEnter={() => onHoverTip(tip)}
              onPointerLeave={() => onHoverTip(null)}
            >
              <title>{tip.title}</title>
              <rect
                x={x - halfWidth}
                y={y - r}
                width={halfWidth * 2}
                height={r * 2}
                rx={r}
                fill={active ? color(tip) : "var(--color-tone-950)"}
                stroke={color(tip)}
                strokeWidth={1.5}
                vectorEffect="non-scaling-stroke"
              />
              {labelled && (
                <text
                  x={x}
                  y={y}
                  textAnchor="middle"
                  dominantBaseline="central"
                  className="pointer-events-none font-mono font-bold"
                  fontSize={fontPx / scale}
                  fill={active ? "var(--color-tone-950)" : color(tip)}
                >
                  {tip.marker}
                </text>
              )}
            </g>
          );
        },
      )}
    </g>
  );
}

/** Each lap's line, cut into runs of one colour. Lap A is drawn last, on top. */
export const LapLines = memo(function LapLines({
  series,
  slots,
  drawn,
  layer,
  speedRange,
  overtake,
  width,
}: {
  series: LapSeriesSet;
  slots: readonly SlotLap[];
  drawn: readonly Drawn[];
  layer: Exclude<MapLayer, "time">;
  speedRange: [number, number];
  /** Where on each series lap Overtake Mode was unlocked. */
  overtake: readonly (LapSpans | undefined)[];
  width: number;
}) {
  return (
    <g>
      {series.laps
        .map((lap, index) => {
          const slot = slots.find((entry) => entry.key === lap.key);
          const { keys, palette } = colorLap(
            layer,
            lap,
            slot?.color ?? CHART_THEME.muted,
            speedRange,
            series.grid,
            overtake[index],
          );
          const { x, y } = drawn[index];
          return (
            <g key={lap.key}>
              {colorRuns(keys).map((run) => (
                <path
                  key={run.from}
                  d={path(
                    x.subarray(run.from, run.to + 1),
                    y.subarray(run.from, run.to + 1),
                    false,
                  )}
                  fill="none"
                  stroke={palette[run.key]}
                  // Lap A reads as the subject, B a thinner reference beside it.
                  strokeWidth={index === 0 ? width : width * 0.8}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
            </g>
          );
        })
        .reverse()}
    </g>
  );
});

/** The marker's size on screen while the real car would be smaller. */
const CAR_MIN_LENGTH_PX = 16;
const CAR_MIN_WIDTH_PX = 8;
/** Lap B's marker, at that minimum, beside lap A's. */
const CAR_B_SCALE = 0.85;
/** Either side of the cursor, for the direction the road or line runs. */
const TANGENT_SPAN_M = 3;
/** A driven line that moves less than this over the span is held, not driving. */
const MIN_TANGENT_M = 0.5;

/** A real car, metres, as Pits n' Giggles' track radar draws it. */
export function carSize(recording: { formula?: string; gameYear?: number }) {
  if (isF126(recording)) return { lengthM: 5.4, widthM: 1.9 };
  if (getFormulaKey(recording.formula) === "f2")
    return { lengthM: 5.285, widthM: 1.9 };
  return { lengthM: 5.63, widthM: 2 };
}

/**
 * Each lap's car at the cursor, a top-down silhouette with a pointed nose.
 * Lap B's shows where it was at the same moment as A, so the gap reads as
 * distance on the road. On its own driven line a car points where it
 * pointed, from a recorded yaw, so its angle to the line is the slip through
 * a corner. Everywhere else (a lane, the time layer's centre line, a lap
 * without yaw) it points along the road: a lane folds back on itself in a
 * tight corner when zoomed out, and yaw against a line the car never drove
 * would read as slip. Drawn to scale once the view is close enough.
 */
export function Cars({
  store,
  series,
  slots,
  drawn,
  lines,
  centre,
  pxPerM,
}: {
  store: HoverStore;
  series: LapSeriesSet;
  slots: readonly SlotLap[];
  drawn: readonly Drawn[];
  lines: readonly LapLine[];
  /** The road's centre line, for its direction. */
  centre: { x: Float32Array; y: Float32Array };
  pxPerM: number;
}) {
  const hover = useHoverDistance(store);
  if (hover === null || pxPerM <= 0) return null;
  const { grid, laps, trackLengthM } = series;
  const elapsed = valueAt(grid, laps[0].clock, hover);
  // A comparison shown without gaps (a car and the one lapping it) has no
  // shared moment, so every car sits at the cursor.
  const together = laps.length > 1 && series.gaps.length === 0;
  return laps
    .map((lap, index) => {
      const slot = slots.find((entry) => entry.key === lap.key);
      // One drawn line means the laps share it (the time layer's centre line).
      const line = drawn[index] ?? drawn[0];
      const distance =
        index === 0 || together ? hover : valueAt(lap.clock, grid, elapsed);
      const x = valueAt(grid, line.x, distance);
      const y = valueAt(grid, line.y, distance);
      const heading = line.driven ? lines[index]?.heading : undefined;
      let angle: number;
      if (heading) {
        angle = valueAt(grid, heading, distance);
      } else {
        const before = Math.max(0, distance - TANGENT_SPAN_M);
        const after = Math.min(trackLengthM, distance + TANGENT_SPAN_M);
        const step = (along: { x: Float32Array; y: Float32Array }) => [
          valueAt(grid, along.x, after) - valueAt(grid, along.x, before),
          valueAt(grid, along.y, after) - valueAt(grid, along.y, before),
        ];
        // A driven line stands still where its positions are held (before
        // the first sample, after the last, across a gap): follow the road.
        let [dx, dy] = line.driven ? step(line) : [0, 0];
        if (Math.hypot(dx, dy) < MIN_TANGENT_M) [dx, dy] = step(centre);
        angle = Math.atan2(dy, dx);
      }
      const car = carSize(slot?.candidate.recording ?? {});
      const scale = index === 0 ? 1 : CAR_B_SCALE;
      // Screen pixels, turned into metres by the transform's scale.
      const length = Math.max(CAR_MIN_LENGTH_PX * scale, car.lengthM * pxPerM);
      const width = Math.max(CAR_MIN_WIDTH_PX * scale, car.widthM * pxPerM);
      return (
        <path
          key={lap.key}
          d={carPath(length, width)}
          transform={`translate(${x.toFixed(2)} ${y.toFixed(2)}) rotate(${((angle * 180) / Math.PI).toFixed(1)}) scale(${(1 / pxPerM).toFixed(5)})`}
          fill={slot?.color ?? CHART_THEME.muted}
          stroke="var(--color-tone-950)"
          strokeWidth={1.5}
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
          className="pointer-events-none"
        />
      );
    })
    .reverse();
}

/** A car seen from above, nose along +x, centred on the origin. */
export function carPath(length: number, width: number): string {
  const back = -length / 2;
  const shoulder = length * 0.2;
  const nose = length / 2;
  const half = width / 2;
  const tip = half * 0.35;
  return [
    `M${back} ${-half}`,
    `L${shoulder} ${-half}`,
    `L${nose} ${-tip}`,
    `L${nose} ${tip}`,
    `L${shoulder} ${half}`,
    `L${back} ${half}`,
    "Z",
  ].join("");
}
