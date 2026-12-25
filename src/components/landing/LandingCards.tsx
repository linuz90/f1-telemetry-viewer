import type { ReactNode } from "react";
import { describeStrategy } from "../../analysis/fieldStrategy";
import data from "../../assets/landing/cards.json";
import { LAP_SLOT_COLORS } from "../../constants/colors";
import { cn } from "../../utils/cn";
import { msToLapTime } from "../../utils/format";
import { formatLapDelta } from "../../utils/stats/core";
import { PUNCTURE_THRESHOLD } from "../../utils/stats/tyres";
import { getTrackDisplayName } from "../../utils/tracks";
import { LapChart } from "../charts/LapChart";
import { COCKPIT_CIRCUITS } from "../lap-telemetry/LapStage";
import { signed, timeClass } from "../lap-telemetry/LapTipsList";
import { StrategyAxis, StrategyStrip } from "../StrategyStrip";
import { TrackOutline } from "../TrackOutline";
import { stintChipStyle } from "../ui/StintChip";
import { showcaseCardClass } from "../ui/surfaces";
import { MiniTrace } from "./MiniTrace";
import type { LandingCards as Cards } from "./types";
import { LANDING_TRACK } from "./useLandingLap";

// JSON widens the literal types and tuples the generator wrote.
const cards = data as unknown as Cards;

/**
 * What the app shows a driver, in six cards drawn by its own charts from the
 * demo's sessions (`scripts/generate-landing-cards.ts`). They are pictures of
 * the app rather than ways into it, so nothing in them is a link.
 */
export function LandingCards({ className }: { className?: string }) {
  return (
    <section
      aria-label="What it shows you"
      className={cn("grid gap-4 sm:grid-cols-2 lg:grid-cols-3", className)}
    >
      <DebriefCard />
      <ComparisonCard />
      <StrategyCard />
      <LongRunCard />
      <PlanCard />
      <CircuitsCard />
    </section>
  );
}

function Card({
  title,
  text,
  children,
}: {
  title: string;
  text: string;
  children: ReactNode;
}) {
  return (
    <article
      className={cn(
        showcaseCardClass,
        "flex min-w-0 flex-col gap-6 overflow-hidden p-5 sm:p-6",
      )}
    >
      <header>
        <h2 className="font-semibold tracking-tight text-tone-50">{title}</h2>
        <p className="mt-0.5 text-sm text-pretty text-tone-500">{text}</p>
      </header>
      <div className="flex min-h-56 flex-1 flex-col justify-between gap-4">
        {children}
      </div>
    </article>
  );
}

/** One of the app's charts as a picture: no hover, focus or tooltips. The
 *  card's words say what it shows. */
function Picture({ children }: { children: ReactNode }) {
  return <div inert>{children}</div>;
}

/** The one line a card's picture comes down to. */
function Finding({ children }: { children: ReactNode }) {
  return (
    <p className="border-t border-tone-0/[0.07] pt-4 text-sm text-pretty text-tone-400">
      {children}
    </p>
  );
}

function DebriefCard() {
  const { position, headline, trace, insight } = cards.debrief;
  return (
    <Card title="Race debrief" text="What happened, and what it cost you.">
      <div className="flex items-center gap-4">
        <span className="text-5xl leading-none font-bold tracking-tighter text-tone-50">
          P{position}
        </span>
        <span className="text-sm text-pretty text-tone-300">{headline}</span>
      </div>
      <Picture>
        <LapChart
          compact
          laps={trace.length - 1}
          panels={[
            {
              kind: "position",
              height: 92,
              trace,
              maxPosition: Math.max(...trace),
            },
          ]}
        />
      </Picture>
      <Finding>
        <span className="text-tone-100">{insight.claim}</span>{" "}
        {insight.evidence}
      </Finding>
    </Card>
  );
}

function ComparisonCard() {
  const { laps, tip } = cards.comparison;
  const gap = (laps[0].timeMs - laps[1].timeMs) / 1000;
  return (
    <Card
      title="Lap comparison"
      text="Where the other lap gained, corner by corner."
    >
      <div className="grid grid-cols-[auto_1fr_auto_auto] items-baseline gap-x-3 gap-y-1 text-sm text-tone-400">
        {laps.map(({ name, timeMs }, i) => (
          <div key={name} className="contents">
            <span
              className="size-2 rounded-full"
              style={{ background: LAP_SLOT_COLORS[i] }}
            />
            {name}
            <span className="font-mono font-semibold text-tone-100">
              {msToLapTime(timeMs)}
            </span>
            <span className={cn("w-13 text-right font-mono", timeClass(gap))}>
              {i === 0 && signed(gap)}
            </span>
          </div>
        ))}
      </div>
      <div aria-hidden className="space-y-3">
        <MiniTrace
          label="Speed"
          lines={laps.map(({ speed }) => speed)}
          colors={LAP_SLOT_COLORS}
          className="h-18"
        />
        <MiniTrace
          label="Brake"
          lines={laps.map(({ brake }) => brake)}
          colors={LAP_SLOT_COLORS}
          className="h-9"
        />
      </div>
      <Finding>
        <span className="text-tone-100">{tip.title}</span>{" "}
        <span className={cn("font-mono", timeClass(tip.timeS))}>
          {signed(tip.timeS)}
        </span>
        <span className="block">{tip.summary}</span>
      </Finding>
    </Card>
  );
}

function StrategyCard() {
  const { laps, drivers } = cards.strategy;
  return (
    <Card
      title="Everyone's strategy"
      text="Every driver's stints, stops and tyre wear."
    >
      <div className="grid flex-1 grid-cols-[auto_minmax(0,1fr)] content-between items-center gap-x-3 text-xs">
        <span />
        <span className="text-2xs text-tone-500">
          <StrategyAxis laps={laps} />
        </span>
        {drivers.map(({ position, name, isPlayer, race }) => (
          <div key={position} className="contents">
            <span
              className={cn(
                "flex max-w-30 gap-2",
                isPlayer ? "font-semibold text-active" : "text-tone-300",
              )}
            >
              <span className="w-3 text-right font-normal text-tone-500 tabular-nums">
                {position}
              </span>
              <span className="truncate">{isPlayer ? "You" : name}</span>
            </span>
            <div>
              <span className="sr-only">{describeStrategy(race)}</span>
              <Picture>
                <StrategyStrip race={race} laps={laps} />
              </Picture>
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}

function LongRunCard() {
  const { compound, paceMs, versus, lapsMs, uncounted, detail } = cards.longRun;
  const delta = (paceMs[0] - paceMs[1]) / 1000;
  const counted = lapsMs[0].flatMap((ms, i) =>
    ms && !uncounted.includes(i + 1) ? [i + 1] : [],
  );
  return (
    <Card title="Long runs" text="Today's race pace against your last run.">
      <div>
        <div className="flex items-baseline gap-3">
          <span className="font-mono text-2xl font-semibold tracking-tight text-tone-50">
            {msToLapTime(paceMs[0])}
          </span>
          <span className={cn("font-mono", timeClass(delta))}>
            {signed(delta)}
          </span>
        </div>
        <div className="mt-0.5 text-sm text-tone-400">
          a lap on {compound}s, against your {versus}
        </div>
      </div>
      <Picture>
        <LapChart
          compact
          firstLap={counted[0]}
          laps={counted.at(-1)!}
          panels={[
            {
              kind: "time",
              height: 88,
              series: [
                { key: "compare", tone: "compare", lapsMs: lapsMs[1] },
                { key: "you", tone: "you", lapsMs: lapsMs[0] },
              ],
            },
          ]}
        />
      </Picture>
      <Finding>{detail}</Finding>
    </Card>
  );
}

function PlanCard() {
  const { track, laps, stints, pit, fuelDeltaLaps, life, wings } = cards.plan;
  return (
    <Card
      title="Race plan"
      text="Stops, start fuel and setup for your next one."
    >
      <div className="flex items-center justify-between gap-4">
        <div>
          <div className="text-2xl font-semibold tracking-tight text-tone-50">
            {getTrackDisplayName(track)}
          </div>
          <div className="mt-0.5 text-sm text-tone-400">{laps} laps</div>
        </div>
        <TrackOutline track={track} glow className="h-18 w-28 shrink-0" />
      </div>
      <div>
        <div className="flex gap-1">
          {stints.map((stint) => (
            <div
              key={stint.compound}
              className="rounded-md py-1.5 text-center text-xs font-semibold"
              style={{
                ...stintChipStyle(stint.compound),
                flexGrow: stint.laps,
                flexBasis: 0,
              }}
            >
              {stint.compound} · {stint.laps}
            </div>
          ))}
        </div>
        <div className="mt-2 text-sm text-tone-400">
          {pit.map(({ lap, from, to }) => (
            <span key={lap}>
              Pit on lap <span className="text-tone-100">{lap}</span> ({from}–
              {to})
            </span>
          ))}
        </div>
      </div>
      <dl className="grid grid-cols-[1fr_auto_auto] gap-x-5 border-t border-tone-0/[0.07] pt-4 text-sm">
        {[
          [
            `Laps to ${PUNCTURE_THRESHOLD}% wear`,
            life.map((c) => `${c.compound[0]} ${c.laps}`).join("  "),
          ],
          ["Start fuel", `${formatLapDelta(fuelDeltaLaps)} laps`],
          ["Wings", wings],
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-tone-500">{label}</dt>
            <dd className="mt-0.5 font-semibold whitespace-pre text-tone-100 tabular-nums">
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

function CircuitsCard() {
  return (
    <Card
      title={`${COCKPIT_CIRCUITS.length} circuits in 3D`}
      text="Your own line, lit for the hour you raced."
    >
      <div
        aria-hidden
        className="grid flex-1 grid-cols-7 content-between gap-x-2 gap-y-3"
      >
        {COCKPIT_CIRCUITS.map((id) => (
          <TrackOutline
            key={id}
            track={id}
            glow={id === LANDING_TRACK}
            className="aspect-square w-full"
          />
        ))}
      </div>
    </Card>
  );
}
