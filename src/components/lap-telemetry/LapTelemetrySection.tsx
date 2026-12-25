import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, CircleOff, ExternalLink } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import {
  Link,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import {
  prepareLap,
  type PreparedLap,
} from "../../analysis/lapTelemetryAnalysis";
import {
  bestLapCandidates,
  defaultComparison,
  defaultLapA,
  familyOf,
  isInFamily,
  isSoloSelection,
  LAP_FOCUS_QUERY_PARAM,
  lapAnalyzerUrl,
  lapIdentity,
  lapRefKey,
  LAPS_QUERY_PARAM,
  manifestCandidates,
  MAX_SELECTED_LAPS,
  mergeCandidates,
  parseLapFocus,
  parseLapRefs,
  recordedLapTracks,
  referenceCandidate,
  resolvePresets,
  sameLapRef,
  serializeLapRefs,
  type LapCandidate,
  type LapRef,
  type LapFamily,
} from "../../analysis/lapTelemetrySelection";
import { lapConditions } from "../../analysis/lapConditions";
import { sessionRowLabel } from "../../analysis/sessionKind";
import {
  getPreferredTrackTab,
  type TrackSessionKind,
} from "../../analysis/trackAnalysis";
import { LAP_KIND_QUERY_PARAM } from "../../constants/routes";
import { LAP_SLOT_COLORS } from "../../constants/colors";
import {
  useLapRecordingList,
  useLapRecordingManifests,
  useLapTraces,
} from "../../hooks/useLapRecordings";
import { useSessionList } from "../../hooks/useSessionList";
import { useTrackMap } from "../../hooks/useTrackMap";
import { useTelemetry } from "../../context/TelemetryContext";
import { lapRecordingKeys } from "../../queries/lapRecordings";
import type {
  LapRecordingManifest,
  LapTrace,
} from "../../utils/lapRecording/types";
import { referenceTrackId } from "../../utils/lapRecording/referenceLap";
import { sessionSaveSlugs } from "../../utils/deduplicateSessions";
import { msToLapTime } from "../../utils/format";
import { trackPath, trackTabForSessionType } from "../../utils/routes";
import { getTrackDisplayName, getTrackId } from "../../utils/tracks";
import { buttonVariants } from "../ui/Button";
import { Skeleton } from "../ui/Skeleton";
import { driverLabel, recordingLabel } from "./labels";
import { CompareSuggestions } from "./CompareSuggestions";
import { LapChips } from "./LapChips";
import { LapComparisonView, type OnboardOffer } from "./LapComparisonView";
import { LapImportsRow } from "./LapImportsRow";
import { LapPicker } from "./LapPicker";
import { hasCockpit } from "./LapStage";
import { LapTelemetryFrame } from "./LapTelemetryFrame";
import { LapChipsSkeleton, LapWorkspaceSkeleton } from "./LapWorkspaceSkeleton";
import { useLapPanels } from "./lapView";
import { SLOT_NAMES, type SlotLap } from "./types";

export type LapTelemetryScope =
  | {
      kind: "session";
      sessionSlug: string;
      /** Saves dedupe hid behind this session (`SessionSummary.duplicateSlugs`). */
      duplicateSlugs?: readonly string[];
      focusedDriverIndex?: number;
      rivalDriverIndex?: number | null;
    }
  | {
      kind: "track";
      track: string;
      formulaKey: string;
      sessionKind: TrackSessionKind;
      lapTracks: ReturnType<typeof recordedLapTracks>;
    };

// Set only by the Pits n' Giggles build; the standalone app has no lap analyzer.
const LAP_ANALYZER_URL = import.meta.env.VITE_LAP_ANALYZER_URL as
  | string
  | undefined;

const KIND_NOUNS: Record<TrackSessionKind, string> = {
  qualifying: "qualifying",
  race: "race",
  "time-trial": "time trial",
};

/** A glyph and one line: why there is nothing to compare here. */
function EmptyNote({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto flex min-h-[50dvh] max-w-md flex-col items-center justify-center gap-3 text-center">
      <CircleOff className="size-6 shrink-0 text-tone-600" />
      <p className="text-sm text-pretty text-tone-400">{children}</p>
    </div>
  );
}

/** A car and the one lapping it: their laps began a lap apart. */
const isLapped = ([a, b]: readonly LapRef[]) =>
  !!b && a.recordingSlug === b.recordingSlug && a.lapNumber !== b.lapNumber;

/** The laps to hold a place for, by the URL: those it names, and the lap B a
 *  lone one gets, except among a track page's races (`defaultComparison()`). */
function expectedLaps(params: URLSearchParams, trackRace: boolean) {
  const lapsParam = params.get(LAPS_QUERY_PARAM);
  const refs = parseLapRefs(lapsParam);
  const alone = trackRace || isSoloSelection(lapsParam);
  const lapCount = Math.max(refs.length, alone ? 1 : 2);
  return {
    lapCount,
    hideGap:
      parseLapFocus(params.get(LAP_FOCUS_QUERY_PARAM)) !== undefined &&
      isLapped(refs),
    loneReference:
      lapCount === 1 && !!refs[0] && !!referenceTrackId(refs[0].recordingSlug),
  };
}

function trackLinks(
  tracks: ReturnType<typeof recordedLapTracks>,
  formulaKey: string,
  currentKind?: TrackSessionKind,
) {
  return tracks.map(({ id, kinds, referenceOnly }) => {
    const kind =
      currentKind && kinds.includes(currentKind)
        ? currentKind
        : getPreferredTrackTab(kinds);
    return {
      id,
      onboard: hasCockpit(id),
      referenceOnly,
      to: `${trackPath(formulaKey, id, "lap-telemetry")}&${LAP_KIND_QUERY_PARAM}=${kind}`,
    };
  });
}

/**
 * Lap telemetry's window while its page still loads, so a reload or a shared
 * link opens straight into it instead of flashing the page first.
 */
export function LapTelemetryLoading({
  track,
  sessionType,
  race = false,
}: {
  track: string;
  sessionType?: string;
  /** A track page's race laps. */
  race?: boolean;
}) {
  const { activeFormulaKey } = useTelemetry();
  const { recordings, loading } = useLapRecordingList();
  const [searchParams] = useSearchParams();
  const expected = expectedLaps(searchParams, race);
  const tracks =
    !loading && activeFormulaKey
      ? trackLinks(
          recordedLapTracks(recordings, activeFormulaKey),
          activeFormulaKey,
          sessionType ? trackTabForSessionType(sessionType) : undefined,
        )
      : undefined;
  return (
    <LapTelemetryFrame
      track={track}
      tracks={tracks}
      // A track page picks between qualifying and race there.
      leading={!sessionType && <Skeleton className="h-9.5 w-38" />}
      summary={<LapChipsSkeleton count={expected.lapCount} />}
    >
      <LapWorkspaceSkeleton
        label="Loading recorded laps"
        track={track}
        {...expected}
      />
    </LapTelemetryFrame>
  );
}

function prepareCandidate(
  candidate: LapCandidate,
  manifest: LapRecordingManifest,
  trace: LapTrace,
  sectorStarts?: [number, number],
) {
  const recorded = manifest.drivers
    .find((driver) => driver.index === candidate.ref.driverIndex)
    ?.laps.find((lap) => lap.lapNumber === candidate.ref.lapNumber);
  return prepareLap(
    trace,
    {
      key: lapRefKey(candidate.ref),
      attemptId: lapIdentity(candidate),
      trackName: manifest.trackName,
      formula: manifest.formula,
      valid: recorded?.valid,
      pitInLap: recorded?.pitInLap,
      pitOutLap: recorded?.pitOutLap,
      driverName: candidate.driverName,
      team: candidate.team,
      isPlayer: candidate.isPlayer,
      sessionType: candidate.recording.type,
      recordingSlug: candidate.ref.recordingSlug,
      lapNumber: candidate.ref.lapNumber,
      standingStart: candidate.standingStart,
      lapTimeMs: candidate.lapTimeMs,
      sectorEndsMs: recorded?.sectorEndsMs,
      compound: candidate.compound,
      ...lapConditions(
        manifest,
        candidate.ref,
        trace.frame_id,
        trace.lap_distance,
      ),
      ersMaxCapacityJ: manifest.ersMaxCapacityJ,
    },
    manifest.trackLengthM,
    sectorStarts,
  );
}

/**
 * Lap Telemetry: distance-aligned traces of one or two recorded laps, the
 * time gap, and tips explaining where lap A lost or gained time against B.
 * It opens over session and track pages as its own window
 * (`LapTelemetryFrame`); only the default laps and the candidate pool differ.
 */
export function LapTelemetrySection({
  scope,
  source,
  exitTo,
}: {
  scope: LapTelemetryScope;
  /** Picks where the laps come from, in the window's header. */
  source?: ReactNode;
  /** Where Exit goes when the page behind has nothing else to show. */
  exitTo?: string;
}) {
  const {
    recordings,
    loading: recordingsLoading,
    failed: recordingsFailed,
  } = useLapRecordingList();
  const { sessions } = useSessionList();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [pickerSlot, setPickerSlot] = useState<number | null>(null);

  const listedSessionSlugs = useMemo(
    () => new Set(sessions.map((s) => s.slug)),
    [sessions],
  );
  const recordingsBySlug = useMemo(
    () => new Map(recordings.map((recording) => [recording.id, recording])),
    [recordings],
  );
  const ownSlug = scope.kind === "session" ? scope.sessionSlug : undefined;
  const duplicateSlugs =
    scope.kind === "session" ? scope.duplicateSlugs : undefined;
  const ownRecording = ownSlug
    ? recordings.find((recording) => recording.sessionSlug === ownSlug)
    : undefined;
  // Dedupe folds restarted qualifying runs into this session, and their
  // recordings often hold the only complete laps, so they join the pool.
  const sessionRecordings = useMemo(() => {
    if (!ownSlug) return [];
    const hidden = new Set(duplicateSlugs);
    return recordings.filter(
      (recording) =>
        recording.sessionSlug === ownSlug ||
        (recording.completeLapCount > 0 &&
          !!recording.sessionSlug &&
          hidden.has(recording.sessionSlug)),
    );
  }, [duplicateSlugs, ownSlug, recordings]);
  // The recording the picker's "This session" view opens: this save's own
  // when it has complete laps, else the hidden run with the most.
  const sessionRecording = ownRecording?.completeLapCount
    ? ownRecording
    : (sessionRecordings
        .filter((recording) => recording !== ownRecording)
        .sort((a, b) => b.completeLapCount - a.completeLapCount)[0] ??
      ownRecording);
  const family: LapFamily | undefined =
    scope.kind === "session"
      ? sessionRecording && familyOf(sessionRecording)
      : {
          track: scope.track,
          formulaKey: scope.formulaKey,
          kind: scope.sessionKind,
        };

  // Same circuit and formula scope, any session kind (the picker can switch).
  const trackRecordings = useMemo(
    () =>
      family
        ? recordings.filter((recording) =>
            isInFamily(recording, {
              track: family.track,
              formulaKey: family.formulaKey,
            }),
          )
        : [],
    [family?.track, family?.formulaKey, recordings],
  );
  const familyRecordings = useMemo(
    () =>
      family
        ? trackRecordings.filter((recording) => isInFamily(recording, family))
        : [],
    [family?.kind, trackRecordings],
  );
  const familyPool = useMemo(
    () => bestLapCandidates(familyRecordings),
    [familyRecordings],
  );

  // Built in rather than recorded, so it stays out of the pools above.
  const reference = useMemo(
    () =>
      // Until the recordings are listed, it would open in place of real laps.
      family && !recordingsLoading
        ? referenceCandidate(family.track, family.formulaKey)
        : undefined,
    [family?.track, family?.formulaKey, recordingsLoading],
  );

  const trackSlugs = useMemo(
    () =>
      new Set([
        ...trackRecordings.map((r) => r.id),
        ...(reference ? [reference.ref.recordingSlug] : []),
      ]),
    [trackRecordings, reference],
  );
  // Only this param: other URL state (the track page's race length) must not
  // rebuild the comparison.
  const lapsParam = searchParams.get(LAPS_QUERY_PARAM);
  const urlRefs = useMemo(
    () =>
      parseLapRefs(lapsParam).filter((ref) =>
        trackSlugs.has(ref.recordingSlug),
      ),
    [lapsParam, trackSlugs],
  );
  const solo = isSoloSelection(lapsParam);
  const manifestSlugs = useMemo(
    () => [
      ...new Set([
        ...sessionRecordings.map((recording) => recording.id),
        ...urlRefs.map((ref) => ref.recordingSlug),
      ]),
    ],
    [sessionRecordings, urlRefs],
  );
  const { manifests, failed: failedManifests } =
    useLapRecordingManifests(manifestSlugs);
  const sessionManifest = sessionRecording
    ? manifests.get(sessionRecording.id)
    : undefined;

  const candidateByKey = useMemo(() => {
    const fromManifests = [...manifests.values()].flatMap((manifest) => {
      const recording = recordingsBySlug.get(manifest.id);
      return recording ? manifestCandidates(manifest, recording) : [];
    });
    return new Map(
      mergeCandidates(
        familyPool,
        reference ? [reference] : [],
        fromManifests,
      ).map((candidate) => [lapRefKey(candidate.ref), candidate]),
    );
  }, [familyPool, reference, manifests, recordingsBySlug]);

  const sessionPool = useMemo(() => {
    const slugs = new Set(sessionRecordings.map((recording) => recording.id));
    return [...candidateByKey.values()].filter((c) =>
      slugs.has(c.ref.recordingSlug),
    );
  }, [candidateByKey, sessionRecordings]);
  // Default to this save's own laps; without any, the fastest hidden run's.
  const defaultRecordingSlug = ownRecording?.completeLapCount
    ? ownRecording.id
    : undefined;

  const focusedDriverIndex =
    scope.kind === "session" ? scope.focusedDriverIndex : undefined;
  const rivalDriverIndex =
    scope.kind === "session" ? scope.rivalDriverIndex : undefined;
  const urlPending = urlRefs.some(
    (ref) =>
      !candidateByKey.has(lapRefKey(ref)) &&
      !manifests.has(ref.recordingSlug) &&
      !failedManifests.has(ref.recordingSlug),
  );
  const selected = useMemo((): LapCandidate[] => {
    // Wait for the manifests the URL names rather than flashing default laps.
    if (urlPending) return [];
    const fromUrl = urlRefs
      .map((ref) => candidateByKey.get(lapRefKey(ref)))
      .filter((candidate): candidate is LapCandidate => !!candidate);
    const a =
      fromUrl[0] &&
      urlRefs[0] &&
      lapRefKey(fromUrl[0].ref) === lapRefKey(urlRefs[0])
        ? fromUrl[0]
        : scope.kind === "session"
          ? defaultLapA(sessionPool, {
              recordingSlug: defaultRecordingSlug,
              driverIndex: focusedDriverIndex,
            })
          : defaultLapA(familyPool, {
              // A qualifying lap: no stand-in for a race one.
              reference: family?.kind === "race" ? undefined : reference,
            });
    if (!a) return [];
    let comparisons = fromUrl
      .filter((candidate) => lapRefKey(candidate.ref) !== lapRefKey(a.ref))
      .slice(0, MAX_SELECTED_LAPS - 1);
    if (comparisons.length === 0 && !solo) {
      const fallback = defaultComparison(
        a,
        scope.kind === "session" ? sessionPool : familyPool,
        {
          scope: scope.kind,
          kind: family?.kind,
          rivalDriverIndex,
        },
      );
      comparisons = fallback ? [fallback] : [];
    }
    return [a, ...comparisons];
  }, [
    candidateByKey,
    familyPool,
    family?.kind,
    reference,
    focusedDriverIndex,
    rivalDriverIndex,
    scope.kind,
    sessionPool,
    defaultRecordingSlug,
    urlPending,
    urlRefs,
    solo,
  ]);
  const selectionKey = selected
    .map((candidate) => lapRefKey(candidate.ref))
    .join(",");
  // A linked spot (an incident) holds only for the exact laps it came with.
  const focusAtM = parseLapFocus(searchParams.get(LAP_FOCUS_QUERY_PARAM));
  const focusMatches =
    urlRefs.length > 0 &&
    selected.length === urlRefs.length &&
    selected.every((candidate, i) => sameLapRef(candidate.ref, urlRefs[i]));
  const incidentAtM = focusMatches ? focusAtM : undefined;
  const lappedIncident =
    incidentAtM !== undefined && isLapped(selected.map(({ ref }) => ref));

  // Selected laps' manifests carry track length, sectors and weather.
  const { manifests: selectedManifests, failed: failedSelectedManifests } =
    useLapRecordingManifests(
      useMemo(
        () => [...new Set(selected.map((c) => c.ref.recordingSlug))],
        [selected],
      ),
    );
  const traces = useLapTraces(
    useMemo(() => selected.map((c) => c.ref), [selected]),
  );

  // Sectors come from a paired session JSON; an imported lap has none, but
  // the other lap, at the same circuit, usually does.
  const sectorStarts = selected
    .map(
      (candidate) =>
        selectedManifests.get(candidate.ref.recordingSlug)?.sectorStartsM,
    )
    .find(Boolean);

  // "failed" shows the load error instead of a skeleton that never ends.
  const prepared = useMemo((): PreparedLap[] | "failed" | null => {
    if (selected.length === 0) return null;
    const laps: PreparedLap[] = [];
    for (const [index, candidate] of selected.entries()) {
      if (
        traces[index]?.error ||
        failedSelectedManifests.has(candidate.ref.recordingSlug)
      ) {
        return "failed";
      }
      const trace = traces[index]?.trace;
      const manifest = selectedManifests.get(candidate.ref.recordingSlug);
      if (!trace || !manifest) return null;
      try {
        laps.push(prepareCandidate(candidate, manifest, trace, sectorStarts));
      } catch {
        return "failed";
      }
    }
    return laps;
  }, [
    selected,
    traces,
    selectedManifests,
    failedSelectedManifests,
    sectorStarts,
  ]);
  const preparedLaps = prepared === "failed" ? null : prepared;

  // The picker shows two traces. Count the other attempts already loaded
  // in this data source without fetching or retaining the whole field.
  const client = useQueryClient();
  const { mode, activeFormulaKey } = useTelemetry();
  const loadedLaps = useMemo(() => {
    if (!preparedLaps?.[0]?.context.isPlayer || preparedLaps.length < 2)
      return [];
    const others: PreparedLap[] = [];
    for (const recording of familyRecordings) {
      const manifest = client.getQueryData<LapRecordingManifest>(
        lapRecordingKeys.manifest(mode, recording.id),
      );
      if (!manifest) continue;
      for (const candidate of manifestCandidates(manifest, recording)) {
        if (
          !candidate.isPlayer ||
          !candidate.eligible ||
          selected.some((c) => sameLapRef(c.ref, candidate.ref))
        )
          continue;
        const { driverIndex, lapNumber } = candidate.ref;
        const trace = client.getQueryData<LapTrace>(
          lapRecordingKeys.lap(mode, recording.id, driverIndex, lapNumber),
        );
        if (!trace) continue;
        try {
          others.push(
            prepareCandidate(
              candidate,
              manifest,
              trace,
              manifest.sectorStartsM ?? sectorStarts,
            ),
          );
        } catch {
          // A malformed cached attempt must not hide the selected pair.
        }
      }
    }
    return others;
  }, [client, mode, preparedLaps, familyRecordings, selected, sectorStarts]);

  const presetPool = useMemo(
    () => mergeCandidates(familyPool, sessionPool),
    [familyPool, sessionPool],
  );
  const presets = useMemo(
    () =>
      selected[0]
        ? resolvePresets(selected[0], presetPool, "A", reference)
        : [],
    [selected, presetPool, reference],
  );
  // Picking A anchors on B when there is one, so "My best here" and friends
  // work from either side; alone, A anchors on itself.
  const pickerPresets = useMemo(() => {
    if (pickerSlot !== 0) return presets;
    return selected[1]
      ? resolvePresets(selected[1], presetPool, "B", reference)
      : presets;
  }, [pickerSlot, presets, selected, presetPool, reference]);

  // The quickest of your laps here whose recording has the car's position,
  // from the same kind of session when there is one. Never lap A itself, whose
  // own position can be too patchy to use.
  const onboard = useMemo(() => {
    const filmed = (pool: readonly LapCandidate[]) =>
      pool
        .filter(
          (c) =>
            c.isPlayer &&
            c.eligible &&
            c.recording.position &&
            !(selected[0] && sameLapRef(c.ref, selected[0].ref)),
        )
        .sort((a, b) => a.lapTimeMs - b.lapTimeMs)[0];
    // Pits n' Giggles' server doesn't say which laps have a position, but lap
    // B's own trace does.
    const b = selected[1];
    return {
      lap:
        filmed(familyPool) ??
        filmed(bestLapCandidates(trackRecordings)) ??
        (b?.isPlayer && preparedLaps?.[1]?.position ? b : undefined) ??
        reference,
      recording: recordings.some(
        (r) => r.position && r.playerIndex !== undefined,
      ),
    };
  }, [
    familyPool,
    trackRecordings,
    recordings,
    selected,
    preparedLaps,
    reference,
  ]);

  // A lap A without a position borrows that lap's line for the Onboard. Its
  // summary usually says so up front, so both traces load side by side.
  const lineless = preparedLaps
    ? !preparedLaps[0].position
    : selected[0]?.recording.position === false;
  const lender = lineless ? onboard.lap : undefined;
  const { manifests: lenderManifests, failed: failedLenderManifests } =
    useLapRecordingManifests(
      useMemo(() => (lender ? [lender.ref.recordingSlug] : []), [lender]),
    );
  const [lenderTrace] = useLapTraces(
    useMemo(() => (lender ? [lender.ref] : []), [lender]),
  );
  const lenderManifest =
    lender && lenderManifests.get(lender.ref.recordingSlug);
  const onboardOffer = useMemo((): OnboardOffer => {
    if (!lender) return onboard;
    if (lenderTrace?.trace && lenderManifest) {
      try {
        return {
          ...onboard,
          prepared: prepareCandidate(lender, lenderManifest, lenderTrace.trace),
        };
      } catch {
        return onboard;
      }
    }
    const failed =
      lenderTrace?.error || failedLenderManifests.has(lender.ref.recordingSlug);
    return { ...onboard, pending: !failed };
  }, [onboard, lender, lenderTrace, lenderManifest, failedLenderManifests]);

  const ownRecordingSlug = ownRecording?.id;
  const slots = useMemo(
    (): SlotLap[] =>
      selected.map((candidate, index) => ({
        slot: SLOT_NAMES[index],
        key: lapRefKey(candidate.ref),
        color: LAP_SLOT_COLORS[index],
        label: driverLabel(candidate.driverName, candidate.isPlayer),
        candidate,
        detail: [
          // "Session best" says more about a comparison lap than where it is from.
          index > 0 && !candidate.recording.reference
            ? (presets.find(
                (preset) =>
                  preset.candidate &&
                  sameLapRef(preset.candidate.ref, candidate.ref),
              )?.label ??
              // The driver the race page compares you with, as it picked B.
              (rivalDriverIndex != null &&
              candidate.ref.driverIndex === rivalDriverIndex &&
              candidate.ref.recordingSlug === selected[0]?.ref.recordingSlug
                ? "Race rival"
                : undefined))
            : undefined,
          candidate.recording.id === ownRecordingSlug
            ? undefined
            : recordingLabel(candidate.recording, candidate.ref.driverIndex),
          candidate.recording.reference
            ? undefined
            : `Lap ${candidate.ref.lapNumber}`,
          candidate.compound,
        ]
          .filter(Boolean)
          .join(" · "),
      })),
    [selected, presets, ownRecordingSlug, rivalDriverIndex],
  );
  const slotsByKey = useMemo(
    () => new Map(slots.map((slot) => [slot.key, slot.slot])),
    [slots],
  );

  const analyzerUrl = lapAnalyzerUrl(selected, LAP_ANALYZER_URL);

  const writeSelection = (next: readonly LapCandidate[]) => {
    // Built by hand so refs stay readable (`slug~21~1,slug~21~1`):
    // URLSearchParams would percent-encode every `~` and `,`. The state keeps
    // Exit's way back to the page (`LAP_TELEMETRY_ENTRY`).
    const params = new URLSearchParams(location.search);
    params.delete(LAPS_QUERY_PARAM);
    params.delete(LAP_FOCUS_QUERY_PARAM);
    const rest = params.toString();
    const laps = `${LAPS_QUERY_PARAM}=${serializeLapRefs(next.map((candidate) => candidate.ref))}`;
    navigate(
      {
        pathname: location.pathname,
        search: `?${rest ? `${rest}&` : ""}${laps}`,
      },
      { replace: true, state: location.state },
    );
  };

  const summary = ownSlug
    ? sessions.find(
        (s) => s.slug === ownSlug || sessionSaveSlugs(s).includes(ownSlug),
      )
    : undefined;
  const trackOptions = scope.kind === "track" ? scope.lapTracks : undefined;
  const formulaKey = family?.formulaKey ?? activeFormulaKey;
  const currentKind =
    family?.kind ?? (summary && trackTabForSessionType(summary.sessionType));
  const tracks = useMemo(() => {
    if (recordingsLoading || !formulaKey) return undefined;
    return trackLinks(
      trackOptions ?? recordedLapTracks(recordings, formulaKey),
      formulaKey,
      currentKind,
    );
  }, [trackOptions, recordings, recordingsLoading, formulaKey, currentKind]);
  const frame = {
    tracks,
    track:
      scope.kind === "track"
        ? scope.track
        : (summary?.track ?? family?.track ?? ""),
    detail: summary ? `Lap telemetry · ${sessionRowLabel(summary)}` : undefined,
    exitTo,
    leading: source,
  };

  // The road and the line lap A follows decide whether there is an onboard,
  // so the laps wait for both rather than move down for it once they show.
  // After that they stay, even while another line loads.
  const trackMap = useTrackMap(frame.track || undefined);
  const [panels] = useLapPanels();
  const wantStage =
    hasCockpit(getTrackId(frame.track)) && (panels.onboard ?? true);
  const expected = expectedLaps(
    searchParams,
    scope.kind === "track" && scope.sessionKind === "race",
  );
  const lapCount = slots.length || expected.lapCount;
  // A new spot on the same laps opens afresh, zoom and all.
  const viewKey = `${selectionKey}@${incidentAtM ?? ""}`;
  const [shownKey, setShownKey] = useState<string>();
  const settled =
    (!frame.track || trackMap !== undefined) &&
    !(wantStage && onboardOffer.pending);
  const shownLaps = settled || shownKey === viewKey ? preparedLaps : null;
  if (shownLaps && shownKey !== viewKey) setShownKey(viewKey);

  // The window covers its page, so every state below says what is happening
  // rather than leaving it blank.
  if (recordingsLoading) {
    return (
      <LapTelemetryFrame
        {...frame}
        summary={<LapChipsSkeleton count={lapCount} />}
      >
        <LapWorkspaceSkeleton
          label="Loading recorded laps"
          track={frame.track}
          {...expected}
        />
      </LapTelemetryFrame>
    );
  }
  if (scope.kind === "session" && !sessionRecording) {
    return (
      <LapTelemetryFrame {...frame}>
        <EmptyNote>
          {recordingsFailed
            ? "Could not load the lap recordings."
            : "No laps were recorded in this session."}
        </EmptyNote>
      </LapTelemetryFrame>
    );
  }
  // The track pool holds valid, pit-free bests only; a family whose complete
  // laps are all invalid has nothing to default to. URL refs count only when
  // they name a recording here, so a shared link never shows an empty card.
  if (
    scope.kind === "track" &&
    familyPool.length === 0 &&
    urlRefs.length === 0 &&
    selected.length === 0
  ) {
    return (
      <LapTelemetryFrame {...frame}>
        <EmptyNote>
          {recordingsFailed
            ? "Could not load the lap recordings."
            : `No complete ${KIND_NOUNS[scope.sessionKind]} laps recorded at ${getTrackDisplayName(scope.track)} yet.`}
        </EmptyNote>
        <LapImportsRow slugs={trackSlugs} />
      </LapTelemetryFrame>
    );
  }
  if (
    scope.kind === "session" &&
    sessionRecording &&
    sessionRecording.completeLapCount === 0
  ) {
    // Say which lap was cut short and point at runs that can be compared,
    // so the section is not a dead end while the beta drops partial laps.
    const driver =
      sessionRecording.drivers.find((d) => d.index === focusedDriverIndex) ??
      sessionRecording.drivers.find(
        (d) => d.index === sessionRecording.playerIndex,
      );
    const partial = driver?.fasterIncomplete;
    const whose = driver
      ? driverLabel(driver.name, driver.index === sessionRecording.playerIndex)
      : "";
    const elsewhere = familyRecordings.some(
      (recording) =>
        recording.id !== sessionRecording.id && recording.completeLapCount > 0,
    );
    return (
      <LapTelemetryFrame {...frame}>
        <EmptyNote>
          This session was recorded, but no lap start to finish
          {partial ? (
            <>
              : {whose === "You" ? "your" : `${whose}'s`}{" "}
              <span className="font-mono text-tone-200">
                {msToLapTime(partial.lapTime)}
              </span>{" "}
              on lap {partial.lapNumber} is incomplete ({partial.reason})
            </>
          ) : null}
          . The Pits n' Giggles beta still cuts some laps short, so there is
          nothing to compare here.
        </EmptyNote>
        {elsewhere && family && (
          <Link
            to={trackPath(family.formulaKey, family.track, family.kind)}
            className={buttonVariants({ variant: "secondary", size: "sm" })}
          >
            Compare complete laps from other runs at{" "}
            {getTrackDisplayName(family.track)}
            <ArrowRight className="size-3.5" />
          </Link>
        )}
      </LapTelemetryFrame>
    );
  }

  const fastestKey = slots.reduce<SlotLap | undefined>(
    (best, slot) =>
      !best || slot.candidate.lapTimeMs < best.candidate.lapTimeMs
        ? slot
        : best,
    undefined,
  )?.key;
  const traceFailed = prepared === "failed";
  // Summaries seed the pool with eligible bests only, so a session whose
  // complete laps are all invalid or pit laps has nothing to select until a
  // manifest of its recordings (restart runs included) arrives.
  const awaitingSessionLaps =
    selected.length === 0 &&
    sessionRecordings.some(
      (recording) =>
        !manifests.has(recording.id) && !failedManifests.has(recording.id),
    );
  const loading =
    !shownLaps &&
    !traceFailed &&
    (urlPending || selected.length > 0 || awaitingSessionLaps);
  // Nothing resolved to a lap A: a manifest failed, or a linked lap is gone.
  const nothingSelected = selected.length === 0 && !loading;

  const pickLap = (candidate: LapCandidate) => {
    if (pickerSlot === null) return;
    const next = [...selected];
    const existing = next.findIndex(
      (entry) => lapRefKey(entry.ref) === lapRefKey(candidate.ref),
    );
    if (existing >= 0 && existing !== pickerSlot && pickerSlot < next.length) {
      // Picking a lap already in another slot swaps the two.
      [next[existing], next[pickerSlot]] = [next[pickerSlot], next[existing]];
    } else if (existing < 0) {
      next[pickerSlot] = candidate;
    }
    // Re-adding a selected lap changes nothing; writing it would mark solo
    // and drop a linked spot.
    if (
      existing !== pickerSlot &&
      (existing < 0 || pickerSlot < selected.length)
    ) {
      writeSelection(next.slice(0, MAX_SELECTED_LAPS));
    }
    setPickerSlot(null);
  };

  const trackName = getTrackDisplayName(family?.track ?? "");
  const canAdd =
    slots.length > 0 &&
    slots.length < MAX_SELECTED_LAPS &&
    candidateByKey.size > slots.length;

  const chips = (
    <LapChips
      slots={slots}
      fastestKey={slots.length > 1 ? fastestKey : undefined}
      onOpenPicker={setPickerSlot}
      // Removing A promotes B; the lone lap is written as solo so the
      // default comparison does not come straight back.
      onRemove={(index) =>
        writeSelection(selected.filter((_, i) => i !== index))
      }
    />
  );
  const suggestions = (
    <>
      {slots.length === 1 && canAdd && (
        <CompareSuggestions
          a={selected[0]}
          presets={presets}
          onPick={(candidate) => writeSelection([selected[0], candidate])}
          onMore={() => setPickerSlot(1)}
        />
      )}
      {slots.length === 1 && !canAdd && (
        <p className="text-sm text-tone-500">
          {recordingsFailed
            ? "Could not load the lap recordings."
            : selected[0].recording.reference
              ? "You have no lap here yet. This one is experimental, a blend of several fast laps: a rough guide to the line and brake points, not the limit."
              : "No other complete lap is recorded here to compare against yet."}
        </p>
      )}
    </>
  );

  return (
    <LapTelemetryFrame
      {...frame}
      summary={
        loading && slots.length === 0 ? (
          <LapChipsSkeleton count={lapCount} />
        ) : (
          <>
            {chips}
            {suggestions}
          </>
        )
      }
      action={
        analyzerUrl && (
          <a
            href={analyzerUrl}
            target="_blank"
            rel="noopener"
            className={buttonVariants({ variant: "secondary", size: "sm" })}
          >
            Open in Lap Analyzer
            <ExternalLink className="size-3.5" />
          </a>
        )
      }
    >
      {traceFailed && (
        <EmptyNote>
          Could not load the recorded traces for these laps.
        </EmptyNote>
      )}
      {nothingSelected && (
        <EmptyNote>
          {manifestSlugs.some((slug) => failedManifests.has(slug))
            ? "Could not load the recorded laps."
            : "No complete lap to show here yet."}
        </EmptyNote>
      )}
      {loading && (
        <LapWorkspaceSkeleton
          label="Loading lap traces"
          track={frame.track}
          {...expected}
          {...(selected.length > 0 && {
            lapCount,
            loneReference: lapCount === 1 && !!selected[0].recording.reference,
          })}
          onboard={
            selected[0]?.recording.position === false ? onboard : undefined
          }
        />
      )}

      {shownLaps && (
        <LapComparisonView
          key={viewKey}
          slots={slots}
          laps={shownLaps}
          loadedLaps={loadedLaps}
          incidentAtM={incidentAtM}
          hideGap={lappedIncident}
          sectorStarts={sectorStarts}
          track={family?.track}
          footer={<LapImportsRow slugs={trackSlugs} />}
          onboard={onboardOffer}
          onShowOnboard={(lap) => {
            // B stays, unless it is the lap moving up, which swaps the two.
            const [a, b] = selected;
            // The reference is there to be compared with, so lap A stays.
            const other =
              (b && sameLapRef(b.ref, lap.ref)) ||
              (!b && lap.recording.reference)
                ? a
                : b;
            writeSelection(other ? [lap, other] : [lap]);
          }}
        />
      )}
      {!shownLaps && !loading && <LapImportsRow slugs={trackSlugs} />}

      {pickerSlot !== null && family && (
        <LapPicker
          slotName={SLOT_NAMES[Math.min(pickerSlot, SLOT_NAMES.length - 1)]}
          slotsByKey={slotsByKey}
          trackName={trackName}
          kind={family.kind}
          sessionRecording={sessionRecording}
          sessionManifest={sessionManifest}
          trackRecordings={trackRecordings}
          listedSessionSlugs={listedSessionSlugs}
          presets={pickerPresets}
          current={selected[pickerSlot]}
          onPick={pickLap}
          onClose={() => setPickerSlot(null)}
        />
      )}
    </LapTelemetryFrame>
  );
}
