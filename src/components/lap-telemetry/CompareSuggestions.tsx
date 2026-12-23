import { Plus } from "lucide-react";
import type {
  LapCandidate,
  LapPreset,
} from "../../analysis/lapTelemetrySelection";
import { cn } from "../../utils/cn";
import { msToLapTime } from "../../utils/format";
import { insetTileClass } from "../ui/surfaces";
import { lapColorBarClass } from "./lapColorBar";
import { driverLabel, recordingLabel, recordingTeamColor } from "./labels";

/**
 * What lap A can be compared with, one tap each, when no comparison is fair
 * enough to pick by itself: the presets that resolve to a lap, then the full
 * picker. Set beside lap A in the header, each says whose lap it is and how it
 * stands against A. From `lg` up they shrink to stay on the header's one row.
 */
export function CompareSuggestions({
  a,
  presets,
  onPick,
  onMore,
}: {
  a: LapCandidate;
  presets: readonly LapPreset[];
  onPick: (candidate: LapCandidate) => void;
  onMore: () => void;
}) {
  const offered = presets.filter(
    (preset): preset is LapPreset & { candidate: LapCandidate } =>
      !!preset.candidate,
  );
  return (
    <div className="flex min-w-0 flex-wrap items-stretch gap-2 lg:flex-1 lg:basis-120 lg:flex-nowrap">
      <p className="shrink-0 self-center pr-1 text-xs text-tone-500 max-lg:basis-full">
        Compare with
      </p>
      {offered.map(({ id, label, candidate }) => {
        const gapS = (candidate.lapTimeMs - a.lapTimeMs) / 1000;
        const where =
          candidate.recording.id === a.recording.id
            ? `Lap ${candidate.ref.lapNumber}`
            : recordingLabel(candidate.recording, candidate.ref.driverIndex);
        return (
          <button
            key={id}
            type="button"
            onClick={() => onPick(candidate)}
            title={where}
            className={cn(
              insetTileClass,
              "flex min-w-0 max-w-72 items-center gap-2.5 px-3 py-1.5 text-left transition-colors hover:bg-tone-700/40",
            )}
          >
            <span
              className={lapColorBarClass}
              style={{ backgroundColor: recordingTeamColor(candidate.team) }}
            />
            <span className="min-w-0">
              <span className="flex items-baseline gap-2">
                <span className="font-mono text-sm tabular-nums text-tone-100">
                  {msToLapTime(candidate.lapTimeMs)}
                </span>
                <span className="truncate text-sm text-tone-200">
                  {driverLabel(candidate.driverName, candidate.isPlayer)}
                </span>
              </span>
              <span className="block truncate text-2xs text-tone-500">
                {Math.abs(gapS) < 0.0005
                  ? "Level with A"
                  : `${Math.abs(gapS).toFixed(3)} s ${gapS < 0 ? "quicker" : "slower"}`}
                {" · "}
                {label}
              </span>
            </span>
          </button>
        );
      })}
      <button
        type="button"
        onClick={onMore}
        className="flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-dashed border-tone-700 px-3 py-2 text-xs font-medium text-tone-400 transition-colors hover:bg-tone-800/50 hover:text-tone-200"
      >
        <Plus className="size-3.5" />
        {offered.length > 0 ? "Another lap" : "Choose a lap"}
      </button>
    </div>
  );
}
