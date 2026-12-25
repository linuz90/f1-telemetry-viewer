import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useLocation } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { SessionSummary, TelemetrySession } from "../types/telemetry";
import {
  detectDataSource,
  fetchSessionList,
  getSessionPollIntervalMs,
  sessionDetailQueryOptions,
  telemetryKeys,
  type Mode,
  type SessionDetailQueryOptions,
} from "../queries/telemetry";
import {
  loadZipFile,
  loadJsonFiles,
  openLoadedRecordings,
  type LoadedRecordingFile,
  type LoadedSessionSummary,
} from "./zipLoader";
import { isImportedSlug } from "./lapImports";
import {
  lapRecordingKeys,
  type LapRecordingStore,
} from "../queries/lapRecordings";
import type { RecordingPairing } from "../utils/lapRecording/types";
import { deduplicateSessions } from "../utils/deduplicateSessions";
import {
  getFormulaScopeOptions,
  resolveFormulaScopeAlias,
  resolveFormulaScopeKey,
  type FormulaScopeOption,
} from "../utils/formulaScope";
import { getFormulaScopeCandidateFromPath, isRootPath } from "../utils/routes";

interface TelemetryContextValue {
  mode: Mode;
  sessions: SessionSummary[];
  sessionsLoading: boolean;
  sessionsError: string | null;
  formulaOptions: FormulaScopeOption[];
  activeFormulaKey: string | undefined;
  activeFormula: FormulaScopeOption | undefined;
  getSession: (slug: string) => Promise<TelemetrySession>;
  getSessionQueryOptions: (slug: string) => SessionDetailQueryOptions;
  loadFiles: (files: File[]) => Promise<void>;
  /** Upload-mode lap recordings plus browser imports (`LapImportsProvider`). */
  lapRecordingStore: LapRecordingStore;
  showUploadModal: boolean;
  setShowUploadModal: (show: boolean) => void;
  filesLoading: boolean;
}

const TelemetryContext = createContext<TelemetryContextValue | null>(null);

// Stable fallback so consumers memoized on `sessions` don't recompute while empty.
const EMPTY_SESSIONS: SessionSummary[] = [];

export function useTelemetry() {
  const ctx = useContext(TelemetryContext);
  if (!ctx)
    throw new Error("useTelemetry must be used within TelemetryProvider");
  return ctx;
}

export function TelemetryProvider({ children }: { children: ReactNode }) {
  const location = useLocation();
  const queryClient = useQueryClient();
  const [filesLoading, setFilesLoading] = useState(false);
  const [showUploadModal, setShowUploadModal] = useState(false);
  // Upload mode overrides whatever the startup probe detected, permanently for
  // this visit — dropping files while browsing api/demo data switches sources.
  const [uploadedSessions, setUploadedSessions] = useState<
    SessionSummary[] | null
  >(null);
  // In-memory store for upload mode
  const [sessionStore] = useState(() => new Map<string, TelemetrySession>());
  const [lapRecordingStore] = useState<LapRecordingStore>(() => new Map());

  const detectionQuery = useQuery({
    queryKey: telemetryKeys.dataSource,
    queryFn: () => detectDataSource(queryClient),
    // Detection is a one-shot startup decision. Never refetch it: a transient
    // API blip on refocus must not flip a working api-mode UI into demo mode.
    staleTime: Infinity,
    gcTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  const mode: Mode = uploadedSessions
    ? "upload"
    : (detectionQuery.data?.mode ?? "detecting");

  const sessionListQuery = useQuery({
    queryKey: telemetryKeys.sessionList,
    queryFn: () => fetchSessionList(`${import.meta.env.BASE_URL}api/sessions`),
    // Only the local API has a live filesystem behind it — demo and uploaded
    // lists are static, so background refresh is api-mode only.
    enabled: mode === "api",
    // The detection probe seeds this cache; a short freshness window stops the
    // query from re-fetching the identical payload the moment it's enabled.
    staleTime: 5_000,
    // Polling is opt-in (PnG runtime config or VITE_SESSION_POLL_INTERVAL_S).
    // TanStack pauses the interval while the tab is hidden; the focus refetch
    // below catches up as soon as the user returns.
    refetchInterval: getSessionPollIntervalMs() || false,
    // A session saved while the tab was backgrounded shows up on return even
    // with polling disabled. On refetch failure TanStack keeps the previous
    // data, so a transient blip never clobbers a working session list.
    refetchOnWindowFocus: true,
  });

  const sessions =
    uploadedSessions ??
    (mode === "api" ? sessionListQuery.data : detectionQuery.data?.sessions) ??
    EMPTY_SESSIONS;
  const sessionsLoading = uploadedSessions ? false : detectionQuery.isPending;
  // Detection already proved the API once, and refetch failures keep previous
  // data — so this only surfaces when the list truly has nothing to show.
  const sessionsError =
    mode === "api" && sessionListQuery.isError && !sessionListQuery.data
      ? sessionListQuery.error.message
      : null;

  const formulaOptions = useMemo(
    () => getFormulaScopeOptions(sessions),
    [sessions],
  );
  const isRouteRoot = isRootPath(location.pathname);
  const routeFormulaKey = getFormulaScopeCandidateFromPath(location.pathname);
  const routeFormulaKeyResolved = resolveFormulaScopeAlias(
    sessions,
    routeFormulaKey,
  );
  // Root is the only path that defaults to the newest available scope. Every
  // other URL must carry an exact first-segment scope, otherwise stale legacy
  // links or typos would quietly display data for the wrong game generation.
  // Known legacy scope aliases, such as `f1-modern`, resolve to their canonical
  // key so the route wrapper can replace the URL with `/f1-25/...`.
  const activeFormulaKey = useMemo(
    () =>
      isRouteRoot
        ? resolveFormulaScopeKey(sessions, null)
        : routeFormulaKeyResolved,
    [isRouteRoot, routeFormulaKeyResolved, sessions],
  );
  const activeFormula = useMemo(
    () => formulaOptions.find((option) => option.key === activeFormulaKey),
    [activeFormulaKey, formulaOptions],
  );

  const getSessionQueryOptions = useCallback(
    (slug: string) => sessionDetailQueryOptions(mode, slug, sessionStore),
    [mode, sessionStore],
  );

  const getSession = useCallback(
    (slug: string): Promise<TelemetrySession> =>
      queryClient.fetchQuery(getSessionQueryOptions(slug)),
    [queryClient, getSessionQueryOptions],
  );

  const loadFiles = useCallback(
    async (files: File[]) => {
      setFilesLoading(true);
      try {
        const zips = files.filter((f) => f.name.endsWith(".zip"));
        const jsons = files.filter((f) => f.name.endsWith(".json"));
        const recordings: LoadedRecordingFile[] = files
          .filter((f) => f.name.endsWith(".pngt"))
          .map((f) => ({ fileName: f.name, data: f }));
        // Loose files, all-in-one saves included, before the zips add theirs.
        const loose = await loadJsonFiles(jsons, recordings);
        // Reached with nothing loaded, or over the demo (`useLoadFiles`
        // imports lone recordings otherwise): a lap-only recording has no
        // session for its player, length and sectors, unlike an all-in-one save.
        if (
          zips.length === 0 &&
          jsons.length === 0 &&
          loose.sessions.length === 0
        ) {
          throw new Error(
            "Add the session .json with the .pngt lap recording, or drop a .zip of the whole day folder.",
          );
        }

        // Load zip(s) first, then loose files on top
        const allSessions: LoadedSessionSummary[] = [];
        const allData = new Map<string, TelemetrySession>();
        const pairings = new Map<string, RecordingPairing>();

        for (const zip of zips) {
          const result = await loadZipFile(zip);
          allSessions.push(...result.sessions);
          for (const [slug, data] of result.sessionData) {
            allData.set(slug, data);
          }
          for (const [key, pairing] of result.pairings) {
            pairings.set(key, pairing);
          }
          recordings.push(...result.recordingFiles);
        }

        allSessions.push(...loose.sessions);
        for (const [slug, data] of loose.sessionData) {
          allData.set(slug, data);
        }
        for (const [key, pairing] of loose.pairings) {
          pairings.set(key, pairing);
        }
        const openedRecordings = await openLoadedRecordings(
          recordings,
          pairings,
        );

        // Before anything on screen is replaced by an empty list.
        if (allSessions.length === 0) {
          throw new Error(
            "No sessions in there. Pick the .json or .pngt files Pits n' Giggles saves, or a .zip of them.",
          );
        }

        const deduplicatedSessions = deduplicateSessions(allSessions);
        deduplicatedSessions.sort(
          (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
        );
        const keptSlugs = new Set(deduplicatedSessions.map((s) => s.slug));

        sessionStore.clear();
        for (const [slug, data] of allData) {
          if (keptSlugs.has(slug)) {
            sessionStore.set(slug, data);
          }
        }
        // Re-uploading replaces the store, so cached upload-mode detail queries
        // (staleTime: Infinity) would otherwise keep serving the old files.
        queryClient.removeQueries({
          queryKey: telemetryKeys.sessionDetailsByMode("upload"),
        });
        // Imports belong to the browser, not to the uploaded folder.
        for (const slug of lapRecordingStore.keys()) {
          if (!isImportedSlug(slug)) lapRecordingStore.delete(slug);
        }
        for (const [slug, recording] of openedRecordings) {
          lapRecordingStore.set(slug, recording);
        }
        queryClient.removeQueries({
          queryKey: lapRecordingKeys.byMode("upload"),
        });
        setUploadedSessions(deduplicatedSessions);
      } finally {
        setFilesLoading(false);
      }
    },
    [sessionStore, lapRecordingStore, queryClient],
  );

  return (
    <TelemetryContext.Provider
      value={{
        mode,
        sessions,
        sessionsLoading,
        sessionsError,
        formulaOptions,
        activeFormulaKey,
        activeFormula,
        getSession,
        getSessionQueryOptions,
        loadFiles,
        lapRecordingStore,
        showUploadModal,
        setShowUploadModal,
        filesLoading,
      }}
    >
      {children}
    </TelemetryContext.Provider>
  );
}
