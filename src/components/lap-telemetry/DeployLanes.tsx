import { memo, useMemo } from "react";
import {
  BOOST_MODE,
  deployDifferences,
  deployStretches,
  OVERTAKE_BOOST_MODE,
  type DeployStretch,
} from "../../analysis/lapEnergy";
import type { LapSeriesSet } from "../../analysis/lapTelemetryAnalysis";
import type { LapSpans } from "../../analysis/overtakeMode";
import { CHART_THEME, ERS_MODE_COLORS } from "../../constants/colors";
import { deployModeLegend } from "./ers";
import { BATTERY_GAUGE_MJ } from "./panes";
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

const LANE_HEIGHT = 16;
const LANE_GAP = 4;
const DIFF_ROW_HEIGHT = 5;
const DEPLOY_HEADER = 20;
/** Dark ink for labels on the bright mode fills in both themes. */
const BLOCK_INK = "#0b0b0c";

export function deployPaneHeight(lapCount: number): number {
  return (
    DEPLOY_HEADER +
    lapCount * LANE_HEIGHT +
    (lapCount - 1) * LANE_GAP +
    (lapCount === 2 ? DIFF_ROW_HEIGHT + LANE_GAP : 0) +
    6
  );
}

function blockLabel(stretch: DeployStretch, widthPx: number) {
  // A lap without a battery channel shows the stretch length.
  const energy = stretch.usedMj;
  const value =
    energy !== null
      ? `${Math.round((energy / BATTERY_GAUGE_MJ) * 100)}`
      : `${Math.round(stretch.to - stretch.from)}`;
  const unit = energy !== null ? "%" : " m";
  const full = value + unit;
  if (widthPx >= full.length * MONO_CHAR_PX + 8) return full;
  return widthPx >= value.length * MONO_CHAR_PX + 6 ? value : null;
}

/** The parts of a block driven on Boost with Overtake Mode unlocked. */
function overtakeParts(stretch: DeployStretch, spans: LapSpans | undefined) {
  const parts: { from: number; to: number }[] = [];
  if (stretch.mode !== BOOST_MODE || !spans) return parts;
  for (const span of spans) {
    const from = Math.max(span[0], stretch.from),
      to = Math.min(span[1], stretch.to);
    if (to <= from) continue;
    // Unlocked again at the line it ran to: one part, without a seam.
    const last = parts.at(-1);
    if (last?.to === from) last.to = to;
    else parts.push({ from, to });
  }
  return parts;
}

/**
 * One lane per lap: a block wherever that lap held a deploy mode, in the
 * mode's HUD colour. A Boost that runs into Overtake Mode changes colour on
 * the way but stays one block, as it is one press of the button. Stacked on the trace distance axis, so who deployed
 * where, and who held it longer, reads off the block edges.
 */
function DeployLanes({
  series,
  slots,
  overtake,
  width,
  domain,
}: {
  series: LapSeriesSet;
  slots: readonly SlotLap[];
  overtake: TraceExtras["overtake"];
  width: number;
  domain: [number, number];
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
  const diffRow = series.laps.length === 2;
  const laneTop = (index: number) =>
    DEPLOY_HEADER +
    index * (LANE_HEIGHT + LANE_GAP) +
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
              height={LANE_HEIGHT}
              rx={4}
              fill="color-mix(in oklab, var(--color-tone-0) 4%, transparent)"
            />
            {slot && (
              <GutterLabel y={y + LANE_HEIGHT / 2} color={slot.color}>
                {slot.slot}
              </GutterLabel>
            )}
            {!lap.ersRecorded.mode && (
              <text
                x={GUTTER_LEFT + 8}
                y={y + LANE_HEIGHT / 2 + 0.5}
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
                const label = blockLabel(stretch, blockWidth);
                const block = {
                  x: x0,
                  y,
                  width: blockWidth,
                  height: LANE_HEIGHT,
                  rx: Math.min(3, blockWidth / 2),
                };
                return (
                  <g key={stretch.from}>
                    <g opacity={0.92}>
                      <rect {...block} fill={ERS_MODE_COLORS[stretch.mode]} />
                      {/* The same block cut to its part, so the ends stay
                          round. */}
                      {overtakeParts(stretch, overtake[index]).map((part) => (
                        <rect
                          key={part.from}
                          {...block}
                          fill={ERS_MODE_COLORS[OVERTAKE_BOOST_MODE]}
                          style={{
                            clipPath: `inset(0 ${Math.max(0, x1 - clamp(x(part.to)))}px 0 ${clamp(x(part.from)) - x0}px)`,
                          }}
                        />
                      ))}
                    </g>
                    {label && (
                      <text
                        x={x0 + blockWidth / 2}
                        y={y + LANE_HEIGHT / 2 + 0.5}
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
                y={DEPLOY_HEADER + LANE_HEIGHT + LANE_GAP}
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
function DeployLegend({
  series,
  x,
  y,
  is2026,
  overtake,
}: {
  series: LapSeriesSet;
  x: number;
  y: number;
  is2026: boolean;
  overtake: TraceExtras["overtake"];
}) {
  const used = useMemo(() => {
    const modes = new Set<number>();
    series.laps.forEach((lap, index) => {
      for (const stretch of deployStretches(series.grid, lap)) {
        const unlockedM = overtakeParts(stretch, overtake[index]).reduce(
          (sum, part) => sum + part.to - part.from,
          0,
        );
        if (unlockedM > 0) modes.add(OVERTAKE_BOOST_MODE);
        if (unlockedM < stretch.to - stretch.from) modes.add(stretch.mode);
      }
    });
    return modes;
  }, [series, overtake]);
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
          fill={entry.color}
          opacity={0.92}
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
        is2026={extras.is2026}
        overtake={extras.overtake}
      />
      <DeployLanes
        series={series}
        slots={slots}
        overtake={extras.overtake}
        width={width}
        domain={domain}
      />
    </svg>
  );
});
