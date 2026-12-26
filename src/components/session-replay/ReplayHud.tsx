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
  race,
  atS,
  outside,
}: {
  manifest: LapRecordingManifest;
  geometry: TrackMapGeometry;
  car: FieldCar;
  timeline: CarTimeline;
  rival?: FieldCar;
  rivalTimeline?: CarTimeline | null;
  row?: BoardRow;
  race: boolean;
  atS: number;
  outside: boolean;
}) {
  const is2026 = isF126(manifest);
  const series = useMemo(
    () => replaySeries(timeline, rivalTimeline),
    [timeline, rivalTimeline],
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
  if (!series) return null;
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
                {row?.lap?.tyreLaps !== undefined && (
                  <span title="Laps on these tyres">{row.lap.tyreLaps}</span>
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
      }
    />
  );
}
