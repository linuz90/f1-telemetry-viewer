import { memo, useId } from "react";
import {
  lowerBound,
  valueAt,
  type LapSeriesSet,
} from "../../analysis/lapTelemetryAnalysis";
import { bendAt, type LapLine } from "../../analysis/trackMap";
import { CHART_THEME } from "../../constants/colors";
import type { LabFlags } from "../../lab/flags";
import { chartTickClass } from "../charts/chartStyles";
import { useHoverDistance, type HoverStore } from "./hoverStore";
import { type FrameProps, PaneBackdrop, paneLabelProps } from "./paneParts";
import {
  distanceScale,
  GUTTER_LEFT,
  plotWidthOf,
  type TraceExtras,
} from "./traceLayout";
import type { SlotLap } from "./types";

/** Road shown past each white line when the cars stay between them. */
const LINE_MARGIN = 0.18;
/** However far a car left the road, the lane never shows more than this past a line. */
const LINE_MAX_MARGIN = 1;

interface LineScale {
  /** Pane y for a place across the road at grid index `i`. */
  y: (across: number, i: number) => number;
  /** Pane y of the left and right white lines at grid index `i`. */
  edge: (side: 0 | 1, i: number) => number;
}

function lineScale(
  lines: readonly LapLine[],
  range: [number, number],
  height: number,
  flags: LabFlags,
): LineScale {
  const recorded = lines.filter((line) => line.recorded);
  const reference = recorded[0] ?? lines[0];
  let lo = 0;
  let hi = 1;
  let widest = 0;
  for (let i = range[0]; i <= range[1]; i += 1) {
    widest = Math.max(widest, reference.widthM[i]);
    for (const line of recorded) {
      lo = Math.min(lo, line.across[i]);
      hi = Math.max(hi, line.across[i]);
    }
  }
  lo = Math.max(-LINE_MAX_MARGIN, lo) - LINE_MARGIN;
  hi = Math.min(1 + LINE_MAX_MARGIN, hi) + LINE_MARGIN;
  const inner = height - 8;
  const place = (t: number) => 4 + (flags.lineFlip ? 1 - t : t) * inner;
  if (flags.lineScale === "road") {
    const y = (across: number) => place((across - lo) / (hi - lo));
    return { y, edge: (side) => y(side) };
  }
  // Metres from the centre line, so a wider stretch of road looks wider.
  const half = (Math.max(widest, 1) / 2) * (hi - lo);
  const metres = (across: number, i: number) =>
    (across - 0.5) * reference.widthM[i];
  const y = (across: number, i: number) =>
    place((metres(across, i) + half) / (2 * half));
  return { y, edge: (side, i) => y(side, i) };
}

function tracePath(
  grid: Float64Array,
  range: [number, number],
  x: (d: number) => number,
  y: (i: number) => number,
): string {
  const parts: string[] = [];
  for (let i = range[0]; i <= range[1]; i += 1) {
    parts.push(
      `${parts.length === 0 ? "M" : "L"}${x(grid[i]).toFixed(1)} ${y(i).toFixed(1)}`,
    );
  }
  return parts.join("");
}

/** Stretches of a lap where at least one wheel was on a kerb (1) or off the road (2). */
function surfaceRuns(
  surface: Float32Array,
  range: [number, number],
): { from: number; to: number; level: number }[] {
  const runs: { from: number; to: number; level: number }[] = [];
  let start = -1;
  for (let i = range[0]; i <= range[1] + 1; i += 1) {
    const level = i <= range[1] ? Math.round(surface[i]) : 0;
    if (start >= 0 && level !== Math.round(surface[start])) {
      runs.push({ from: start, to: i - 1, level: Math.round(surface[start]) });
      start = -1;
    }
    if (start < 0 && level > 0) start = i;
  }
  return runs;
}

function LineReadout({
  store,
  series,
  slots,
  lines,
  x,
}: {
  store: HoverStore;
  series: LapSeriesSet;
  slots: readonly SlotLap[];
  lines: readonly LapLine[];
  x: number;
}) {
  const hover = useHoverDistance(store);
  if (hover === null) return null;
  const parts = series.laps.flatMap((lap, index) => {
    const line = lines[index];
    const slot = slots.find((entry) => entry.key === lap.key);
    if (!line?.recorded || !slot) return [];
    const across = valueAt(series.grid, line.across, hover);
    const width = valueAt(series.grid, line.widthM, hover);
    return [{ slot, metres: across * width }];
  });
  if (parts.length === 0) return null;
  return (
    <text
      x={x}
      y={13}
      textAnchor="end"
      className="font-mono text-[10px] tabular-nums"
      stroke="var(--color-tone-900)"
      strokeWidth={3}
      paintOrder="stroke"
    >
      {parts.map(({ slot, metres }, index) => (
        <tspan key={slot.key} fill={slot.color} dx={index > 0 ? 8 : 0}>
          {slot.slot} {metres.toFixed(1)} m
        </tspan>
      ))}
      <tspan className="fill-tone-500" dx={6}>
        from the left line
      </tspan>
    </text>
  );
}

/**
 * The track unrolled: the road as a band on the trace distance axis, left
 * white line on top, and each lap's place across it. A wider entry or a later
 * apex then sits directly above the braking and throttle it came with.
 */
export const LinePane = memo(function LinePane({
  series,
  slots,
  width,
  height,
  domain,
  highlight,
  sectorStarts,
  extras,
  hoverStore,
}: FrameProps & {
  series: LapSeriesSet;
  slots: readonly SlotLap[];
  extras: TraceExtras;
  hoverStore: HoverStore;
}) {
  const { lines, flags, markers, geometry } = extras;
  if (!lines || lines.length === 0) return null;
  const plotWidth = plotWidthOf(width);
  const x = distanceScale(width, domain);
  const { grid } = series;
  const range: [number, number] = [
    Math.max(0, lowerBound(grid, domain[0]) - 1),
    Math.min(grid.length - 1, lowerBound(grid, domain[1])),
  ];
  const scale = lineScale(lines, range, height, flags);
  const edgePath = (side: 0 | 1) =>
    tracePath(grid, range, x, (i) => scale.edge(side, i));
  const leftEdge = edgePath(0);
  const rightEdge = edgePath(1);
  // The road is the left line forward, then the right line back.
  const reversedRight = (() => {
    const parts: string[] = [];
    for (let i = range[1]; i >= range[0]; i -= 1) {
      parts.push(`L${x(grid[i]).toFixed(1)} ${scale.edge(1, i).toFixed(1)}`);
    }
    return parts.join("");
  })();
  const recorded = series.laps
    .map((lap, index) => ({
      lap,
      line: lines[index],
      slot: slots.find((entry) => entry.key === lap.key),
    }))
    .filter((entry) => entry.line?.recorded);
  const paths = recorded.map(({ lap, line, slot }) => ({
    key: lap.key,
    color: slot?.color ?? CHART_THEME.muted,
    surface: lap.surface,
    line,
    d: tracePath(grid, range, x, (i) => scale.y(line.across[i], i)),
  }));
  const between =
    flags.lineFill && paths.length === 2
      ? `${paths[0].d}${(() => {
          const parts: string[] = [];
          for (let i = range[1]; i >= range[0]; i -= 1) {
            parts.push(
              `L${x(grid[i]).toFixed(1)} ${scale.y(paths[1].line.across[i], i).toFixed(1)}`,
            );
          }
          return parts.join("");
        })()}Z`
      : null;
  const clipId = `${useId()}-clip`;
  const mid = Math.round((range[0] + range[1]) / 2);
  const missing = series.laps.length - recorded.length;

  return (
    <svg width={width} height={height} className="block" aria-hidden>
      <defs>
        <clipPath id={clipId}>
          <rect x={GUTTER_LEFT} y={0} width={plotWidth} height={height} />
        </clipPath>
      </defs>
      <PaneBackdrop
        width={width}
        height={height}
        domain={domain}
        highlight={highlight}
        sectorStarts={sectorStarts}
      />
      <g clipPath={`url(#${clipId})`}>
        <path
          d={`${leftEdge}${reversedRight}Z`}
          fill="color-mix(in oklab, var(--color-tone-0) 5%, transparent)"
        />
        {[leftEdge, rightEdge].map((d, index) => (
          <path
            key={index}
            d={d}
            fill="none"
            className="stroke-tone-400"
            strokeOpacity={0.7}
            strokeWidth={1}
          />
        ))}
        {flags.lineApexMarks &&
          markers &&
          geometry &&
          markers.corners
            .filter(
              (corner) => corner.endM > domain[0] && corner.startM < domain[1],
            )
            .map((corner) => {
              const at = (corner.startM + corner.endM) / 2;
              const bend = bendAt(geometry, at / series.trackLengthM);
              if (bend === 0) return null;
              const i = Math.min(grid.length - 1, lowerBound(grid, at));
              const inside = scale.edge(bend > 0 ? 1 : 0, i);
              // Points from the inside line into the road.
              const into = Math.sign(scale.edge(bend > 0 ? 0 : 1, i) - inside);
              const px = x(at);
              return (
                <path
                  key={corner.number}
                  d={`M${px - 4} ${inside}L${px + 4} ${inside}L${px} ${inside + into * 6}Z`}
                  className="fill-tone-400"
                />
              );
            })}
        {between && (
          <path
            d={between}
            fill="color-mix(in oklab, var(--color-tone-0) 9%, transparent)"
          />
        )}
        {[...paths].reverse().map((path) => (
          <g key={path.key}>
            {path.surface &&
              surfaceRuns(path.surface, range).map((run) => (
                <path
                  key={`${run.from}-${run.level}`}
                  d={tracePath(grid, [run.from, run.to], x, (i) =>
                    scale.y(path.line.across[i], i),
                  )}
                  fill="none"
                  stroke={
                    run.level === 2 ? CHART_THEME.behind : "var(--color-tone-0)"
                  }
                  strokeOpacity={run.level === 2 ? 0.75 : 0.3}
                  strokeWidth={5}
                  strokeLinecap="round"
                />
              ))}
            <path
              d={path.d}
              fill="none"
              stroke={path.color}
              strokeWidth={1.6}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          </g>
        ))}
      </g>
      <text x={GUTTER_LEFT + 6} y={13} {...paneLabelProps}>
        <tspan className="fill-tone-400">Line</tspan>
        <tspan className="fill-tone-600" dx={5}>
          {flags.lineScale === "road" ? "across the road" : "m"}
        </tspan>
        {missing > 0 && (
          <tspan className="fill-tone-600" dx={8}>
            {recorded.length === 0
              ? "no position recorded"
              : "one lap has no position"}
          </tspan>
        )}
        {recorded.some((entry) => entry.line.simulated) && (
          <tspan className="fill-warning" dx={8}>
            simulated
          </tspan>
        )}
      </text>
      <LineReadout
        store={hoverStore}
        series={series}
        slots={slots}
        lines={lines}
        x={GUTTER_LEFT + plotWidth - 6}
      />
      <text
        x={GUTTER_LEFT - 6}
        y={scale.edge(0, mid)}
        textAnchor="end"
        dominantBaseline="central"
        className={chartTickClass}
      >
        left
      </text>
      <text
        x={GUTTER_LEFT - 6}
        y={scale.edge(1, mid)}
        textAnchor="end"
        dominantBaseline="central"
        className={chartTickClass}
      >
        right
      </text>
    </svg>
  );
});
