/**
 * Works out the landing page's cards from the bundled demo and writes
 * `src/assets/landing/cards.json`, so the page draws real results without
 * downloading the sessions behind them. Run it after `pnpm generate-demo`, or
 * when an analysis the cards show changes:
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
} from "../src/analysis/lapTelemetryAnalysis";
import { buildRaceHeadline, buildRaceStory } from "../src/analysis/raceStory";
import { sessionKind } from "../src/analysis/sessionKind";
import { formatSetupText } from "../src/analysis/shareText";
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
import { buildTrackSetups } from "../src/analysis/trackSetups";
import {
  buildRacePaceRank,
  buildRaceWorthALook,
} from "../src/analysis/worthALook";
import type { LandingCards } from "../src/components/landing/types";
import type { SessionSummary, TelemetrySession } from "../src/types/telemetry";
import {
  buildRecordingPairing,
  openLapRecording,
} from "../src/utils/lapRecording/reader";
import { normalizeSession } from "../src/utils/normalizeSession";
import { findPlayer } from "../src/utils/stats/drivers";
import { getTrackCorners, getTrackId } from "../src/utils/tracks";

const ROOT = path.resolve(import.meta.dirname, "..");
const DEMO = path.join(ROOT, "public/demo");
const OUT = path.join(ROOT, "src/assets/landing/cards.json");

const RACE = "race-sakhir-2026-10-26-22-36-52";
const QUALI = "short-qualifying-sakhir-2026-10-26-21-29-32";
const RUN = "race-miami-manual-2026-10-30-18-38-16";
const EARLIER_RUN = "race-miami-manual-2026-10-30-18-24-39";

/** Drivers on the strategy card, from the winner down. */
const STRATEGY_ROWS = 8;
/** The run into Turn 1 and out of it, metres. */
const COMPARED: [number, number] = [480, 1050];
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
  const { tone, claim, evidence } = found(worth);
  return {
    position: found(player["final-classification"]).position,
    headline: headline.text,
    trace: story.trace,
    insight: { tone, claim, evidence },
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

async function comparison(): Promise<LandingCards["comparison"]> {
  const [{ file, session }] =
    readJson<{ file: string; session: string }[]>("recordings.json");
  const recording = await openLapRecording(
    fs.readFileSync(path.join(DEMO, "recordings", file)),
    { fileName: file, pairing: buildRecordingPairing(session, load(QUALI)) },
  );
  const { manifest } = recording;
  const trackLengthM = found(manifest.trackLengthM);
  const best = manifest.drivers.flatMap((driver) => {
    const [lap] = driver.laps
      .filter((l) => l.complete && l.lapTime)
      .sort((a, b) => a.lapTime! - b.lapTime!);
    return lap ? [{ driver, lap }] : [];
  });
  const you = found(best.find((b) => b.driver.index === manifest.playerIndex));
  const [rival] = best
    .filter((b) => b !== you)
    .sort((a, b) => a.lap.lapTime! - b.lap.lapTime!);
  const pair = [you, found(rival)];
  const laps = await Promise.all(
    pair.map(async ({ driver, lap }, i) =>
      prepareLap(
        found(await recording.readLap(driver.index, lap.lapNumber)),
        {
          key: String(i),
          driverName: driver.name,
          isPlayer: i === 0,
          sessionType: manifest.type,
          trackName: manifest.trackName,
          formula: manifest.formula,
          lapNumber: lap.lapNumber,
          lapTimeMs: lap.lapTime!,
          compound: lap.tyreCompound,
        },
        trackLengthM,
      ),
    ),
  );
  const { tips } = compareLaps(laps[0], laps[1], {
    loadedLaps: laps,
    corners: getTrackCorners(manifest.trackName, trackLengthM),
  });
  const { title, timeS, summary } = found(
    tips.find((tip) => tip.timeS > 0 && tip.from < COMPARED[1]),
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
      name: i === 0 ? "You" : pair[i].driver.name,
      timeMs: pair[i].lap.lapTime!,
      speed: sample(channels.speed),
      brake: sample(channels.brake),
    })),
    tip: { title, timeS: Number(timeS.toFixed(3)), summary },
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
  const fuel = found(fuelTarget);
  const { setup } = found(buildTrackSetups(data).dry?.race);
  return {
    track: String(track),
    laps: totalLaps,
    stints: compounds.map((compound, i) => ({ compound, laps: stintLaps[i] })),
    pit: pitWindows.map(({ target, earliest, latest }) => ({
      lap: target,
      from: earliest,
      to: latest,
    })),
    fuel: {
      deltaLaps: fuel.recommendedDeltaLaps,
      kg: Number(fuel.recommendedFuelKg.toFixed(1)),
    },
    life: bucket.compoundLifeStats.map(({ compound, estMaxLife }) => ({
      compound,
      laps: estMaxLife,
    })),
    wings: formatSetupText(setup).split("\n")[0].replace("Aerodynamics: ", ""),
  };
}

const cards: LandingCards = {
  debrief: debrief(),
  comparison: await comparison(),
  strategy: strategy(),
  longRun: longRun(),
  plan: plan(),
};
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, `${JSON.stringify(cards)}\n`);
console.log(`Wrote ${path.relative(ROOT, OUT)}`);
