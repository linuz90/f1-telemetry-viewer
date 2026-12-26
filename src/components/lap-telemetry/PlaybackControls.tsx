import type { ReactNode } from "react";
import { Pause, Play, RotateCcw } from "lucide-react";
import { cn } from "../../utils/cn";
import type { LapPlayback } from "./useLapPlayback";

/** The playback row's icon button, shared with Lap Coach's controls. */
export const iconButton =
  "inline-flex size-6 items-center justify-center rounded-md text-tone-400 transition-colors hover:bg-tone-800 hover:text-tone-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-tone-600";

/** Play/pause, restart and speed for the lap cursor. */
export function PlaybackControls({
  playback,
  playLabel = "Play lap",
  speedPicker,
}: {
  playback: Pick<
    LapPlayback,
    "playing" | "speed" | "toggle" | "restart" | "cycleSpeed"
  >;
  playLabel?: string;
  speedPicker?: ReactNode;
}) {
  const { playing, speed, toggle, restart, cycleSpeed } = playback;
  return (
    <div className="flex shrink-0 items-center gap-0.5">
      <button
        type="button"
        onClick={toggle}
        aria-label={playing ? "Pause" : playLabel}
        title={playing ? "Pause" : playLabel}
        className={cn(iconButton, "bg-tone-800/70 text-tone-100")}
      >
        {playing ? (
          <Pause className="size-3.5" fill="currentColor" strokeWidth={0} />
        ) : (
          <Play
            className="size-3.5 translate-x-px"
            fill="currentColor"
            strokeWidth={0}
          />
        )}
      </button>
      <button
        type="button"
        onClick={restart}
        aria-label="Restart"
        title="Restart"
        className={iconButton}
      >
        <RotateCcw className="size-3.5" />
      </button>
      {speedPicker ?? (
        <button
          type="button"
          onClick={cycleSpeed}
          aria-label={`Playback speed ${speed}×, change`}
          title="Playback speed"
          // Fixed width, so "0.25×" doesn't push what follows.
          className={cn(iconButton, "w-11 font-mono text-2xs tabular-nums")}
        >
          {speed}×
        </button>
      )}
    </div>
  );
}
