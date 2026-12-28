import { useQuery } from "@tanstack/react-query";
import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import type { FieldCar, ReplayDriver } from "../../analysis/sessionReplay";
import { lapConditions } from "../../analysis/lapConditions";
import { rubberPass, type RoadEdges } from "../../analysis/lapCoach";
import { pitDrive, pitStopLaps } from "../../analysis/pitStops";
import { rubberLaps } from "../../analysis/rubber";
import { toMapFrame, type TrackMapGeometry } from "../../analysis/trackMap";
import { useTelemetry } from "../../context/TelemetryContext";
import { useLapTraces } from "../../hooks/useLapRecordings";
import {
  lapRecordingKeys,
  lapTraceQueryOptions,
} from "../../queries/lapRecordings";
import type {
  LapRecordingManifest,
  LapTrace,
} from "../../utils/lapRecording/types";
import { getTrackId } from "../../utils/tracks";
import { cn } from "../../utils/cn";
import { cockpitQueryOptions } from "../lap-telemetry/LapStage";
import { isF126 } from "../lap-telemetry/ers";
import { path } from "../lap-telemetry/RoadMapLayers";
import type { createReplayRenderer } from "../lap-telemetry/cockpit/replay";
import { preset, type ReplayView } from "../lap-telemetry/cockpit/replayCamera";
import { useCameraGestures } from "./ReplayCameraControls";
import { placeTags, ReplayTag } from "./ReplayTags";
import { KEEP_M, tagLayout, type Box } from "./tagLayout";

export const FieldMap = memo(function FieldMap({
  geometry,
  cars,
  focus,
  mini = false,
}: {
  geometry: TrackMapGeometry;
  cars: FieldCar[];
  focus: number;
  mini?: boolean;
}) {
  const line = useMemo(
    () => path(geometry.leftX, geometry.leftY, true),
    [geometry],
  );
  const [x, y, w, h] = geometry.bounds;
  const unit = Math.max(w, h) / 100;
  const main = cars.find((c) => c.index === focus);
  return (
    <svg
      viewBox={`${x - unit * 5} ${y - unit * 5} ${w + unit * 10} ${h + unit * 10}`}
      className={cn("h-full w-full", mini && "drop-shadow-[0_1px_2px_black]")}
      role="img"
      aria-label="Recorded cars on the circuit"
    >
      <path
        d={line}
        fill="none"
        strokeWidth={unit * (mini ? 1.8 : 1.2)}
        className={mini ? "stroke-white/70" : "stroke-tone-600"}
      />
      {cars
        .filter((c) => c !== main)
        .map((c) => (
          <circle
            key={c.index}
            cx={c.x}
            cy={c.z}
            r={unit * (mini ? 1.7 : 1.3)}
            fill={c.color}
            strokeWidth={unit * 0.35}
            className="stroke-black/60"
          >
            <title>{c.name}</title>
          </circle>
        ))}
      {main && (
        <circle
          cx={main.x}
          cy={main.z}
          r={unit * (mini ? 3 : 1.9)}
          strokeWidth={unit * (mini ? 1.2 : 0.6)}
          className={mini ? "stroke-white" : "stroke-tone-100"}
          fill={main.color}
        >
          <title>{main.name}</title>
        </circle>
      )}
    </svg>
  );
});

/** A recorded lap in the drawn road's own frame. */
function drivenPass(
  edges: RoadEdges,
  { trackLengthM }: LapRecordingManifest,
  { data }: TrackMapGeometry,
  trace: LapTrace,
) {
  const none = new Float32Array(0);
  const read = (name: string) => trace[name] ?? none;
  const z = read("motion.position.z");
  const places = Array.from(read("motion.position.x"), (x, i) =>
    toMapFrame(data, x, z[i]),
  );
  return rubberPass(edges, trackLengthM, {
    d: read("lap_distance"),
    x: places.map(([x]) => x),
    z: places.map(([, y]) => y),
    speed: read("speed"),
    throttle: read("throttle"),
    brake: read("brake"),
  });
}

type View = ReturnType<typeof createReplayRenderer>;
export function ReplayScene({
  manifest,
  geometry,
  cars,
  driver,
  drivers,
  positions,
  shot,
  setShot,
  moving,
  waiting,
  select,
  onFailure,
  onDrawn,
  labels,
}: {
  manifest: LapRecordingManifest;
  geometry: TrackMapGeometry;
  cars: FieldCar[];
  driver: ReplayDriver;
  drivers: ReplayDriver[];
  /** The running order, in a race. */
  positions?: ReadonlyMap<number, number>;
  shot: ReplayView;
  setShot: Dispatch<SetStateAction<ReplayView>>;
  moving: boolean;
  /** Held on this picture until the next laps are here. */
  waiting: boolean;
  select: (d: ReplayDriver) => void;
  onFailure: () => void;
  /** Whether there is a picture to see yet. */
  onDrawn: (drawn: boolean) => void;
  labels: boolean;
}) {
  const layout = getTrackId(manifest.trackName);
  const { mode, lapRecordingStore } = useTelemetry();
  const race = positions !== undefined;
  const { data, isError } = useQuery({
    // Among the recordings, so an upload that replaces one drops it with them.
    queryKey: [
      ...lapRecordingKeys.byMode(mode),
      "circuit",
      layout,
      manifest.id,
      race,
    ],
    queryFn: async ({ client }) => {
      // The pit lane is where the field's own stops were. The scene waits for
      // those laps, since a lane can't jump aside later, but not for one that
      // fails to load.
      const lapsOf = async ({
        driverIndex,
        lapNumbers,
      }: ReturnType<typeof pitStopLaps>[number]) => {
        const laps = await Promise.allSettled(
          lapNumbers.map(async (lapNumber) => ({
            lapNumber,
            trace: await client.fetchQuery(
              lapTraceQueryOptions(
                mode,
                manifest.id,
                driverIndex,
                lapNumber,
                lapRecordingStore,
              ),
            ),
          })),
        );
        return laps.flatMap((lap) =>
          lap.status === "fulfilled" ? [lap.value] : [],
        );
      };
      const [
        { track, interval },
        { createReplayRenderer },
        { fitPitLane },
        stops,
      ] = await Promise.all([
        client.fetchQuery(cockpitQueryOptions(layout)),
        import("../lap-telemetry/cockpit/replay"),
        import("../lap-telemetry/cockpit/pitFit"),
        Promise.all((race ? pitStopLaps(manifest) : []).map(lapsOf)),
      ]);
      const drives = stops.flatMap(
        (laps) =>
          pitDrive(laps, track.edges.length, manifest.trackLengthM, (x, z) =>
            toMapFrame(geometry.data, x, z),
          ) ?? [],
      );
      return {
        track: fitPitLane(track, drives),
        interval,
        createReplayRenderer,
      };
    },
    staleTime: Infinity,
    retry: false,
  });
  // The racing line is the field's own: its best laps, laid as rubber. They
  // load beside the scene, which is worth seeing before them.
  const refs = useMemo(
    () =>
      rubberLaps(manifest).map((lap) => ({
        recordingSlug: manifest.id,
        ...lap,
      })),
    [manifest],
  );
  const best = useLapTraces(refs);
  const passes = useMemo(() => {
    if (!data || best.some((lap) => !lap.trace && !lap.error)) return;
    return best.flatMap(({ trace }) =>
      trace?.["motion.position.x"]
        ? [drivenPass(data.track.edges, manifest, geometry, trace)]
        : [],
    );
  }, [data, best, manifest, geometry]);
  const canvas = useRef<HTMLCanvasElement>(null);
  const { camera } = shot;
  useCameraGestures(canvas, camera, setShot);
  const view = useRef<View | null>(null);
  const [tags] = useState(() => new Map<number, HTMLElement>());
  const [layTags] = useState(tagLayout);
  const tagged = useRef<{ index?: number; camera?: string }>({});
  const taken = useRef<Box[]>([]);
  const size = useRef({ width: 0, height: 0 });
  // Measured when the layout can have changed, never while the cars move:
  // asking for a size right after React's changes lays the page out twice.
  const over = () =>
    canvas.current!.parentElement!.querySelectorAll("[data-over-scene]");
  function measure() {
    const el = canvas.current!;
    const view = el.getBoundingClientRect();
    size.current = { width: el.clientWidth, height: el.clientHeight };
    taken.current = [...over()].map((part) => {
      const { left, right, top, bottom } = part.getBoundingClientRect();
      return {
        left: left - view.left,
        right: right - view.left,
        top: top - view.top,
        bottom: bottom - view.top,
      };
    });
  }
  const latest = useRef({
    cars,
    driver,
    shot,
    moving,
    waiting,
    onFailure,
    labels,
    passes,
  });

  function draw() {
    const renderer = view.current;
    if (!renderer) return;
    const { cars, driver, shot, moving, waiting, onFailure, labels } =
      latest.current;
    try {
      const points = renderer.draw(
        cars.filter((c) => c.positioned),
        driver.index,
        shot,
        moving,
      );
      // The HUD and the map come and go with the car they are about.
      if (over().length !== taken.current.length) measure();
      // Seen from another car or camera, the tags start over.
      const { index, camera } = tagged.current;
      const same = index === driver.index && camera === shot.camera;
      tagged.current = { index: driver.index, camera: shot.camera };
      placeTags(
        tags,
        layTags(
          labels ? points : [],
          {
            ...size.current,
            overhead: shot.camera === "overhead",
            taken: taken.current,
          },
          performance.now(),
          moving && !waiting && same,
        ),
      );
      onDrawn(true);
    } catch (error) {
      console.error("The replay scene failed to draw", error);
      onFailure();
    }
  }
  useLayoutEffect(measure, [shot]);
  // The HUD settles where it was dropped once React has drawn it there.
  useEffect(() => {
    const view = canvas.current!.parentElement!;
    const moved = () =>
      requestAnimationFrame(() => {
        if (!canvas.current) return;
        measure();
        draw();
      });
    view.addEventListener("pointerup", moved);
    view.addEventListener("dblclick", moved);
    return () => {
      view.removeEventListener("pointerup", moved);
      view.removeEventListener("dblclick", moved);
    };
  }, []);
  useLayoutEffect(() => {
    latest.current = {
      cars,
      driver,
      shot,
      moving,
      waiting,
      onFailure,
      labels,
      passes,
    };
    draw();
  }, [cars, driver, shot, moving, waiting, onFailure, labels, passes]);
  useEffect(() => {
    if (!passes) return;
    view.current?.layRubber(passes);
    draw();
  }, [passes]);
  // How fine a picture the machine can draw depends on its size and on how
  // many cars are about, so a new size is timed again at the next pause.
  const untuned = useRef(true);
  function tune() {
    const { cars, driver, shot, moving } = latest.current;
    if (!view.current || !data || !untuned.current || moving) return;
    const positioned = cars.filter((c) => c.positioned);
    if (!positioned.some((c) => c.index === driver.index)) return;
    untuned.current = false;
    try {
      view.current.tune(positioned, driver.index, shot, data.interval);
    } catch (error) {
      console.error("The replay scene failed to draw", error);
      latest.current.onFailure();
      return;
    }
    draw();
  }
  const ready = cars.length > 0;
  useEffect(() => {
    if (!moving && ready) tune();
  }, [moving, ready]);
  useEffect(() => {
    if (isError) {
      latest.current.onFailure();
      return;
    }
    if (!data) return;
    const el = canvas.current!;
    // Keep one lighting rig across POV changes. Rain at the time of saving
    // says nothing about an earlier incident, and spray hides tyre contact.
    const reference =
      manifest.drivers.find((d) => d.index === manifest.playerIndex) ??
      manifest.drivers[0];
    const light = lapConditions(manifest, {
      driverIndex: reference.index,
      lapNumber: reference.laps[0]?.lapNumber ?? 1,
    });
    const lost = (event: Event) => {
      event.preventDefault();
      latest.current.onFailure();
    };
    el.addEventListener("webglcontextlost", lost);
    let settling = 0;
    const observer = new ResizeObserver(() => {
      if (!el.clientWidth || !el.clientHeight) return;
      try {
        if (!view.current) {
          view.current = data.createReplayRenderer(el, data.track, {
            layout,
            formula: manifest.formula,
            trackLengthM: manifest.trackLengthM,
            timeOfDay: light.timeOfDay,
            // Unsaid, the sky is drawn clear, as in Lap telemetry.
            weather: /rain|storm/i.test(light.weather ?? "")
              ? undefined
              : light.weather,
            is2026: isF126(manifest),
          });
          const { passes } = latest.current;
          if (passes) view.current.layRubber(passes);
        }
        view.current.resize(el.clientWidth, el.clientHeight);
        measure();
        draw();
        untuned.current = true;
        clearTimeout(settling);
        settling = window.setTimeout(tune, 250);
      } catch (error) {
        console.error("The replay scene failed to start", error);
        latest.current.onFailure();
      }
    });
    observer.observe(el);
    return () => {
      clearTimeout(settling);
      observer.disconnect();
      el.removeEventListener("webglcontextlost", lost);
      view.current?.dispose();
      view.current = null;
      onDrawn(false);
    };
  }, [data, isError, layout, manifest]);
  const followed = cars.find((c) => c.index === driver.index);
  return (
    <>
      <canvas
        ref={canvas}
        className={cn(
          "absolute inset-0 size-full",
          camera !== "onboard" &&
            "touch-none cursor-grab active:cursor-grabbing",
        )}
        onDoubleClick={() => setShot(preset(camera))}
        aria-description={
          camera !== "onboard"
            ? "Drag to rotate. Scroll or pinch to zoom. Double-click to reset."
            : undefined
        }
        aria-label={`${camera} camera following ${driver.name}`}
      />
      <div className="pointer-events-none absolute inset-0 isolate overflow-hidden *:pointer-events-auto">
        {(labels ? drivers : []).map((d) => {
          const car = cars.find((c) => c.index === d.index);
          const near =
            car &&
            followed &&
            Math.hypot(car.x - followed.x, car.z - followed.z) < KEEP_M + 5;
          return (
            <ReplayTag
              key={d.index}
              driver={d}
              compound={car?.compound}
              car={near ? car : undefined}
              position={positions?.get(d.index)}
              select={select}
              tags={tags}
            />
          );
        })}
      </div>
    </>
  );
}
