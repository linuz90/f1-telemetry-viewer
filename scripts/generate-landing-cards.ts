/**
 * Works out the landing page's cards from the bundled demo and writes
 * `src/assets/landing/cards.json`, with the two laps its hero replays in
 * `laps.json`, so the page draws real results without downloading the sessions
 * behind them. Run it after `pnpm generate-demo`, or when an analysis the
 * cards show changes:
 *
 *   pnpm generate-landing
 */

import fs from "fs";
import path from "path";
import { buildDriverRace } from "../src/analysis/fieldStrategy";
import {
  buildLapSeries,
  compareLaps,
  prepareLap,
  type LapContext,
} from "../src/analysis/lapTelemetryAnalysis";
import { buildRaceHeadline, buildRaceStory } from "../src/analysis/raceStory";
import { sessionKind } from "../src/analysis/sessionKind";
import {
  buildPlayerStintLaps,
  comparableStints,
  compareStints,
  stintCompareDetail,
} from "../src/analysis/stintCompare";
import {
  buildRaceAnalysisBuckets,
  buildTrackAnalysisData,
  buildTrackSessionData,
  getDefaultRaceAnalysisBucket,
} from "../src/analysis/trackAnalysis";
import { buildTrackRaceRecommendation } from "../src/analysis/trackRaceRecommendation";
import {
  buildRacePaceRank,
  buildRaceWorthALook,
} from "../src/analysis/worthALook";
import {
  packTrace,
  type LandingLaps,
} from "../src/components/landing/landingLaps";
import type { LandingCards } from "../src/components/landing/types";
import type { SessionSummary, TelemetrySession } from "../src/types/telemetry";
import {
  buildRecordingPairing,
  openLapRecording,
  summarizeLapRecording,
} from "../src/utils/lapRecording/reader";
import { normalizeSession } from "../src/utils/normalizeSession";
import { findPlayer } from "../src/utils/stats/drivers";
import { getTrackCorners, getTrackId } from "../src/utils/tracks";

const ROOT = path.resolve(import.meta.dirname, "..");
const DEMO = path.join(ROOT, "public/demo");
const OUT = path.join(ROOT, "src/assets/landing");

const RACE = "race-austria-2026-12-21-22-19-29";
const QUALI = "short-qualifying-austria-2026-12-21-21-29-49";
const RUN = "race-miami-manual-2026-10-30-18-38-16";
const EARLIER_RUN = "race-miami-manual-2026-10-30-18-24-39";

/** Drivers on the strategy card, from the winner down. */
const STRATEGY_ROWS = 8;
/** Turn 3 (Remus), from before the brakes to back on the throttle, metres. */
const COMPARED: [number, number] = [1230, 1640];
/** One trace sample in this many metres is plenty for a card. */
const TRACE_STEP_M = 6;

const readJson = <T>(file: string) =>
  JSON.parse(fs.readFileSync(path.join(DEMO, file), "utf-8")) as T;
const summaries = readJson<SessionSummary[]>("sessions.json");
const load = (slug: string) =>
  normalizeSession(readJson<TelemetrySession>(`${slug}.json`));
const summaryOf = (slug: string) =>
  found(summaries.find((s) => s.slug === slug));

/** The cards are fixed, so a demo that no longer has one should fail here. */
function found<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("The demo no longer has a card's data");
  return value;
}

const race = load(RACE);
const player = found(findPlayer(race));
const story = found(buildRaceStory(race, player));

function debrief(): LandingCards["debrief"] {
  const pace = buildRacePaceRank(race, player);
  const headline = buildRaceHeadline(race, player, story, pace);
  const [worth] = buildRaceWorthALook({
    session: race,
    driver: player,
    story,
    headline,
    pace,
    pbs: null,
  });
  const { claim, evidence } = found(worth);
  return {
    position: found(player["final-classification"]).position,
    headline: headline.text,
    trace: story.trace,
    insight: { claim, evidence },
  };
}

function strategy(): LandingCards["strategy"] {
  const place = (d: typeof player) => d["final-classification"]?.position ?? 0;
  return {
    laps: story.lastLap,
    drivers: (race["classification-data"] ?? [])
      .filter((driver) => place(driver) > 0)
      .sort((a, b) => place(a) - place(b))
      .slice(0, STRATEGY_ROWS)
      .map((driver) => ({
        position: place(driver),
        name: driver["driver-name"],
        isPlayer: !!driver["is-player"],
        // Damage marks need the page's own explanations beside them.
        race: { ...buildDriverRace(race, driver), hits: [], repairs: [] },
      })),
  };
}

/** Your best qualifying lap and the quickest rival's, as they were recorded. */
async function bestLaps() {
  const [{ file, session }] =
    readJson<{ file: string; session: string }[]>("recordings.json");
  const recording = await openLapRecording(
    fs.readFileSync(path.join(DEMO, "recordings", file)),
    { fileName: file, pairing: buildRecordingPairing(session, load(QUALI)) },
  );
  const { manifest } = recording;
  // The app's own bests, which leave invalid laps out.
  const best = summarizeLapRecording(manifest).drivers.flatMap((driver) =>
    driver.best ? [{ driver, lap: driver.best }] : [],
  );
  const you = found(best.find((b) => b.driver.index === manifest.playerIndex));
  const [rival] = best
    .filter((b) => b !== you)
    .sort((a, b) => a.lap.lapTime! - b.lap.lapTime!);
  return {
    trackName: manifest.trackName,
    trackLengthM: found(manifest.trackLengthM),
    sectorStartsM: manifest.sectorStartsM,
    laps: await Promise.all(
      [you, found(rival)].map(async ({ driver, lap }, i) => ({
        context: {
          key: String(i),
          driverName: driver.name,
          isPlayer: i === 0,
          sessionType: manifest.type,
          trackName: manifest.trackName,
          formula: manifest.formula,
          lapNumber: lap.lapNumber,
          lapTimeMs: lap.lapTime!,
          compound: lap.tyreCompound,
          sectorEndsMs: manifest.drivers
            .find(({ index }) => index === driver.index)
            ?.laps.find(({ lapNumber }) => lapNumber === lap.lapNumber)
            ?.sectorEndsMs,
          ersMaxCapacityJ: manifest.ersMaxCapacityJ,
        } satisfies LapContext,
        trace: found(await recording.readLap(driver.index, lap.lapNumber)),
      })),
    ),
  };
}

const best = await bestLaps();

function comparison(): LandingCards["comparison"] {
  const { trackName, trackLengthM, sectorStartsM } = best;
  const laps = best.laps.map(({ trace, context }) =>
    prepareLap(trace, context, trackLengthM, sectorStartsM),
  );
  const { tips } = compareLaps(laps[0], laps[1], {
    loadedLaps: laps,
    sectorStarts: sectorStartsM,
    corners: getTrackCorners(trackName, trackLengthM),
  });
  const { title, timeS, summary } = found(
    tips.find(
      (tip) =>
        tip.timeS > 0 && tip.from >= COMPARED[0] && tip.from < COMPARED[1],
    ),
  );
  const series = buildLapSeries(laps);
  const samples: number[] = [];
  let next = COMPARED[0];
  series.grid.forEach((d, i) => {
    if (d < next || d > COMPARED[1]) return;
    samples.push(i);
    next = d + TRACE_STEP_M;
  });
  const sample = (values: ArrayLike<number>) =>
    samples.map((i) => Math.round(values[i]));
  return {
    laps: series.laps.map(({ channels }, i) => ({
      name: i === 0 ? "You" : laps[i].context.driverName,
      timeMs: laps[i].context.lapTimeMs,
      speed: sample(channels.speed),
      brake: sample(channels.brake),
    })),
    tip: {
      title,
      timeS: Number(timeS.toFixed(3)),
      // A card has room for the first two facts.
      summary: summary.split(" · ").slice(0, 2).join(" · "),
    },
  };
}

function longRun(): LandingCards["longRun"] {
  const stintOf = (slug: string) => {
    const session = load(slug);
    const driver = found(findPlayer(session));
    const { date } = summaryOf(slug);
    const [stint] = comparableStints({
      slug,
      date,
      kind: sessionKind(session),
      stintLaps: found(buildPlayerStintLaps(session, driver)),
    });
    return found(stint);
  };
  const [a, b] = [stintOf(RUN), stintOf(EARLIER_RUN)];
  const compared = compareStints(a, b);
  const pace = found(compared.pairedAverageMs);
  return {
    compound: a.compound,
    paceMs: [Math.round(pace.a), Math.round(pace.b)],
    versus: `${b.date.split("T")[1].slice(0, 5)} run`,
    lapsMs: [a.trace.lapMs, b.trace.lapMs.slice(0, a.trace.lapMs.length)],
    uncounted: a.trace.counted.flatMap((counted, i) => (counted ? [] : i + 1)),
    detail: stintCompareDetail(compared),
  };
}

function plan(): LandingCards["plan"] {
  const track = race["session-info"]["track-id"];
  const data = summaries
    .filter(
      (s) =>
        !s.isSynthetic && getTrackId(s.track) === getTrackId(String(track)),
    )
    .sort((a, b) => a.date.localeCompare(b.date))
    .flatMap((s) => buildTrackSessionData(s, load(s.slug)) ?? []);
  const { raceData, raceSessions, qualifying } = buildTrackAnalysisData(data);
  const bucket = found(
    getDefaultRaceAnalysisBucket(buildRaceAnalysisBuckets(raceData)),
  );
  const { recommended, fuelTarget, totalLaps } = found(
    buildTrackRaceRecommendation(
      bucket.sessions,
      bucket.compoundLifeStats,
      bucket.fuelStats,
      {
        bestQualiLapMs: qualifying.bestLapMs,
        pitLossRaceSessions: raceSessions,
      },
    ),
  );
  const { compounds, stintLaps, pitWindows } = found(recommended);
  return {
    track: String(track),
    laps: totalLaps,
    stints: compounds.map((compound, i) => ({ compound, laps: stintLaps[i] })),
    pit: pitWindows.map(({ target, earliest, latest }) => ({
      lap: target,
      from: earliest,
      to: latest,
    })),
    fuelDeltaLaps: found(fuelTarget).recommendedDeltaLaps,
    life: bucket.compoundLifeStats.map(({ compound, estMaxLife }) => ({
      compound,
      laps: estMaxLife,
    })),
  };
}

const cards: LandingCards = {
  debrief: debrief(),
  comparison: comparison(),
  strategy: strategy(),
  longRun: longRun(),
  plan: plan(),
};
const heroLaps: LandingLaps = {
  trackLengthM: best.trackLengthM,
  sectorStartsM: best.sectorStartsM,
  laps: best.laps.map(({ context, trace }) => ({
    context,
    trace: packTrace(trace),
  })),
};
fs.mkdirSync(OUT, { recursive: true });
for (const [name, data] of [
  ["cards.json", cards],
  ["laps.json", heroLaps],
] as const) {
  fs.writeFileSync(path.join(OUT, name), `${JSON.stringify(data)}\n`);
  console.log(`Wrote ${path.relative(ROOT, path.join(OUT, name))}`);
}
