import type { ReactNode } from "react";
import { distanceScale, GUTTER_LEFT, plotWidthOf } from "./traceLayout";

/** Pane label style shared with the plain traces: mono caps with a halo in the card colour. */
export const paneLabelProps = {
  className: "font-mono text-[10px] font-medium uppercase tracking-wider",
  stroke: "var(--color-tone-900)",
  strokeWidth: 3,
  paintOrder: "stroke" as const,
};

export interface FrameProps {
  width: number;
  height: number;
  domain: [number, number];
  highlight?: { from: number; to: number };
  sectorStarts?: [number, number];
}

/** A pane's plot background: the tinted panel, the sector 2 band and the picked stretch. */
export function PaneBackdrop({
  width,
  height,
  domain,
  highlight,
  sectorStarts,
}: FrameProps) {
  const plotWidth = plotWidthOf(width);
  const x = distanceScale(width, domain);
  const clamp = (value: number) =>
    Math.min(GUTTER_LEFT + plotWidth, Math.max(GUTTER_LEFT, value));
  // Shade sector 2 only: alternating bands read as sectors without labels on every pane.
  const band = sectorStarts && [
    clamp(x(sectorStarts[0])),
    clamp(x(sectorStarts[1])),
  ];
  const picked = highlight && [
    clamp(x(highlight.from)),
    clamp(x(highlight.to)),
  ];
  return (
    <>
      <rect
        x={GUTTER_LEFT}
        y={0}
        width={plotWidth}
        height={height}
        rx={6}
        fill="color-mix(in oklab, var(--color-tone-0) 1.5%, transparent)"
      />
      {band && band[1] > band[0] && (
        <rect
          x={band[0]}
          y={0}
          width={band[1] - band[0]}
          height={height}
          fill="color-mix(in oklab, var(--color-tone-0) 2.5%, transparent)"
        />
      )}
      {picked && picked[1] > picked[0] && (
        <rect
          x={picked[0]}
          y={0}
          width={picked[1] - picked[0]}
          height={height}
          fill="color-mix(in oklab, var(--color-tone-0) 6%, transparent)"
        />
      )}
    </>
  );
}

export function GutterLabel({
  y,
  color,
  children,
}: {
  y: number;
  color?: string;
  children: ReactNode;
}) {
  return (
    <text
      x={GUTTER_LEFT - 8}
      y={y}
      textAnchor="end"
      dominantBaseline="central"
      className={
        color
          ? "font-mono text-[10px] font-semibold"
          : "fill-tone-500 font-mono text-[9px] font-medium tracking-wider uppercase"
      }
      fill={color}
    >
      {children}
    </text>
  );
}

/** Approximate glyph width of the panes' 10 px mono labels. */
export const MONO_CHAR_PX = 6.1;
