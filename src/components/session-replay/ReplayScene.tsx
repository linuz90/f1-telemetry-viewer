import { useQuery } from "@tanstack/react-query";
import {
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
import type { TrackMapGeometry } from "../../analysis/trackMap";
import type { LapRecordingManifest } from "../../utils/lapRecording/types";
import { getTrackId } from "../../utils/tracks";
import { cn } from "../../utils/cn";
import { cockpitQueryOptions } from "../lap-telemetry/LapStage";
import { isF126 } from "../lap-telemetry/ers";
import { path } from "../lap-telemetry/RoadMapLayers";
import type { createReplayRenderer } from "../lap-telemetry/cockpit/replay";
import { preset, type ReplayView } from "../lap-telemetry/cockpit/replayCamera";
import { useCameraGestures } from "./ReplayCameraControls";
import { Skeleton } from "../ui/Skeleton";

export function FieldMap({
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
}

type View = ReturnType<typeof createReplayRenderer>;
export function ReplayScene({
  manifest,
  cars,
  driver,
  drivers,
  shot,
  setShot,
  moving,
  select,
  onFailure,
  labels,
}: {
  manifest: LapRecordingManifest;
  cars: FieldCar[];
  driver: ReplayDriver;
  drivers: ReplayDriver[];
  shot: ReplayView;
  setShot: Dispatch<SetStateAction<ReplayView>>;
  moving: boolean;
  select: (d: ReplayDriver) => void;
  onFailure: () => void;
  labels: boolean;
}) {
  const layout = getTrackId(manifest.trackName);
  const { data, isError } = useQuery({
    queryKey: ["session-circuit", layout],
    queryFn: async ({ client }) => {
      const [{ track }, { createReplayRenderer }] = await Promise.all([
        client.fetchQuery(cockpitQueryOptions(layout)),
        import("../lap-telemetry/cockpit/replay"),
      ]);
      return { track, createReplayRenderer };
    },
    staleTime: Infinity,
    retry: false,
  });
  const canvas = useRef<HTMLCanvasElement>(null);
  const { camera } = shot;
  useCameraGestures(canvas, camera, setShot);
  const view = useRef<View | null>(null);
  const tags = useRef(new Map<number, HTMLButtonElement>());
  const [drawn, setDrawn] = useState(false);
  const latest = useRef({ cars, driver, shot, moving, onFailure, labels });

  function draw() {
    const renderer = view.current;
    if (!renderer) return;
    const { cars, driver, shot, moving, onFailure, labels } = latest.current;
    try {
      const points = renderer.draw(
        cars.filter((c) => c.positioned),
        driver.index,
        shot,
        moving,
      );
      for (const tag of tags.current.values()) tag.hidden = true;
      const visible: { x: number; y: number }[] = [];
      const canvasEl = canvas.current!;
      const w = canvasEl.clientWidth,
        h = canvasEl.clientHeight;
      if (labels)
        for (const point of points) {
          const { index, x } = point;
          // From overhead the projection lands on the driver's helmet.
          // Keep tags on the far side of the nose, clear of an impact.
          const y = point.y - (shot.camera === "overhead" ? 0.15 : 0);
          if (
            shot.camera === "overhead" &&
            Math.abs(x - 0.5) * w < 50 + w * 0.045 &&
            Math.abs(y - 0.5) < 0.15
          )
            continue;
          const tag = tags.current.get(index);
          if (
            !tag ||
            x * w < 48 ||
            x * w > w - 48 ||
            y * h < 35 ||
            visible.some(
              (p) => Math.abs(p.x - x) * w < 95 && Math.abs(p.y - y) * h < 23,
            )
          )
            continue;
          tag.style.left = `${x * 100}%`;
          tag.style.top = `${y * 100}%`;
          tag.hidden = false;
          visible.push({ x, y });
        }
      setDrawn(true);
    } catch {
      onFailure();
    }
  }
  useLayoutEffect(() => {
    latest.current = { cars, driver, shot, moving, onFailure, labels };
    draw();
  }, [cars, driver, shot, moving, onFailure, labels]);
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
    const observer = new ResizeObserver(() => {
      if (!el.clientWidth || !el.clientHeight) return;
      try {
        view.current ??= data.createReplayRenderer(el, data.track, {
          layout,
          formula: manifest.formula,
          trackLengthM: manifest.trackLengthM,
          timeOfDay: light.timeOfDay,
          weather: light.weather === "Overcast" ? "Overcast" : "Light Cloud",
          is2026: isF126(manifest),
        });
        view.current.resize(el.clientWidth, el.clientHeight);
        draw();
      } catch {
        latest.current.onFailure();
      }
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      el.removeEventListener("webglcontextlost", lost);
      view.current?.dispose();
      view.current = null;
    };
  }, [data, isError, layout, manifest]);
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
      {!drawn && (
        <Skeleton className="absolute inset-0 size-full bg-tone-800" />
      )}
      {drivers.map((d) => (
        <button
          type="button"
          ref={(el) => {
            if (el) tags.current.set(d.index, el);
            else tags.current.delete(d.index);
          }}
          key={d.index}
          hidden
          onClick={() => select(d)}
          aria-label={`Follow ${d.name}`}
          className="absolute flex max-w-24 -translate-x-1/2 -translate-y-[130%] items-center gap-1 rounded bg-black/70 px-1.5 py-0.5 text-2xs font-medium text-white hover:bg-black"
        >
          <span
            className="size-1.5 shrink-0 rounded-full"
            style={{ background: d.color }}
          />
          <span className="truncate">{d.name}</span>
        </button>
      ))}
    </>
  );
}
