import { lazy, Suspense, type ReactNode } from "react";
import {
  Link,
  Navigate,
  Routes,
  Route,
  useLocation,
  useParams,
} from "react-router-dom";
import { Analytics } from "@vercel/analytics/react";
import { AppLogo } from "./components/AppLogo";
import { Layout } from "./components/Layout";
import { LoadingRegion } from "./components/ui/Skeleton";
import { SessionsPage } from "./pages/SessionsPage";
import { FormPage } from "./pages/FormPage";
import { TracksPage } from "./pages/TracksPage";
import { SessionPage } from "./pages/SessionPage";
import { TrackProgressPage } from "./pages/TrackProgressPage";
import { TelemetryProvider, useTelemetry } from "./context/TelemetryContext";
import { LapImportsProvider } from "./context/LapImportsContext";
import { ZipUploadScreen } from "./components/ZipUploadScreen";
import { GlobalDropZone } from "./components/GlobalDropZone";
import { LapImportDialog } from "./components/lap-telemetry/LapImportDialog";
import { PNG_VERSION_TITLE_PREFIX } from "./config/branding";
import { isLabEnabled } from "./lab/flags";
import { sessionSaveSlugs } from "./utils/deduplicateSessions";
import {
  dashboardPath,
  replaceFormulaScopeInPath,
  sessionSummaryPath,
} from "./utils/routes";

const UiDebugPage = import.meta.env.DEV
  ? lazy(() =>
      import("./pages/UiDebugPage").then((module) => ({
        default: module.UiDebugPage,
      })),
    )
  : null;

// Loaded only where the panel shows, so the default bundle carries no lab UI.
const LabPanel = isLabEnabled() ? lazy(() => import("./lab/LabPanel")) : null;

function AppRoutes() {
  const { mode, sessions, sessionsLoading, showUploadModal } = useTelemetry();
  const location = useLocation();
  const isUiDebugRoute =
    import.meta.env.DEV && location.pathname === "/ui-debug";

  if (!isUiDebugRoute && (mode === "detecting" || sessionsLoading)) {
    return (
      <div className="flex h-dvh items-center justify-center bg-canvas">
        <LoadingRegion label="Loading telemetry">
          <AppLogo className="size-8 text-tone-600 motion-safe:animate-pulse" />
        </LoadingRegion>
      </div>
    );
  }

  const needsData =
    !isUiDebugRoute && mode === "upload" && sessions.length === 0;

  return (
    <>
      <Routes>
        <Route element={<Layout />}>
          {UiDebugPage && (
            <Route
              path="ui-debug"
              element={
                <Suspense fallback={<UiDebugLoading />}>
                  <UiDebugPage />
                </Suspense>
              }
            />
          )}
          <Route index element={<DefaultScopeRedirect />} />
          <Route path="sessions/:slug" element={<SessionSlugRedirect />} />
          <Route
            path=":formulaKey"
            element={
              <ScopedFormulaRoute>
                <SessionsPage />
              </ScopedFormulaRoute>
            }
          />
          <Route
            path=":formulaKey/form"
            element={
              <ScopedFormulaRoute>
                <FormPage />
              </ScopedFormulaRoute>
            }
          />
          <Route
            path=":formulaKey/tracks"
            element={
              <ScopedFormulaRoute>
                <TracksPage />
              </ScopedFormulaRoute>
            }
          />
          <Route
            path=":formulaKey/sessions/*"
            element={
              <ScopedFormulaRoute>
                <SessionPage />
              </ScopedFormulaRoute>
            }
          />
          <Route
            path=":formulaKey/tracks/:trackId"
            element={
              <ScopedFormulaRoute>
                <TrackProgressPage />
              </ScopedFormulaRoute>
            }
          />
          <Route path="*" element={<RouteNotFound />} />
        </Route>
      </Routes>
      {(needsData || showUploadModal) && (
        <ZipUploadScreen dismissable={!needsData} />
      )}
      <GlobalDropZone />
      <LapImportDialog />
      {LabPanel && (
        <Suspense fallback={null}>
          <LabPanel />
        </Suspense>
      )}
    </>
  );
}

function UiDebugLoading() {
  return (
    <div className="flex min-h-screen items-center justify-center px-6 text-center">
      <div>
        <div className="mx-auto h-8 w-8 animate-spin rounded-full border-4 border-tone-700 border-t-cyan-400" />
        <p className="mt-3 font-mono text-xs uppercase tracking-[0.18em] text-tone-500">
          loading ui debug
        </p>
      </div>
    </div>
  );
}

function DefaultScopeRedirect() {
  const { activeFormulaKey } = useTelemetry();
  if (!activeFormulaKey) return null;
  return <Navigate to={dashboardPath(activeFormulaKey)} replace />;
}

function ScopedFormulaRoute({ children }: { children: ReactNode }) {
  const { formulaKey } = useParams<{ formulaKey: string }>();
  const location = useLocation();
  const { activeFormulaKey, formulaOptions } = useTelemetry();
  const matchedFormula = formulaOptions.find(
    (option) => option.key === formulaKey,
  );

  if (formulaKey && activeFormulaKey && formulaKey !== activeFormulaKey) {
    return (
      <Navigate
        to={`${replaceFormulaScopeInPath(location.pathname, activeFormulaKey)}${location.search}`}
        replace
      />
    );
  }

  if (!formulaKey || formulaKey !== activeFormulaKey) {
    return (
      <EmptyRouteState
        title={
          formulaKey
            ? matchedFormula
              ? `No data for ${matchedFormula.label}`
              : "Game scope not found"
            : "Formula scope missing"
        }
        description={
          formulaOptions.length > 0
            ? "Choose one of the available game scopes. Scoped URLs are intentionally strict so the data you see always matches the URL."
            : "Load telemetry files to open a scoped dashboard."
        }
      />
    );
  }

  return children;
}

/**
 * Lets other apps link a session by slug alone; the canonical URL needs its
 * formula scope. Pits n' Giggles links a recording's own save, often a
 * Just_in_case copy the list hides as a duplicate, so a hidden save resolves
 * to the row that kept it, which also claims its recordings.
 */
function SessionSlugRedirect() {
  const { slug = "" } = useParams();
  const { search } = useLocation();
  const { sessions } = useTelemetry();
  // An exact row wins: two files can share a slug, one hidden under another
  // session and one listed on its own.
  const session =
    sessions.find((entry) => entry.slug === slug) ??
    sessions.find((entry) => sessionSaveSlugs(entry).includes(slug));
  if (!session) return <RouteNotFound />;
  return <Navigate to={`${sessionSummaryPath(session)}${search}`} replace />;
}

function RouteNotFound() {
  return (
    <EmptyRouteState
      title="Page not found"
      description="This app uses scoped URLs like /f1-26, /f1-26/tracks/sakhir, and /f1-26/sessions/session-slug."
    />
  );
}

function EmptyRouteState({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  const { formulaOptions } = useTelemetry();
  return (
    <div className="flex h-full items-center justify-center px-6 text-center">
      <div className="max-w-sm">
        <h2 className="text-base font-semibold text-tone-200">{title}</h2>
        <p className="mt-2 text-sm text-tone-500">{description}</p>
        {formulaOptions.length > 0 && (
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {formulaOptions.map((option) => (
              <Link
                key={option.key}
                to={dashboardPath(option.key)}
                className="inline-flex rounded-lg bg-tone-800 px-4 py-2 text-sm font-medium text-tone-200 transition-colors hover:bg-tone-700"
              >
                {option.label}
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

const analyticsEnabled = import.meta.env.VITE_DISABLE_ANALYTICS !== "true";
const appVersion = (window as Window & { __PNG_VERSION__?: string })
  .__PNG_VERSION__;
if (appVersion) {
  document.title = `${PNG_VERSION_TITLE_PREFIX} v${appVersion}`;
}

export function App() {
  return (
    <TelemetryProvider>
      <LapImportsProvider>
        <AppRoutes />
        {analyticsEnabled && <Analytics />}
      </LapImportsProvider>
    </TelemetryProvider>
  );
}
