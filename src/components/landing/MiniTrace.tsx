import { useMemo } from "react";
import { cn } from "../../utils/cn";

const W = 100;
const H = 100;

/** One channel over a stretch of road, a line per lap: yours on top. */
export function MiniTrace({
  label,
  lines,
  colors,
  className,
}: {
  label: string;
  /** Evenly spaced samples, yours first. */
  lines: readonly (readonly number[])[];
  colors: readonly string[];
  className?: string;
}) {
  const paths = useMemo(() => {
    const all = lines.flat();
    const lo = Math.min(...all);
    const range = Math.max(...all) - lo || 1;
    return lines.map((line) =>
      line
        .map((value, i) => {
          const x = (i / (line.length - 1)) * W;
          const y = H - ((value - lo) / range) * H;
          return `${i ? "L" : "M"}${x.toFixed(2)} ${y.toFixed(1)}`;
        })
        .join(""),
    );
  }, [lines]);
  return (
    <div className={cn("grid grid-cols-[2.75rem_1fr]", className)}>
      <span className="text-2xs text-tone-500">{label}</span>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className="size-full min-h-0 overflow-visible"
      >
        {paths
          .map((d, i) => (
            <path
              key={i}
              d={d}
              fill="none"
              stroke={colors[i]}
              strokeWidth={1.75}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          ))
          .reverse()}
      </svg>
    </div>
  );
}
