import { useMemo } from "react";
import type { CarTimeline } from "../../analysis/incidentReplay";
import { carSpec, litLights } from "../../analysis/lapCoach";
import { shownErsMode } from "../../analysis/lapEnergy";
import { inSpans } from "../../analysis/overtakeMode";
import { gapTo, replaySeries, type BoardRow } from "../../analysis/replayBoard";
import type { FieldCar } from "../../analysis/sessionReplay";
import {
  buildTrackMarkers,
  type TrackMapGeometry,
} from "../../analysis/trackMap";
import { useOvertakeMode } from "../../hooks/useOvertakeMode";
import type { LapRecordingManifest } from "../../utils/lapRecording/types";
import { isF126 } from "../lap-telemetry/ers";
import { LapHud } from "../lap-telemetry/LapHud";
import { TyreMark } from "../ui/TyreMark";
import { interval } from "./ReplayPickers";

/** A car's instruments in words: the HUD draws its pedals as a graph. */
function spoken({ name, speed, gear, throttle, brake }: FieldCar) {
  const read = (value: number, unit = "") =>
    Number.isFinite(value) ? `${Math.round(value)}${unit}` : "not recorded";
  return `${name}: ${read(speed, " km/h")}, gear ${read(gear)}, throttle ${read(throttle * 100, "%")}, brake ${read(brake * 100, "%")}.`;
}

/**
 * Lap telemetry's HUD on the followed car. Reviewing an incident, the other
 * car's pedals run under its own at the same places on the road, with the
 * time between them.
 */
export function ReplayHud({
  manifest,
  geometry,
  car,
  timeline,
  rival,
  rivalTimeline,
  row,
  tyreLaps,
  race,
  atS,
  nearS,
  outside,
}: {
  manifest: LapRecordingManifest;
  geometry: TrackMapGeometry;
  car: FieldCar;
  timeline: CarTimeline;
  rival?: FieldCar;
  rivalTimeline?: CarTimeline | null;
  row?: BoardRow;
  /** The age of its tyres, in laps. */
  tyreLaps?: number;
  race: boolean;
  atS: number;
  /** The moment under review, where the two cars are compared. */
  nearS?: number;
  outside: boolean;
}) {
  const is2026 = isF126(manifest);
  const series = useMemo(
    () => replaySeries(timeline, rivalTimeline, nearS),
    [timeline, rivalTimeline, nearS],
  );
  const lines = useMemo(() => {
    const { points } = buildTrackMarkers(
      geometry.data,
      is2026,
      manifest.trackLengthM,
    );
    const at = (kind: "detection" | "activation") =>
      points.find((point) => point.kind === kind)?.atM;
    const detectionM = at("detection"),
      activationM = at("activation");
    return detectionM !== undefined && activationM !== undefined
      ? { detectionM, activationM }
      : undefined;
  }, [geometry, is2026, manifest]);
  const lapNumber = car.state.lap;
  const [overtake] = useOvertakeMode(
    useMemo(
      () => [
        is2026
          ? {
              ref: {
                recordingSlug: manifest.id,
                driverIndex: car.index,
                lapNumber,
              },
              sessionType: manifest.type,
              sessionSlug: manifest.sessionSlug,
            }
          : undefined,
      ],
      [is2026, manifest, car.index, lapNumber],
    ),
    lines,
  );
  const { battery, ersMode, travelled } = car;
  const behind = row && interval(row);
  return (
    <LapHud
      frame={{
        gear: car.gear,
        speed: car.speed,
        lights: litLights(carSpec(manifest.formula), car.rpm),
        battery: battery ?? null,
        ersMode:
          ersMode === undefined
            ? null
            : shownErsMode(ersMode, inSpans(overtake, car.d)),
        delta: rival ? gapTo(series, travelled, atS) : null,
      }}
      series={series}
      at={travelled}
      is2026={is2026}
      outside={outside}
      lead={
        <>
          <span className="sr-only">
            {spoken(car)}
            {rival && ` ${spoken(rival)}`}
          </span>
          <div className="coach-hud-lead flex w-[10.5em] shrink-0 flex-col justify-between">
            <span className="flex items-center gap-[.5em]" title={car.name}>
              <span
                aria-hidden
                className="h-[1.15em] w-[.28em] shrink-0 rounded-full"
                style={{ background: car.color }}
              />
              <span className="truncate text-[1.05em] font-semibold">
                {car.name}
              </span>
            </span>
            {rival && (
              <span
                className="flex items-center gap-[.5em] text-zinc-400"
                title={`Dashed: ${rival.name} at the same place`}
              >
                <span
                  aria-hidden
                  className="w-[.9em] shrink-0 border-t-[.15em] border-dashed border-zinc-400"
                />
                <span className="truncate text-[.9em]">{rival.name}</span>
                <span className="ml-auto text-[.9em]" title="Its speed, km/h">
                  {Number.isFinite(rival.speed) ? Math.round(rival.speed) : "–"}
                </span>
              </span>
            )}
            <span className="flex items-center gap-[.55em] text-[.95em] text-zinc-400">
              {race && row && (
                <span className="text-[1.15em] font-bold text-white">
                  P{row.position}
                </span>
              )}
              {car.compound && (
                <>
                  <TyreMark compound={car.compound} />
                  {tyreLaps !== undefined && (
                    <span title="Laps on these tyres">{tyreLaps}</span>
                  )}
                </>
              )}
              {race && behind && (
                <span
                  className="ml-auto"
                  title="Behind the car ahead when both started this lap"
                >
                  {behind}
                </span>
              )}
            </span>
          </div>
        </>
      }
    />
  );
}
