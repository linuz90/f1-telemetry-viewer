import { ChartSpline, X } from "lucide-react";
import { Link } from "react-router-dom";
import type { CarState } from "../../analysis/incidentReplay";
import { carStateAt, PASS_SEARCH_S } from "../../analysis/incidentReplay";
import { estimatedClearance } from "../../analysis/replayGeometry";
import {
  pointOnRoad,
  toMapFrame,
  type TrackMapGeometry,
} from "../../analysis/trackMap";
import { CHART_THEME, LAP_SLOT_COLORS } from "../../constants/colors";
import {
  useIncidentReplay,
  type ReplayCar,
} from "../../hooks/useIncidentReplay";
import { useTrackMap } from "../../hooks/useTrackMap";
import type { RaceControlEvent, TelemetrySession } from "../../types/telemetry";
import { cn } from "../../utils/cn";
import {
  formatRaceControlEvent,
  formatRaceControlLocation,
  leaderLapNote,
} from "../../utils/raceControl";
import { driverLabel } from "../lap-telemetry/labels";
import { SteeringWheel } from "../lap-telemetry/LapInstruments";
import { PlaybackControls } from "../lap-telemetry/PlaybackControls";
import { LAP_TELEMETRY_ENTRY } from "../lap-telemetry/LapTelemetryFrame";
import { carSize } from "../lap-telemetry/RoadMapLayers";
import { buttonVariants } from "../ui/Button";
import { Panel } from "../ui/Panel";
import { Skeleton } from "../ui/Skeleton";
import { wellClass } from "../ui/surfaces";
import { ReplayScrubber } from "./ReplayScrubber";
import { IncidentMap, type MapCar } from "./IncidentMap";
import { useReplayClock } from "./useReplayClock";

/** Each car's line behind it on the map. */
const TRAIL_S = 3;
const TRAIL_STEP_S = 0.1;
/** Either side of a car without yaw, for the way the road runs. */
const ROAD_TANGENT_M = 3;
/** Cars on the map that the message does not name. */
const OTHER_CAR_COLOR = "var(--color-tone-400)";

function carColor(car: ReplayCar, index: number): string {
  return car.involved
    ? (LAP_SLOT_COLORS[index] ?? OTHER_CAR_COLOR)
    : OTHER_CAR_COLOR;
}

/**
 * A car's place on the map. A recorded position is used as it is; without
 * one the car sits on the road at its lap distance, involved cars either
 * side of the middle so they do not cover each other.
 */
function mapPoint(
  geometry: TrackMapGeometry,
  state: CarState,
  trackLengthM: number,
  lane: number,
): { x: number; y: number; angle: number } {
  const fraction = state.d / trackLengthM;
  const roadAngle = () => {
    const step = ROAD_TANGENT_M / trackLengthM;
    const [ax, ay] = pointOnRoad(geometry, fraction - step, 0.5);
    const [bx, by] = pointOnRoad(geometry, fraction + step, 0.5);
    return Math.atan2(by - ay, bx - ax);
  };
  if (state.x !== undefined && state.z !== undefined) {
    const [x, y] = toMapFrame(geometry.data, state.x, state.z);
    if (state.yaw === undefined) return { x, y, angle: roadAngle() };
    // At yaw ψ the car faces world (sin ψ, cos ψ), and the map's turn is linear.
    const [hx, hy] = toMapFrame(
      geometry.data,
      Math.sin(state.yaw),
      Math.cos(state.yaw),
    );
    return { x, y, angle: Math.atan2(hy, hx) };
  }
  const [x, y] = pointOnRoad(geometry, fraction, lane);
  return { x, y, angle: roadAngle() };
}

function gearLabel(gear: number): string {
  const rounded = Math.round(gear);
  return rounded < 0 ? "R" : rounded === 0 ? "N" : String(rounded);
}

function signedSeconds(s: number): string {
  const rounded = Math.round(s * 100) / 100;
  if (rounded === 0) return "0.00 s";
  return `${rounded > 0 ? "+" : "−"}${Math.abs(rounded).toFixed(2)} s`;
}

/**
 * One race-control incident replayed in time: the road around it with
 * every car near, and each car's inputs at the replay head. Opens on the
 * moment of the message; Restart plays the run-up.
 */
export function IncidentReplay({
  session,
  sessionSlug,
  event,
  focusedDriverIndex,
  track,
  recording,
  lapTelemetryHref,
  onClose,
}: {
  session: TelemetrySession;
  sessionSlug: string;
  event: RaceControlEvent;
  focusedDriverIndex: number | undefined;
  /** Exporter track name, for the road. */
  track: string;
  /** Formula and year, for the cars' size. */
  recording: { formula?: string; gameYear?: number };
  lapTelemetryHref?: string;
  onClose: () => void;
}) {
  const replay = useIncidentReplay(
    session,
    sessionSlug,
    event,
    focusedDriverIndex,
  );
  const geometry = useTrackMap(track);
  const location = formatRaceControlLocation(event);
  const hint = [location, leaderLapNote(event)].filter(Boolean).join(" · ");

  return (
    <Panel
      title={formatRaceControlEvent(event)}
      hint={hint || undefined}
      action={
        <button
          type="button"
          onClick={onClose}
          aria-label="Close replay"
          title="Close replay"
          className="rounded-md p-1 text-tone-500 transition-colors hover:bg-tone-800 hover:text-tone-100"
        >
          <X className="size-4" />
        </button>
      }
    >
      {replay.status === "loading" ||
      (replay.status === "ready" && geometry === undefined) ? (
        <div className="space-y-3">
          <Skeleton className="aspect-[16/10] w-full rounded-xl" />
          <Skeleton className="h-24 w-full rounded-xl" />
        </div>
      ) : replay.status === "ready" ? (
        <ReplayBody
          replay={replay}
          geometry={geometry ?? null}
          recording={recording}
        />
      ) : (
        <p className="text-sm text-tone-400">
          {replay.status === "failed"
            ? "Could not load the recorded laps for this incident."
            : "Not enough of this race was recorded to replay this incident."}
        </p>
      )}
      {lapTelemetryHref && (
        <Link
          to={lapTelemetryHref}
          state={LAP_TELEMETRY_ENTRY}
          className={cn(
            buttonVariants({ variant: "secondary", size: "sm" }),
            "mt-4",
          )}
        >
          <ChartSpline className="size-3.5" />
          Compare their laps in Lap telemetry
        </Link>
      )}
    </Panel>
  );
}

function ReplayBody({
  replay,
  geometry,
  recording,
}: {
  replay: Extract<ReturnType<typeof useIncidentReplay>, { status: "ready" }>;
  geometry: TrackMapGeometry | null;
  recording: { formula?: string; gameYear?: number };
}) {
  const { momentS, fromS, toS, distanceM, trackLengthM, cars, noPassFound } =
    replay;
  const clock = useReplayClock(fromS, toS, momentS);
  const states = cars.map((car) =>
    car.timeline ? carStateAt(car.timeline, clock.atS) : null,
  );
  const lanes = [0.35, 0.65];

  const mapCars: MapCar[] = [];
  if (geometry) {
    cars.forEach((car, index) => {
      const state = states[index];
      if (!car.timeline || !state) return;
      const lane = car.involved ? (lanes[index] ?? 0.5) : 0.5;
      const point = mapPoint(geometry, state, trackLengthM, lane);
      const trail = { x: [] as number[], y: [] as number[] };
      for (let t = clock.atS - TRAIL_S; t <= clock.atS; t += TRAIL_STEP_S) {
        const past = carStateAt(car.timeline, t);
        // The trail starts after the last stretch nobody recorded.
        if (!past) {
          trail.x.length = 0;
          trail.y.length = 0;
          continue;
        }
        const at = mapPoint(geometry, past, trackLengthM, lane);
        trail.x.push(at.x);
        trail.y.push(at.y);
      }
      trail.x.push(point.x);
      trail.y.push(point.y);
      mapCars.push({
        key: String(car.driverIndex),
        label: driverLabel(car.name, car.isPlayer),
        color: carColor(car, index),
        involved: car.involved,
        ...point,
        trail,
      });
    });
  }
  const spot = geometry
    ? (([x, y]) => ({ x, y }))(
        pointOnRoad(geometry, distanceM / trackLengthM, 0.5),
      )
    : null;
  const noPosition = cars.some((car) => car.timeline && !car.timeline.x);
  const missing = cars.filter((car) => car.involved && !car.timeline);
  const size = carSize(recording);
  const gap = estimatedClearance(states[0], states[1], size);

  return (
    <div className="space-y-3">
      {geometry && spot ? (
        <div className={cn(wellClass, "overflow-hidden")}>
          <IncidentMap
            geometry={geometry}
            cars={mapCars}
            spot={spot}
            size={size}
            toScale={gap !== null}
          />
        </div>
      ) : (
        <p className="text-sm text-tone-500">No road map for this layout.</p>
      )}

      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-1">
          <PlaybackControls playback={clock} playLabel="Play replay" />
          {gap !== null && (
            <span
              className="text-xs tabular-nums text-tone-400"
              title="Estimated clearance between the two car bodies. A zero estimate does not confirm contact."
            >
              Est. gap{" "}
              <span className="font-mono text-tone-100">
                {gap.toFixed(1)} m
              </span>
            </span>
          )}
          <span className="shrink-0 font-mono text-xs tabular-nums text-tone-300">
            {signedSeconds(clock.atS - momentS)}
          </span>
        </div>
        <ReplayScrubber
          cars={cars}
          fromS={fromS}
          toS={toS}
          momentS={momentS}
          momentLabel={replay.momentLabel}
          contacts={replay.contacts}
          atS={clock.atS}
          seek={clock.seek}
        />
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        {cars.map((car, index) => (
          <ReplayCarCard
            key={car.driverIndex}
            car={car}
            state={states[index]}
            color={carColor(car, index)}
          />
        ))}
      </div>

      {(noPosition || missing.length > 0 || noPassFound) && (
        <div className="space-y-1 text-xs text-tone-500">
          {noPassFound && (
            <p>
              These two cars didn't swap places on the road in the{" "}
              {PASS_SEARCH_S} s before this message.
            </p>
          )}
          {missing.map((car) => (
            <p key={car.driverIndex}>
              {driverLabel(car.name, car.isPlayer)}'s laps around this moment
              weren't recorded.
            </p>
          ))}
          {noPosition && (
            <p>
              Lanes are illustrative for cars without recorded positions. For
              future races, enable motion recording (Position X, Position Z and
              Yaw) in the Pits n' Giggles Lap analyzer.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** A car's inputs at the replay head: pedals, wheel, speed and gear. */
function ReplayCarCard({
  car,
  state,
  color,
}: {
  car: ReplayCar;
  state: CarState | null;
  color: string;
}) {
  return (
    <div
      className={cn(
        wellClass,
        "flex items-center gap-3 rounded-lg px-2.5 py-2",
        !car.involved && "opacity-80",
      )}
      style={
        car.involved
          ? {
              boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${color} 28%, transparent)`,
            }
          : undefined
      }
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-xs">
          <span
            className="inline-block size-2 shrink-0 rounded-full"
            style={{ backgroundColor: color }}
          />
          <span className="truncate text-tone-200">
            {driverLabel(car.name, car.isPlayer)}
          </span>
        </div>
        <div className="mt-1 font-mono text-2xs tabular-nums text-tone-500">
          {state ? `Lap ${state.lap}` : "Not recorded here"}
        </div>
        <div className="mt-1.5 flex items-baseline gap-2">
          <span className="font-mono text-lg font-medium leading-none tabular-nums text-tone-100">
            {state && Number.isFinite(state.speed)
              ? Math.round(state.speed)
              : "–"}
          </span>
          <span className="text-2xs text-tone-500">km/h</span>
          <span className="ml-auto font-mono text-sm tabular-nums text-tone-300">
            {state ? gearLabel(state.gear) : ""}
          </span>
        </div>
      </div>
      <div className="flex h-14 shrink-0 gap-1">
        <InputBar
          label="T"
          readout={state ? Math.round(state.throttle) : "–"}
          value={state?.throttle ?? null}
          color={CHART_THEME.ahead}
        />
        <InputBar
          label="B"
          readout={state ? Math.round(state.brake) : "–"}
          value={state?.brake ?? null}
          color={CHART_THEME.behind}
        />
      </div>
      <SteeringWheel
        steering={state?.steering ?? null}
        className="shrink-0 text-tone-300"
      />
    </div>
  );
}

function InputBar({
  label,
  readout,
  value,
  color,
}: {
  label: string;
  /** Value printed above the bar. */
  readout: string | number;
  /** Pedal percent. */
  value: number | null;
  color: string;
}) {
  return (
    <div className="flex w-5 flex-col items-center gap-0.5">
      <span className="font-mono text-2xs font-medium leading-none tabular-nums text-tone-400">
        {readout}
      </span>
      <div className="relative w-5 flex-1 overflow-hidden rounded-sm bg-tone-0/[0.06]">
        <div
          className="absolute inset-x-0 bottom-0"
          style={{
            height: `${Math.min(100, Math.max(0, value ?? 0))}%`,
            backgroundColor: color,
          }}
        />
      </div>
      <span className="text-[9px] leading-none text-tone-600">{label}</span>
    </div>
  );
}
