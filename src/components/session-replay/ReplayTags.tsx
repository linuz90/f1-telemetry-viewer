import { memo, useCallback } from "react";
import type { FieldCar, ReplayDriver } from "../../analysis/sessionReplay";
import { isBoost } from "../../analysis/lapEnergy";
import { CHART_THEME, ERS_MODE_COLORS } from "../../constants/colors";
import { TyreMark } from "../ui/TyreMark";
import type { PlacedTag } from "./tagLayout";

/** Moves the tags' elements to where `tagLayout` put them, as they follow the
 * cars at the screen's own rate. */
export function placeTags(
  tags: ReadonlyMap<number, HTMLElement>,
  placed: readonly PlacedTag[],
) {
  const shown = new Set<number>();
  for (const {
    index,
    x,
    y,
    scale,
    stem,
    lean,
    full,
    opacity,
    awayM,
  } of placed) {
    const tag = tags.get(index);
    if (!tag) continue;
    shown.add(index);
    if (tag.dataset.full !== String(full)) tag.dataset.full = String(full);
    tag.style.opacity = opacity.toFixed(2);
    tag.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%) scale(${scale.toFixed(3)})`;
    // Its stem down to the car. Only transforms: a new height or variable for
    // every tag has the browser lay them all out again each frame.
    (tag.lastElementChild as HTMLElement).style.transform =
      `translateX(${(lean / scale).toFixed(1)}px) scaleY(${Math.max(0, stem / scale - 1).toFixed(1)})`;
    // The nearest stands over the rest, as its car does.
    tag.style.zIndex = String(Math.round(200 - awayM));
  }
  for (const [index, tag] of tags) tag.hidden = !shown.has(index);
}

/** A thin bar for a pedal, filled from the left. */
function Pedal({ value, color }: { value: number; color: string }) {
  return (
    <span className="block h-[3px] w-full overflow-hidden rounded-full bg-white/20">
      <span
        className="block h-full origin-left"
        style={{
          background: color,
          transform: `scaleX(${Number.isFinite(value) ? value : 0})`,
        }}
      />
    </span>
  );
}

/** What the car has left, in the colour of the mode it is spending it in. */
function Charge({ battery, mode }: { battery: number; mode?: number }) {
  const spending = !!mode;
  const share = Math.round(battery * 100);
  return (
    <span
      role="img"
      aria-label={`Battery ${share}%`}
      className="relative h-3 w-7 shrink-0 overflow-hidden rounded-[3px] bg-white/15"
      style={{
        boxShadow: spending
          ? `inset 0 0 0 1px ${ERS_MODE_COLORS[mode]}`
          : undefined,
      }}
    >
      <span
        className="absolute inset-y-0 left-0"
        style={{
          width: `${share}%`,
          background: isBoost(mode ?? null)
            ? ERS_MODE_COLORS[mode!]
            : "var(--color-sky-600)",
        }}
      />
      <span className="absolute inset-0 grid place-items-center text-[8.5px]/none font-semibold">
        {share}
      </span>
    </span>
  );
}

/** A car's name over it, and close up what its driver is doing. */
export const ReplayTag = memo(function ReplayTag({
  driver,
  compound,
  car,
  position,
  select,
  tags,
}: {
  driver: ReplayDriver;
  compound?: string;
  /** What it is doing, only where that can show: it changes every frame. */
  car?: FieldCar;
  position?: number;
  select: (driver: ReplayDriver) => void;
  /** Where it leaves its element for `placeTags`. */
  tags: Map<number, HTMLElement>;
}) {
  const { index, name, color } = driver;
  const ref = useCallback(
    (el: HTMLButtonElement) => {
      tags.set(index, el);
      return () => void tags.delete(index);
    },
    [tags, index],
  );
  return (
    <button
      type="button"
      ref={ref}
      hidden
      onClick={() => select(driver)}
      aria-label={`Follow ${name}`}
      className="replay-tag group absolute top-0 left-0 w-29 origin-bottom rounded-[5px] bg-zinc-950/80 text-left text-white tabular-nums shadow-[0_1px_4px_#0006] ring-1 ring-white/10 transition-colors ring-inset hover:bg-zinc-950 focus-visible:ring-white data-[full=true]:w-37"
    >
      <span className="flex h-[21px] items-center gap-1.5 pr-1.5">
        <span
          aria-hidden
          className="h-full w-[3px] shrink-0 rounded-l-[5px] group-data-[full=true]:rounded-bl-none"
          style={{ background: color }}
        />
        {position && (
          <span className="shrink-0 text-2xs font-bold">{position}</span>
        )}
        <span className="min-w-0 flex-1 truncate text-2xs font-semibold">
          {name}
        </span>
        {compound && (
          <TyreMark compound={compound} className="text-[8.5px]/none" />
        )}
      </span>
      {car && (
        <span className="hidden h-[21px] items-center gap-2 rounded-b-[5px] border-t border-white/10 bg-white/5 px-2 group-data-[full=true]:flex">
          <span className="w-6 shrink-0 text-2xs font-semibold">
            {Number.isFinite(car.speed) ? Math.round(car.speed) : "–"}
          </span>
          <span className="min-w-0 flex-1 space-y-[3px]">
            <Pedal value={car.throttle} color={CHART_THEME.ahead} />
            <Pedal value={car.brake} color={CHART_THEME.behind} />
          </span>
          {car.battery !== undefined && (
            <Charge battery={car.battery} mode={car.ersMode} />
          )}
        </span>
      )}
      <span
        aria-hidden
        className="absolute top-full left-1/2 h-px w-px origin-top bg-linear-to-b from-white/55 to-white/10"
      />
    </button>
  );
});
