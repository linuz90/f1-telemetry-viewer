import { memo, useMemo } from "react";
import {
  deployDifferences,
  deployStretches,
  type DeployStretch,
} from "../../analysis/lapEnergy";
import type { LapSeriesSet } from "../../analysis/lapTelemetryAnalysis";
import { CHART_THEME, ERS_MODE_COLORS } from "../../constants/colors";
import type { LabFlags } from "../../lab/flags";
import { deployModeLegend } from "./ers";
import {
  type FrameProps,
  GutterLabel,
  MONO_CHAR_PX,
  PaneBackdrop,
  paneLabelProps,
} from "./paneParts";
import {
  distanceScale,
  GUTTER_LEFT,
  plotWidthOf,
  type TraceExtras,
} from "./traceLayout";
import type { SlotLap } from "./types";

const LANE_GAP = 4;
const DIFF_ROW_HEIGHT = 5;
const DEPLOY_HEADER = 20;
/** Dark ink for labels on the bright mode and driver fills, in both themes. */
const BLOCK_INK = "#0b0b0c";
/** Driver-coloured lanes show the mode as strength: Medium faint, Boost solid. */
const DRIVER_MODE_OPACITY: Record<number, number> = { 1: 0.4, 2: 0.68, 3: 1 };

function hasDiffRow(lapCount: number, flags: LabFlags): boolean {
  return lapCount === 2 && flags.deployDiff;
}

/** Height of the lanes alone, for one or two laps. */
export function deployLanesHeight(lapCount: number, flags: LabFlags): number {
  return (
    lapCount * flags.deployLaneHeight +
    (lapCount - 1) * LANE_GAP +
    (hasDiffRow(lapCount, flags) ? DIFF_ROW_HEIGHT + LANE_GAP : 0)
  );
}

export function deployPaneHeight(lapCount: number, flags: LabFlags): number {
  return DEPLOY_HEADER + deployLanesHeight(lapCount, flags) + 6;
}

function blockLabel(stretch: DeployStretch, flags: LabFlags, widthPx: number) {
  if (flags.deployLabels === "none") return null;
  // Without a battery channel there is no energy to print; fall back to length.
  const energy = flags.deployLabels === "energy" ? stretch.usedMj : null;
  const value =
    energy !== null
      ? energy.toFixed(2)
      : `${Math.round(stretch.to - stretch.from)}`;
  const unit = energy !== null ? " MJ" : " m";
  const full = value + unit;
  if (widthPx >= full.length * MONO_CHAR_PX + 8) return full;
  return widthPx >= value.length * MONO_CHAR_PX + 6 ? value : null;
}

/**
 * One lane per lap: a block wherever that lap held a deploy mode, in the
 * mode's HUD colour. Stacked on the trace distance axis, so who deployed
 * where, and who held it longer, reads off the block edges.
 */
export function DeployLanes({
  series,
  slots,
  width,
  top,
  domain,
  flags,
}: {
  series: LapSeriesSet;
  slots: readonly SlotLap[];
  width: number;
  /** y of the first lane inside the pane. */
  top: number;
  domain: [number, number];
  flags: LabFlags;
}) {
  const stretches = useMemo(
    () => series.laps.map((lap) => deployStretches(series.grid, lap)),
    [series],
  );
  const differences = useMemo(
    () =>
      series.laps.length === 2
        ? deployDifferences(series.grid, series.laps[0], series.laps[1])
        : [],
    [series],
  );
  const plotWidth = plotWidthOf(width);
  const right = GUTTER_LEFT + plotWidth;
  const x = distanceScale(width, domain);
  const clamp = (value: number) =>
    Math.min(right, Math.max(GUTTER_LEFT, value));
  const laneHeight = flags.deployLaneHeight;
  const diffRow = hasDiffRow(series.laps.length, flags);
  const laneTop = (index: number) =>
    top +
    index * (laneHeight + LANE_GAP) +
    (index > 0 && diffRow ? DIFF_ROW_HEIGHT + LANE_GAP : 0);

  return (
    <g>
      {series.laps.map((lap, index) => {
        const slot = slots.find((entry) => entry.key === lap.key);
        const y = laneTop(index);
        return (
          <g key={lap.key}>
            <rect
              x={GUTTER_LEFT}
              y={y}
              width={plotWidth}
              height={laneHeight}
              rx={Math.min(4, laneHeight / 2)}
              fill="color-mix(in oklab, var(--color-tone-0) 4%, transparent)"
            />
            {slot && (
              <GutterLabel y={y + laneHeight / 2} color={slot.color}>
                {slot.slot}
              </GutterLabel>
            )}
            {!lap.ersRecorded.mode && (
              <text
                x={GUTTER_LEFT + 8}
                y={y + laneHeight / 2 + 0.5}
                dominantBaseline="central"
                className="fill-tone-500 text-[10px]"
              >
                Deploy mode not recorded
              </text>
            )}
            {stretches[index]
              .filter(
                (stretch) => stretch.to > domain[0] && stretch.from < domain[1],
              )
              .map((stretch) => {
                const x0 = clamp(x(stretch.from));
                const x1 = clamp(x(stretch.to));
                const blockWidth = Math.max(1.5, x1 - x0);
                const byDriver = flags.deployColors === "driver";
                const label =
                  laneHeight >= 12
                    ? blockLabel(stretch, flags, blockWidth)
                    : null;
                return (
                  <g key={stretch.from}>
                    <rect
                      x={x0}
                      y={y}
                      width={blockWidth}
                      height={laneHeight}
                      rx={Math.min(3, laneHeight / 2, blockWidth / 2)}
                      fill={
                        byDriver
                          ? (slot?.color ?? CHART_THEME.muted)
                          : ERS_MODE_COLORS[stretch.mode]
                      }
                      opacity={
                        byDriver ? DRIVER_MODE_OPACITY[stretch.mode] : 0.92
                      }
                    />
                    {label && (
                      <text
                        x={x0 + blockWidth / 2}
                        y={y + laneHeight / 2 + 0.5}
                        textAnchor="middle"
                        dominantBaseline="central"
                        className="font-mono text-[10px] font-semibold tabular-nums"
                        fill={BLOCK_INK}
                        fillOpacity={0.82}
                      >
                        {label}
                      </text>
                    )}
                  </g>
                );
              })}
          </g>
        );
      })}
      {diffRow &&
        differences
          .filter((entry) => entry.to > domain[0] && entry.from < domain[1])
          .map((entry) => {
            const x0 = clamp(x(entry.from));
            const x1 = clamp(x(entry.to));
            return (
              <rect
                key={`${entry.lap}-${entry.from}`}
                x={x0}
                y={top + laneHeight + LANE_GAP}
                width={Math.max(1.5, x1 - x0)}
                height={DIFF_ROW_HEIGHT}
                rx={DIFF_ROW_HEIGHT / 2}
                fill={slots[entry.lap]?.color ?? CHART_THEME.muted}
              />
            );
          })}
    </g>
  );
}

/** The deploy modes either lap used, as a legend beside a pane label. */
export function DeployLegend({
  series,
  x,
  y,
  flags,
  is2026,
}: {
  series: LapSeriesSet;
  x: number;
  y: number;
  flags: LabFlags;
  is2026: boolean;
}) {
  const used = useMemo(() => {
    const modes = new Set<number>();
    for (const lap of series.laps) {
      for (const stretch of deployStretches(series.grid, lap))
        modes.add(stretch.mode);
    }
    return modes;
  }, [series]);
  const entries = deployModeLegend(is2026).filter((entry) =>
    used.has(entry.mode),
  );
  let offset = x;
  return entries.map((entry) => {
    const at = offset;
    offset += 14 + entry.label.length * 5.6 + 10;
    return (
      <g key={entry.mode}>
        <rect
          x={at}
          y={y - 7.5}
          width={9}
          height={9}
          rx={2}
          fill={
            flags.deployColors === "driver"
              ? "var(--color-tone-300)"
              : entry.color
          }
          opacity={
            flags.deployColors === "driver"
              ? DRIVER_MODE_OPACITY[entry.mode]
              : 0.92
          }
        />
        <text x={at + 13} y={y} className="fill-tone-400 text-[10px]">
          {entry.label}
        </text>
      </g>
    );
  });
}

export const DeployPane = memo(function DeployPane({
  series,
  slots,
  width,
  height,
  domain,
  highlight,
  sectorStarts,
  extras,
}: FrameProps & {
  series: LapSeriesSet;
  slots: readonly SlotLap[];
  extras: TraceExtras;
}) {
  return (
    <svg width={width} height={height} className="block" aria-hidden>
      <PaneBackdrop
        width={width}
        height={height}
        domain={domain}
        highlight={highlight}
        sectorStarts={sectorStarts}
      />
      <text x={GUTTER_LEFT + 6} y={13} {...paneLabelProps}>
        <tspan className="fill-tone-400">Deploy</tspan>
      </text>
      <DeployLegend
        series={series}
        x={GUTTER_LEFT + 62}
        y={13}
        flags={extras.flags}
        is2026={extras.is2026}
      />
      <DeployLanes
        series={series}
        slots={slots}
        width={width}
        top={DEPLOY_HEADER}
        domain={domain}
        flags={extras.flags}
      />
    </svg>
  );
});
