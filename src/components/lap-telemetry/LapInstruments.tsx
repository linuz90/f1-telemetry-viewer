import { useMemo } from "react";
import { gearShifts } from "../../analysis/lapCoach";
import {
  ersModeLabel,
  isBoost,
  OVERTAKE_BOOST_MODE,
} from "../../analysis/lapEnergy";
import { lowerBound, valueAt } from "../../analysis/lapTelemetryAnalysis";
import {
  CHART_THEME,
  ERS_MODE_COLORS,
  SHIFT_LIGHT_COLORS,
} from "../../constants/colors";
import { cn } from "../../utils/cn";

/**
 * The instruments the onboard's HUD and the Track panel's readout share, sized
 * in ems so each sets its own scale.
 */

/** Inputs along the road, for one lap or for two at the same places. */
export interface PedalSeries {
  grid: ArrayLike<number>;
  laps: readonly {
    channels: Record<"throttle" | "brake" | "gear", ArrayLike<number>>;
  }[];
}

/** The road a pedal trace shows behind and ahead of the car, metres. */
const BACK_M = 200;
const AHEAD_M = 100;
const SPAN_M = BACK_M + AHEAD_M;
/** Room above and below the trace, in pedal percent, for its line's width. */
const PAD = 4;
/** Below this a pedal is up: its line is left out, so none runs along zero. */
const PRESSED_PCT = 0.5;
/** Full steering lock (±100%) drawn as a quarter turn of the wheel. */
const WHEEL_LOCK_DEG = 90;

/** The past fades out to the left; the road to come is dimmed from the car on. */
const ROAD_FADE = `linear-gradient(to right, transparent, #000 7%, #000 ${(BACK_M / SPAN_M) * 100}%, rgb(0 0 0 / 0.45) 0, rgb(0 0 0 / 0.45) 93%, transparent)`;

const across = (metres: number) => `${(metres / SPAN_M) * 100}%`;
const height = (pct: number) => 100 - Math.min(100, Math.max(0, pct));

/**
 * Lap A's throttle (green) and brake (red) along the road, over lap B's in the
 * same colours, dashed and dim, with A's gear changes numbered underneath. The line marks the car; what
 * lies past it is the road still to come, dimmed.
 */
export function PedalTrace({
  series: { grid, laps },
  at,
  className,
}: {
  series: PedalSeries;
  /** The car's distance in metres, or null for an empty graph. */
  at: number | null;
  className?: string;
}) {
  const [a, b] = laps;
  const shifts = useMemo(
    () => (a ? gearShifts(grid, a.channels.gear) : []),
    [grid, a],
  );
  const start = (at ?? 0) - BACK_M;
  // One grid point past each edge, so the lines leave through the sides.
  const from = Math.max(0, lowerBound(grid, start) - 1);
  const to = Math.min(grid.length - 1, lowerBound(grid, start + SPAN_M));
  const point = (values: ArrayLike<number>, i: number) =>
    `${(grid[i] - start).toFixed(1)} ${height(values[i]).toFixed(1)}`;
  const line = (values: ArrayLike<number>, first = from) => {
    let path = "";
    let down = false;
    for (let i = first + 1; i <= to; i++) {
      const pressed = Math.max(values[i - 1], values[i]) > PRESSED_PCT;
      if (pressed)
        path += `${down ? "" : `M${point(values, i - 1)}`}L${point(values, i)}`;
      down = pressed;
    }
    return path;
  };
  // From where the pedal went down, off the graph or not: dashes count from a
  // line's start, so cutting it at the edge would make them crawl in playback.
  const pressedFrom = (values: ArrayLike<number>) => {
    let i = from;
    while (i > 0 && values[i] > PRESSED_PCT) i--;
    return i;
  };
  const area = (values: ArrayLike<number>) => {
    let path = `M${(grid[from] - start).toFixed(1)} 100`;
    for (let i = from; i <= to; i++) path += `L${point(values, i)}`;
    return `${path}L${(grid[to] - start).toFixed(1)} 100Z`;
  };
  const pedals = a &&
    at !== null && [
      {
        values: a.channels.throttle,
        other: b?.channels.throttle,
        color: CHART_THEME.ahead,
      },
      {
        values: a.channels.brake,
        other: b?.channels.brake,
        color: CHART_THEME.behind,
      },
    ];
  return (
    <div className={cn("relative", className)} aria-hidden>
      <div className="absolute inset-0" style={{ maskImage: ROAD_FADE }}>
        <svg
          viewBox={`0 ${-PAD} ${SPAN_M} ${100 + 2 * PAD}`}
          preserveAspectRatio="none"
          className="absolute inset-0 h-[calc(100%-1em)] w-full"
          fill="none"
          strokeLinejoin="round"
        >
          <path
            d={`M0 50H${SPAN_M}`}
            className="stroke-tone-500/25"
            strokeWidth="1"
            strokeDasharray="2 4"
            vectorEffect="non-scaling-stroke"
          />
          {pedals && (
            <>
              {pedals.map(({ values, color }) => (
                <path key={color} d={area(values)} fill={color} opacity=".15" />
              ))}
              {pedals.map(
                ({ other, color }) =>
                  other && (
                    <path
                      key={color}
                      d={line(other, pressedFrom(other))}
                      stroke={color}
                      opacity=".7"
                      style={{
                        strokeWidth: ".12em",
                        strokeDasharray: ".32em .24em",
                      }}
                      strokeLinecap="butt"
                      vectorEffect="non-scaling-stroke"
                    />
                  ),
              )}
              {pedals.map(({ values, color }) => (
                <path
                  key={color}
                  d={line(values)}
                  stroke={color}
                  style={{ strokeWidth: ".17em" }}
                  vectorEffect="non-scaling-stroke"
                />
              ))}
            </>
          )}
        </svg>
        {pedals &&
          shifts.map(
            ({ distance, gear }) =>
              distance > start &&
              distance < start + SPAN_M && (
                <span
                  key={distance}
                  className="absolute bottom-0 -translate-x-1/2 text-[.75em]/none font-semibold text-tone-300 tabular-nums"
                  style={{ left: across(distance - start) }}
                >
                  {gear}
                </span>
              ),
          )}
      </div>
      {pedals && (
        <div className="absolute inset-0 bottom-[1em]">
          <span
            className="absolute inset-y-0 w-[max(1px,.09em)] -translate-x-1/2 bg-tone-100/75"
            style={{ left: across(BACK_M) }}
          />
          {pedals.map(({ values, color }) => {
            const now = valueAt(grid, values, at);
            return (
              now > PRESSED_PCT && (
                <span
                  key={color}
                  className="absolute size-[.5em] -translate-1/2 rounded-full"
                  style={{
                    left: across(BACK_M),
                    top: `${((height(now) + PAD) / (100 + 2 * PAD)) * 100}%`,
                    backgroundColor: color,
                  }}
                />
              )
            );
          })}
        </div>
      )}
    </div>
  );
}

/** The wheel's fifteen shift lights. */
export function ShiftLights({
  lit,
  className,
}: {
  lit: number;
  className?: string;
}) {
  return (
    <span className={cn("flex justify-between", className)} aria-hidden>
      {Array.from({ length: 15 }, (_, i) => (
        <span
          key={i}
          className="size-[.32em] rounded-full bg-tone-0/15"
          style={
            i < lit
              ? { backgroundColor: SHIFT_LIGHT_COLORS[Math.floor(i / 5)] }
              : undefined
          }
        />
      ))}
    </span>
  );
}

/**
 * The battery as a battery, its charge written over the fill. While the car
 * deploys, the rim takes the mode's colour; Boost lights the whole battery up
 * in it, as in the game.
 */
export function Battery({
  charge,
  mode,
  className,
}: {
  /** 0 to 1. */
  charge: number;
  /** From `shownErsMode()`; null when it wasn't recorded. */
  mode: number | null;
  className?: string;
}) {
  const share = Math.round(charge * 100);
  const rim = mode ? ERS_MODE_COLORS[mode] : undefined;
  const boost = isBoost(mode);
  return (
    <span
      role="img"
      aria-label={`Battery ${share}%`}
      className={cn(
        "relative mr-[.3em] inline-grid h-[1.45em] w-[3.7em] shrink-0 place-items-center",
        className,
      )}
    >
      <span
        className="absolute inset-0 overflow-hidden rounded-[.4em] bg-sky-950"
        style={{
          backgroundColor: boost
            ? `color-mix(in srgb, ${rim} 70%, #0c1518)`
            : undefined,
          boxShadow: rim
            ? `0 0 0 .13em ${rim}${boost ? `, 0 0 1em .1em ${rim}` : ""}`
            : undefined,
        }}
      >
        <span
          className="absolute inset-y-0 left-0 bg-sky-700"
          style={{
            width: `${charge * 100}%`,
            backgroundColor: boost ? rim : undefined,
          }}
        />
      </span>
      <span
        className="absolute left-[calc(100%+.13em)] h-[.6em] w-[.17em] rounded-r-full bg-sky-700"
        style={{ backgroundColor: rim }}
      />
      <span
        className={cn(
          "relative leading-none font-semibold tabular-nums",
          // The one fill light enough for dark digits.
          mode === OVERTAKE_BOOST_MODE ? "text-black" : "text-white",
        )}
      >
        {share}%
      </span>
    </span>
  );
}

/** The deploy mode in the game's words; nothing while none is on. */
export function DeployMode({
  mode,
  is2026,
  className,
}: {
  /** From `shownErsMode()`; null when it wasn't recorded. */
  mode: number | null;
  is2026: boolean;
  className?: string;
}) {
  if (!mode) return null;
  return (
    <span className={cn("inline-flex items-center gap-[.4em]", className)}>
      <span
        aria-hidden
        className="size-[.6em] rounded-full"
        style={{ backgroundColor: ERS_MODE_COLORS[mode] }}
      />
      {ersModeLabel(mode, is2026)}
    </span>
  );
}

/** Wheel outline turned by the steering input. */
export function SteeringWheel({
  steering,
  className,
}: {
  steering: number | null;
  className?: string;
}) {
  const angle =
    steering === null
      ? 0
      : (Math.min(100, Math.max(-100, steering)) / 100) * WHEEL_LOCK_DEG;
  return (
    <svg
      viewBox="-20 -14 40 28"
      className={cn("w-10", className)}
      style={{ transform: `rotate(${angle.toFixed(1)}deg)` }}
      aria-hidden
    >
      <path
        d="M-18 -6 Q-18 -11 -13 -11 L13 -11 Q18 -11 18 -6 L18 6 Q18 11 13 11 L8 11 L5 6 L-5 6 L-8 11 L-13 11 Q-18 11 -18 6 Z"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.6}
        strokeLinejoin="round"
      />
      <rect
        x={-7}
        y={-6}
        width={14}
        height={8}
        rx={1.5}
        fill="currentColor"
        opacity={0.35}
      />
      <line
        x1={0}
        y1={-11}
        x2={0}
        y2={-8}
        stroke={CHART_THEME.behind}
        strokeWidth={1.6}
      />
    </svg>
  );
}
