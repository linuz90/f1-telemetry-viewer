import { wellClass } from "../ui/surfaces";
import { useMemo, type ReactNode } from "react";
import {
  lowerBound,
  valueAt,
  type LapSeries,
  type LapSeriesSet,
} from "../../analysis/lapTelemetryAnalysis";
import { inSpans, type LapSpans } from "../../analysis/overtakeMode";
import { cn } from "../../utils/cn";
import { msToLapTime } from "../../utils/format";
import { getTrackCorners } from "../../utils/tracks";
import { boostLight, ersModeLabel, isF126 } from "./ers";
import { useHoverDistance, useIsResting, type HoverStore } from "./hoverStore";
import {
  Battery,
  DeployMode,
  PedalTrace,
  SteeringWheel,
} from "./LapInstruments";
import { signed, timeClass } from "./LapTipsList";
import { BATTERY_GAUGE_MJ } from "./panes";
import type { SlotLap } from "./types";

/** Battery change over this stretch decides the Deploy/Harvest label. */
const ERS_TREND_M = 30;
/** Below this change (MJ over ERS_TREND_M) the battery reads as holding. */
const ERS_TREND_MIN_MJ = 0.005;
/**
 * The header names a turn within this of its marker. Markers sit up to ~50 m
 * from the game's slowest point (see docs/lap-telemetry.md), and a corner's
 * braking and exit reach about this far either side.
 */
const TURN_LABEL_RANGE_M = 120;

/** "0:42.315", keeping "0.000" at the line where msToLapTime shows "-". */
function formatElapsed(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${(seconds - minutes * 60).toFixed(3).padStart(6, "0")}`;
}

function turnLabel(
  distance: number,
  corners: readonly { number: number; distanceM: number }[],
): string | null {
  let nearest: (typeof corners)[number] | null = null;
  for (const corner of corners) {
    if (
      Math.abs(corner.distanceM - distance) <= TURN_LABEL_RANGE_M &&
      (!nearest ||
        Math.abs(corner.distanceM - distance) <
          Math.abs(nearest.distanceM - distance))
    )
      nearest = corner;
  }
  return nearest ? `T${nearest.number}` : null;
}

function sectorLabel(
  distance: number,
  sectorStarts?: [number, number],
): string {
  if (!sectorStarts) return "";
  return distance < sectorStarts[0]
    ? "S1"
    : distance < sectorStarts[1]
      ? "S2"
      : "S3";
}

/**
 * What the onboard's HUD shows, pinned for the hovered distance: both laps'
 * pedals along the road, then a line of numbers per lap, so skimming the
 * traces shows what each driver was doing with their feet, hands and battery.
 * Keeps its height while idle to avoid layout jumps.
 */
export function LapReadout({
  series,
  slots,
  hoverStore,
  sectorStarts,
  track,
  showBattery,
  overtake,
  restLabel,
}: {
  series: LapSeriesSet;
  slots: readonly SlotLap[];
  hoverStore: HoverStore;
  /** Exporter track name, to name the turn at the cursor. */
  track?: string;
  sectorStarts?: [number, number];
  /** False for cars that record no battery trace. */
  showBattery: boolean;
  /** Where on each slot's lap Overtake Mode was unlocked. */
  overtake: readonly (LapSpans | undefined)[];
  /** The tip the cursor rests on without a hover or playback. */
  restLabel?: string;
}) {
  const shown = useHoverDistance(hoverStore);
  const resting = useIsResting(hoverStore);
  const hover = resting ? null : shown;
  const corners = useMemo(
    () => (track ? getTrackCorners(track, series.trackLengthM) : []),
    [track, series.trackLengthM],
  );
  // Lap A's clock, the one playback runs on.
  const lapA = series.laps[0];
  const elapsed =
    hover === null || !lapA ? null : valueAt(series.grid, lapA.time, hover);
  const head =
    hover === null
      ? resting && restLabel
        ? `${restLabel} · hover the traces or play the lap`
        : "Play the lap or hover the traces"
      : [
          elapsed === null ? null : formatElapsed(elapsed),
          `${(hover / 1000).toFixed(3)} km`,
          sectorStarts ? sectorLabel(hover, sectorStarts) : null,
          turnLabel(hover, corners),
        ]
          .filter(Boolean)
          .join(" · ");
  const gap =
    shown === null || !series.gaps[0]
      ? null
      : valueAt(series.grid, series.gaps[0].gapS, shown);

  return (
    <div className={cn(wellClass, "@container px-3 py-2.5")}>
      <div className="flex items-center justify-between gap-2 font-mono text-2xs tabular-nums">
        <span className="truncate text-tone-500">{head}</span>
        {gap !== null && (
          <span
            className={cn("shrink-0 font-medium", timeClass(gap))}
            title="Lap A's gap to lap B here"
          >
            {signed(gap, " s")}
          </span>
        )}
      </div>
      <PedalTrace series={series} at={shown} className="my-2 h-22 text-xs" />
      <div className="grid gap-x-6 gap-y-2 @2xl:grid-cols-2">
        {slots.map((slot, i) => (
          <LapNumbers
            key={slot.key}
            slot={slot}
            lap={series.laps.find((entry) => entry.key === slot.key)}
            grid={series.grid}
            distance={shown}
            showBattery={showBattery}
            overtake={overtake[i]}
          />
        ))}
      </div>
    </div>
  );
}

function LapNumbers({
  slot,
  lap,
  grid,
  distance,
  showBattery,
  overtake,
}: {
  slot: SlotLap;
  lap: LapSeries | undefined;
  grid: Float64Array;
  /** Cursor distance in metres. */
  distance: number | null;
  showBattery: boolean;
  overtake: LapSpans | undefined;
}) {
  const at = lap && distance !== null ? distance : null;
  const channels = lap?.channels;
  // Read between grid points: snapping to the 2 m grid stepped the numbers
  // only ~12 times a second through slow corners during playback.
  const read = (values: Float32Array | undefined) =>
    at !== null && values ? valueAt(grid, values, at) : null;
  // Gear and deploy mode are steps; blending two would invent a value.
  const stepIndex =
    at === null ? null : Math.min(grid.length - 1, lowerBound(grid, at));
  const readStep = (values: Float32Array | undefined) =>
    stepIndex !== null && values ? values[stepIndex] : null;
  const throttle = read(channels?.throttle);
  const brake = read(channels?.brake);
  const steering = read(channels?.steering);
  const gear = readStep(channels?.gear);
  const speed = read(channels?.speed);
  // A sensor that was off fills with zeros; show a dash, not an empty store
  // or mode None.
  const battery = lap?.ersRecorded.store ? read(channels?.ersMj) : null;
  const ersMode = lap?.ersRecorded.mode ? readStep(channels?.ersMode) : null;
  const boost = boostLight(ersMode, at !== null && inSpans(overtake, at));
  const recording = slot.candidate.recording;
  const is2026 = isF126(recording);

  let ersTrend: "deploy" | "harvest" | null = null;
  if (showBattery && at !== null && channels && battery !== null) {
    const delta = battery - valueAt(grid, channels.ersMj, at - ERS_TREND_M);
    if (delta > ERS_TREND_MIN_MJ) ersTrend = "harvest";
    else if (delta < -ERS_TREND_MIN_MJ) ersTrend = "deploy";
  }
  // Leaving a deploy mode for None does not cut power at once: deployment
  // tapers over ~200 m (2026 rules derate at 50 kW/s), and once settled None
  // never drains at full throttle in the recordings. So None plus a falling
  // battery is the derate, not a mislabelled mode.
  const derating =
    ersMode !== null && Math.round(ersMode) === 0 && ersTrend === "deploy";

  return (
    <div className="flex items-center gap-2.5 text-xs">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-tone-300">
          <span
            className="size-2 shrink-0 rounded-full"
            style={{ backgroundColor: slot.color }}
          />
          <span className="text-tone-500">{slot.slot}</span>
          <span className="truncate">{slot.label}</span>
        </div>
        {/* Which lap this is, where the eye already is. */}
        <div className="mt-0.5 truncate font-mono text-2xs text-tone-500 tabular-nums">
          {!recording.reference && `L${slot.candidate.ref.lapNumber} · `}
          {msToLapTime(slot.candidate.lapTimeMs)}
        </div>
      </div>
      <Reading unit="gear" className="w-6">
        <span className="text-xl/none font-semibold text-tone-100">
          {gear === null ? "–" : gear <= 0 ? "N" : Math.round(gear)}
        </span>
      </Reading>
      <Reading unit="km/h" className="w-7">
        <span className="text-sm/none font-medium text-tone-200">
          {speed === null ? "–" : Math.round(speed)}
        </span>
      </Reading>
      <div className="grid shrink-0 grid-cols-[auto_1.5rem] gap-x-1 gap-y-1.5 text-right text-2xs/none text-tone-300 tabular-nums">
        <span className="text-tone-600">T</span>
        {throttle === null ? "–" : Math.round(throttle)}
        <span className="text-tone-600">B</span>
        {brake === null ? "–" : Math.round(brake)}
      </div>
      <SteeringWheel
        steering={steering}
        className={cn(
          "w-8 shrink-0",
          steering === null ? "text-tone-700" : "text-tone-300",
        )}
      />
      {showBattery && (
        <Reading
          className="w-13"
          unit={
            <span
              title={
                derating
                  ? "None selected; electrical power still tapering off"
                  : "ERS deploy mode"
              }
            >
              {derating ? (
                "Derating"
              ) : ersMode !== null && Math.round(ersMode) > 0 ? (
                <DeployMode mode={ersMode} boost={boost} is2026={is2026} />
              ) : ersMode === null ? (
                "–"
              ) : (
                ersModeLabel(ersMode, is2026)
              )}
            </span>
          }
        >
          {/* Always laid out so the battery never shifts. */}
          <span
            aria-hidden
            className={cn(
              "mr-1 text-[8px]/none",
              ersTrend === "harvest"
                ? "text-ahead"
                : ersTrend === "deploy"
                  ? "text-warning"
                  : "invisible",
            )}
            title={ersTrend === "harvest" ? "Charging" : "Draining"}
          >
            {ersTrend === "harvest" ? "▲" : "▼"}
          </span>
          {battery === null ? (
            "–"
          ) : (
            <Battery
              charge={battery / BATTERY_GAUGE_MJ}
              mode={ersMode}
              boost={boost}
              className="text-[10px]"
            />
          )}
        </Reading>
      )}
    </div>
  );
}

/** A number over its unit; both keep their line, so nothing jumps. */
function Reading({
  unit,
  className,
  children,
}: {
  unit: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex shrink-0 flex-col items-end gap-1 tabular-nums",
        className,
      )}
    >
      <span className="flex h-5 items-center">{children}</span>
      <span className="text-[9px]/none whitespace-nowrap text-tone-500">
        {unit}
      </span>
    </div>
  );
}
