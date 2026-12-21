import { useMemo } from "react";
import { replaySpeedRuns } from "../../analysis/incidentReplay";
import { LAP_SLOT_COLORS } from "../../constants/colors";
import type { ReplayCar } from "../../hooks/useIncidentReplay";

/** The native range owns pointer, touch and keyboard input over the two traces. */
export function ReplayScrubber({
  cars,
  fromS,
  toS,
  momentS,
  momentLabel,
  contacts,
  atS,
  seek,
}: {
  cars: readonly ReplayCar[];
  fromS: number;
  toS: number;
  momentS: number;
  momentLabel: string;
  contacts: readonly number[];
  atS: number;
  seek: (s: number) => void;
}) {
  const { paths, top } = useMemo(() => {
    let peak = 0;
    const paths = cars
      .filter((car) => car.involved)
      .map((car) => {
        const commands: string[] = [];
        for (const run of replaySpeedRuns(car.timeline, fromS, toS)) {
          for (const [i, { t, speed }] of run.entries()) {
            peak = Math.max(peak, speed);
            commands.push(
              `${i === 0 ? "M" : "L"}${((t - fromS) * 1000).toFixed(1)} ${(-speed).toFixed(1)}`,
            );
          }
        }
        return commands.join("");
      });
    return { paths, top: Math.max(50, Math.ceil(peak / 50) * 50) };
  }, [cars, fromS, toS]);
  const left = (s: number) => ((s - fromS) / (toS - fromS)) * 100 + "%";
  const label = contacts.length
    ? "Speed in km/h. Grey marks show other contacts involving either driver."
    : "Speed in km/h";
  return (
    <>
      <div
        className="relative mx-1 h-14 rounded-sm ring-offset-2 focus-within:ring-2 focus-within:ring-tone-500"
        title={label}
      >
        <div
          aria-hidden
          className="absolute inset-x-0 inset-y-1 border-y border-tone-800"
        >
          <div className="absolute inset-x-0 top-1/2 border-t border-tone-800/60" />
          {contacts.map((t) => (
            <span
              key={t}
              className="absolute inset-y-0 border-l border-dashed border-tone-500"
              style={{ left: left(t) }}
            >
              <span className="absolute top-0 size-1.5 -translate-x-1/2 -translate-y-1/2 rotate-45 bg-tone-500" />
            </span>
          ))}
          <svg
            className="absolute inset-0 size-full"
            viewBox={`0 ${-top} ${(toS - fromS) * 1000} ${top}`}
            preserveAspectRatio="none"
          >
            {paths.map((d, i) => (
              <path
                key={i}
                d={d}
                fill="none"
                stroke={LAP_SLOT_COLORS[i]}
                strokeWidth={i === 0 ? 2 : 1.75}
                vectorEffect="non-scaling-stroke"
                strokeLinejoin="round"
              />
            ))}
          </svg>
          <span
            className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-behind"
            style={{ left: left(momentS) }}
          >
            <span className="absolute top-0 left-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rotate-45 bg-behind" />
          </span>
          <span
            className="absolute inset-y-0 w-px bg-tone-100"
            style={{ left: left(atS) }}
          >
            <span className="absolute -bottom-1 size-2 -translate-x-1/2 rounded-full bg-tone-100" />
          </span>
        </div>
        <input
          type="range"
          min={fromS}
          max={toS}
          step={0.02}
          value={atS}
          onChange={(e) => seek(Number(e.target.value))}
          aria-label="Replay time"
          aria-valuetext={`${(atS - momentS).toFixed(2)} seconds relative to the incident`}
          aria-description={label}
          className="absolute inset-0 m-0 size-full cursor-ew-resize appearance-none opacity-0 [&::-moz-range-thumb]:w-px [&::-webkit-slider-thumb]:h-14 [&::-webkit-slider-thumb]:w-px [&::-webkit-slider-thumb]:appearance-none"
        />
      </div>
      <div className="flex items-center gap-3 text-2xs text-tone-400">
        {paths.some(Boolean) && <span className="mr-auto">Speed (km/h)</span>}
        <span className="inline-flex items-center gap-1.5">
          <span className="size-1.5 rotate-45 bg-behind" />
          {momentLabel}
        </span>
        {contacts.length > 0 && (
          <span className="inline-flex items-center gap-1.5">
            <span className="size-1.5 rotate-45 bg-tone-500" />
            Other contacts
          </span>
        )}
      </div>
    </>
  );
}
