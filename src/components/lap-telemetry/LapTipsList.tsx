import {
  BatteryMedium,
  ChevronsDown,
  ChevronsUp,
  CircleAlert,
  CircleCheck,
  MoveRight,
  Spline,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef } from "react";
import {
  TIP_FLOOR_S,
  type LapComparison,
  type LapTip,
  type TipCategory,
} from "../../analysis/lapTelemetryAnalysis";
import { cn } from "../../utils/cn";
import { Eyebrow } from "../ui/Eyebrow";

/**
 * Glyph before each tip's title, so the categories scan as shapes down the
 * list. There is no common throttle or brake icon, so the pedals read as a
 * pair: chevrons down for slowing into a corner, up for powering out of it.
 */
const CATEGORY_ICONS: Record<TipCategory, LucideIcon> = {
  Battery: BatteryMedium,
  Braking: ChevronsDown,
  "Mid-corner": Spline,
  Exit: ChevronsUp,
  Straight: MoveRight,
};

export function signed(value: number, unit = ""): string {
  return `${value > 0 ? "+" : value < 0 ? "−" : "±"}${Math.abs(value).toFixed(3)}${unit}`;
}

export function timeClass(value: number): string {
  return value > 0 ? "text-behind" : value < 0 ? "text-ahead" : "text-tone-400";
}

/** Whether a tip lost or gained time; the map colours stretches by it. */
export function tipTone(tip: Pick<LapTip, "timeS">): "behind" | "ahead" {
  return tip.timeS > 0 ? "behind" : "ahead";
}

/** Consecutive tips that share a sector, in lap order. */
function groupBySector(tips: readonly LapTip[]) {
  const groups: {
    sector?: 1 | 2 | 3;
    tips: LapTip[];
  }[] = [];
  tips.forEach((tip) => {
    const last = groups[groups.length - 1];
    if (last && last.sector === tip.sector) last.tips.push(tip);
    else groups.push({ sector: tip.sector, tips: [tip] });
  });
  return groups;
}

/**
 * The gap at the line, and what differs between the two laps' cars or
 * conditions. Only the mismatches compete for attention; what matches stays
 * in the tooltip unless nothing differs.
 */
export function LapGapHeadline({
  comparison,
  comparisonName,
}: {
  comparison: LapComparison;
  /** "Leclerc", "you" or "your other lap" */
  comparisonName: string;
}) {
  const { comparability, totalS } = comparison;
  const differs = comparability.filter((item) => item.tone === "differs");
  const same = comparability.filter((item) => item.tone === "same");
  return (
    <div className="min-w-0">
      <p className="flex flex-wrap items-baseline gap-x-2.5">
        <span
          className={cn(
            "font-mono text-2xl font-semibold tabular-nums tracking-tight",
            timeClass(totalS),
          )}
        >
          {signed(totalS, " s")}
        </span>
        <span className="text-sm text-tone-400">
          {totalS > 0 ? "behind" : totalS < 0 ? "ahead of" : "level with"}{" "}
          {comparisonName} at the line
        </span>
      </p>
      {comparability.length > 0 && (
        <p
          className="mt-1 flex items-start gap-1.5 text-xs text-tone-500"
          title={
            differs.length > 0 && same.length > 0
              ? same.map((item) => item.label).join(" · ")
              : undefined
          }
        >
          {differs.length > 0 ? (
            <CircleAlert className="mt-0.5 size-3 shrink-0 text-amber-300" />
          ) : (
            <CircleCheck className="mt-0.5 size-3 shrink-0 text-tone-600" />
          )}
          {(differs.length > 0 ? differs : same)
            .map((item) => item.label)
            .join(" · ")}
        </p>
      )}
    </div>
  );
}

/**
 * The tips in lap order, grouped by sector, then what the smaller stretches
 * add up to. The gap at the line is `LapGapHeadline`, and each sector's gap
 * sits on the zoom control.
 */
export function LapTipsList({
  comparison,
  selectedTipId,
  hoveredTipId,
  onSelectTip,
  onHoverTip,
}: {
  comparison: LapComparison;
  selectedTipId: string | null;
  /** Set from the track map, so hovering a stretch lights up its row. */
  hoveredTipId: string | null;
  onSelectTip: (tip: LapTip | null) => void;
  onHoverTip: (tip: LapTip | null) => void;
}) {
  const { tips, remainderS, remainderCount } = comparison;
  if (tips.length === 0) {
    return (
      <p className="text-sm text-tone-400">
        No stretch differs by {"≥"}
        {TIP_FLOOR_S} s, the smallest gap the recording measures reliably.
      </p>
    );
  }
  return (
    <div className="min-w-0">
      <TipGroups
        tips={tips}
        // Lap order hides which item matters most; a bar scaled to the
        // largest time keeps that readable at a glance.
        largest={Math.max(...tips.map((tip) => Math.abs(tip.timeS)), 0)}
        selectedTipId={selectedTipId}
        hoveredTipId={hoveredTipId}
        onSelectTip={onSelectTip}
        onHoverTip={onHoverTip}
      />
      {remainderCount > 0 && (
        <p className="mt-2 flex justify-between border-t border-tone-800/80 px-2.5 pt-2 font-mono text-xs tabular-nums text-tone-600">
          <span>
            {remainderCount} smaller stretch{remainderCount === 1 ? "" : "es"}
          </span>
          <span className={timeClass(remainderS)}>{signed(remainderS)}</span>
        </p>
      )}
    </div>
  );
}

/** The list grouped by sector. */
function TipGroups({
  tips,
  selectedTipId,
  ...rowProps
}: {
  tips: readonly LapTip[];
} & Omit<TipRowProps, "ref" | "tip">) {
  const groups = groupBySector(tips);
  const rowRefs = useRef(new Map<string, HTMLLIElement>());
  // A tip picked on the map can sit out of sight in the panel that scrolls
  // the list. Only that panel scrolls, never the page, so the map stays put.
  useEffect(() => {
    const row = selectedTipId ? rowRefs.current.get(selectedTipId) : undefined;
    const scroller = row && scrollParent(row);
    if (!row || !scroller) return;
    const view = scroller.getBoundingClientRect();
    const { top, bottom } = row.getBoundingClientRect();
    const delta =
      top < view.top
        ? top - view.top - 32
        : bottom > view.bottom
          ? bottom - view.bottom + 32
          : 0;
    if (delta) scroller.scrollBy({ top: delta, behavior: "smooth" });
  }, [selectedTipId]);

  return groups.map((group, groupIndex) => (
    <section key={`${group.sector ?? "lap"}-${groupIndex}`}>
      {group.sector && (
        <div className={cn("px-2.5 pb-1", groupIndex > 0 && "pt-3")}>
          <Eyebrow className="text-tone-600">Sector {group.sector}</Eyebrow>
        </div>
      )}
      <ol>
        {group.tips.map((tip) => (
          <TipRow
            key={tip.id}
            ref={(el) => {
              if (el) rowRefs.current.set(tip.id, el);
              else rowRefs.current.delete(tip.id);
            }}
            tip={tip}
            selectedTipId={selectedTipId}
            {...rowProps}
          />
        ))}
      </ol>
    </section>
  ));
}

/** The nearest ancestor that scrolls vertically and has more to show. */
function scrollParent(element: HTMLElement): HTMLElement | null {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if (
      (overflowY === "auto" || overflowY === "scroll") &&
      node.scrollHeight > node.clientHeight
    )
      return node;
  }
  return null;
}

interface TipRowProps {
  ref?: (el: HTMLLIElement | null) => void;
  tip: LapTip;
  largest: number;
  selectedTipId: string | null;
  hoveredTipId: string | null;
  onSelectTip: (tip: LapTip | null) => void;
  onHoverTip: (tip: LapTip | null) => void;
}

function TipRow({
  ref,
  tip,
  largest,
  selectedTipId,
  hoveredTipId,
  onSelectTip,
  onHoverTip,
}: TipRowProps) {
  const selected = tip.id === selectedTipId;
  const hovered = tip.id === hoveredTipId;
  // Battery deployment moves the gap without any driving to copy, so those
  // rows say so and their bar steps back.
  const notDriving = tip.category === "Battery" && tip.kind === "note";
  const Icon = CATEGORY_ICONS[tip.category];
  return (
    <li ref={ref}>
      <button
        type="button"
        onClick={() => onSelectTip(selected ? null : tip)}
        onPointerEnter={() => onHoverTip(tip)}
        onPointerLeave={() => onHoverTip(null)}
        onFocus={() => onHoverTip(tip)}
        onBlur={() => onHoverTip(null)}
        aria-pressed={selected}
        className={cn(
          "grid w-full grid-cols-[2.75rem_minmax(0,1fr)_4.5rem] items-start gap-x-3 rounded-xl px-2.5 py-2 text-left transition-colors",
          selected
            ? "bg-tone-800/70 ring-1 ring-inset ring-tone-0/[0.06]"
            : hovered
              ? "bg-tone-800/40"
              : "hover:bg-tone-800/40",
        )}
      >
        {/* The same label as the tip's marker on the track map. */}
        <span
          aria-hidden
          className="flex h-5 min-w-5 items-center justify-center justify-self-start rounded-full px-1.5 font-mono text-2xs font-semibold whitespace-nowrap text-tone-400 ring-1 ring-inset ring-tone-700"
        >
          {tip.marker || "·"}
        </span>
        <span className="min-w-0">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="inline-flex items-center gap-1.5">
              <Icon
                className="size-3.5 shrink-0 text-tone-500"
                aria-label={tip.category}
              >
                <title>{tip.category}</title>
              </Icon>
              <span className="text-sm font-medium text-tone-100">
                {tip.title}
              </span>
            </span>
            {notDriving && (
              <span className="rounded-md px-1.5 text-2xs text-tone-500 ring-1 ring-inset ring-tone-800">
                not driving
              </span>
            )}
          </span>
          <span className="mt-0.5 block text-xs text-tone-500">
            {tip.summary}
          </span>
          {selected && (
            <span className="mt-2 block text-sm/relaxed text-tone-300">
              {tip.advice && (
                <span className="font-medium text-tone-100">
                  {tip.advice}.{" "}
                </span>
              )}
              {tip.evidence}
            </span>
          )}
        </span>
        <span className="flex flex-col items-end gap-1.5 pt-px">
          <span
            className={cn(
              "font-mono text-sm font-semibold tabular-nums",
              timeClass(tip.timeS),
            )}
          >
            {signed(tip.timeS)}
          </span>
          <span
            className="flex h-1 w-full justify-end rounded-full bg-tone-800/80"
            aria-hidden
          >
            <span
              className={cn(
                "block h-full rounded-full",
                tipTone(tip) === "behind" ? "bg-behind" : "bg-ahead",
                notDriving ? "opacity-35" : "opacity-70",
              )}
              style={{
                width: `${Math.max(8, (Math.abs(tip.timeS) / (largest || 1)) * 100)}%`,
              }}
            />
          </span>
        </span>
      </button>
    </li>
  );
}
