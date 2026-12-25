import { useMemo, useState, type ReactNode } from "react";
import { compoundInitial } from "../../constants/compounds";
import { getCompoundColor, getCompoundTextColor } from "../../utils/colors";
import { msToLapTime } from "../../utils/format";
import { cn } from "../../utils/cn";
import { chartTickClass, chartTooltipClass } from "./chartStyles";
import { useElementWidth } from "./useElementWidth";

/**
 * The lap chart: every chart whose x axis is laps (race story, lap times,
 * tyre wear, long runs, time trials) is this one component, so they share one
 * look and one crosshair. Panels stack on a shared lap axis; the compound strip
 * sits underneath, safety-car periods are grey washes (yellow would read as
 * Medium), pit stops are hairlines, and the driver's own contacts and warnings
 * ride a lane on top. Lap times read like any time axis, quicker laps lower,
 * and the scale fits the clean laps; pit and SC laps are pinned in an "off
 * scale" gutter above the plot instead of flattening the rest. Faded dot = not counted, flat line = stint average,
 * hollow dot = grid or start.
 */

export type ChartSeriesTone = "you" | "compare";

export interface PositionPanel {
  kind: "position";
  height: number;
  /** Shown in the left gutter when the chart stacks panels. */
  label?: string;
  /** Index 0 is the grid, index n the end of lap n. */
  trace: number[];
  /** Worst position shown (the axis runs P1 to this). */
  maxPosition: number;
  endLabel?: string;
  notes?: { lap: number; position: number; text: string }[];
}

export interface TimeSeries {
  key: string;
  tone: ChartSeriesTone;
  /** Lap times in ms, index lap - 1; null for laps without a time. */
  lapsMs: (number | null)[];
  /** Laps left out of averages, with why (shown faded and in the tooltip). */
  excluded?: ReadonlyMap<number, string>;
  averages?: { from: number; to: number; ms: number }[];
  notes?: { lap: number; text: string }[];
}

export interface TimePanel {
  kind: "time";
  height: number;
  /** Shown in the left gutter when the chart stacks panels. */
  label?: string;
  series: TimeSeries[];
}

export interface WearPanel {
  kind: "wear";
  height: number;
  /** Shown in the left gutter when the chart stacks panels. */
  label?: string;
  /** Worst-wheel wear %, index lap - 1. */
  wear: (number | null)[];
  /** The compared stint's wear on the same laps, drawn in the compare tone. */
  compare?: (number | null)[];
}

/** A running gap to a compared stint, index lap - 1 (ms; negative = ahead).
 *  Time gained plots below zero, like a quicker lap on the time panel. */
export interface GapPanel {
  kind: "gap";
  height: number;
  /** Shown in the left gutter when the chart stacks panels. */
  label?: string;
  gapMs: (number | null)[];
}

export type LapChartPanel = PositionPanel | TimePanel | WearPanel | GapPanel;

export interface LapChartStint {
  from: number;
  to: number;
  compound: string;
  label?: string;
}

export interface LapChartTooltipRow {
  tone?: ChartSeriesTone | "event";
  value: string;
  label: string;
}

const TONE_VAR: Record<ChartSeriesTone, string> = {
  you: "var(--color-chart-you)",
  compare: "var(--color-chart-compare)",
};

const GUTTER_H = 22;
const PANEL_GAP = 20;
/** Stacked panels get more air and a label each, so they read as two charts. */
const STACKED_PANEL_GAP = 44;
const PANEL_LABEL: Record<LapChartPanel["kind"], string> = {
  position: "Position",
  time: "Lap time",
  wear: "Tyre wear",
  gap: "Gap",
};
const EVENT_LANE = 18;
const AXIS_H = 18;

function niceStep(rangeS: number): number {
  if (rangeS <= 1.6) return 0.5;
  if (rangeS <= 4) return 1;
  if (rangeS <= 10) return 2;
  return 5;
}

function tickLabel(ms: number, stepS: number): string {
  const total = ms / 1000;
  const minutes = Math.floor(total / 60);
  const seconds = total - minutes * 60;
  const digits = stepS < 1 ? 1 : 0;
  return `${minutes}:${seconds.toFixed(digits).padStart(digits ? 4 : 2, "0")}`;
}

/** Fit the scale to the clean laps of every series on the axis, and to its
 *  flat lines: a pace put on another run's fuel can sit clear of its dots. */
function timeDomain(
  panel: TimePanel,
  firstLap: number,
  lastLap: number,
): [number, number] {
  const clean = panel.series.flatMap((s) =>
    s.lapsMs.filter(
      (ms, i): ms is number =>
        ms != null &&
        ms > 0 &&
        i + 1 >= firstLap &&
        i + 1 <= lastLap &&
        !s.excluded?.has(i + 1),
    ),
  );
  const lines = panel.series.flatMap((s) =>
    (s.averages ?? [])
      .filter((a) => a.to >= firstLap && a.from <= lastLap)
      .map((a) => a.ms),
  );
  const values = [...clean, ...lines];
  if (values.length === 0) return [0, 1];
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const pad = Math.max(150, (hi - lo) * 0.08);
  return [lo - pad, hi + pad];
}

export function LapChart({
  laps,
  firstLap = 1,
  panels,
  bands = [],
  pits = [],
  stints: allStints = [],
  compareStints: allCompareStints,
  comparePits = [],
  stintLabels,
  events = [],
  eventsLabel = "you",
  tooltip,
  compact = false,
  className,
}: {
  /** The last lap on the axis. */
  laps: number;
  /** The first lap on the axis, for a chart of one stint. */
  firstLap?: number;
  panels: LapChartPanel[];
  bands?: { from: number; to: number; label: string }[];
  /** In-laps; a hairline is drawn at the end of each. */
  pits?: number[];
  stints?: LapChartStint[];
  /** A compared driver's own stints: their strip under yours, their stops as
   *  hairlines in their colour, and their line broken at their stops. */
  compareStints?: LapChartStint[];
  /** The compared driver's in-laps, dashed in their colour. */
  comparePits?: number[];
  /** Names beside the two strips when both show. */
  stintLabels?: { you: string; compare: string };
  events?: { lap: number; kind: "contact" | "warning" }[];
  /** Whose contacts and warnings the events lane shows. */
  eventsLabel?: string;
  tooltip?: (
    lap: number,
  ) => { title: string; rows: LapChartTooltipRow[] } | null;
  compact?: boolean;
  className?: string;
}) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const [hover, setHover] = useState<{ lap: number; y: number } | null>(null);

  // A stint can run into a lap the chart does not draw (an untimed final
  // lap), so clip the strip to the laps on the axis.
  const clip = (list: LapChartStint[]) =>
    list
      .filter((stint) => stint.from <= laps && stint.to >= firstLap)
      .map((stint) => ({
        ...stint,
        from: Math.max(stint.from, firstLap),
        to: Math.min(stint.to, laps),
      }));
  const stints = clip(allStints);
  const compareStints = allCompareStints ? clip(allCompareStints) : null;
  const onAxis = (lap: number) => lap >= firstLap && lap <= laps;
  const span = Math.max(1, laps - firstLap + 1);
  const L = compact ? 4 : 52;
  const R = compact ? 4 : 16;
  const plotW = Math.max(40, width - L - R);
  const slot = plotW / span;
  const xCenter = (lap: number) => L + (lap - firstLap + 0.5) * slot;
  const xEdge = (lap: number) => L + (lap - firstLap + 1) * slot;

  // A single driver's line is neutral ink; blue marks you only when there is
  // another driver on the chart to tell you apart from.
  const compared = panels.some(
    (panel) =>
      (panel.kind === "time" &&
        panel.series.some((s) => s.tone === "compare")) ||
      (panel.kind === "wear" && !!panel.compare) ||
      panel.kind === "gap",
  );
  const tone: Record<ChartSeriesTone, string> = {
    you: compared ? TONE_VAR.you : "var(--color-tone-200)",
    compare: TONE_VAR.compare,
  };
  const stacked = panels.length > 1 && !compact;

  const layout = useMemo(() => {
    let y = events.length && !compact ? EVENT_LANE : 0;
    return panels.map((panel, index) => {
      const top =
        y +
        (index === 0
          ? compact
            ? 4
            : stacked
              ? 22
              : 14
          : stacked
            ? STACKED_PANEL_GAP
            : PANEL_GAP);
      const domain =
        panel.kind === "time" ? timeDomain(panel, firstLap, laps) : null;
      const hasOffScale =
        panel.kind === "time" &&
        panel.series.some((s) =>
          s.lapsMs.some(
            (ms, i) => ms != null && domain && ms > domain[1] && onAxis(i + 1),
          ),
        );
      const gutter = hasOffScale && !compact ? GUTTER_H : 0;
      y = top + gutter + panel.height;
      return {
        panel,
        top,
        plotTop: top + gutter,
        bottom: top + gutter + panel.height,
        gutter,
        domain,
      };
    });
  }, [panels, events.length, compact, stacked]);
  const plotBottom = layout.at(-1)?.bottom ?? 0;
  const contentBottom = layout.at(-1)?.bottom ?? 0;
  const height = contentBottom + (compact ? 4 : AXIS_H + 4);

  const elements: ReactNode[] = [];
  // One mark per kind per lap: a pile-up of contacts on one lap is one ✕,
  // and the tooltip lists them.
  const eventsByLap = new Map<number, ("contact" | "warning")[]>();
  for (const event of events) {
    const kinds = eventsByLap.get(event.lap) ?? [];
    if (!kinds.includes(event.kind))
      eventsByLap.set(event.lap, [...kinds, event.kind]);
  }

  layout.forEach(({ panel, top, plotTop, bottom, gutter, domain }, pi) => {
    const key = `p${pi}`;
    if (stacked) {
      elements.push(
        <text
          key={`${key}-label`}
          x={0}
          y={top - 9}
          className="fill-tone-400 text-[10.5px] font-semibold tracking-wide uppercase"
        >
          {panel.label ?? PANEL_LABEL[panel.kind]}
        </text>,
      );
      if (pi > 0) {
        const previous = layout[pi - 1];
        const y = (previous.bottom + top) / 2 - 6;
        elements.push(
          <line
            key={`${key}-divider`}
            x1={0}
            x2={L + plotW}
            y1={y}
            y2={y}
            className="stroke-tone-800"
          />,
        );
      }
    }
    for (const fullBand of bands) {
      if (fullBand.to < firstLap || fullBand.from > laps) continue;
      // A one-stint chart crops a Safety Car period that started before it.
      const band = {
        ...fullBand,
        from: Math.max(fullBand.from, firstLap),
        to: Math.min(fullBand.to, laps),
      };
      elements.push(
        <rect
          key={`${key}-band-${band.from}`}
          x={xEdge(band.from - 1)}
          y={top}
          width={xEdge(band.to) - xEdge(band.from - 1)}
          height={bottom - top}
          className="fill-tone-0/[0.05]"
        />,
      );
      if (pi === 0 && !compact) {
        elements.push(
          <text
            key={`${key}-bandl-${band.from}`}
            x={(xEdge(band.from - 1) + xEdge(band.to)) / 2}
            y={top - 4}
            textAnchor="middle"
            className="fill-tone-400 text-[10px] font-semibold tracking-wider"
          >
            {band.label}
          </text>,
        );
      }
    }
    if (!compact) {
      for (const pit of pits) {
        if (!onAxis(pit)) continue;
        elements.push(
          <line
            key={`${key}-pit-${pit}`}
            x1={xEdge(pit)}
            x2={xEdge(pit)}
            y1={top}
            y2={bottom}
            className="stroke-tone-700"
          />,
        );
      }
      for (const pit of comparePits) {
        if (!onAxis(pit)) continue;
        elements.push(
          <line
            key={`${key}-cpit-${pit}`}
            x1={xEdge(pit)}
            x2={xEdge(pit)}
            y1={top}
            y2={bottom}
            stroke={tone.compare}
            strokeDasharray="3 3"
            opacity={0.45}
          />,
        );
      }
    }

    if (panel.kind === "position") {
      const y = (p: number) =>
        top + ((p - 1) / Math.max(1, panel.maxPosition - 1)) * (bottom - top);
      const x = (i: number) => (i === 0 ? L : xEdge(i));
      if (!compact) {
        const step = panel.maxPosition > 12 ? 5 : 2;
        for (let p = 1; p <= panel.maxPosition; p += step) {
          elements.push(
            <g key={`${key}-g${p}`}>
              <line
                x1={L}
                x2={L + plotW}
                y1={y(p)}
                y2={y(p)}
                className="stroke-tone-800"
              />
              <text
                x={L - 8}
                y={y(p) + 3.5}
                textAnchor="end"
                className={chartTickClass}
              >
                P{p}
              </text>
            </g>,
          );
        }
      }
      const points = panel.trace
        .map((p, i) =>
          p > 0
            ? `${x(i).toFixed(1)},${y(Math.min(p, panel.maxPosition)).toFixed(1)}`
            : null,
        )
        .filter(Boolean);
      elements.push(
        <polyline
          key={`${key}-line`}
          points={points.join(" ")}
          fill="none"
          stroke={tone.you}
          strokeWidth={2}
          strokeLinejoin="round"
          strokeLinecap="round"
        />,
      );
      const first = panel.trace[0];
      const lastIndex = panel.trace.length - 1;
      const last = panel.trace[lastIndex];
      if (first > 0) {
        elements.push(
          <circle
            key={`${key}-start`}
            cx={x(0)}
            cy={y(first)}
            r={compact ? 3 : 4}
            stroke={tone.you}
            strokeWidth={2}
            className="fill-tone-900"
          />,
        );
      }
      if (last > 0) {
        elements.push(
          <circle
            key={`${key}-end`}
            cx={x(lastIndex)}
            cy={y(Math.min(last, panel.maxPosition))}
            r={compact ? 3.5 : 4.5}
            fill={tone.you}
            className="stroke-tone-900"
            strokeWidth={2}
          />,
        );
        if (panel.endLabel && !compact) {
          elements.push(
            <text
              key={`${key}-endl`}
              x={x(lastIndex) - 10}
              y={y(Math.min(last, panel.maxPosition)) - 9}
              textAnchor="end"
              className="fill-tone-100 text-[11px] font-medium"
            >
              {panel.endLabel}
            </text>,
          );
        }
      }
      for (const note of panel.notes ?? []) {
        if (compact) continue;
        // Sit the label on the side the trace leaves empty over the next few
        // laps: a flat or climbing line keeps the space below it free.
        const ahead = panel.trace.slice(note.lap + 1, note.lap + 4);
        const falls = ahead.some((p) => p > note.position);
        const climbs = ahead.some((p) => p < note.position);
        const py = y(Math.min(note.position, panel.maxPosition));
        const below = (!falls || climbs) && py + 15 <= bottom;
        elements.push(
          <text
            key={`${key}-note-${note.lap}`}
            x={x(note.lap) + 8}
            y={below ? py + 15 : py - 7}
            className="fill-tone-400 text-[10.5px]"
          >
            {note.text}
          </text>,
        );
      }
    }

    if (panel.kind === "time" && domain) {
      const [lo, hi] = domain;
      const y = (ms: number) =>
        bottom - ((ms - lo) / (hi - lo)) * (bottom - plotTop);
      // Off-scale laps (pit, SC) sit in the gutter above the plot.
      const offScaleY = top + 9;
      const step = niceStep((hi - lo) / 1000) * 1000;
      if (!compact) {
        for (let t = Math.ceil(lo / step) * step; t <= hi; t += step) {
          elements.push(
            <g key={`${key}-t${t}`}>
              <line
                x1={L}
                x2={L + plotW}
                y1={y(t)}
                y2={y(t)}
                className="stroke-tone-800"
              />
              <text
                x={L - 8}
                y={y(t) + 3.5}
                textAnchor="end"
                className={chartTickClass}
              >
                {tickLabel(t, step / 1000)}
              </text>
            </g>,
          );
        }
        if (gutter) {
          elements.push(
            <g key={`${key}-gutter`}>
              <line
                x1={L}
                x2={L + plotW}
                y1={plotTop - 3}
                y2={plotTop - 3}
                className="stroke-tone-800"
                strokeDasharray="2 3"
              />
              <text
                x={L - 8}
                y={offScaleY + 3.5}
                textAnchor="end"
                className="fill-tone-500 text-[10px]"
              >
                off scale
              </text>
            </g>,
          );
        }
      }
      const stintOf = (lap: number, list: LapChartStint[]) =>
        list.findIndex((s) => lap >= s.from && lap <= s.to);
      for (const series of panel.series) {
        const seriesStints =
          series.tone === "compare" && compareStints ? compareStints : stints;
        const color = tone[series.tone];
        // The compared line is a reference beside yours: lighter and thinner,
        // so your own laps stay the line the eye follows.
        const reference = series.tone === "compare";
        // Lines join clean laps only, broken at stint changes.
        let segment: string[] = [];
        let segmentStint = -1;
        const flush = () => {
          if (segment.length > 1) {
            elements.push(
              <polyline
                key={`${key}-${series.key}-seg-${elements.length}`}
                points={segment.join(" ")}
                fill="none"
                stroke={color}
                strokeWidth={reference ? 1.5 : 2}
                strokeLinejoin="round"
                strokeLinecap="round"
                opacity={reference ? 0.55 : 1}
              />,
            );
          }
          segment = [];
        };
        series.lapsMs.forEach((ms, i) => {
          const lap = i + 1;
          if (ms == null || ms <= 0 || !onAxis(lap)) return;
          const excluded = series.excluded?.has(lap) || ms > hi;
          if (excluded) return;
          const s = stintOf(lap, seriesStints);
          if (segment.length && s !== segmentStint) flush();
          segmentStint = s;
          segment.push(`${xCenter(lap).toFixed(1)},${y(ms).toFixed(1)}`);
        });
        flush();
        series.lapsMs.forEach((ms, i) => {
          const lap = i + 1;
          if (ms == null || ms <= 0 || !onAxis(lap)) return;
          const offScale = ms > hi;
          const excluded = series.excluded?.has(lap) || offScale;
          if (series.tone === "compare" && excluded) return;
          if (offScale && !gutter) return;
          elements.push(
            <circle
              key={`${key}-${series.key}-d${lap}`}
              cx={xCenter(lap)}
              cy={offScale ? offScaleY : y(ms)}
              r={reference ? 2.4 : compact ? 2.5 : 3.6}
              fill={color}
              opacity={excluded ? 0.35 : reference ? 0.6 : 1}
              className={excluded ? "" : "stroke-tone-900"}
              strokeWidth={excluded ? 0 : 1.5}
            />,
          );
        });
        for (const average of (series.averages ?? [])
          .filter((a) => a.to >= firstLap && a.from <= laps)
          .map((a) => ({
            ...a,
            from: Math.max(a.from, firstLap),
            to: Math.min(a.to, laps),
          }))) {
          elements.push(
            <line
              key={`${key}-${series.key}-avg-${average.from}`}
              x1={xCenter(average.from) - 6}
              x2={xCenter(average.to) + 6}
              y1={y(average.ms)}
              y2={y(average.ms)}
              stroke={color}
              strokeWidth={1.5}
              strokeDasharray={reference ? "4 4" : undefined}
              opacity={reference ? 0.35 : 0.5}
            />,
          );
          // A compared stint's average is a reference line; its number is
          // on the page, and two labels this close would collide.
          if (!compact && series.tone === "you") {
            // Beside the line's end, or above it when that would run off
            // the right edge (a stint that ends on the last lap).
            const fits = xCenter(average.to) + 62 <= width;
            elements.push(
              <text
                key={`${key}-${series.key}-avgl-${average.from}`}
                x={fits ? xCenter(average.to) + 10 : xCenter(average.to) + 6}
                y={fits ? y(average.ms) + 4 : y(average.ms) - 6}
                textAnchor={fits ? "start" : "end"}
                className="fill-tone-400 text-[10.5px] tabular-nums"
              >
                {msToLapTime(average.ms)}
              </text>,
            );
          }
        }
        for (const note of series.notes ?? []) {
          const ms = series.lapsMs[note.lap - 1];
          if (ms == null || compact || !onAxis(note.lap)) continue;
          const offScale = ms > hi;
          elements.push(
            <text
              key={`${key}-${series.key}-n${note.lap}`}
              x={xCenter(note.lap)}
              y={(offScale ? offScaleY : y(ms)) - 9}
              textAnchor="middle"
              className="fill-tone-400 text-[10px]"
            >
              {note.text}
            </text>,
          );
        }
      }
    }

    if (panel.kind === "wear") {
      const max = 80;
      const y = (v: number) => top + (1 - v / max) * (bottom - top);
      if (!compact) {
        for (const v of [0, 25, 50]) {
          elements.push(
            <g key={`${key}-w${v}`}>
              <line
                x1={L}
                x2={L + plotW}
                y1={y(v)}
                y2={y(v)}
                className="stroke-tone-800"
              />
              <text
                x={L - 8}
                y={y(v) + 3.5}
                textAnchor="end"
                className={chartTickClass}
              >
                {v}%
              </text>
            </g>,
          );
        }
        elements.push(
          <g key={`${key}-limit`}>
            <line
              x1={L}
              x2={L + plotW}
              y1={y(75)}
              y2={y(75)}
              className="stroke-tone-400"
              strokeOpacity={0.5}
            />
            <text
              x={L - 8}
              y={y(75) + 3.5}
              textAnchor="end"
              className="fill-tone-500 text-[10.5px]"
            >
              75%
            </text>
          </g>,
        );
      }
      const wearStints = stints.length
        ? stints
        : [{ from: firstLap, to: laps, compound: "" }];
      // The compared stint first, so your line draws over it.
      for (const stint of panel.compare ? (compareStints ?? wearStints) : []) {
        const pts: string[] = [];
        for (let lap = stint.from; lap <= stint.to; lap++) {
          const v = panel.compare![lap - 1];
          if (v != null)
            pts.push(`${xCenter(lap).toFixed(1)},${y(v).toFixed(1)}`);
        }
        if (pts.length < 2) continue;
        elements.push(
          <polyline
            key={`${key}-wc-${stint.from}`}
            points={pts.join(" ")}
            fill="none"
            stroke={tone.compare}
            strokeWidth={1.5}
            strokeLinejoin="round"
            opacity={0.55}
          />,
        );
      }
      for (const stint of wearStints) {
        const pts: [number, number][] = [];
        for (let lap = stint.from; lap <= stint.to; lap++) {
          const v = panel.wear[lap - 1];
          if (v != null) pts.push([xCenter(lap), y(v)]);
        }
        if (pts.length === 0) continue;
        elements.push(
          <polyline
            key={`${key}-wl-${stint.from}`}
            points={pts
              .map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`)
              .join(" ")}
            fill="none"
            stroke={tone.you}
            strokeWidth={2}
            strokeLinejoin="round"
          />,
        );
        const [ex, ey] = pts[pts.length - 1];
        const endWear = panel.wear[stint.to - 1];
        elements.push(
          <circle
            key={`${key}-wd-${stint.from}`}
            cx={ex}
            cy={ey}
            r={4}
            fill={tone.you}
            className="stroke-tone-900"
            strokeWidth={2}
          />,
        );
        if (endWear != null && !compact) {
          elements.push(
            <text
              key={`${key}-wt-${stint.from}`}
              x={ex}
              y={ey - 9}
              textAnchor="middle"
              className="fill-tone-100 text-[11px] font-medium tabular-nums"
            >
              {Math.round(endWear)}%
            </text>,
          );
        }
      }
    }

    if (panel.kind === "gap") {
      const values = panel.gapMs.flatMap((v, i) =>
        v != null && onAxis(i + 1) ? [{ lap: i + 1, v }] : [],
      );
      const lo = Math.min(0, ...values.map((p) => p.v));
      const hi = Math.max(0, ...values.map((p) => p.v));
      const pad = Math.max(250, (hi - lo) * 0.12);
      const [dLo, dHi] = [lo - pad, hi + pad];
      // Gained time (negative) plots low, like a quicker lap above it.
      const y = (ms: number) =>
        top + ((dHi - ms) / (dHi - dLo)) * (bottom - top);
      const zero = y(0);
      if (!compact) {
        const step = niceStep((dHi - dLo) / 1000) * 1000;
        for (let t = Math.ceil(dLo / step) * step; t <= dHi; t += step) {
          elements.push(
            <g key={`${key}-g${t}`}>
              <line
                x1={L}
                x2={L + plotW}
                y1={y(t)}
                y2={y(t)}
                className={t === 0 ? "stroke-tone-600" : "stroke-tone-800"}
              />
              <text
                x={L - 8}
                y={y(t) + 3.5}
                textAnchor="end"
                className={chartTickClass}
              >
                {t === 0 ? "0" : `${t > 0 ? "+" : "−"}${Math.abs(t / 1000)} s`}
              </text>
            </g>,
          );
        }
      }
      if (values.length > 0) {
        // The run starts level, on the lap before the first paired one.
        const startX = Math.max(L, xCenter(values[0].lap - 1));
        const pts = [
          [startX, zero],
          ...values.map((p) => [xCenter(p.lap), y(p.v)]),
        ];
        const line = pts.map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`);
        const area = [
          ...line,
          `${pts[pts.length - 1][0].toFixed(1)},${zero.toFixed(1)}`,
        ];
        elements.push(
          <g key={`${key}-area`}>
            <clipPath id={`${key}-ahead`}>
              <rect
                x={L}
                y={zero}
                width={plotW}
                height={Math.max(0, bottom - zero)}
              />
            </clipPath>
            <clipPath id={`${key}-behind`}>
              <rect
                x={L}
                y={top}
                width={plotW}
                height={Math.max(0, zero - top)}
              />
            </clipPath>
            <polygon
              points={area.join(" ")}
              clipPath={`url(#${key}-ahead)`}
              className="fill-ahead/15"
            />
            <polygon
              points={area.join(" ")}
              clipPath={`url(#${key}-behind)`}
              className="fill-behind/15"
            />
          </g>,
          <polyline
            key={`${key}-line`}
            points={line.join(" ")}
            fill="none"
            stroke="var(--color-tone-200)"
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />,
          ...values.map((p) => (
            <circle
              key={`${key}-d${p.lap}`}
              cx={xCenter(p.lap)}
              cy={y(p.v)}
              r={compact ? 2 : 2.8}
              fill="var(--color-tone-200)"
            />
          )),
        );
        const last = values[values.length - 1];
        if (!compact) {
          const fits = xCenter(last.lap) + 56 <= width;
          elements.push(
            <text
              key={`${key}-end`}
              x={fits ? xCenter(last.lap) + 9 : xCenter(last.lap) - 6}
              y={fits ? y(last.v) + 4 : y(last.v) - 8}
              textAnchor={fits ? "start" : "end"}
              className={cn(
                "text-[11px] font-semibold tabular-nums",
                last.v < 0
                  ? "fill-ahead"
                  : last.v > 0
                    ? "fill-behind"
                    : "fill-tone-300",
              )}
            >
              {`${last.v > 0 ? "+" : last.v < 0 ? "−" : ""}${(Math.abs(last.v) / 1000).toFixed(2)} s`}
            </text>,
          );
        }
      }
    }
  });

  if (!compact) {
    for (const [lap, kinds] of eventsByLap) {
      kinds.forEach((kind, i) => {
        elements.push(
          <text
            key={`ev-${lap}-${i}`}
            x={xCenter(lap) + (i - (kinds.length - 1) / 2) * 9}
            y={12}
            textAnchor="middle"
            className={cn(
              "text-[11px] font-bold",
              kind === "contact" ? "fill-tone-100" : "fill-warning",
            )}
          >
            {kind === "contact" ? "✕" : "!"}
          </text>,
        );
      });
    }
    if (events.length) {
      elements.push(
        <text
          key="ev-label"
          x={L - 8}
          y={12}
          textAnchor="end"
          className="fill-tone-500 text-[10px]"
        >
          {eventsLabel}
        </text>,
      );
    }
    const step = span > 40 ? 10 : 5;
    for (let lap = firstLap; lap <= laps; lap++) {
      if (lap !== firstLap && lap % step !== 0 && lap !== laps) continue;
      if (
        lap !== laps &&
        laps - lap < step / 2 &&
        lap % step === 0 &&
        lap !== firstLap
      )
        continue;
      // Too close to the first label to read.
      if (lap !== firstLap && lap - firstLap < step / 2 && lap !== laps)
        continue;
      elements.push(
        <text
          key={`x${lap}`}
          x={xCenter(lap)}
          y={contentBottom + 14}
          textAnchor="middle"
          className={chartTickClass}
        >
          L{lap}
        </text>,
      );
    }
  }

  const tip = hover && tooltip ? tooltip(hover.lap) : null;

  return (
    <div ref={ref} className={cn("relative select-none", className)}>
      <svg
        // Fluid width: a fixed pixel width would set the grid/flex parent's
        // min-content to the pre-measure fallback and push it off-screen.
        width="100%"
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className="block overflow-visible"
      >
        {elements}
        {hover && (
          <line
            x1={xCenter(hover.lap)}
            x2={xCenter(hover.lap)}
            y1={4}
            y2={plotBottom}
            className="pointer-events-none stroke-tone-0/30"
          />
        )}
        {tooltip && (
          <rect
            x={L}
            y={0}
            width={plotW}
            height={height}
            fill="transparent"
            className="cursor-crosshair"
            onPointerMove={(event) => {
              const rect = (
                event.currentTarget.ownerSVGElement as SVGSVGElement
              ).getBoundingClientRect();
              const px = event.clientX - rect.left;
              const lap = Math.min(
                laps,
                Math.max(firstLap, firstLap + Math.floor((px - L) / slot)),
              );
              setHover({ lap, y: event.clientY - rect.top });
            }}
            onPointerLeave={() => setHover(null)}
          />
        )}
      </svg>
      {stints.length > 0 && (
        <StintStrip
          stints={stints}
          firstLap={firstLap}
          span={span}
          plotW={plotW}
          gutter={{ left: L, right: R }}
          compact={compact}
          label={compareStints?.length ? stintLabels?.you : undefined}
          labelColor={tone.you}
        />
      )}
      {compareStints && compareStints.length > 0 && !compact && (
        <StintStrip
          stints={compareStints}
          firstLap={firstLap}
          span={span}
          plotW={plotW}
          gutter={{ left: L, right: R }}
          compact={compact}
          label={stintLabels?.compare}
          labelColor={tone.compare}
          reference
        />
      )}
      {tip && hover && (
        <div
          className={cn(chartTooltipClass, "absolute z-10 min-w-44 px-3 py-2")}
          style={{
            left:
              xCenter(hover.lap) + 190 > width
                ? undefined
                : xCenter(hover.lap) + 12,
            right:
              xCenter(hover.lap) + 190 > width
                ? width - xCenter(hover.lap) + 12
                : undefined,
            top: Math.max(0, hover.y - 24),
          }}
        >
          <div className="mb-1 text-tone-400">{tip.title}</div>
          {tip.rows.map((row, i) => (
            <div
              key={i}
              className="grid grid-cols-[12px_auto_1fr] items-baseline gap-2 py-0.5"
            >
              <span
                className="inline-block h-0.5 w-3 rounded-full"
                style={{
                  background:
                    row.tone && row.tone !== "event"
                      ? tone[row.tone]
                      : "transparent",
                }}
              />
              <b className="font-semibold text-tone-50 tabular-nums">
                {row.value}
              </b>
              <span className="text-tone-400">{row.label}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** One driver's tyre stints under the chart, on its lap scale. With a
 *  compared driver, each strip carries its driver's name in the gutter. */
function StintStrip({
  stints,
  firstLap,
  span,
  plotW,
  gutter,
  compact,
  label,
  labelColor,
  reference = false,
}: {
  stints: LapChartStint[];
  firstLap: number;
  span: number;
  plotW: number;
  gutter: { left: number; right: number };
  compact: boolean;
  label?: string;
  labelColor: string;
  reference?: boolean;
}) {
  return (
    <div
      className={cn("relative", reference ? "mt-1 h-5" : "mt-2 h-6")}
      style={{ marginLeft: gutter.left, marginRight: gutter.right }}
    >
      {label && (
        <span
          className="absolute top-1/2 flex -translate-y-1/2 items-center justify-end gap-1 pr-2 text-2xs text-tone-400"
          style={{ left: -gutter.left, width: gutter.left }}
          title={label}
        >
          <span
            className="h-0.5 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: labelColor }}
          />
          <span className="truncate">{label}</span>
        </span>
      )}
      {stints.map((stint) => (
        <div
          key={stint.from}
          className={cn(
            "absolute top-0 flex items-center justify-center overflow-hidden rounded-md border-2 border-tone-900 font-semibold whitespace-nowrap",
            reference ? "h-5 text-[11px]" : "h-6 text-xs",
          )}
          style={{
            left: `${((stint.from - firstLap) / span) * 100}%`,
            width: `${((stint.to - stint.from + 1) / span) * 100}%`,
            backgroundColor: getCompoundColor(stint.compound),
            color: getCompoundTextColor(stint.compound),
            opacity: reference ? 0.8 : 1,
          }}
        >
          {!compact && (
            <span className="truncate px-1">
              {plotW * ((stint.to - stint.from + 1) / span) > 70
                ? (stint.label ??
                  `${stint.compound} · ${stint.to - stint.from + 1}`)
                : compoundInitial(stint.compound)}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

/** Legend keys that mirror the marks: a short line per series. */
export function LapChartLegend({
  items,
}: {
  items: { tone: ChartSeriesTone; label: string }[];
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-tone-400">
      {items.map((item) => (
        <span key={item.label} className="inline-flex items-center gap-1.5">
          <span
            className="inline-block h-0.5 w-3 rounded-full"
            style={{ background: TONE_VAR[item.tone] }}
          />
          {item.label}
        </span>
      ))}
    </div>
  );
}
