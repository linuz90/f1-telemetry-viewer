import type { FieldCar } from "../../analysis/sessionReplay";
import { isBoost } from "../../analysis/lapEnergy";
import { CHART_THEME, ERS_MODE_COLORS } from "../../constants/colors";
import { cn } from "../../utils/cn";
import { TyreMark } from "../ui/TyreMark";
import type { CarTag } from "../lap-telemetry/cockpit/replay";

/** Close enough to read what the driver is doing, metres. A tag that shows it
 * keeps it a little longer, so it never flickers at the edge. */
const CLOSE_M = 45;
const KEEP_M = 52;
/** Room between a tag and the car it names, px. */
const STEM = 10;
/** The most a tag climbs to clear another, px. */
const CLIMB = 74;
/** Views narrower than this have room for names alone, px. */
const ROOMY_PX = 600;

export type Box = { left: number; right: number; top: number; bottom: number };

/**
 * Places the tags for a frame by moving their elements, as they follow the
 * cars at the screen's own rate. The nearest car chooses first. The others
 * climb clear of it on their stems, then give up their telemetry, then go.
 */
export function placeTags(
  tags: ReadonlyMap<number, HTMLElement>,
  points: readonly CarTag[],
  view: {
    width: number;
    height: number;
    overhead: boolean;
    /** What lies over the scene already: the camera buttons and the map. */
    taken: readonly Box[];
  },
) {
  const placed: Box[] = [...view.taken];
  const shown = new Set<number>();
  for (const { index, x, y, awayM } of [...points].sort(
    (a, b) => a.awayM - b.awayM,
  )) {
    const tag = tags.get(index);
    if (!tag) continue;
    const at = x * view.width;
    // From overhead the point is the driver's helmet: tags stand off the nose.
    const foot = y * view.height - (view.overhead ? view.height * 0.12 : 0);
    // Far cars are named smaller, like everything else about them.
    const scale = 1 - 0.22 * Math.min(1, Math.max(0, (awayM - 30) / 130));
    const wasFull = !tag.hidden && tag.dataset.full === "true";
    const close =
      view.width >= ROOMY_PX && awayM < (wasFull ? KEEP_M : CLOSE_M);
    for (const full of close ? [true, false] : [false]) {
      const width = (full ? 148 : 116) * scale,
        height = (full ? 42 : 21) * scale;
      let bottom = foot - STEM * scale;
      let left = at - width / 2;
      // Beside the view's edge, its buttons or its map a tag leans off its
      // stem, while the stem still reaches it.
      left = Math.min(Math.max(left, 6), view.width - 6 - width);
      for (const box of view.taken)
        if (
          left < box.right + 5 &&
          left + width > box.left - 5 &&
          bottom > box.top - 5 &&
          bottom - height < box.bottom + 5
        )
          left =
            at < (box.left + box.right) / 2
              ? box.left - 5 - width
              : box.right + 5;
      const lean = at - (left + width / 2);
      if (Math.abs(lean) > width * 0.44) continue;
      const right = left + width;
      for (let pass = 0; pass < placed.length; pass++) {
        const hit = placed.find(
          (box) =>
            left < box.right + 4 &&
            right > box.left - 4 &&
            bottom > box.top - 4 &&
            bottom - height < box.bottom + 4,
        );
        if (!hit) break;
        bottom = hit.top - 5;
      }
      const climbed = foot - STEM * scale - bottom;
      if (climbed > CLIMB || bottom - height < 6) continue;
      placed.push({ left, right, top: bottom - height, bottom });
      shown.add(index);
      tag.dataset.full = String(full);
      tag.style.transform = `translate(${(at - lean).toFixed(1)}px, ${bottom.toFixed(1)}px) translate(-50%, -100%) scale(${scale.toFixed(3)})`;
      tag.style.setProperty(
        "--stem",
        `${((foot - bottom) / scale - 1).toFixed(1)}px`,
      );
      tag.style.setProperty("--lean", `${(lean / scale).toFixed(1)}px`);
      // The nearest stands over the rest, as its car does.
      tag.style.zIndex = String(Math.round(200 - awayM));
      break;
    }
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
export function ReplayTag({
  car,
  name,
  color,
  position,
  select,
  ref,
}: {
  car?: FieldCar;
  name: string;
  color: string;
  position?: number;
  select: () => void;
  ref: (el: HTMLButtonElement | null) => void;
}) {
  return (
    <button
      type="button"
      ref={ref}
      hidden
      onClick={select}
      aria-label={`Follow ${name}`}
      className={cn(
        "replay-tag group absolute top-0 left-0 w-29 origin-bottom rounded-[5px] bg-zinc-950/80 text-left text-white tabular-nums shadow-[0_1px_4px_#0006] ring-1 ring-white/10 transition-colors ring-inset hover:bg-zinc-950 focus-visible:ring-white data-[full=true]:w-37",
        // Its stem down to the car.
        "after:absolute after:top-full after:left-[calc(50%+var(--lean))] after:h-(--stem) after:w-px after:bg-linear-to-b after:from-white/55 after:to-white/10",
      )}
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
        {car?.compound && (
          <TyreMark compound={car.compound} className="text-[8.5px]/none" />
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
    </button>
  );
}
