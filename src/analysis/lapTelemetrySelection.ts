import type { TrackSessionKind } from "./trackAnalysis";
import {
  isEligibleBestLap,
  isStandingStart,
} from "../utils/lapRecording/reader";
import { REFERENCE_LAPS } from "../utils/lapRecording/referenceLap";
import type {
  LapRecordingManifest,
  LapRecordingSummary,
} from "../utils/lapRecording/types";
import { trackTabForSessionType } from "../utils/routes";
import { getFormulaComparisonKey } from "../utils/sessionTypes";
import { getTrackId, isSameTrack, sortTracksByCalendar } from "../utils/tracks";
import { TRACK_SESSION_TABS } from "../constants/routes";

/**
 * Which laps the Lap Telemetry section shows, and the candidates it offers.
 *
 * Selection lives in `?laps=` as comma-separated `recordingSlug~driver~lap`
 * refs, A first, so entry points are plain links and a comparison survives a
 * reload. Without the param (or with only A) the comparison is filled in by
 * `defaultComparison`; `ref,solo` keeps A alone.
 */

/** A and B: tips, the map and the gap trace are all pairwise. */
export const MAX_SELECTED_LAPS = 2;
export const LAPS_QUERY_PARAM = "laps";
/**
 * Trails a lone lap the user left on its own. Entry-point links also carry
 * just A but want a default B, so a bare single ref cannot mean "no B".
 */
const SOLO_MARKER = "solo";
/**
 * Lap distance in metres the linked laps open on, such as where a
 * race-control incident happened. It belongs to the laps `?laps=` names, so
 * picking other laps drops it.
 */
export const LAP_FOCUS_QUERY_PARAM = "at";

export function parseLapFocus(param: string | null): number | undefined {
  if (!param || !/^-?\d+(\.\d+)?$/.test(param)) return undefined;
  return Number(param);
}

export interface LapRef {
  recordingSlug: string;
  driverIndex: number;
  lapNumber: number;
}

export function lapRefKey(ref: LapRef): string {
  return `${ref.recordingSlug}~${ref.driverIndex}~${ref.lapNumber}`;
}

export function sameLapRef(
  a: LapRef | undefined,
  b: LapRef | undefined,
): boolean {
  return !!a && !!b && lapRefKey(a) === lapRefKey(b);
}

export function parseLapRefs(param: string | null): LapRef[] {
  if (!param) return [];
  const refs: LapRef[] = [];
  for (const part of param.split(",")) {
    const fields = part.split("~");
    const [recordingSlug, driver, lap] = fields;
    if (
      fields.length !== 3 ||
      !/^(reference:)?[a-z0-9-]+$/.test(recordingSlug) ||
      !/^\d+$/.test(driver) ||
      !/^\d+$/.test(lap)
    ) {
      continue;
    }
    const driverIndex = Number(driver);
    const lapNumber = Number(lap);
    const ref = { recordingSlug, driverIndex, lapNumber };
    if (!refs.some((existing) => sameLapRef(existing, ref))) refs.push(ref);
  }
  return refs.slice(0, MAX_SELECTED_LAPS);
}

/** Whether the URL keeps lap A alone rather than asking for a default B. */
export function isSoloSelection(param: string | null): boolean {
  return !!param && param.split(",").includes(SOLO_MARKER);
}

/** A single ref is written as solo: the user removed B on purpose. */
export function serializeLapRefs(refs: readonly LapRef[]): string {
  const keys = refs.map(lapRefKey);
  return (keys.length === 1 ? [...keys, SOLO_MARKER] : keys).join(",");
}

/**
 * Opens these laps in the Pits n' Giggles lap analyzer (same `?laps=` refs, A
 * first). Null outside a Pits n' Giggles build (`analyzerBase` unset), or when
 * no lap can be shown there: imported recordings live only in this browser,
 * and reference laps only in this app.
 */
export function lapAnalyzerUrl(
  candidates: readonly LapCandidate[],
  analyzerBase: string | undefined,
): string | null {
  if (!analyzerBase) return null;
  const refs = candidates
    .filter(({ recording }) => !recording.imported && !recording.reference)
    .map((candidate) => lapRefKey(candidate.ref));
  return refs.length === 0
    ? null
    : `${analyzerBase}?${LAPS_QUERY_PARAM}=${refs.join(",")}`;
}

/** A selectable lap: a driver's best per recording, or any lap of a loaded manifest. */
export interface LapCandidate {
  ref: LapRef;
  lapTimeMs: number;
  driverName: string;
  team?: string;
  isPlayer: boolean;
  /** Driven by the friend whose file was imported. */
  isFriend: boolean;
  compound?: string;
  recording: LapRecordingSummary;
  /** Fit to stand as a "best": valid, no pit, not a race's standing start. */
  eligible: boolean;
  valid: boolean;
  pitLap: boolean;
  standingStart: boolean;
}

/**
 * Identifies a lap across recordings. A session saved twice (a Manual save,
 * then Just_in_case) writes a second recording with the same laps, and
 * comparing a lap with its own copy says nothing.
 */
export function lapIdentity(candidate: LapCandidate): string {
  return `${candidate.recording.trackName}|${candidate.recording.type}|${candidate.driverName}|${candidate.ref.lapNumber}|${candidate.lapTimeMs}`;
}

function isSameLap(a: LapCandidate, b: LapCandidate): boolean {
  return sameLapRef(a.ref, b.ref) || lapIdentity(a) === lapIdentity(b);
}

/** Recordings in one comparison family: same circuit, formula scope and session kind. */
export interface LapFamily {
  track: string;
  formulaKey: string;
  kind: TrackSessionKind;
}

export function recordingFormulaKey(
  recording: Pick<LapRecordingSummary, "formula" | "gameYear">,
): string {
  return getFormulaComparisonKey(recording.formula, recording.gameYear);
}

export function familyOf(recording: LapRecordingSummary): LapFamily {
  return {
    track: recording.trackName,
    formulaKey: recordingFormulaKey(recording),
    kind: trackTabForSessionType(recording.type),
  };
}

/**
 * The tracks Lap telemetry has something to show at. One can have imported
 * laps without any sessions in the calendar, and one with no laps at all still
 * has its reference lap, listed under qualifying.
 */
export function recordedLapTracks(
  recordings: readonly LapRecordingSummary[],
  formulaKey: string | undefined,
  references: readonly LapRecordingSummary[] = REFERENCE_LAPS,
) {
  const byTrack = new Map<string, Set<TrackSessionKind>>();
  for (const recording of recordings) {
    if (
      recordingFormulaKey(recording) !== formulaKey ||
      !recording.drivers.some((driver) => driver.best)
    )
      continue;
    const id = getTrackId(recording.trackName);
    if (!id) continue;
    const kinds = byTrack.get(id) ?? new Set<TrackSessionKind>();
    kinds.add(trackTabForSessionType(recording.type));
    byTrack.set(id, kinds);
  }
  const referenceOnly = new Set<string>();
  for (const reference of references) {
    const id = getTrackId(reference.trackName);
    if (recordingFormulaKey(reference) !== formulaKey || byTrack.has(id))
      continue;
    referenceOnly.add(id);
    byTrack.set(id, new Set([trackTabForSessionType(reference.type)]));
  }
  return sortTracksByCalendar([...byTrack.keys()], formulaKey).map((id) => ({
    id,
    kinds: TRACK_SESSION_TABS.filter((kind) => byTrack.get(id)!.has(kind)),
    /** Nobody has driven a recorded lap here; there is only the reference. */
    referenceOnly: referenceOnly.has(id),
  }));
}

export function isInFamily(
  recording: LapRecordingSummary,
  family: Omit<LapFamily, "kind"> & { kind?: TrackSessionKind },
): boolean {
  return (
    isSameTrack(recording.trackName, family.track) &&
    recordingFormulaKey(recording) === family.formulaKey &&
    (family.kind === undefined ||
      trackTabForSessionType(recording.type) === family.kind)
  );
}

/** Each driver's best eligible lap in every recording given. */
export function bestLapCandidates(
  recordings: readonly LapRecordingSummary[],
): LapCandidate[] {
  return recordings.flatMap((recording) =>
    recording.drivers.flatMap((driver) =>
      driver.best
        ? [
            {
              ref: {
                recordingSlug: recording.id,
                driverIndex: driver.index,
                lapNumber: driver.best.lapNumber,
              },
              lapTimeMs: driver.best.lapTime,
              driverName: driver.name,
              team: driver.team,
              isPlayer: driver.index === recording.playerIndex,
              isFriend: driver.index === recording.friendIndex,
              compound: driver.best.tyreCompound,
              recording,
              eligible: true,
              valid: true,
              pitLap: false,
              standingStart: false,
            },
          ]
        : [],
    ),
  );
}

/** The built-in reference lap for a circuit and formula, where there is one. */
export function referenceCandidate(
  track: string,
  formulaKey: string,
  references: readonly LapRecordingSummary[] = REFERENCE_LAPS,
): LapCandidate | undefined {
  return bestLapCandidates(
    references.filter((recording) =>
      isInFamily(recording, { track, formulaKey }),
    ),
  )[0];
}

/** Every complete lap of one recording, from its full manifest. */
export function manifestCandidates(
  manifest: LapRecordingManifest,
  recording: LapRecordingSummary,
): LapCandidate[] {
  return manifest.drivers.flatMap((driver) =>
    driver.laps
      .filter((lap) => lap.complete && lap.lapTime)
      .map((lap) => ({
        ref: {
          recordingSlug: manifest.id,
          driverIndex: driver.index,
          lapNumber: lap.lapNumber,
        },
        lapTimeMs: lap.lapTime!,
        driverName: driver.name,
        team: driver.team,
        isPlayer: driver.index === manifest.playerIndex,
        isFriend: driver.index === manifest.friendIndex,
        compound: lap.tyreCompound,
        recording,
        eligible: isEligibleBestLap(lap, manifest.type),
        valid: lap.valid,
        pitLap: lap.pitInLap || lap.pitOutLap,
        standingStart: isStandingStart(lap, manifest.type),
      })),
  );
}

/** Merge candidate lists, later entries winning (manifests carry more detail). */
export function mergeCandidates(
  ...lists: readonly (readonly LapCandidate[])[]
): LapCandidate[] {
  const byKey = new Map<string, LapCandidate>();
  for (const list of lists) {
    for (const candidate of list)
      byKey.set(lapRefKey(candidate.ref), candidate);
  }
  return [...byKey.values()];
}

function fastest(
  candidates: readonly LapCandidate[],
): LapCandidate | undefined {
  return candidates.reduce<LapCandidate | undefined>(
    (best, candidate) =>
      !best || candidate.lapTimeMs < best.lapTimeMs ? candidate : best,
    undefined,
  );
}

export type LapPresetId =
  | "session-best"
  | "my-best"
  | "my-other-run"
  | "fastest-here"
  | "reference";

export interface LapPreset {
  id: LapPresetId;
  label: string;
  candidate?: LapCandidate;
  /** Why the preset is disabled, short enough to sit beside its label. */
  reason?: string;
}

/**
 * One-click picks, resolved against the lap on the other side of the
 * comparison (`anchor`, named `anchorSlot`): picking B anchors on A, picking A
 * anchors on B. A preset that resolves to the anchor itself is disabled with
 * the reason rather than quietly picking the next-best lap, and
 * one that lands on a lap an earlier preset already offers is dropped: the
 * session best is often the fastest lap anywhere, and two buttons for one lap
 * read as two choices. The reference lap comes last, after every driven one.
 */
export function resolvePresets(
  a: LapCandidate,
  pool: readonly LapCandidate[],
  anchorSlot = "A",
  reference?: LapCandidate,
): LapPreset[] {
  const taken = `already lap ${anchorSlot}`;
  const eligible = pool.filter((candidate) => candidate.eligible);
  const resolve = (
    id: LapPresetId,
    label: string,
    candidates: readonly LapCandidate[],
    none: string,
  ): LapPreset => {
    const best = fastest(candidates);
    if (!best) return { id, label, reason: none };
    return isSameLap(best, a)
      ? { id, label, reason: taken }
      : { id, label, candidate: best };
  };
  const presets = [
    resolve(
      "session-best",
      "Session best",
      eligible.filter((c) => c.ref.recordingSlug === a.ref.recordingSlug),
      `none in lap ${anchorSlot}'s session`,
    ),
    resolve(
      "my-best",
      "My best here",
      eligible.filter((c) => c.isPlayer),
      "none of yours yet",
    ),
    // When lap A is already your best, your next-best run is the one left.
    resolve(
      "my-other-run",
      "My best in another run",
      eligible.filter(
        (c) =>
          c.isPlayer &&
          c.ref.recordingSlug !== a.ref.recordingSlug &&
          // A re-saved session repeats lap A; that copy is not another run.
          !isSameLap(c, a),
      ),
      "no other run of yours",
    ),
    resolve("fastest-here", "Fastest by anyone here", eligible, "none yet"),
  ];
  const lapOf = (preset: LapPreset) =>
    preset.candidate ?? (preset.reason === taken ? a : undefined);
  const driven = presets.filter((preset, index) => {
    // Most players have one run here: say nothing rather than "none".
    if (preset.id === "my-other-run" && !preset.candidate) return false;
    const lap = lapOf(preset);
    return (
      !lap ||
      !presets.slice(0, index).some((earlier) => {
        const earlierLap = lapOf(earlier);
        return !!earlierLap && isSameLap(earlierLap, lap);
      })
    );
  });
  return reference && !isSameLap(reference, a)
    ? [
        ...driven,
        { id: "reference", label: "Reference lap", candidate: reference },
      ]
    : driven;
}

/**
 * Laps to open after importing a file: the user's best at the circuit (same
 * session kind first) as A against the owner's best in the file. The user's
 * own file opens alone, for the default comparison or the suggestions to fill B.
 */
export function importedLapRefs(
  imported: LapRecordingSummary,
  ownerIndex: number,
  recordings: readonly LapRecordingSummary[],
): LapRef[] {
  const best = imported.drivers.find((d) => d.index === ownerIndex)?.best;
  const theirs = best && {
    recordingSlug: imported.id,
    driverIndex: ownerIndex,
    lapNumber: best.lapNumber,
  };
  if (imported.playerIndex === ownerIndex) return theirs ? [theirs] : [];
  const family = familyOf(imported);
  const mine = bestLapCandidates(
    recordings.filter(
      (recording) =>
        recording.id !== imported.id &&
        isInFamily(recording, {
          track: family.track,
          formulaKey: family.formulaKey,
        }),
    ),
  ).filter((candidate) => candidate.isPlayer);
  const a =
    fastest(
      mine.filter(
        (candidate) =>
          trackTabForSessionType(candidate.recording.type) === family.kind,
      ),
    ) ?? fastest(mine);
  return [a?.ref, theirs].filter((ref): ref is LapRef => !!ref);
}

/**
 * Lap A with zero clicks. The reference lap stands in only where the player
 * has no lap of their own.
 */
export function defaultLapA(
  pool: readonly LapCandidate[],
  options: {
    recordingSlug?: string;
    driverIndex?: number;
    reference?: LapCandidate;
  },
): LapCandidate | undefined {
  const inRecording = options.recordingSlug
    ? pool.filter((c) => c.ref.recordingSlug === options.recordingSlug)
    : pool;
  // An invalidated or pit lap beats an empty section when it is all there is.
  const eligible = inRecording.filter((c) => c.eligible);
  const choices = eligible.length > 0 ? eligible : inRecording;
  if (options.driverIndex !== undefined) {
    const focused = fastest(
      choices.filter((c) => c.ref.driverIndex === options.driverIndex),
    );
    if (focused) return focused;
  }
  return (
    fastest(choices.filter((c) => c.isPlayer)) ??
    options.reference ??
    fastest(choices)
  );
}

/**
 * The comparison for A when the URL names none, only where one reference is
 * obviously fair; otherwise none, and the section offers suggestions to pick
 * from instead. In a session: a standing start against another standing
 * start, else the selected rival's best, else the fastest lap by someone else
 * in the session. On a track page: your best from another run, for
 * qualifying and time trial only; race laps from different races differ in
 * fuel, tyres and traffic far more than in driving, and recordings carry no
 * race length to match them on.
 */
export function defaultComparison(
  a: LapCandidate,
  pool: readonly LapCandidate[],
  options: {
    scope: "session" | "track";
    kind?: TrackSessionKind;
    rivalDriverIndex?: number | null;
  },
): LapCandidate | undefined {
  if (a.standingStart) {
    const starts = pool.filter(
      (c) =>
        c.standingStart &&
        c.ref.recordingSlug === a.ref.recordingSlug &&
        !isSameLap(c, a),
    );
    return (
      fastest(
        starts.filter((c) => c.ref.driverIndex === options.rivalDriverIndex),
      ) ?? fastest(starts)
    );
  }
  const others = pool.filter((c) => c.eligible && !isSameLap(c, a));
  if (options.scope === "track") {
    // A friend's or rival's lap compares with your best just the same.
    if (options.kind === "race") return undefined;
    return fastest(
      others.filter(
        (c) => c.isPlayer && c.ref.recordingSlug !== a.ref.recordingSlug,
      ),
    );
  }
  if (options.rivalDriverIndex != null) {
    const rival = fastest(
      others.filter(
        (c) =>
          c.ref.recordingSlug === a.ref.recordingSlug &&
          c.ref.driverIndex === options.rivalDriverIndex,
      ),
    );
    if (rival) return rival;
  }
  // Someone else: the player keeps one identity across restarted runs,
  // whose recordings can number them differently.
  return fastest(
    others.filter((c) =>
      a.isPlayer
        ? !c.isPlayer
        : c.ref.recordingSlug !== a.ref.recordingSlug ||
          c.ref.driverIndex !== a.ref.driverIndex,
    ),
  );
}
