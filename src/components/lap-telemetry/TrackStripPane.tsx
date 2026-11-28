import { memo } from "react";
import type { LabFlags } from "../../lab/flags";
import {
  type FrameProps,
  GutterLabel,
  MONO_CHAR_PX,
  PaneBackdrop,
} from "./paneParts";
import {
  BOARD_HAIRLINE_SPAN_M,
  distanceScale,
  GUTTER_LEFT,
  plotWidthOf,
  type TraceExtras,
} from "./traceLayout";

const STRIP_PILL_HEIGHT = 16;
const STRIP_NAME_ROW = 13;
const STRIP_ZONE_ROW = 9;
const NAME_CHAR_PX = 5.4;
/** Glyph width of the 9 px mono labels under the corners. */
const LABEL_CHAR_PX = 5.6;

export function trackStripHeight(flags: LabFlags): number {
  return (
    (flags.cornerLabels === "names" ? STRIP_NAME_ROW : 0) +
    STRIP_PILL_HEIGHT +
    (flags.trackZones || flags.brakeBoards ? STRIP_ZONE_ROW : 0) +
    6
  );
}

/**
 * The lap's corners as spans on the distance axis, so every trace below reads
 * against the turn it belongs to. Beneath them, where the wing may open, the
 * overtake lines and the speed trap; brake boards appear once zoomed in.
 */
export const TrackStripPane = memo(function TrackStripPane({
  width,
  height,
  domain,
  highlight,
  sectorStarts,
  extras,
}: FrameProps & { extras: TraceExtras }) {
  const { markers, flags } = extras;
  if (!markers) return null;
  const plotWidth = plotWidthOf(width);
  const right = GUTTER_LEFT + plotWidth;
  const x = distanceScale(width, domain);
  const clamp = (value: number) =>
    Math.min(right, Math.max(GUTTER_LEFT, value));
  const named = flags.cornerLabels === "names";
  const pillY = 3 + (named ? STRIP_NAME_ROW : 0);
  const zoneY = pillY + STRIP_PILL_HEIGHT + 4;
  const visible = (from: number, to: number) =>
    to > domain[0] && from < domain[1];

  const pills = markers.corners
    .filter((corner) => visible(corner.startM, corner.endM))
    .map((corner) => {
      const x0 = clamp(x(corner.startM));
      const x1 = clamp(x(corner.endM));
      return { corner, x0, x1, width: Math.max(2, x1 - x0) };
    });
  // One name over each run of corners that share it ("Variante Tamburello" over 2, 3 and 4).
  const names: { name: string; x0: number; x1: number }[] = [];
  if (named) {
    for (const { corner, x0, x1 } of pills) {
      if (!corner.name) continue;
      const last = names[names.length - 1];
      if (last?.name === corner.name) last.x1 = x1;
      else names.push({ name: corner.name, x0, x1 });
    }
  }
  const showBoards =
    flags.brakeBoards && domain[1] - domain[0] <= BOARD_HAIRLINE_SPAN_M * 2;
  const boardLabels = domain[1] - domain[0] <= BOARD_HAIRLINE_SPAN_M;
  const inView = (d: number) => d >= domain[0] && d <= domain[1];

  // Every mark under the corners, then the labels that fit. Boards and lines
  // crowd each other where a detection line sits in a braking zone, so a
  // label gives way to one already placed; the hairline still shows.
  interface Tick {
    key: string;
    x: number;
    text: string | null;
    board: boolean;
    dashed: boolean;
    priority: number;
  }
  const ticks: Tick[] = [
    ...(showBoards ? markers.brakeBoards : [])
      .filter((board) => inView(board.atM))
      .map((board) => ({
        key: `board-${board.corner}-${board.distanceM}`,
        x: x(board.atM),
        text: boardLabels ? String(board.distanceM) : null,
        board: true,
        dashed: false,
        priority: 0,
      })),
    ...(flags.trackZones ? markers.points : [])
      .filter((point) => inView(point.atM))
      .map((point) => ({
        key: `${point.kind}-${point.atM}`,
        x: x(point.atM),
        text:
          point.kind === "speed-trap"
            ? "TRAP"
            : point.kind === "detection"
              ? "DET"
              : "ACT",
        board: false,
        dashed: point.kind !== "activation",
        priority: 1,
      })),
  ];
  const zoneLabels: Tick[] = (flags.trackZones ? markers.wingZones : [])
    .filter((zone) => visible(zone.startM, zone.endM))
    .filter((zone) => clamp(x(zone.endM)) - clamp(x(zone.startM)) > 46)
    .map((zone) => ({
      key: `zone-${zone.startM}`,
      x: clamp(x(zone.startM)) + 1,
      text: markers.wingLabel === "DRS" ? "DRS" : "AERO",
      board: false,
      dashed: false,
      priority: 2,
    }));
  const labels: (Tick & { text: string })[] = [];
  for (const tick of [...ticks, ...zoneLabels].sort(
    (first, second) => first.priority - second.priority || first.x - second.x,
  )) {
    if (!tick.text) continue;
    const width = tick.text.length * LABEL_CHAR_PX + 8;
    const clear = labels.every(
      (other) =>
        tick.x + width <= other.x ||
        other.x + other.text.length * 5.2 + 8 <= tick.x,
    );
    if (clear && tick.x + width <= right)
      labels.push({ ...tick, text: tick.text });
  }

  return (
    <svg width={width} height={height} className="block" aria-hidden>
      <PaneBackdrop
        width={width}
        height={height}
        domain={domain}
        highlight={highlight}
        sectorStarts={sectorStarts}
      />
      <GutterLabel y={pillY + STRIP_PILL_HEIGHT / 2}>Track</GutterLabel>
      {names.map(({ name, x0, x1 }, index) => {
        // Hidden rather than clipped: half a corner name reads as a typo.
        const room =
          Math.min(right, names[index + 1]?.x0 ?? right) -
          Math.max(GUTTER_LEFT, names[index - 1]?.x1 ?? GUTTER_LEFT);
        const textWidth = name.length * NAME_CHAR_PX;
        if (textWidth > Math.max(x1 - x0, room * 0.6)) return null;
        const half = textWidth / 2 + 4;
        const centre = Math.min(
          right - half,
          Math.max(GUTTER_LEFT + half, (x0 + x1) / 2),
        );
        return (
          <text
            key={`${name}-${x0}`}
            x={centre}
            y={11}
            textAnchor="middle"
            className="fill-tone-500 text-[9.5px]"
          >
            {name}
          </text>
        );
      })}
      {pills.map(({ corner, x0, width: pillWidth }) => {
        const label = `T${corner.number}`;
        const fits = pillWidth >= label.length * MONO_CHAR_PX + 6;
        return (
          <g key={corner.number}>
            <rect
              x={x0}
              y={pillY}
              width={pillWidth}
              height={STRIP_PILL_HEIGHT}
              rx={Math.min(5, pillWidth / 2)}
              fill="color-mix(in oklab, var(--color-tone-0) 11%, transparent)"
            />
            {(fits || pillWidth >= String(corner.number).length * 6.1 + 2) && (
              <text
                x={x0 + pillWidth / 2}
                y={pillY + STRIP_PILL_HEIGHT / 2}
                textAnchor="middle"
                dominantBaseline="central"
                className="fill-tone-300 font-mono text-[10px] font-medium"
              >
                {fits ? label : corner.number}
              </text>
            )}
          </g>
        );
      })}
      {flags.trackZones &&
        markers.wingZones
          .filter((zone) => visible(zone.startM, zone.endM))
          .map((zone) => {
            const x0 = clamp(x(zone.startM));
            const x1 = clamp(x(zone.endM));
            return (
              <rect
                key={`${zone.startM}-${zone.endM}`}
                x={x0}
                y={zoneY}
                width={Math.max(1, x1 - x0)}
                height={3}
                rx={1.5}
                className="fill-tone-500"
              />
            );
          })}
      {ticks.map((tick) => (
        <g key={tick.key}>
          <line
            x1={tick.x}
            x2={tick.x}
            y1={tick.board ? pillY + STRIP_PILL_HEIGHT : pillY}
            y2={height}
            className={tick.board ? "stroke-tone-200" : "stroke-tone-300"}
            strokeWidth={1.25}
            strokeDasharray={tick.dashed ? "2 2" : undefined}
          />
        </g>
      ))}
      {labels.map((label) => (
        <text
          key={label.key}
          x={label.x + 3}
          y={zoneY + 3.5}
          className={
            label.board
              ? "fill-tone-200 font-mono text-[9px] font-medium"
              : "fill-tone-400 font-mono text-[9px] font-medium tracking-wide"
          }
          stroke="var(--color-tone-900)"
          strokeWidth={3}
          paintOrder="stroke"
        >
          {label.text}
        </text>
      ))}
    </svg>
  );
});

/** Brake boards as hairlines down every pane, drawn in the stack's overlay once zoomed in. */
export function BoardHairlines({
  extras,
  width,
  domain,
  top,
}: {
  extras: TraceExtras;
  width: number;
  domain: [number, number];
  /** Where the hairlines start: below the corner strip that labels them. */
  top: number;
}) {
  const { markers, flags } = extras;
  if (
    !markers ||
    !flags.brakeBoards ||
    domain[1] - domain[0] > BOARD_HAIRLINE_SPAN_M
  )
    return null;
  const x = distanceScale(width, domain);
  return markers.brakeBoards
    .filter((board) => board.atM >= domain[0] && board.atM <= domain[1])
    .map((board) => (
      <div
        key={`${board.corner}-${board.distanceM}`}
        className="pointer-events-none absolute bottom-0 w-px bg-tone-200/20"
        style={{ left: x(board.atM), top }}
      />
    ));
}
