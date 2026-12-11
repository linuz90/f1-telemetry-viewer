import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import {
  STINT_MATCHED_MS,
  STINT_SAME_WEAR_PER_LAP,
  compareStints,
  comparisonPaces,
  stintCandidates,
  stintPace,
  type ComparableStint,
  type StintComparison,
  type StintCompareLaps,
  type StintPace,
} from "../../analysis/stintCompare";
import type { StintCompareModel } from "../../hooks/useStintComparison";
import { LapChartLegend, type LapChartTooltipRow } from "../charts/LapChart";
import { PillSelect, type PillSelectOption } from "../ui/PillSelect";
import { SegmentedControl } from "../ui/SegmentedControl";
import { getCompoundColor } from "../../utils/colors";
import { formatFade, formatLapSpan, msToLapTime } from "../../utils/format";
import { cn } from "../../utils/cn";
import { insetTileClass } from "../ui/surfaces";

export const signedSeconds = (ms: number, digits = 3) =>
  `${ms > 0 ? "+" : ms < 0 ? "−" : "±"}${(Math.abs(ms) / 1000).toFixed(digits)}`;

export const signedPercent = (value: number) =>
  `${value > 0 ? "+" : value < 0 ? "−" : "±"}${Math.abs(value).toFixed(1)}`;

/** Gaining (green), losing (red), or level (neutral) for a time delta. */
export function paceTone(ms: number | null | undefined, level = 0): string {
  if (ms == null || Math.abs(ms) <= level) return "text-tone-400";
  return ms < 0 ? "text-ahead" : "text-behind";
}

/** More wear a lap is the loss. */
export function wearTone(delta: number | null | undefined): string {
  if (delta == null || Math.abs(delta) < STINT_SAME_WEAR_PER_LAP)
    return "text-tone-400";
  return delta < 0 ? "text-ahead" : "text-behind";
}

const stintRange = (s: ComparableStint) => `L${s.startLap}–${s.endLap}`;

/** One run in the picker: name, stint laps, a pace and the delta to it, in
 *  columns that line up down the list. On a long run the pace is the one its
 *  card shows once picked, over the laps it shares with this stint
 *  (`paired`); on a race it is the stint's own, the Stints table's number. */
function RunOption({
  stint,
  name,
  paceMs,
  paired,
  deltaMs,
  showCompound,
}: {
  stint: ComparableStint;
  name: string;
  paceMs: number | null;
  paired: boolean;
  deltaMs: number | null;
  showCompound: boolean;
}) {
  return (
    <span className="flex items-center gap-2 tabular-nums">
      <span className="flex min-w-0 flex-1 items-center gap-1.5">
        {showCompound && <CompoundDot compound={stint.compound} />}
        {showCompound && <span className="sr-only">{stint.compound}</span>}
        <span className="truncate text-tone-200">{name}</span>
      </span>
      <span className="w-13 shrink-0 text-right whitespace-nowrap text-tone-500">
        {stintRange(stint)}
      </span>
      <span
        className="w-15 shrink-0 text-right font-mono text-tone-300"
        title={
          paired
            ? "Its pace over the laps it shares with this run"
            : "Its pace over its own clean laps"
        }
      >
        {lapTime(paceMs)}
      </span>
      <span
        className={cn(
          "w-13 shrink-0 text-right font-mono",
          deltaMs == null
            ? "text-tone-600"
            : paceTone(deltaMs, STINT_MATCHED_MS),
        )}
        title={
          deltaMs == null
            ? "Too few laps at the same tyre age to compare"
            : "This run against it, a lap, on those laps"
        }
      >
        {deltaMs == null ? "—" : signedSeconds(deltaMs)}
      </span>
    </span>
  );
}

/** Every stint `active` can be compared with, grouped for the picker. */
function compareOptions(
  model: StintCompareModel,
  active: ComparableStint,
): PillSelectOption[] {
  const candidates = stintCandidates(active, model.stints, model.pool);
  const option = (s: ComparableStint, group: string): PillSelectOption => {
    const comparison = compareStints(active, s);
    // A race page shows whole-stint paces and states comparisons as deltas.
    const pace =
      active.kind === "long-run" ? comparisonPaces(comparison).b : stintPace(s);
    return {
      value: s.id,
      group,
      label: `${model.label(s)} · ${s.compound} ${stintRange(s)}`,
      content: (
        <RunOption
          stint={s}
          name={model.label(s)}
          paceMs={pace.ms}
          paired={pace.paired}
          deltaMs={comparison.deltaMs}
          showCompound={s.compound !== active.compound}
        />
      ),
    };
  };
  return [
    ...candidates.sameSession.map((s) =>
      option(s, active.kind === "long-run" ? "This run" : "This race"),
    ),
    ...candidates.sameCompound.map((s) =>
      option(s, `${active.compound}s, ${active.raceLaps}-lap races here`),
    ),
    ...candidates.otherCompounds.map((s) =>
      option(s, "Other compounds, paired by tyre age"),
    ),
  ];
}

/** "This run" vs "18:24 run": the pair the chart, table and line show. */
export function StintComparePicker({ model }: { model: StintCompareModel }) {
  const { stints, active, compare, select, defaults } = model;
  if (!active) return null;
  const options = compareOptions(model, active);
  // No run to compare with still leaves the way to the session's other stints.
  if (options.length === 0 && stints.length < 2) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {stints.length > 1 && (
        <PillSelect
          size="sm"
          ariaLabel="Stint"
          value={active.id}
          dotColor={getCompoundColor(active.compound)}
          options={stints.map((s) => ({
            value: s.id,
            label: `${s.compound} ${stintRange(s)}`,
          }))}
          onChange={(id) =>
            select(id, defaults.find((d) => d.a.id === id)?.b.id ?? null)
          }
        />
      )}
      {options.length > 0 && (
        <>
          <span className="text-xs text-tone-500">
            {stints.length > 1 ? "vs" : "Compare with"}
          </span>
          <PillSelect
            size="sm"
            ariaLabel="Compare with"
            value={compare?.id ?? "none"}
            dotColor={compare ? "var(--color-chart-compare)" : undefined}
            options={[{ value: "none", label: "No comparison" }, ...options]}
            onChange={(id) => select(active.id, id === "none" ? null : id)}
          />
        </>
      )}
    </div>
  );
}

/** The comparison in one line: legend, pace, wear, fade and setup. */
export function StintCompareLine({
  model,
  className,
}: {
  model: StintCompareModel;
  className?: string;
}) {
  const c = model.comparison;
  if (!c) return null;
  const { a, b } = c;
  const self =
    a.kind === "long-run" ? "This run" : `This race ${stintRange(a)}`;
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-tone-400",
        className,
      )}
    >
      <LapChartLegend
        items={[
          { tone: "you", label: a.slug === b.slug ? stintRange(a) : self },
          { tone: "compare", label: model.label(b) },
        ]}
      />
      {c.deltaMs != null ? (
        <span>
          <b
            className={cn(
              "font-mono font-semibold",
              paceTone(c.deltaMs, STINT_MATCHED_MS),
            )}
          >
            {signedSeconds(c.deltaMs)}
          </b>{" "}
          s a lap over {c.pairs.length} laps paired by tyre age
          {c.fuelCorrected ? ", on equal fuel" : ""}
        </span>
      ) : (
        <span>Too few laps paired by tyre age for a pace delta</span>
      )}
      {c.wearPerLapDelta != null && (
        <span>
          wear{" "}
          <b className="font-semibold text-tone-100">
            {a.wearPerLap.toFixed(1)}%
          </b>{" "}
          a lap{" "}
          <span className={wearTone(c.wearPerLapDelta)}>
            {signedPercent(c.wearPerLapDelta)}
          </span>
        </span>
      )}
      {c.fadeDeltaS != null && (
        <span>
          fade{" "}
          <b className="font-semibold text-tone-100">
            {formatFade(a.fadeSPerLap!)}
          </b>{" "}
          s a lap against {formatFade(b.fadeSPerLap!)}
        </span>
      )}
      {c.setupNote && <span>{c.setupNote.replace(/\.$/, "")}</span>}
    </div>
  );
}

/** Tooltip rows for the compared stint at one of this session's laps. */
export function stintCompareTooltipRows(
  placed: StintCompareLaps,
  lap: number,
  label: string,
): LapChartTooltipRow[] {
  const rows: LapChartTooltipRow[] = [];
  const ms = placed.lapsMs[lap - 1];
  if (ms != null)
    rows.push({
      tone: "compare",
      value: msToLapTime(ms),
      label: `${label}, lap ${placed.lapB[lap - 1]}${placed.excluded.has(lap) ? " · not counted" : ""}`,
    });
  const delta = placed.deltaMs[lap - 1];
  const gap = placed.gapMs[lap - 1];
  if (delta != null && gap != null)
    rows.push({
      value: `${signedSeconds(delta)} s`,
      label: `lap delta · gap ${signedSeconds(gap, 2)} s`,
    });
  const wear = placed.wearDelta[lap - 1];
  if (wear != null)
    rows.push({ value: `${signedPercent(wear)}%`, label: `wear vs ${label}` });
  return rows;
}

function CompoundDot({ compound }: { compound: string }) {
  return (
    <span
      className="size-3 shrink-0 rounded-full"
      style={{ backgroundColor: getCompoundColor(compound) }}
    />
  );
}

const lapTime = (ms: number | null) => (ms ? msToLapTime(ms) : "—");

/** "Pace · laps 2–10": every pace on the page is labelled with its laps. */
function paceLabel(pace: StintPace): string {
  if (pace.ms == null) return "Pace · too few clean laps";
  return `Pace · ${formatLapSpan(pace.laps)}${pace.onEqualFuel ? ", your fuel" : ""}`;
}

/**
 * One stint: its pace, best, fade and wear. The pace is the page's one
 * number for the stint (`StintPace`): over the laps shared with the other
 * run beside a comparison, over all its clean laps on its own.
 */
function StintCard({
  stint,
  comparison,
  side,
  header,
  className,
}: {
  stint: ComparableStint;
  /** The pair on screen, when this card is one side of it. */
  comparison?: StintComparison | null;
  side?: "a" | "b";
  header?: ReactNode;
  className?: string;
}) {
  const pace =
    comparison && side ? comparisonPaces(comparison)[side] : stintPace(stint);
  return (
    <div
      className={cn(
        insetTileClass,
        "block p-4 text-left",
        comparison && side === "a" && "bg-tone-900 ring-chart-you/50",
        className,
      )}
    >
      {header ?? (
        <div className="flex items-center gap-2 text-sm">
          <CompoundDot compound={stint.compound} />
          <b className="font-semibold text-tone-50">{stint.compound}</b>
          <span className="ml-auto text-xs text-tone-500">
            laps {stint.startLap}–{stint.endLap}
          </span>
          {comparison && side === "a" && (
            <span className="rounded-full bg-chart-you/10 px-2 py-0.5 text-[11px] font-semibold text-chart-you">
              {stint.kind === "long-run" ? "this run" : "this race"}
            </span>
          )}
        </div>
      )}
      <div
        className="mt-3 text-2xs font-medium tracking-wide text-tone-500 uppercase"
        title={
          pace.onEqualFuel
            ? "Its laps adjusted to this run's fuel load, lap by lap"
            : undefined
        }
      >
        {paceLabel(pace)}
      </div>
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="font-mono text-2xl font-semibold tracking-tight text-tone-50">
          {lapTime(pace.ms)}
        </span>
        {side === "a" && comparison?.deltaMs != null && (
          <span
            className={cn(
              "font-mono text-sm font-medium",
              paceTone(comparison.deltaMs, STINT_MATCHED_MS),
            )}
          >
            {signedSeconds(comparison.deltaMs)}
          </span>
        )}
      </div>
      <div className="mt-1 text-xs text-tone-500">
        best {lapTime(stint.bestMs)}
        {stint.fadeSPerLap != null &&
          ` · fade ${formatFade(stint.fadeSPerLap)} s/lap`}
        {stint.wearPerLap > 0 &&
          ` · wear ${stint.wearPerLap.toFixed(1)}% a lap`}
      </div>
      {side === "a" && comparison?.setupNote && (
        <div className="mt-2 text-xs text-tone-500">{comparison.setupNote}</div>
      )}
    </div>
  );
}

const capitalize = (text: string) =>
  text.charAt(0).toUpperCase() + text.slice(1);

/**
 * Which laps the page's paces cover and why, under the two cards: the laps
 * paired by tyre age, and this run's laps the other one has no match for.
 */
function ComparedLine({
  comparison,
  label,
}: {
  comparison: StintComparison;
  label: string;
}) {
  const { pairs, deltaMs, fuelCorrected, unpairedLapsA } = comparison;
  const className = "text-sm text-tone-400 sm:col-span-2";
  if (deltaMs == null)
    return (
      <p className={className}>
        Too few laps at the same tyre age to compare pace with {label}.
      </p>
    );
  const own = formatLapSpan(pairs.map((p) => p.lapA));
  const theirs = formatLapSpan(pairs.map((p) => p.lapB));
  const fuel = fuelCorrected ? ", on equal fuel" : "";
  return (
    <p className={className}>
      {own === theirs
        ? `Both paces cover ${own}, the laps both ran at the same tyre age${fuel}.`
        : `The paces cover ${own} here and ${theirs} on ${label}, the same tyre ages${fuel}.`}
      {unpairedLapsA.length > 0 &&
        ` ${capitalize(formatLapSpan(unpairedLapsA))} ${
          unpairedLapsA.length === 1 ? "has" : "have"
        } no match on ${label}, so ${
          unpairedLapsA.length === 1 ? "it stays" : "they stay"
        } out.`}
    </p>
  );
}

const vsTag = (
  <span className="rounded-full bg-chart-compare/10 px-2 py-0.5 text-[11px] font-semibold text-chart-compare">
    vs
  </span>
);

const chevron = (
  <ChevronDown aria-hidden className="size-4 shrink-0 text-tone-500" />
);

/**
 * The selected stint of this session, then the run it is compared with:
 * picked by `defaultCompareStint()`, and the whole card opens the list of
 * every other run to pick instead. Every delta on the page reads against
 * that run. A session with several stints switches between them first.
 */
export function StintVersus({
  model,
  className,
}: {
  model: StintCompareModel;
  className?: string;
}) {
  const { stints, active, compare, comparison, defaults, select, label } =
    model;
  if (!active) return null;
  const options = compareOptions(model, active);
  return (
    <div className={cn("space-y-2", className)}>
      {stints.length > 1 && (
        <SegmentedControl
          size="sm"
          ariaLabel="Stint"
          className="w-fit"
          value={active.id}
          options={stints.map((s) => ({
            value: s.id,
            label: `${s.compound} ${stintRange(s)}`,
            swatch: getCompoundColor(s.compound),
          }))}
          onChange={(id) =>
            select(id, defaults.find((d) => d.a.id === id)?.b.id ?? null)
          }
        />
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        <StintCard stint={active} comparison={comparison} side="a" />
        {options.length > 0 && (
          <PillSelect
            ariaLabel="Compare with"
            value={compare?.id ?? "none"}
            options={[{ value: "none", label: "No comparison" }, ...options]}
            onChange={(id) => select(active.id, id === "none" ? null : id)}
            trigger={{
              className:
                "group grid w-full rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-tone-600",
              children: compare ? (
                <StintCard
                  stint={compare}
                  comparison={comparison}
                  side="b"
                  className="transition-colors group-hover:bg-tone-800/60"
                  header={
                    <div className="flex items-center gap-2 text-sm">
                      {vsTag}
                      <b className="truncate font-semibold text-tone-50">
                        {label(compare)}
                      </b>
                      <span className="ml-auto flex shrink-0 items-center gap-1.5 text-xs text-tone-500">
                        <CompoundDot compound={compare.compound} />
                        {compare.compound} {stintRange(compare)}
                      </span>
                      {chevron}
                    </div>
                  }
                />
              ) : (
                <span
                  className={cn(
                    insetTileClass,
                    "flex items-center gap-2 p-4 text-sm text-tone-400 transition-colors group-hover:bg-tone-800/60",
                  )}
                >
                  Compare with another run
                  <span className="ml-auto">{chevron}</span>
                </span>
              ),
            }}
          />
        )}
        {comparison && compare && (
          <ComparedLine comparison={comparison} label={label(compare)} />
        )}
      </div>
    </div>
  );
}
