import {
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CloudRain,
  Info,
  Route,
  SlidersHorizontal,
  Sun,
  Timer,
  Upload,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { ActionEmptyState } from "../components/ActionEmptyState";
import { DemoPreviewState } from "../components/DemoPreviewState";
import { cardClass, heroCardClass, wellClass } from "../components/ui/surfaces";
import { pageClass } from "../components/ui/page";
import { Breadcrumb, PageHeader } from "../components/ui/PageHeader";
import { CompoundStatCard } from "../components/CompoundStatCard";
import { EmptyState } from "../components/EmptyState";
import { Tooltip } from "../components/Tooltip";
import { SessionKindIcon } from "../components/SessionKindIcon";
import { PaceEvolutionChart } from "../components/track/PaceEvolutionChart";
import { TyreLifeEvidenceBar } from "../components/track/TyreLifeEvidenceBar";
import { TrackPaceTrends } from "../components/track/TrackPaceTrends";
import { TrackStrategySection } from "../components/track/TrackStrategySection";
import { TrackOutline } from "../components/TrackOutline";
import { TrendChart, type TrendPoint } from "../components/charts/TrendChart";
import {
  SetupPanel,
  SetupSheet,
  WorthList,
} from "../components/session/SessionParts";
import { Panel, panelGridClass } from "../components/ui/Panel";
import { LoadingRegion, Skeleton } from "../components/ui/Skeleton";
import { SessionLog } from "../components/sessions/SessionLog";
import { LAP_TELEMETRY_ENTRY } from "../components/lap-telemetry/LapTelemetryFrame";
import {
  LapTelemetryLoading,
  LapTelemetrySection,
} from "../components/lap-telemetry/LapTelemetrySection";
import {
  familyOf,
  LAPS_QUERY_PARAM,
  parseLapRefs,
  recordedLapTracks,
} from "../analysis/lapTelemetrySelection";
import { REFERENCE_LAPS } from "../utils/lapRecording/referenceLap";
import { TrackFlag } from "../components/TrackFlag";
import { Badge } from "../components/ui/Badge";
import { Button, buttonVariants } from "../components/ui/Button";
import { SectionHeader } from "../components/ui/SectionHeader";
import {
  SegmentedControl,
  type SegmentedOption,
} from "../components/ui/SegmentedControl";
import {
  PAGE_TAB_BAR_ID,
  PAGE_TAB_PANEL_ID,
  pageTabBarClass,
  pageTabListClass,
  pageTabPanelClass,
  revealPageTabBar,
} from "../components/ui/pageTabs";
import { PageTab } from "../components/ui/PageTab";
import { HStack } from "../components/ui/Stack";
import { useTelemetry } from "../context/TelemetryContext";
import { useLapRecordingList } from "../hooks/useLapRecordings";
import { useSessionList } from "../hooks/useSessionList";
import {
  buildRaceAnalysisBuckets,
  buildTrackAnalysisData,
  buildTrackSessionData,
  deduplicateTrackRuns,
  getDefaultRaceAnalysisBucket,
  getPreferredTrackTab,
  type TrackSessionData,
  type TrackSessionKind,
} from "../analysis/trackAnalysis";
import {
  buildTrackBriefing,
  type TrackBriefingItem,
} from "../analysis/trackBriefing";
import {
  buildTrackSetups,
  type SetupConditions,
  type TrackSetupGroup,
  type TrackSetupUse,
  type TrackSetups,
} from "../analysis/trackSetups";
import { buildSessionLog, sessionBestLapMs } from "../analysis/sessionLog";
import { sessionKindLabel, summaryKind } from "../analysis/sessionKind";
import type { TrackIndexEntry } from "../analysis/trackIndex";
import type {
  TrackFuelTarget,
  TrackRaceRecommendation,
  TrackStrategySuggestion,
} from "../analysis/trackStrategyTypes";
import { formatSetupText } from "../analysis/shareText";
import { useTrackIndex } from "../hooks/useSessionLog";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuLinkItem,
  MenuPopup,
  MenuTrigger,
} from "../components/ui/Menu";
import type { SessionSummary } from "../types/telemetry";
import type { CompoundLifeStats } from "../utils/stats/trackAggregates";
import { compoundInitial } from "../constants/compounds";
import { getCompoundColor, getCompoundTextColor } from "../utils/colors";
import { cn } from "../utils/cn";
import { getSessionFormulaScopeKey } from "../utils/formulaScope";
import { formatDate, msToLapTime } from "../utils/format";
import {
  getTrackCountryName,
  getTrackDisplayName,
  getTrackId,
  isTrackSlugMatch,
} from "../utils/tracks";
import {
  dashboardPath,
  isTrackPageTab,
  isTrackSessionTab,
  sessionSummaryPath,
  trackPath,
  tracksPath,
} from "../utils/routes";
import {
  LAP_KIND_QUERY_PARAM,
  SESSION_TAB_QUERY_PARAM,
  TRACK_PAGE_TABS,
  TRACK_TAB_QUERY_PARAM,
  type TrackPageTab,
} from "../constants/routes";
import { aggregateCompoundLife } from "../utils/stats/trackAggregates";
import {
  PEAK_PACE_LABEL,
  PEAK_PACE_TOOLTIP,
  PEAK_PACE_WINDOW,
} from "../utils/stats/peakPace";
import { buildPaceEvolution } from "../utils/stats/trackPaceEvolution";
import { buildTrackRaceRecommendation } from "../analysis/trackRaceRecommendation";
import { PUNCTURE_THRESHOLD } from "../utils/stats/tyres";
import { formatLapDelta } from "../utils/stats/core";

export function TrackProgressPage() {
  const { trackId } = useParams<{ trackId: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const { sessions } = useSessionList();
  const { recordings: lapRecordings, loading: recordingsLoading } =
    useLapRecordingList();
  const {
    getSession,
    mode,
    setShowUploadModal,
    activeFormulaKey,
    activeFormula,
    formulaOptions,
  } = useTelemetry();
  const [data, setData] = useState<TrackSessionData[]>([]);
  const [loadedSessionKey, setLoadedSessionKey] = useState<string>();
  const requestedTab = searchParams.get(TRACK_TAB_QUERY_PARAM);
  // A lap selection on a kind's tab (an imported lap file, links from before
  // Lap telemetry had its own tab) opens Lap telemetry on that kind's laps.
  const linkedLapKind =
    searchParams.has(LAPS_QUERY_PARAM) && isTrackSessionTab(requestedTab)
      ? requestedTab
      : null;
  const [pageTab, setPageTab] = useState<TrackPageTab>(() =>
    linkedLapKind
      ? "lap-telemetry"
      : isTrackPageTab(requestedTab)
        ? requestedTab
        : "overview",
  );
  // The kind whose laps Lap telemetry last showed, for when the URL names none.
  const [lapKindChoice, setLapKindChoice] = useState<TrackSessionKind | null>(
    () =>
      [requestedTab, searchParams.get(LAP_KIND_QUERY_PARAM)].find(
        isTrackSessionTab,
      ) ?? null,
  );
  // The URL's kind wins; a lap link that names none means its first lap's.
  const linkedLap = parseLapRefs(searchParams.get(LAPS_QUERY_PARAM))[0];
  const linkedRecording = [...lapRecordings, ...REFERENCE_LAPS].find(
    ({ id }) => id === linkedLap?.recordingSlug,
  );
  const wantedLapKinds = [
    linkedLapKind,
    searchParams.get(LAP_KIND_QUERY_PARAM),
    linkedRecording && familyOf(linkedRecording).kind,
    lapKindChoice,
  ].filter(isTrackSessionTab);
  const urlLapKind =
    pageTab === "lap-telemetry" ? wantedLapKinds[0] : undefined;
  useEffect(() => {
    if (urlLapKind) setLapKindChoice(urlLapKind);
  }, [urlLapKind]);
  // Setups tab conditions; null until picked, then dry when there is one.
  const [setupConditions, setSetupConditions] =
    useState<SetupConditions | null>(null);
  const lapKindIn = (kinds: readonly TrackSessionKind[]) =>
    wantedLapKinds.find((kind) => kinds.includes(kind)) ??
    getPreferredTrackTab(kinds);
  const trackIndex = useTrackIndex();
  const requestedRaceLaps = searchParams.get("raceLaps");
  const canonicalTrackId = trackId ? getTrackId(trackId) : "";
  const search = searchParams.toString();

  useEffect(() => {
    if (
      !activeFormulaKey ||
      !trackId ||
      !canonicalTrackId ||
      trackId === canonicalTrackId
    ) {
      return;
    }

    // Old exporter-derived routes remain valid, then settle on the canonical
    // circuit id so NavLink state and copied URLs stay consistent.
    navigate(
      {
        pathname: trackPath(activeFormulaKey, canonicalTrackId),
        search: search ? `?${search}` : "",
      },
      { replace: true },
    );
  }, [activeFormulaKey, canonicalTrackId, navigate, search, trackId]);

  // The tab follows the URL, including a lap link arriving while the page is
  // open (an import from here), which wins over the kind tab it names.
  useEffect(() => {
    if (linkedLapKind) setPageTab("lap-telemetry");
    else if (isTrackPageTab(requestedTab)) setPageTab(requestedTab);
    else if (!requestedTab) setPageTab("overview");
  }, [linkedLapKind, requestedTab]);

  // Route slugs are canonical circuit ids (`yas-marina`), while telemetry may
  // use country, city, or circuit names. Match through the shared resolver so
  // exporter vocabulary changes cannot split one circuit's history.
  const allTrackSessions = useMemo(
    () => sessions.filter((s) => isTrackSlugMatch(s.track, trackId)),
    [sessions, trackId],
  );

  const trackSessions = allTrackSessions.filter(
    (s) =>
      !activeFormulaKey || getSessionFormulaScopeKey(s) === activeFormulaKey,
  );
  const playerTrackSessions = trackSessions.filter(
    (s) => s.isSpectator !== true,
  );
  const spectatorTrackSessions = trackSessions.filter(
    (s) => s.isSpectator === true,
  );
  const playerTrackSessionKey = playerTrackSessions
    .map((s) => s.slug)
    .join("|");

  const lapTracks = useMemo(
    () =>
      recordingsLoading
        ? []
        : recordedLapTracks(lapRecordings, activeFormulaKey),
    [activeFormulaKey, lapRecordings, recordingsLoading],
  );
  const recordedLapTabs =
    lapTracks.find(({ id }) => id === canonicalTrackId)?.kinds ?? [];

  // Keep the exporter value for metadata lookup; presentation uses the curated name.
  const trackSourceName =
    allTrackSessions.length > 0 ? allTrackSessions[0].track : (trackId ?? "");
  const displayTrackName = getTrackDisplayName(trackSourceName);
  const backToDashboardPath = dashboardPath(activeFormulaKey);

  // Opening a lap link only needs the recording index and the chosen traces.
  // Leave the track's session files until Exit unless the page is already open.
  const loading = loadedSessionKey !== playerTrackSessionKey;
  const deferSessions =
    loading &&
    pageTab === "lap-telemetry" &&
    (recordingsLoading || recordedLapTabs.length > 0) &&
    playerTrackSessions.length > 0;
  useEffect(() => {
    if (deferSessions) return;
    if (!playerTrackSessions.length) {
      setData([]);
      setLoadedSessionKey(playerTrackSessionKey);
      return;
    }

    let cancelled = false;
    Promise.all(
      playerTrackSessions.map(async (s) => {
        try {
          const sessionData = await getSession(s.slug);
          return buildTrackSessionData(s, sessionData);
        } catch {
          return null;
        }
      }),
    ).then((results) => {
      const valid = results.filter((r): r is TrackSessionData => r !== null);
      valid.sort(
        (a, b) =>
          new Date(a.summary.date).getTime() -
          new Date(b.summary.date).getTime(),
      );
      if (!cancelled) {
        setData(deduplicateTrackRuns(valid));
        setLoadedSessionKey(playerTrackSessionKey);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [playerTrackSessionKey, getSession, deferSessions]);

  // Race analysis aggregations must stay before early returns so hook ordering
  // remains stable while async session details are still loading.
  const raceDataAll = useMemo(
    () => data.filter((d) => d.kind === "race"),
    [data],
  );
  const raceSessions = useMemo(
    () => raceDataAll.map((d) => d.session),
    [raceDataAll],
  );
  const compoundLifeStats = useMemo(
    () => aggregateCompoundLife(raceSessions),
    [raceSessions],
  );
  const raceAnalysisBuckets = useMemo(
    () => buildRaceAnalysisBuckets(raceDataAll),
    [raceDataAll],
  );
  const defaultRaceAnalysisBucket = useMemo(
    () => getDefaultRaceAnalysisBucket(raceAnalysisBuckets),
    [raceAnalysisBuckets],
  );
  const selectedRaceAnalysisBucket = useMemo(() => {
    const requestedBucket = requestedRaceLaps
      ? raceAnalysisBuckets.find((bucket) => bucket.value === requestedRaceLaps)
      : undefined;
    return requestedBucket ?? defaultRaceAnalysisBucket;
  }, [defaultRaceAnalysisBucket, raceAnalysisBuckets, requestedRaceLaps]);
  const showRaceLengthSelector = raceAnalysisBuckets.length > 1;
  const selectedCompoundLifeStats = selectedRaceAnalysisBucket
    ? selectedRaceAnalysisBucket.compoundLifeStats
    : compoundLifeStats;
  // Race sessions in the selected length bucket, used by Key Insights and
  // strategy. Fuel stays null without an eligible bucket so sparse evidence
  // from incompatible race distances can never be pooled as a fallback.
  const selectedRaceSessions = selectedRaceAnalysisBucket
    ? selectedRaceAnalysisBucket.sessions
    : raceSessions;
  const selectedTrackFuelStats = selectedRaceAnalysisBucket?.fuelStats ?? null;
  const raceLengthOptions = raceAnalysisBuckets.map((bucket) => ({
    value: bucket.value,
    label: bucket.label,
  }));
  const selectedRaceLengthValue =
    selectedRaceAnalysisBucket?.value ?? raceLengthOptions[0]?.value ?? "";
  const selectedRaceLengthLabel =
    showRaceLengthSelector && selectedRaceAnalysisBucket
      ? `${selectedRaceAnalysisBucket.totalLaps}-lap`
      : undefined;
  const selectedTyreLifeRaceCount = selectedRaceAnalysisBucket
    ? selectedRaceAnalysisBucket.raceCount
    : raceDataAll.length;
  const selectedTyreLifeStintCount = selectedCompoundLifeStats.reduce(
    (sum, compound) => sum + compound.stintCount,
    0,
  );
  const spectatorHistory = [...spectatorTrackSessions].sort(
    (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
  );

  const lapTelemetry = (
    kinds: readonly TrackSessionKind[],
    exitTo?: string,
  ) => {
    if (!activeFormulaKey) return null;
    const lapKind = lapKindIn(kinds);
    return (
      <LapTelemetrySection
        key={`${canonicalTrackId}:${lapKind}`}
        scope={{
          kind: "track",
          track: trackSourceName,
          formulaKey: activeFormulaKey,
          sessionKind: lapKind,
          lapTracks,
        }}
        source={
          kinds.length > 1 && (
            <SegmentedControl<TrackSessionKind>
              ariaLabel="Laps from"
              options={kinds.map((value) => ({
                value,
                label: TRACK_KIND_LABELS[value],
              }))}
              value={lapKind}
              onChange={(value) => {
                setLapKindChoice(value);
                // Name the tab: a lap link's kind tab would otherwise take
                // over once its lap selection is cleared.
                const nextParams = new URLSearchParams(searchParams);
                nextParams.delete(LAPS_QUERY_PARAM);
                nextParams.set(TRACK_TAB_QUERY_PARAM, "lap-telemetry");
                nextParams.set(LAP_KIND_QUERY_PARAM, value);
                setSearchParams(nextParams, {
                  replace: true,
                  state: location.state,
                });
              }}
            />
          )
        }
        exitTo={exitTo}
      />
    );
  };

  if (deferSessions && recordedLapTabs.length)
    return lapTelemetry(recordedLapTabs);

  if (loading || (!data.length && recordingsLoading))
    return pageTab === "lap-telemetry" ? (
      <LapTelemetryLoading
        track={trackSourceName}
        race={urlLapKind === "race"}
      />
    ) : (
      <TrackPageSkeleton />
    );

  if (!data.length) {
    const isUploadWithNoData = mode === "upload" && sessions.length === 0;
    const hasOnlyOtherFormulaScopes =
      allTrackSessions.length > 0 && trackSessions.length === 0;
    const hasOnlySpectatorSessions =
      trackSessions.length > 0 &&
      playerTrackSessions.length === 0 &&
      spectatorTrackSessions.length > 0;
    const formulaLabel = activeFormula?.label ?? "selected formula";
    const otherTrackScopes = formulaOptions
      .map((option) => ({
        ...option,
        trackSessionCount: allTrackSessions.filter(
          (session) => getSessionFormulaScopeKey(session) === option.key,
        ).length,
      }))
      .filter(
        (option) =>
          option.key !== activeFormulaKey && option.trackSessionCount > 0,
      );

    const hasRecordedLaps = !!activeFormulaKey && recordedLapTabs.length > 0;
    if (
      hasOnlySpectatorSessions &&
      !(hasRecordedLaps && pageTab === "lap-telemetry")
    ) {
      const oldest = spectatorHistory[spectatorHistory.length - 1];
      const newest = spectatorHistory[0];
      const spectatorDateRange =
        oldest && newest
          ? oldest.relativePath === newest.relativePath
            ? formatDate(newest.date)
            : `${formatDate(oldest.date)} — ${formatDate(newest.date)}`
          : "";

      return (
        <div className={cn(pageClass, "space-y-6")}>
          <PageHeader
            title={
              <>
                <TrackFlag track={trackSourceName} className="mr-2" />
                {displayTrackName}
              </>
            }
            subtitle={
              <>
                {activeFormula?.showLabel ? `${activeFormula.label} · ` : ""}
                {spectatorTrackSessions.length} spectator session
                {spectatorTrackSessions.length !== 1 ? "s" : ""}
                {spectatorDateRange ? ` · ${spectatorDateRange}` : ""}
              </>
            }
          />

          <section className={cardClass}>
            <Badge tone="zinc">Spectator</Badge>
            <h3 className="mt-3 text-base font-semibold text-tone-100">
              Spectator sessions only
            </h3>
            <p className="mt-1 max-w-2xl text-sm text-tone-500">
              These saves do not mark any driver as the player, so they are kept
              out of PBs, tyre life, fuel, setup, and race-result calculations.
              You can still open each session to inspect the focused driver from
              the recording.
            </p>
          </section>

          <SessionLog
            days={buildSessionLog(spectatorHistory)}
            isPb={() => false}
          />
        </div>
      );
    }

    if (hasRecordedLaps) {
      return (
        <div className={cn(pageClass, "space-y-6")}>
          <PageHeader
            title={
              <>
                <TrackFlag track={trackSourceName} className="mr-2" />
                {displayTrackName}
              </>
            }
            subtitle={`${activeFormula?.showLabel ? `${activeFormula.label} · ` : ""}No sessions of yours here yet, only recorded laps`}
          />
          {lapTelemetry(
            recordedLapTabs,
            hasOnlySpectatorSessions ? undefined : tracksPath(activeFormulaKey),
          )}
        </div>
      );
    }

    // The demo lists synthetic online races at most circuits so the dashboard
    // looks lived in; they have no detail to build a track page from.
    if (
      mode === "demo" &&
      playerTrackSessions.length > 0 &&
      playerTrackSessions.every((s) => s.isSynthetic)
    ) {
      return (
        <DemoPreviewState
          title={`Demo track — ${displayTrackName} detail not available`}
          backTo={
            activeFormulaKey
              ? tracksPath(activeFormulaKey)
              : backToDashboardPath
          }
          backLabel={activeFormulaKey ? "Back to tracks" : "Back to dashboard"}
        />
      );
    }

    return (
      <div className="flex items-center justify-center h-full">
        <ActionEmptyState
          icon={isUploadWithNoData ? Upload : ArrowLeft}
          className="max-w-md"
          title={
            isUploadWithNoData
              ? "Track data not available"
              : hasOnlyOtherFormulaScopes
                ? `No ${formulaLabel} data for ${displayTrackName}`
                : "No sessions found"
          }
          message={
            isUploadWithNoData
              ? "Uploaded telemetry is stored in memory and lost when the browser is closed. Re-upload your .zip to continue."
              : hasOnlyOtherFormulaScopes
                ? `${displayTrackName} exists in another game scope. Scoped track pages stay strict so tyre life, PBs, setups, and history never mix incompatible data.`
                : `No sessions found for ${displayTrackName}.`
          }
          actions={
            isUploadWithNoData ? (
              <Button
                variant="primary"
                onClick={() => setShowUploadModal(true)}
              >
                Upload telemetry
              </Button>
            ) : hasOnlyOtherFormulaScopes ? (
              <HStack wrap justify="center" className="gap-2">
                {otherTrackScopes.map((option) => (
                  <Link
                    key={option.key}
                    to={trackPath(option.key, trackSourceName)}
                    className={buttonVariants({ variant: "secondary" })}
                  >
                    View {option.label} ({option.trackSessionCount})
                  </Link>
                ))}
                <Link
                  to={backToDashboardPath}
                  className={buttonVariants({ variant: "subtle" })}
                >
                  Back to dashboard
                </Link>
              </HStack>
            ) : (
              <Link
                to={backToDashboardPath}
                className={buttonVariants({ variant: "secondary" })}
              >
                Back to dashboard
              </Link>
            )
          }
        />
      </div>
    );
  }

  const trackAnalysis = buildTrackAnalysisData(data);
  const qualiData = trackAnalysis.qualifying.sessions;
  const raceData = trackAnalysis.raceData;
  const timeTrialData = trackAnalysis.timeTrial.sessions;
  const actualBestQualiMs = trackAnalysis.qualifying.bestLapMs;
  const bestTimeTrialMs = trackAnalysis.timeTrial.bestLapMs;
  const availableKinds = trackAnalysis.availableTabs;

  // Race-on-race peak pace per compound for the selected race length.
  const selectedRaceSessionSet = new Set(selectedRaceSessions);
  const paceEvolutionData = buildPaceEvolution(
    raceData
      .filter((d) => selectedRaceSessionSet.has(d.session))
      .map((d) => ({ session: d.session, date: d.summary.date })),
  );
  // Shared by the Overview race plan and the Race tab's strategy section.
  const recommendation = buildTrackRaceRecommendation(
    selectedRaceSessions,
    selectedCompoundLifeStats,
    selectedTrackFuelStats,
    { bestQualiLapMs: actualBestQualiMs, pitLossRaceSessions: raceSessions },
  );
  const briefing = buildTrackBriefing({
    data,
    recommendation,
    compoundLife: selectedCompoundLifeStats,
  });
  const setups = buildTrackSetups(data);
  // The race plan is a dry plan unless this track only has wet races.
  const planSetup = setups.dry?.race ?? setups.wet?.race ?? null;

  const tabs = TRACK_PAGE_TABS.filter((tab) => {
    if (tab === "qualifying") return qualiData.length > 0;
    if (tab === "race") return raceData.length > 0;
    if (tab === "time-trial") return timeTrialData.length > 0;
    return true;
  });
  const selectedTab = tabs.includes(pageTab) ? pageTab : "overview";
  // Only kinds with laps to show, so the tab never opens on an empty section.
  const lapKinds =
    recordedLapTabs.length > 0 ? recordedLapTabs : availableKinds;

  const setTab = (tab: TrackPageTab) => {
    const nextParams = new URLSearchParams(searchParams);
    if (tab === "overview") nextParams.delete(TRACK_TAB_QUERY_PARAM);
    else nextParams.set(TRACK_TAB_QUERY_PARAM, tab);
    nextParams.delete(LAPS_QUERY_PARAM);
    nextParams.delete(LAP_KIND_QUERY_PARAM);
    // Lap telemetry opens over the page, so Back and its Exit close it. The
    // tab follows the URL: switching first would shrink the page and lose
    // the scroll they return to.
    if (tab === "lap-telemetry") {
      nextParams.set(LAP_KIND_QUERY_PARAM, lapKindIn(lapKinds));
      setSearchParams(nextParams, { state: LAP_TELEMETRY_ENTRY });
      return;
    }
    setPageTab(tab);
    revealPageTabBar();
    setSearchParams(nextParams, { replace: true });
  };
  const handleRaceLengthChange = (raceLaps: string) => {
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set("raceLaps", raceLaps);
    setSearchParams(nextParams, { replace: true });
  };

  // ‹ › walk the calendar among tracks driven in this scope, keeping the tab.
  const calendarIndex = trackIndex.entries.findIndex(
    (entry) => entry.trackId === canonicalTrackId,
  );
  const previousTrack =
    calendarIndex > 0 ? trackIndex.entries[calendarIndex - 1] : undefined;
  const nextTrack =
    calendarIndex >= 0 ? trackIndex.entries[calendarIndex + 1] : undefined;
  const trackLink = (trackKey: string) =>
    activeFormulaKey
      ? trackPath(
          activeFormulaKey,
          trackKey,
          selectedTab === "overview" ? undefined : selectedTab,
        )
      : "#";

  const onlineQualiBest = qualiData
    .filter((d) => d.summary.isOnline && d.bestLapMs > 0)
    .sort((a, b) => a.bestLapMs - b.bestLapMs)[0];
  const bestRaceLap = raceData
    .filter((d) => d.bestLapMs > 0)
    .sort((a, b) => a.bestLapMs - b.bestLapMs)[0];
  const bestTimeTrialSession = trackAnalysis.timeTrial.bestSession;
  const pbItems: {
    kind: TrackSessionKind;
    label: string;
    ms: number;
    note: string;
    to?: string;
    best?: boolean;
  }[] = [];
  if (actualBestQualiMs > 0 && trackAnalysis.qualifying.bestSession) {
    pbItems.push({
      kind: "qualifying",
      label: "Quali PB",
      ms: actualBestQualiMs,
      note: formatShortDate(trackAnalysis.qualifying.bestSession.summary.date),
      to: sessionSummaryPath(trackAnalysis.qualifying.bestSession.summary),
      best: true,
    });
  }
  if (onlineQualiBest && onlineQualiBest.bestLapMs !== actualBestQualiMs) {
    pbItems.push({
      kind: "qualifying",
      label: "Online quali",
      ms: onlineQualiBest.bestLapMs,
      note: `${formatShortDate(onlineQualiBest.summary.date)}${onlineQualiBest.summary.qualifyingPosition ? ` · P${onlineQualiBest.summary.qualifyingPosition}` : ""}`,
      to: sessionSummaryPath(onlineQualiBest.summary),
    });
  }
  if (bestRaceLap) {
    pbItems.push({
      kind: "race",
      label: "Race best lap",
      ms: bestRaceLap.bestLapMs,
      note: formatShortDate(bestRaceLap.summary.date),
      to: sessionSummaryPath(bestRaceLap.summary),
    });
  }
  if (bestTimeTrialSession && bestTimeTrialMs > 0) {
    pbItems.push({
      kind: "time-trial",
      label: "Time trial",
      ms: bestTimeTrialMs,
      note: formatShortDate(bestTimeTrialSession.summary.date),
      to: sessionSummaryPath(bestTimeTrialSession.summary),
    });
  }

  const qualiTrend: TrendPoint[] = (() => {
    const byDay = new Map<string, number>();
    for (const d of qualiData) {
      if (d.bestLapMs <= 0) continue;
      const day = d.summary.date.split("T")[0];
      byDay.set(day, Math.min(byDay.get(day) ?? Infinity, d.bestLapMs));
    }
    const points = [...byDay].sort(([a], [b]) => a.localeCompare(b));
    const best = Math.min(...points.map(([, ms]) => ms));
    return points.map(([day, ms]) => ({
      key: day,
      label: formatShortDate(day),
      ms,
      pb: ms === best,
    }));
  })();
  const trendGain =
    qualiTrend.length > 1
      ? qualiTrend[0].ms - Math.min(...qualiTrend.map((p) => p.ms))
      : 0;

  const trackSessionLog = buildSessionLog(
    trackSessions.filter((s) => s.isSpectator !== true),
  );
  const pbByTrack = actualBestQualiMs;
  const isPbSession = (s: SessionSummary) =>
    summaryKind(s) === "qualifying" && sessionBestLapMs(s) === pbByTrack;

  const openBriefing = (item: TrackBriefingItem) => {
    if (item.sessionSlug) {
      const session = sessions.find((s) => s.slug === item.sessionSlug);
      if (session) navigate(sessionSummaryPath(session));
      return;
    }
    if (tabs.includes(item.target as TrackPageTab))
      setTab(item.target as TrackPageTab);
  };

  const raceLengthSelector =
    showRaceLengthSelector && selectedRaceAnalysisBucket ? (
      <SegmentedControl
        ariaLabel="Race length"
        options={raceLengthOptions}
        value={selectedRaceLengthValue}
        onChange={handleRaceLengthChange}
        size="sm"
        scrollable
      />
    ) : null;

  const plan = recommendation?.recommended;
  // Sector splits for the map, from the newest session that reports them
  // (older exports write 0).
  const sectorStarts = (() => {
    for (let i = data.length - 1; i >= 0; i--) {
      const info = data[i].session["session-info"] as unknown as Record<
        string,
        unknown
      >;
      const length = Number(info["track-length"]);
      const s2 = Number(info["sector-2-lap-distance-start"]);
      const s3 = Number(info["sector-3-lap-distance-start"]);
      if (length > 0 && s2 > 0 && s3 > s2 && s3 < length) {
        return [s2 / length, s3 / length] as const;
      }
    }
    return null;
  })();

  return (
    <div className={pageClass}>
      <section className={heroCardClass}>
        {/* Only the backdrop clips, so the track switcher can overhang the card. */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 overflow-hidden rounded-2xl"
        >
          <div className="absolute inset-0 bg-[radial-gradient(120%_140%_at_85%_30%,color-mix(in_oklab,var(--color-brand)_8%,transparent)_0%,transparent_55%)]" />
          <div className="absolute inset-y-6 right-7 hidden w-[44%] md:block">
            <TrackOutline
              track={trackSourceName}
              glow
              detail={{ level: "full", sectorStarts }}
              className="h-full w-full"
            />
          </div>
        </div>
        <div className="relative max-w-xl">
          <Breadcrumb
            to={activeFormulaKey ? tracksPath(activeFormulaKey) : "/"}
            label="Tracks"
          >
            <TrackFlag
              track={trackSourceName}
              className="mx-0.5 -translate-y-px"
            />{" "}
            {getTrackCountryName(trackSourceName) ?? displayTrackName}
          </Breadcrumb>
          <div className="mt-1 flex items-center gap-2">
            <h1 className="text-5xl font-bold tracking-tighter text-tone-50 sm:text-6xl">
              {displayTrackName}
            </h1>
            <TrackSwitcher
              current={canonicalTrackId}
              entries={trackIndex.entries}
              linkFor={trackLink}
            />
            <div className="ml-1 flex gap-1.5 self-center">
              {[previousTrack, nextTrack].map((entry, i) => (
                <Link
                  key={i}
                  to={entry ? trackLink(entry.trackId) : "#"}
                  aria-disabled={!entry}
                  title={entry ? getTrackDisplayName(entry.track) : undefined}
                  className={cn(
                    "grid size-8 place-items-center rounded-lg text-tone-200 ring-1 ring-tone-800 hover:bg-tone-800",
                    !entry && "pointer-events-none opacity-35",
                  )}
                >
                  {i === 0 ? (
                    <ChevronLeft className="size-4" />
                  ) : (
                    <ChevronRight className="size-4" />
                  )}
                </Link>
              ))}
            </div>
          </div>
          <p className="mt-1 text-sm text-tone-500">
            {activeFormula?.showLabel ? `${activeFormula.label} · ` : ""}
            {playerTrackSessions.length} session
            {playerTrackSessions.length !== 1 ? "s" : ""}
            {data.length > 0 &&
              ` · last driven ${formatShortDate(data[data.length - 1].summary.date)}`}
          </p>
          {pbItems.length > 0 && (
            <div className="mt-6 grid grid-cols-2 gap-x-8 gap-y-4 sm:flex sm:flex-wrap">
              {pbItems.map((item) => (
                <Link key={item.label} to={item.to ?? "#"} className="group">
                  <div className="text-xs text-tone-500">
                    <SessionKindIcon kind={item.kind} className="mr-1" />
                    {item.label}
                  </div>
                  <div
                    className={cn(
                      "mt-0.5 font-mono text-xl font-semibold tracking-tight",
                      item.best ? "text-best" : "text-tone-50",
                    )}
                  >
                    {msToLapTime(item.ms)}
                  </div>
                  <div className="text-xs text-tone-500 group-hover:text-tone-300">
                    {item.note}
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>
      </section>

      <div
        id={PAGE_TAB_BAR_ID}
        role="tablist"
        className={cn(
          "mt-2 border-b border-tone-800",
          pageTabListClass,
          pageTabBarClass,
        )}
      >
        {tabs.map((tab) => (
          <PageTab
            key={tab}
            tab={tab}
            selected={tab === selectedTab}
            onSelect={() => setTab(tab)}
          >
            {TRACK_PAGE_TAB_LABELS[tab]}
            {tab === "sessions" && (
              <span className="ml-1 text-tone-500">
                {playerTrackSessions.length}
              </span>
            )}
          </PageTab>
        ))}
      </div>

      <div
        id={PAGE_TAB_PANEL_ID}
        className={cn("mt-5 space-y-5", pageTabPanelClass)}
      >
        {selectedTab === "overview" && (
          <>
            <div className={panelGridClass}>
              {qualiTrend.length > 1 ? (
                <Panel
                  title={
                    <>
                      <SessionKindIcon
                        kind="qualifying"
                        className="mr-1.5 text-tone-500"
                      />
                      Qualifying progress
                    </>
                  }
                  hint="Best lap per day"
                  action={
                    trendGain > 0 ? (
                      <span className="text-sm text-ahead">
                        −{(trendGain / 1000).toFixed(3)} s since{" "}
                        {qualiTrend[0].label}
                      </span>
                    ) : undefined
                  }
                >
                  <TrendChart points={qualiTrend} height={240} />
                </Panel>
              ) : (
                <Panel
                  title={
                    <>
                      <SessionKindIcon
                        kind="qualifying"
                        className="mr-1.5 text-tone-500"
                      />
                      Qualifying progress
                    </>
                  }
                  hint="Best lap per day"
                  className="flex flex-col"
                >
                  <EmptyState
                    icon={Timer}
                    title={
                      qualiTrend.length === 1
                        ? "One qualifying day so far"
                        : "No qualifying here yet"
                    }
                    message="Qualify here on two different days to see your trend."
                  />
                </Panel>
              )}
              <Panel
                title={
                  <>
                    <SessionKindIcon
                      kind="race"
                      className="mr-1.5 text-tone-500"
                    />
                    Race plan
                  </>
                }
                hint={
                  recommendation
                    ? `From your ${recommendation.totalLaps}-lap races here`
                    : "Race here to build a plan"
                }
                action={raceLengthSelector}
                className="flex flex-col"
              >
                {plan ? (
                  <RacePlanSummary
                    plan={plan}
                    alternative={recommendation?.alternative ?? null}
                    totalLaps={recommendation!.totalLaps}
                    fuel={recommendation?.fuelTarget ?? null}
                    wetFuel={recommendation?.wetFuelTarget ?? null}
                    life={selectedCompoundLifeStats}
                    setup={planSetup}
                    onOpenRace={() => setTab("race")}
                    onOpenSetups={() => {
                      if (planSetup) setSetupConditions(planSetup.conditions);
                      setTab("setups");
                    }}
                  />
                ) : (
                  <EmptyState
                    icon={Route}
                    title="No plan for this length yet"
                    message="A race or long run here with tyre data builds one."
                  />
                )}
              </Panel>
            </div>
            <WorthList
              title="Before you race here"
              items={briefing}
              onOpen={(target) => {
                const item = briefing.find((b) => b.target === target);
                if (item) openBriefing(item);
              }}
            />
          </>
        )}

        {selectedTab === "qualifying" && qualiData.length > 0 && (
          <TrackPaceTrends pace={trackAnalysis.qualifying} sectorTitle="best" />
        )}

        {selectedTab === "time-trial" && timeTrialData.length > 0 && (
          <TrackPaceTrends
            pace={trackAnalysis.timeTrial}
            sectorTitle="best in time trial"
          />
        )}

        {selectedTab === "race" && raceData.length > 0 && (
          <>
            {raceLengthSelector && (
              <div className="flex flex-wrap items-center justify-end gap-2">
                <span className="text-xs text-tone-500">Race length</span>
                {raceLengthSelector}
              </div>
            )}
            {selectedCompoundLifeStats.length > 0 && (
              <div>
                <SectionHeader
                  size="lg"
                  title="Tyre life"
                  hint={`${selectedRaceAnalysisBucket ? `${selectedRaceAnalysisBucket.totalLaps}-lap races · ` : ""}${selectedTyreLifeStintCount} stint${selectedTyreLifeStintCount !== 1 ? "s" : ""} across ${selectedTyreLifeRaceCount} race${selectedTyreLifeRaceCount !== 1 ? "s" : ""}`}
                />
                <div
                  className="grid gap-2"
                  style={{
                    gridTemplateColumns: `repeat(${Math.min(selectedCompoundLifeStats.length, 4)}, minmax(0, 1fr))`,
                  }}
                >
                  {selectedCompoundLifeStats.map((cs) => (
                    <CompoundStatCard
                      key={cs.compound}
                      compound={cs.compound}
                      subtitle={`${cs.stintCount} stint${cs.stintCount !== 1 ? "s" : ""}`}
                      hero={{
                        value: `~${cs.estMaxLife} laps`,
                        label: `to ${PUNCTURE_THRESHOLD}% wear`,
                      }}
                      belowHero={
                        <TyreLifeEvidenceBar
                          compound={cs.compound}
                          seenLaps={cs.longestGreenRun}
                          seenWear={cs.longestGreenRunWear}
                          estLife={cs.estMaxLife}
                        />
                      }
                      rows={[
                        ...(cs.bestLapMs > 0
                          ? [
                              {
                                label: "Best lap",
                                value: msToLapTime(cs.bestLapMs),
                                className: "font-mono text-best",
                                divider: true,
                              },
                            ]
                          : []),
                        ...(cs.peakPaceMs > 0
                          ? [
                              {
                                label: PEAK_PACE_LABEL,
                                note: `${cs.peakPaceLapCount} laps`,
                                tooltip: PEAK_PACE_TOOLTIP,
                                value: msToLapTime(cs.peakPaceMs),
                                divider: cs.bestLapMs <= 0,
                              },
                            ]
                          : []),
                        {
                          label: "Wear",
                          value: `${cs.avgWearRatePerLap.toFixed(1)}%/lap`,
                          divider: true,
                        },
                        {
                          label: "Avg stint",
                          value: `${cs.avgStintLength} laps`,
                        },
                      ]}
                    />
                  ))}
                </div>
                <p className="mt-1.5 text-xs text-tone-500">
                  Solid = longest green-flag run on that compound and the
                  worst-wheel wear it added; stripes = projection to the{" "}
                  {PUNCTURE_THRESHOLD}% puncture risk threshold along your
                  stints&apos; wear curves. {PEAK_PACE_LABEL} is the mean of
                  your fastest {PEAK_PACE_WINDOW} clean laps.
                </p>
              </div>
            )}
            {recommendation?.hasEvidence && (
              <TrackStrategySection
                recommended={recommendation.recommended}
                alternative={recommendation.alternative}
                wetStrategies={recommendation.wetStrategies}
                totalLaps={recommendation.totalLaps}
                raceLengthLabel={selectedRaceLengthLabel}
              />
            )}
            {paceEvolutionData.length > 1 && (
              <PaceEvolutionChart data={paceEvolutionData} />
            )}
          </>
        )}

        {selectedTab === "lap-telemetry" && lapTelemetry(lapKinds)}

        {selectedTab === "setups" && (
          <TrackSetupsTab
            setups={setups}
            conditions={setupConditions}
            onConditionsChange={setSetupConditions}
          />
        )}

        {selectedTab === "sessions" && (
          <SessionLog days={trackSessionLog} isPb={isPbSession} />
        )}
      </div>
    </div>
  );
}

const TRACK_PAGE_TAB_LABELS: Record<TrackPageTab, string> = {
  overview: "Overview",
  qualifying: "Qualifying",
  race: "Race",
  "time-trial": "Time trial",
  "lap-telemetry": "Lap telemetry",
  setups: "Setups",
  sessions: "Sessions",
};

/** The hero card, tab row and first panels while sessions load. */
function TrackPageSkeleton() {
  return (
    <LoadingRegion label="Loading track" className={pageClass}>
      <div className={heroCardClass}>
        <Skeleton className="h-4 w-28" />
        <Skeleton className="mt-1 h-14 w-60 rounded-xl" />
        <Skeleton className="mt-3 h-4 w-48" />
        <div className="mt-6 flex gap-8">
          {[0, 1].map((stat) => (
            <div key={stat} className="space-y-1.5">
              <Skeleton className="h-4 w-20" />
              <Skeleton className="h-6 w-24" />
              <Skeleton className="h-4 w-12" />
            </div>
          ))}
        </div>
      </div>
      <div className="mt-2 flex h-11 items-end gap-6 overflow-hidden border-b border-tone-800 pb-3.5">
        {["w-16", "w-20", "w-14", "w-24", "w-14"].map((width, index) => (
          <Skeleton key={index} className={cn("h-4", width)} />
        ))}
      </div>
      <div className="mt-6 space-y-6">
        <Skeleton className="h-48 rounded-2xl" />
        <Skeleton className="h-72 rounded-2xl" />
      </div>
    </LoadingRegion>
  );
}

const TRACK_KIND_LABELS: Record<TrackSessionKind, string> = {
  qualifying: "Qualifying",
  race: "Race",
  "time-trial": "Time trial",
};

function formatShortDate(date: string): string {
  return new Date(
    date.length <= 10 ? `${date}T12:00:00` : date,
  ).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
  });
}

function TrackSwitcher({
  current,
  entries,
  linkFor,
}: {
  current: string;
  entries: TrackIndexEntry[];
  linkFor: (trackId: string) => string;
}) {
  if (entries.length < 2) return null;
  return (
    <Menu>
      <MenuTrigger
        aria-label="Switch track"
        className="grid size-8 place-items-center rounded-lg text-tone-500 outline-none hover:bg-tone-800 hover:text-tone-100 focus-visible:ring-1 focus-visible:ring-tone-600"
      >
        <ChevronDown aria-hidden className="size-5" />
      </MenuTrigger>
      <MenuPopup
        className="max-h-[min(24rem,var(--available-height))] w-80"
        aria-label="Switch track"
      >
        <MenuGroup>
          <MenuGroupLabel>
            Calendar order · switching keeps your tab
          </MenuGroupLabel>
          {entries.map((entry) => (
            <MenuLinkItem
              key={entry.trackId}
              render={<Link to={linkFor(entry.trackId)} />}
              aria-current={entry.trackId === current ? "page" : undefined}
              label={getTrackDisplayName(entry.track)}
              className="justify-between gap-4 text-sm text-tone-200"
            >
              <span className="flex items-center gap-2">
                <TrackFlag track={entry.track} />
                {getTrackDisplayName(entry.track)}
              </span>
              <span className="font-mono text-xs text-tone-400">
                {entry.qualiPbMs ? msToLapTime(entry.qualiPbMs) : "—"} ·{" "}
                {entry.sessionCount}
              </span>
            </MenuLinkItem>
          ))}
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
}

function StintBar({
  plan,
  thin = false,
}: {
  plan: TrackStrategySuggestion;
  thin?: boolean;
}) {
  const total = plan.stintLaps.reduce((a, b) => a + b, 0) || 1;
  return (
    <div className={cn("flex gap-0.5", thin ? "h-5" : "h-7")}>
      {plan.compounds.map((compound, i) => (
        <div
          key={i}
          className="grid place-items-center rounded-md text-xs font-semibold"
          style={{
            flex: plan.stintLaps[i] / total,
            backgroundColor: getCompoundColor(compound),
            color: getCompoundTextColor(compound),
          }}
        >
          {thin
            ? `${compoundInitial(compound)} · ${plan.stintLaps[i]}`
            : `${compound} · ${plan.stintLaps[i]}`}
        </div>
      ))}
    </div>
  );
}

/** Why the game's fuel laps read short where they are off
 *  (FUEL_GAME_LAPS_OFF), and what the menu's floor leaves spare where the
 *  plan sits on it. Null where neither applies. */
function startFuelNote(fuel: TrackFuelTarget): string | null {
  if (!fuel.gameLapsOff && !fuel.atGameMinimum) return null;
  const delta = formatLapDelta(fuel.recommendedDeltaLaps);
  const kg = fuel.recommendedFuelKg.toFixed(1);
  const real = formatLapDelta(fuel.realDeltaLaps);
  const lapsOff = fuel.gameLapsOff
    ? `Game fuel laps are off here. The game counts ${fuel.gameKgPerLap.toFixed(2)} kg a lap, the car burns ${fuel.burnRateKgPerLap.toFixed(2)}, so its fuel laps read short. `
    : "";
  const load = fuel.atGameMinimum
    ? `The race needs ${fuel.neededFuelKg.toFixed(1)} kg, but the game's menu stops at ${kg} kg (${delta} laps): ` +
      `${(fuel.realDeltaLaps * fuel.burnRateKgPerLap).toFixed(0)} kg, ${real} real laps, to spare.`
    : `${delta} on the game is ${kg} kg, ${real} real laps.`;
  const flagDelta = formatLapDelta(
    (fuel.realDeltaLaps * fuel.burnRateKgPerLap) / fuel.gameKgPerLap,
  );
  const climb = fuel.gameLapsOff
    ? ` In the race its fuel delta climbs about ${fuel.gameDeltaClimbPerLap.toFixed(1)} a lap, to about ${flagDelta} at the flag.`
    : "";
  return lapsOff + load + climb;
}

function RacePlanSummary({
  plan,
  alternative,
  totalLaps,
  fuel,
  wetFuel,
  life,
  setup,
  onOpenRace,
  onOpenSetups,
}: {
  plan: TrackStrategySuggestion;
  alternative: TrackStrategySuggestion | null;
  totalLaps: number;
  fuel: TrackRaceRecommendation["fuelTarget"];
  wetFuel: TrackRaceRecommendation["wetFuelTarget"];
  life: CompoundLifeStats[];
  setup: TrackSetupUse | null;
  onOpenRace: () => void;
  onOpenSetups: () => void;
}) {
  const predicted = plan.timeEstimate?.predictedTotalRaceMs;
  const fuelNote = fuel ? startFuelNote(fuel) : null;
  return (
    <div>
      <div className="text-xs text-tone-500">
        Recommended{predicted ? ` · ~${formatRaceTime(predicted)}` : ""} ·{" "}
        {totalLaps} laps
      </div>
      <div className="mt-1.5">
        <StintBar plan={plan} />
      </div>
      {plan.pitWindows.length > 0 && (
        <p className="mt-1.5 text-xs text-tone-400">
          {plan.pitWindows
            .map(
              (w, i) =>
                `Pit ${plan.pitWindows.length > 1 ? `${i + 1} ` : ""}lap ${w.target} (${w.earliest}–${w.latest})`,
            )
            .join(" · ")}
        </p>
      )}
      {alternative && (
        <>
          <div className="mt-4 text-xs text-tone-500">
            Alternative
            {alternative.timeEstimate
              ? ` · +${(alternative.timeEstimate.deltaToFastestMs / 1000).toFixed(1)} s`
              : ""}
          </div>
          <div className="mt-1.5">
            <StintBar plan={alternative} thin />
          </div>
        </>
      )}
      <div className="mt-4 grid grid-cols-2 gap-4 border-t border-tone-800 pt-3 text-sm">
        {(fuel || wetFuel) && (
          <div>
            <div className="flex items-center gap-1 text-xs text-tone-500">
              Start fuel
              {fuelNote && (
                <Tooltip text={fuelNote}>
                  <button
                    type="button"
                    aria-label="About this fuel load"
                    className="cursor-help text-amber-400 hover:text-amber-300"
                  >
                    <Info className="size-3.5" />
                  </button>
                </Tooltip>
              )}
            </div>
            {fuel && (
              <>
                <div className="font-semibold text-tone-50">
                  {formatLapDelta(fuel.recommendedDeltaLaps)} laps
                </div>
                <div className="text-xs text-tone-500">
                  {fuel.recommendedFuelKg.toFixed(1)} kg ·{" "}
                  {fuel.atGameMinimum
                    ? "game minimum · "
                    : fuel.gameLapsOff &&
                      `${formatLapDelta(fuel.realDeltaLaps)} real laps · `}
                  {fuel.confidence} confidence
                </div>
              </>
            )}
            {wetFuel && (
              <div className="text-xs text-tone-500">
                Wet {formatLapDelta(wetFuel.recommendedDeltaLaps)} laps (
                {wetFuel.recommendedFuelKg.toFixed(1)} kg
                {wetFuel.atGameMinimum ? ", game minimum" : ""})
              </div>
            )}
          </div>
        )}
        {life.length > 0 && (
          <div>
            <div className="text-xs text-tone-500">
              Tyre life to {PUNCTURE_THRESHOLD}%
            </div>
            <div className="font-semibold text-tone-50">
              {life
                .map((c) => `${compoundInitial(c.compound)} ${c.estMaxLife}`)
                .join(" · ")}
            </div>
            <div className="text-xs text-tone-500">
              laps, projected from your stints
            </div>
          </div>
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-tone-800 pt-3 text-sm">
        {setup && (
          <button
            type="button"
            onClick={onOpenSetups}
            className="text-left text-tone-400 hover:text-tone-100"
          >
            Setup{" "}
            <b className="font-mono font-semibold text-tone-100">
              {formatSetupText(setup.setup)
                .split("\n")[0]
                .replace("Aerodynamics: ", "")}
            </b>{" "}
            from {formatShortDate(setup.data.summary.date)}
            {setup.conditions === "wet" && ", in the wet"} →
          </button>
        )}
        <button
          type="button"
          onClick={onOpenRace}
          className="ml-auto text-tone-500 hover:text-tone-100"
        >
          Full strategy →
        </button>
      </div>
    </div>
  );
}

function formatRaceTime(ms: number): string {
  const totalSeconds = Math.round(ms / 1000);
  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, "0")}`;
}

type QualiSetupChoice = "fastest" | "latest";

const QUALI_SETUP_OPTIONS: readonly SegmentedOption<QualiSetupChoice>[] = [
  { value: "fastest", label: "Fastest" },
  { value: "latest", label: "Latest" },
];

const CONDITIONS_OPTIONS: readonly SegmentedOption<SetupConditions>[] = [
  { value: "dry", label: "Dry", icon: Sun },
  { value: "wet", label: "Wet", icon: CloudRain },
];

function TrackSetupsTab({
  setups,
  conditions: requestedConditions,
  onConditionsChange,
}: {
  setups: TrackSetups;
  conditions: SetupConditions | null;
  onConditionsChange: (next: SetupConditions) => void;
}) {
  const [qualiChoice, setQualiChoice] = useState<QualiSetupChoice>("fastest");
  const [openKey, setOpenKey] = useState<string | null>(null);
  const hasBoth = setups.dry != null && setups.wet != null;
  const conditions: SetupConditions =
    requestedConditions && setups[requestedConditions]
      ? requestedConditions
      : setups.dry
        ? "dry"
        : "wet";
  const current = setups[conditions];
  if (!current) {
    return (
      <Panel>
        <EmptyState
          icon={SlidersHorizontal}
          title="No setups here yet"
          message="The game exports your own setup with each save."
        />
      </Panel>
    );
  }
  // Named only when the track has both, so a dry-only track reads as before.
  const conditionsWord = hasBoth ? `${conditions} ` : "";
  const quali =
    qualiChoice === "fastest" ? current.qualiFastest : current.qualiLatest;
  return (
    <>
      {hasBoth && (
        <SegmentedControl<SetupConditions>
          ariaLabel="Track conditions"
          options={CONDITIONS_OPTIONS}
          value={conditions}
          onChange={(next) => {
            setOpenKey(null);
            onConditionsChange(next);
          }}
          className="w-fit"
        />
      )}
      <div className={panelGridClass}>
        <SetupPanel
          kind="qualifying"
          aside={
            current.qualiLatest &&
            current.qualiFastest &&
            current.qualiLatest !== current.qualiFastest && (
              <SegmentedControl<QualiSetupChoice>
                size="sm"
                ariaLabel="Qualifying setup"
                options={QUALI_SETUP_OPTIONS}
                value={qualiChoice}
                onChange={setQualiChoice}
              />
            )
          }
        >
          {quali ? (
            <SetupSheet
              setup={quali.setup}
              title={
                <>
                  {qualiChoice === "fastest" ? "PB lap" : "Latest"}{" "}
                  <span
                    className={cn(
                      "font-mono",
                      qualiChoice === "fastest" && "text-best",
                    )}
                  >
                    {msToLapTime(quali.data.bestLapMs)}
                  </span>
                </>
              }
              meta={<SetupSessionLink use={quali} />}
            />
          ) : (
            <EmptyState
              icon={SlidersHorizontal}
              title={`No ${conditionsWord}qualifying setup yet`}
              message="Your fastest one shows here once you qualify."
            />
          )}
        </SetupPanel>
        <SetupPanel
          kind="race"
          aside={
            current.race && (
              <span className="text-xs text-tone-500">
                {current.raceIsFastest
                  ? "latest, and your fastest race lap here"
                  : "latest"}
              </span>
            )
          }
        >
          {current.race ? (
            <SetupSheet
              setup={current.race.setup}
              title={
                <>
                  Best lap{" "}
                  <span className="font-mono">
                    {msToLapTime(current.race.data.bestLapMs)}
                  </span>
                </>
              }
              meta={<SetupSessionLink use={current.race} />}
            />
          ) : (
            <EmptyState
              icon={SlidersHorizontal}
              title={`No ${conditionsWord}race setup yet`}
              message="Your latest one shows here once you race."
            />
          )}
        </SetupPanel>
      </div>
      <Panel
        title={`Every ${conditionsWord}setup you've run here`}
        hint="Newest first. Brake bias changed from the wheel doesn't count as a new setup."
      >
        <ul className="-mx-2">
          {current.history.map((group) => (
            <SetupHistoryRow
              key={group.key}
              group={group}
              isPb={group.best === current.qualiFastest}
              open={openKey === group.key}
              onOpenChange={(open) => setOpenKey(open ? group.key : null)}
            />
          ))}
        </ul>
      </Panel>
    </>
  );
}

/** "Wet · Online race · 22 Nov →", opening the session's own Setup tab the
 *  way that tab links back here. Wet is spelled out because a wet setup run
 *  in the dry (or the reverse) is the costliest mix-up on this tab. */
function SetupSessionLink({ use }: { use: TrackSetupUse }) {
  return (
    <Link
      to={`${sessionSummaryPath(use.data.summary)}?${SESSION_TAB_QUERY_PARAM}=setup`}
      className="hover:text-tone-100"
    >
      {use.conditions === "wet" && (
        <>
          <CloudRain aria-hidden className="mr-1 inline size-3 align-[-2px]" />
          Wet ·{" "}
        </>
      )}
      {use.data.summary.isOnline ? "Online" : "Practice"}{" "}
      {sessionKindLabel(use.kind).toLowerCase()} ·{" "}
      {formatShortDate(use.data.summary.date)} →
    </Link>
  );
}

/**
 * One setup in the history: when it was last used, what for, the values a
 * driver scans for (aero, diff, anti-roll bars) and its best lap. Opening it
 * shows the full sheet with Copy, so any past setup is one tap from the game.
 */
function SetupHistoryRow({
  group,
  isPb,
  open,
  onOpenChange,
}: {
  group: TrackSetupGroup;
  isPb: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const panelId = `setup-${group.key.replace(/[^0-9a-z]/gi, "-")}`;
  const lines = Object.fromEntries(
    formatSetupText(group.latest.setup)
      .split("\n")
      .map((line) => line.split(/:\s*/)),
  );
  const specs: [string, string | undefined][] = [
    ["Aero", lines.Aerodynamics],
    ["Diff", lines.Transmission],
    ["ARB", lines.Suspension?.split(" ")[1]],
  ];
  return (
    <li className="border-t border-tone-800/70 first:border-t-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => onOpenChange(!open)}
        className={cn(
          "group flex w-full flex-wrap items-baseline gap-x-5 gap-y-1 rounded-lg px-2 py-2.5 text-left text-sm transition-colors hover:bg-tone-800/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-tone-600",
          open && "bg-tone-800/50",
        )}
      >
        <span className="flex min-w-0 items-baseline gap-x-3 sm:w-56">
          <span className="shrink-0 font-medium text-tone-100">
            {formatShortDate(group.latest.data.summary.date)}
          </span>
          <span className="truncate text-tone-400">
            {group.kinds.map((k, i) => (
              <span key={k} className="whitespace-nowrap">
                {i > 0 && ", "}
                <SessionKindIcon kind={k} className="mr-1 text-tone-500" />
                {sessionKindLabel(k)}
              </span>
            ))}
          </span>
        </span>
        <span className="order-last flex basis-full flex-wrap gap-x-4 text-xs sm:order-none sm:basis-auto sm:text-sm">
          {specs.map(([label, value]) => (
            <span key={label} className="whitespace-nowrap">
              <span className="text-tone-500">{label}</span>{" "}
              <span className="font-mono text-tone-100">{value ?? "—"}</span>
            </span>
          ))}
          <span className="whitespace-nowrap text-tone-500">
            {group.sessionCount}{" "}
            {group.sessionCount === 1 ? "session" : "sessions"}
          </span>
        </span>
        <span className="ml-auto flex items-baseline gap-2">
          <span
            className={cn("font-mono", isPb ? "text-best" : "text-tone-100")}
          >
            {msToLapTime(group.best.data.bestLapMs)}
          </span>
          <SessionKindIcon
            kind={group.best.kind}
            label={`Set in ${sessionKindLabel(group.best.kind).toLowerCase()}`}
            className="text-xs text-tone-500"
          />
          <ChevronDown
            aria-hidden
            className={cn(
              "size-4 shrink-0 self-center text-tone-500 transition-transform group-hover:text-tone-300",
              open && "rotate-180",
            )}
          />
        </span>
      </button>
      {open && (
        <div
          id={panelId}
          className={cn(
            wellClass,
            "mx-2 mt-1 mb-3 p-4 transition-[opacity,translate] duration-200 ease-out starting:-translate-y-1 starting:opacity-0 sm:max-w-lg",
          )}
        >
          <SetupSheet
            setup={group.latest.setup}
            title={
              <>
                Best lap{" "}
                <span className={cn("font-mono", isPb && "text-best")}>
                  {msToLapTime(group.best.data.bestLapMs)}
                </span>
              </>
            }
            meta={<SetupSessionLink use={group.best} />}
          />
        </div>
      )}
    </li>
  );
}
