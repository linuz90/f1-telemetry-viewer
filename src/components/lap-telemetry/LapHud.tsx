import { useRef, useState, type CSSProperties, type ReactNode } from "react";
import { BOOST_MODE, OVERTAKE_BOOST_MODE } from "../../analysis/lapEnergy";
import { ERS_MODE_COLORS } from "../../constants/colors";
import { LAP_HUD_PLACE_STORAGE_KEY } from "../../constants/storage";
import { cn } from "../../utils/cn";
import { readStoredString, writeStoredString } from "../../utils/storage";
import {
  Battery,
  DeployMode,
  PedalTrace,
  ShiftLights,
  type PedalSeries,
} from "./LapInstruments";
import { signed } from "./LapTipsList";

/** The HUD never touches the view's edge, px. */
const EDGE = 8;
/** A press that moves less is a click, px. */
const DRAG_FROM = 4;
/** Let go this close to the middle and it is centred, px. */
const SNAP = 10;
/** The light a lit battery throws on the HUD's edge (`coach.css`). */
const BOOST_LIGHTS = {
  "--boost-light": ERS_MODE_COLORS[BOOST_MODE],
  "--overtake-light": ERS_MODE_COLORS[OVERTAKE_BOOST_MODE],
};

/**
 * Shares of the room left around the HUD: 0 is against the left or top edge,
 * 1 the right or bottom. So one place holds in the window and in full screen,
 * and the HUD is always whole.
 */
type Place = { x: number; y: number };

const share = (offset: number, room: number) =>
  room > 0 ? Math.min(1, Math.max(0, offset / room)) : 0.5;

function storedPlace(): Place | null {
  const stored = readStoredString(LAP_HUD_PLACE_STORAGE_KEY);
  if (!stored) return null;
  const [x, y] = stored.split(",").map(Number);
  return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null;
}

/** Where the driver put the HUD, and the handlers that let them drag it. */
function useDraggable() {
  const [place, setPlace] = useState(storedPlace);
  // Where the pointer holds the HUD and, once it has moved, its latest place:
  // the pointer can let go before React has rendered the last move.
  const grip = useRef<{ x: number; y: number; to?: Place } | null>(null);
  function save(next: Place | null) {
    setPlace(next);
    writeStoredString(
      LAP_HUD_PLACE_STORAGE_KEY,
      next ? `${next.x.toFixed(4)},${next.y.toFixed(4)}` : "",
    );
  }
  return {
    place,
    handlers: {
      onPointerDown(event: React.PointerEvent<HTMLElement>) {
        if (event.button) return;
        const box = event.currentTarget.getBoundingClientRect();
        grip.current = {
          x: event.clientX - box.left,
          y: event.clientY - box.top,
        };
        event.currentTarget.setPointerCapture(event.pointerId);
      },
      onPointerMove(event: React.PointerEvent<HTMLElement>) {
        const held = grip.current;
        if (!held) return;
        const hud = event.currentTarget;
        const box = hud.getBoundingClientRect();
        const view = hud.parentElement!.getBoundingClientRect();
        const left = event.clientX - held.x,
          top = event.clientY - held.y;
        if (!held.to && Math.hypot(left - box.left, top - box.top) < DRAG_FROM)
          return;
        const across = view.width - box.width - 2 * EDGE;
        const x = share(left - view.left - EDGE, across);
        held.to = {
          x: Math.abs(x - 0.5) * across < SNAP ? 0.5 : x,
          y: share(top - view.top - EDGE, view.height - box.height - 2 * EDGE),
        };
        setPlace(held.to);
      },
      onLostPointerCapture() {
        if (grip.current?.to) save(grip.current.to);
        grip.current = null;
      },
      onDoubleClick: () => save(null),
    },
  };
}

/** What the HUD reads off the car. Null or NaN is something not recorded. */
export interface HudFrame {
  gear: number;
  /** km/h. */
  speed: number;
  lights: number | null;
  /** 0 to 1. */
  battery: number | null;
  /** From `shownErsMode()`. */
  ersMode: number | null;
  /** Seconds lost to the other car or lap at this place. */
  delta: number | null;
}

/**
 * The instruments over the view: both laps' pedals along the road, then the
 * car's gear, speed and battery. In a cockpit it rests on the halo and from
 * outside at the foot of the view, until it is dragged elsewhere (`coach.css`
 * holds every place). Lap telemetry and the session replay share it, and the
 * place it was dragged to.
 */
export function LapHud({
  frame: f,
  series,
  at,
  is2026,
  movable = true,
  outside = false,
  lead,
  children,
}: {
  frame: HudFrame;
  series: PedalSeries;
  at: number;
  is2026: boolean;
  /** False keeps it in its own place, wherever this driver last dragged it. */
  movable?: boolean;
  /** Seen from outside the car, where there is no halo to rest on. */
  outside?: boolean;
  /** Whose instruments these are, where that isn't always the same car. */
  lead?: ReactNode;
  /** The running target, which sits outside the HUD's edge. */
  children?: ReactNode;
}) {
  const drag = useDraggable();
  const place = movable ? drag.place : null;
  const { delta } = f;
  return (
    <div
      className="coach-hud coach-panel absolute z-10 flex items-stretch rounded-xl text-white tabular-nums select-none"
      data-boost={
        f.ersMode === BOOST_MODE
          ? "boost"
          : f.ersMode === OVERTAKE_BOOST_MODE
            ? "overtake"
            : undefined
      }
      data-over-scene
      data-outside={outside || undefined}
      data-placed={place ? (place.y < 0.5 ? "high" : "low") : undefined}
      style={
        {
          ...BOOST_LIGHTS,
          ...(place && {
            "--hud-x": place.x,
            "--hud-y": place.y,
            "--hud-edge": `${EDGE}px`,
          }),
        } as CSSProperties
      }
      {...(movable && {
        title: "Drag to move · double-click to put it back",
        ...drag.handlers,
      })}
    >
      {children}
      {lead}
      <PedalTrace series={series} at={at} className="coach-hud-trace" />
      <div className="flex w-[9.6em] shrink-0 flex-col justify-between">
        {f.lights !== null && <ShiftLights lit={f.lights} />}
        <div className="flex flex-1 items-center justify-between">
          <span className="w-[.75em] text-center text-[2.8em]/[.8] font-bold">
            {Number.isNaN(f.gear) ? "–" : f.gear < 0 ? "R" : f.gear || "N"}
          </span>
          <span className="text-right leading-none font-semibold">
            <span className="text-[1.85em]/none">
              {Number.isFinite(f.speed) ? Math.round(f.speed) : "–"}
            </span>
            <span className="mt-[.15em] block text-[.73em]/none font-medium text-zinc-400">
              km/h
            </span>
          </span>
        </div>
        {(f.battery !== null || delta !== null) && (
          <div className="flex h-[1.2em] items-center justify-between">
            {f.battery !== null && (
              <Battery
                charge={f.battery}
                mode={f.ersMode}
                className="text-[.82em]"
              />
            )}
            {delta !== null ? (
              <span
                className={cn(
                  "ml-auto text-[1.2em]/none font-semibold",
                  delta < 0 ? "text-ahead" : delta > 0 && "text-behind",
                )}
              >
                {signed(delta)}
              </span>
            ) : (
              <DeployMode
                mode={f.ersMode}
                is2026={is2026}
                className="text-[.8em]/none font-medium text-zinc-300"
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
