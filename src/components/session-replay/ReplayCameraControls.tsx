import { ChevronDown, RotateCcw, Video } from "lucide-react";
import {
  useEffect,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import {
  adjustView,
  cameras,
  orbitParam,
  type ReplayCamera,
  type ReplayView,
} from "../lap-telemetry/cockpit/replayCamera";
import { PillSelect } from "../ui/PillSelect";
import { SegmentedControl } from "../ui/SegmentedControl";

const views = [...cameras, { value: "map", label: "Map" }] as const;
type CameraChoice = (typeof views)[number]["value"];

const hud =
  "flex h-9 items-center rounded-lg bg-black/75 text-xs font-medium text-white backdrop-blur-md";

export function ReplayCameraControls({
  view,
  choose,
  map,
}: {
  view: ReplayView;
  choose: (camera: CameraChoice) => void;
  map: boolean;
}) {
  const small = useMediaQuery("(max-width: 639px)");
  const active = map ? "map" : view.camera;
  const name = views.find((c) => c.value === active)!.label;
  return (
    <div
      data-over-scene
      className="absolute left-2 top-2 flex items-center gap-1.5 sm:left-4 sm:top-4"
    >
      {small ? (
        <PillSelect
          ariaLabel="Camera"
          value={active}
          options={[...views]}
          onChange={(v) => choose(v as CameraChoice)}
          trigger={{
            className: hud + " gap-2 px-2.5",
            children: (
              <>
                <Video className="size-4" />
                {name}
                <ChevronDown className="size-3.5 opacity-75" />
              </>
            ),
          }}
        />
      ) : (
        <div
          className={hud}
          title={
            map || view.camera === "onboard"
              ? "Change camera (C)"
              : "Change camera (C) · Drag to rotate · Scroll to zoom"
          }
        >
          <Video aria-hidden className="ml-3 mr-1 size-4 text-white/80" />
          <SegmentedControl
            ariaLabel="Camera"
            options={views}
            size="sm"
            value={active}
            onChange={choose}
            className="bg-transparent p-1 [&_button]:h-7 [&_button]:px-2.5 [&_button]:text-white/75 [&_button]:hover:text-white [&_button[aria-checked=true]]:bg-white/20 [&_button[aria-checked=true]]:text-white"
          />
        </div>
      )}
      {!map && orbitParam(view) && (
        <button
          type="button"
          className={
            hud +
            " w-9 justify-center hover:bg-black/90 focus-visible:ring-2 focus-visible:ring-white"
          }
          aria-label="Reset camera"
          title="Reset camera (0)"
          onClick={() => choose(view.camera)}
        >
          <RotateCcw className="size-4" />
        </button>
      )}
    </div>
  );
}

/** Capture only gestures begun on the scene. The HUD, tags and scrubber
 * keep their own clicks. A second touch changes distance instead of angle. */
export function useCameraGestures(
  canvas: RefObject<HTMLCanvasElement | null>,
  camera: ReplayCamera,
  setView: Dispatch<SetStateAction<ReplayView>>,
) {
  useEffect(() => {
    const el = canvas.current;
    if (!el || camera === "onboard") return;
    const pointers = new Map<number, PointerEvent>();
    const separation = () => {
      const [a, b] = pointers.values();
      return Math.max(
        1,
        Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
      );
    };
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || pointers.size >= 2) return;
      el.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, e);
    };
    const move = (e: PointerEvent) => {
      const last = pointers.get(e.pointerId);
      if (!last) return;
      const span = pointers.size === 2 ? separation() : 0;
      pointers.set(e.pointerId, e);
      if (span) {
        const ratio = separation() / span;
        setView((view) => adjustView(view, 0, 0, ratio));
      } else {
        const turn = ((last.clientX - e.clientX) * 300) / el.clientWidth;
        const rise = ((e.clientY - last.clientY) * 115) / el.clientHeight;
        setView((view) => adjustView(view, turn, rise, 1));
      }
    };
    const end = (e: PointerEvent) => pointers.delete(e.pointerId);
    const wheel = (e: WheelEvent) => {
      if (!e.deltaY) return;
      e.preventDefault();
      const pixels =
        e.deltaY *
        (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1);
      // Trackpad pinch arrives as much smaller, Ctrl-modified wheel steps.
      const ratio = Math.exp(-pixels * (e.ctrlKey ? 0.009 : 0.0016));
      setView((view) => adjustView(view, 0, 0, ratio));
    };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("lostpointercapture", end);
    el.addEventListener("pointercancel", end);
    el.addEventListener("pointerup", end);
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("lostpointercapture", end);
      el.removeEventListener("pointercancel", end);
      el.removeEventListener("pointerup", end);
      el.removeEventListener("wheel", wheel);
    };
  }, [canvas, camera, setView]);
}
