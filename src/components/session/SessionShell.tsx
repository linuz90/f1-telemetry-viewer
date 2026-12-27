import { lazy, Suspense, useEffect, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
} from "lucide-react";
import type { SessionSummary, TelemetrySession } from "../../types/telemetry";
import { useTelemetry } from "../../context/TelemetryContext";
import { useScopedSessions, useSessionLog } from "../../hooks/useSessionLog";
import {
  sessionRowLabel,
  summaryKind,
  type SessionKind,
} from "../../analysis/sessionKind";
import { sessionBestLapMs, sessionDayKey } from "../../analysis/sessionLog";
import { LAPS_QUERY_PARAM } from "../../analysis/lapTelemetrySelection";
import { sessionSaveSlugs } from "../../utils/deduplicateSessions";
import { useSessionRecording } from "../../hooks/useLapRecordings";
import { SESSION_TAB_QUERY_PARAM } from "../../constants/routes";
import { getTrackDisplayName, getTrackId } from "../../utils/tracks";
import { formatSessionType, msToLapTime } from "../../utils/format";
import {
  dashboardPath,
  sessionSummaryPath,
  trackPath,
  trackTabForSessionType,
} from "../../utils/routes";
import { cn } from "../../utils/cn";
import { pageClass } from "../ui/page";
import { Breadcrumb } from "../ui/PageHeader";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuLinkItem,
  MenuPopup,
  MenuTrigger,
} from "../ui/Menu";
import { TrackFlag } from "../TrackFlag";
import {
  PAGE_TAB_BAR_ID,
  PAGE_TAB_PANEL_ID,
  pageTabBarClass,
  pageTabListClass,
  pageTabPanelClass,
  revealPageTabBar,
  type PageTabKey,
} from "../ui/pageTabs";
import { PageTab } from "../ui/PageTab";
import { SessionKindIcon } from "../SessionKindIcon";
import {
  LAP_TELEMETRY_ENTRY,
  LapTelemetryFrame,
} from "../lap-telemetry/LapTelemetryFrame";
import { ReplayLoading } from "../session-replay/ReplayLoading";
import {
  formatDayLabel,
  sessionClock,
  sessionResult,
} from "../sessions/sessionFormat";

const openReplay = () => import("../session-replay/SessionReplay");
const SessionReplay = lazy(openReplay);

/**
 * The replay's window while its page still loads, so a reload or a shared link
 * opens straight into it instead of flashing the page first.
 */
export function SessionReplayLoading({ summary }: { summary: SessionSummary }) {
  useEffect(() => {
    openReplay().catch(() => {});
  }, []);
  return (
    <LapTelemetryFrame
      track={summary.track}
      replay
      detail={`${titleLabel(summary, summaryKind(summary), summary.sessionType)} replay`}
    >
      <ReplayLoading track={summary.track} />
    </LapTelemetryFrame>
  );
}

export interface SessionTab<K extends PageTabKey = PageTabKey> {
  key: K;
  label: string;
}

// A host's own view of the same save, e.g. Pits n' Giggles' Legacy View
// (`/legacy/{slug}`), linked from every session page when both are set.
const EXTERNAL_LINK_TEMPLATE = import.meta.env.VITE_EXTERNAL_LINK_TEMPLATE as
  | string
  | undefined;
const EXTERNAL_LINK_LABEL = import.meta.env.VITE_EXTERNAL_LINK_LABEL as
  | string
  | undefined;

/**
 * The open tab lives in `?tab=` so a tab can be linked and survives reloads.
 * A lap selection (`?laps=`) without a tab is a link into Lap telemetry, the
 * only tab that reads it.
 */
export function useSessionTab<K extends PageTabKey>(
  tabs: readonly SessionTab<K>[],
): [K, (tab: K) => void] {
  const [params, setParams] = useSearchParams();
  const hasLapRefs =
    params.has(LAPS_QUERY_PARAM) && tabs.some((t) => t.key === "lap-telemetry");
  const requested = (params.get(SESSION_TAB_QUERY_PARAM) ??
    (hasLapRefs ? "lap-telemetry" : null)) as K | null;
  const active = tabs.some((t) => t.key === requested)
    ? requested!
    : tabs[0].key;
  const setTab = (tab: K) => {
    const next = new URLSearchParams(params);
    // The first tab drops `?tab=` unless a lap selection would then reopen
    // Lap telemetry.
    if (tab === tabs[0].key && !hasLapRefs)
      next.delete(SESSION_TAB_QUERY_PARAM);
    else next.set(SESSION_TAB_QUERY_PARAM, tab);
    // Lap telemetry opens over the page, so Back and its Exit close it.
    if (tab === "lap-telemetry") {
      setParams(next, { state: LAP_TELEMETRY_ENTRY });
      return;
    }
    revealPageTabBar();
    setParams(next, { replace: true });
  };
  return [active, setTab];
}

function titleLabel(
  summary: SessionSummary | undefined,
  kind: SessionKind,
  type: string,
): string {
  if (kind === "long-run") return "Long run";
  if (kind === "time-trial") return "Time trial";
  if (kind === "race") return summary ? sessionRowLabel(summary) : "Race";
  return formatSessionType(type);
}

function DaySwitcher({
  current,
  sessions,
}: {
  current: string;
  sessions: SessionSummary[];
}) {
  if (sessions.length < 2) return null;
  const online = sessions.filter((s) => s.isOnline);
  const offline = sessions.filter((s) => !s.isOnline);
  const row = (session: SessionSummary) => {
    const result = sessionResult(session);
    const best = sessionBestLapMs(session);
    return (
      <MenuLinkItem
        key={session.slug}
        render={<Link to={sessionSummaryPath(session)} />}
        aria-current={session.slug === current ? "page" : undefined}
        className="items-baseline justify-between gap-6 text-sm text-tone-200"
      >
        <span>
          <SessionKindIcon
            kind={summaryKind(session)}
            className="mr-1.5 text-tone-500"
          />
          {sessionRowLabel(session)}
        </span>
        <span className="text-xs text-tone-400 tabular-nums">
          {result ? (
            <b className="font-semibold text-tone-100">{result.main}</b>
          ) : best ? (
            <span className="font-mono">{msToLapTime(best)}</span>
          ) : null}{" "}
          · {sessionClock(session)}
        </span>
      </MenuLinkItem>
    );
  };
  return (
    <Menu>
      <MenuTrigger
        aria-label="Other sessions that day"
        className="grid size-7 place-items-center rounded-lg text-tone-500 outline-none hover:bg-tone-900 hover:text-tone-100 focus-visible:ring-1 focus-visible:ring-tone-600"
      >
        <ChevronDown aria-hidden className="size-4" />
      </MenuTrigger>
      <MenuPopup className="w-80" aria-label="Other sessions that day">
        {online.length > 0 && (
          <MenuGroup>
            <MenuGroupLabel>Online</MenuGroupLabel>
            {online.map(row)}
          </MenuGroup>
        )}
        {offline.length > 0 && (
          <MenuGroup>
            <MenuGroupLabel className="pt-2">Practice</MenuGroupLabel>
            {offline.map(row)}
          </MenuGroup>
        )}
      </MenuPopup>
    </Menu>
  );
}

/**
 * Header, navigation and tabs shared by every session page. ‹ › and J/K step
 * through the session log as the user filtered it (falling back to the whole
 * scope when this session is filtered out); the title's ▾ lists that day's
 * sessions at the track; the event strip links an online quali and race.
 */
export function SessionShell<K extends PageTabKey>({
  session,
  slug,
  kind,
  tabs,
  activeTab,
  onTabChange,
  actions,
  children,
}: {
  session: TelemetrySession;
  slug: string;
  kind: SessionKind;
  tabs: readonly SessionTab<K>[];
  activeTab: K;
  onTabChange: (tab: K) => void;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  const { activeFormulaKey } = useTelemetry();
  const scoped = useScopedSessions();
  const { order } = useSessionLog();
  const summary = scoped.find(
    (s) => s.slug === slug || sessionSaveSlugs(s).includes(slug),
  );
  const info = session["session-info"];
  const trackId = getTrackId(summary?.track ?? String(info["track-id"]));
  const trackName = summary?.track ?? String(info["track-id"]);
  const dayKey = summary ? sessionDayKey(summary) : "";

  const list = order.some((s) => s.slug === summary?.slug) ? order : scoped;
  const index = list.findIndex((s) => s.slug === summary?.slug);
  const newer = index > 0 ? list[index - 1] : undefined;
  const older = index >= 0 ? list[index + 1] : undefined;

  // Lap telemetry covers this page, so J and K must not switch it underneath.
  const [params, setParams] = useSearchParams();
  const replay = params.get(SESSION_TAB_QUERY_PARAM) === "replay";
  // A deduplicated sibling can be a different start of the same race.
  const { recording, manifest, pending, failed } = useSessionRecording([slug], {
    anyLaps: true,
  });
  // Its code loads beside the recording, not after it.
  useEffect(() => {
    if (replay) openReplay().catch(() => {});
  }, [replay]);
  const covered = replay || activeTab === "lap-telemetry";
  useEffect(() => {
    if (covered) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (
        target.closest(
          "input, textarea, select, [contenteditable], [role=combobox], [role=dialog]",
        ) ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey
      )
        return;
      if (event.key === "k" && newer) navigate(sessionSummaryPath(newer));
      if (event.key === "j" && older) navigate(sessionSummaryPath(older));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [covered, navigate, newer, older]);

  const daySessions = scoped.filter(
    (s) => sessionDayKey(s) === dayKey && getTrackId(s.track) === trackId,
  );
  const event = summary?.isOnline
    ? daySessions.filter((s) => s.isOnline).reverse()
    : [];

  const drivers = session["classification-data"]?.length ?? 0;
  const meta = [
    summary?.isOnline
      ? "Online"
      : kind === "time-trial"
        ? "Hot laps"
        : summary?.aiDifficulty
          ? `Practice vs AI ${summary.aiDifficulty}`
          : "Offline",
    kind !== "time-trial" && drivers > 1 ? `${drivers} drivers` : null,
    (kind === "race" || kind === "long-run") && info["total-laps"]
      ? kind === "long-run"
        ? `${summary?.playerRaceResult?.playerLaps ?? "?"} of ${info["total-laps"]} laps`
        : `${info["total-laps"]} laps`
      : null,
    summary ? sessionClock(summary) : null,
    [
      info.weather,
      info["track-temperature"] ? `track ${info["track-temperature"]}°C` : null,
    ]
      .filter(Boolean)
      .join(", ") || null,
  ].filter(Boolean);

  const navButton = (
    target: SessionSummary | undefined,
    direction: "newer" | "older",
  ) => (
    <button
      type="button"
      disabled={!target}
      onClick={() => target && navigate(sessionSummaryPath(target))}
      title={
        target
          ? `${direction === "newer" ? "Newer" : "Older"}: ${sessionRowLabel(target)}, ${formatDayLabel(sessionDayKey(target))} ${sessionClock(target)} (${direction === "newer" ? "K" : "J"})`
          : undefined
      }
      className="grid size-8 place-items-center rounded-lg text-tone-200 ring-1 ring-tone-800 transition-colors hover:bg-tone-900 disabled:cursor-default disabled:opacity-35"
    >
      {direction === "newer" ? (
        <ChevronLeft className="size-4" />
      ) : (
        <ChevronRight className="size-4" />
      )}
    </button>
  );

  const trackLink = (className?: string) =>
    activeFormulaKey && (
      <Link
        to={trackPath(
          activeFormulaKey,
          trackId,
          kind === "time-trial"
            ? "time-trial"
            : kind === "qualifying"
              ? trackTabForSessionType(info["session-type"])
              : "overview",
        )}
        className={cn(
          "ml-auto shrink-0 text-sm whitespace-nowrap text-tone-500 hover:text-tone-100",
          className,
        )}
      >
        {getTrackDisplayName(trackName)} track page →
      </Link>
    );
  // Quali/race pills or page actions get a row of their own, with the track
  // link beside them; without them the link sits at the end of the tabs on
  // wider screens and keeps its own row on phones, where the tabs need the
  // width.
  const hasStrip = event.length > 1 || actions != null;

  return (
    <div className={pageClass}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <Breadcrumb to={dashboardPath(activeFormulaKey)} label="Sessions">
            {dayKey && formatDayLabel(dayKey)}
          </Breadcrumb>
          <div className="mt-1 flex items-center gap-1.5">
            <h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight text-tone-50 sm:text-[1.75rem]">
              <TrackFlag track={trackName} size="medium" />
              {getTrackDisplayName(trackName)}{" "}
              {titleLabel(summary, kind, info["session-type"])}
            </h1>
            {summary && (
              <DaySwitcher current={summary.slug} sessions={daySessions} />
            )}
          </div>
          <p className="mt-1 text-sm text-tone-500">{meta.join(" · ")}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5 pt-5">
          {summary && EXTERNAL_LINK_TEMPLATE && EXTERNAL_LINK_LABEL && (
            <a
              href={EXTERNAL_LINK_TEMPLATE.replace("{slug}", summary.slug)}
              target="_blank"
              rel="noopener noreferrer"
              title={EXTERNAL_LINK_LABEL}
              className="mr-1.5 flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs text-tone-400 ring-1 ring-tone-800 transition-colors hover:bg-tone-900 hover:text-tone-100 max-sm:w-8 max-sm:justify-center max-sm:px-0"
            >
              <ExternalLink className="size-3.5 shrink-0" />
              <span className="max-sm:sr-only">{EXTERNAL_LINK_LABEL}</span>
            </a>
          )}
          {navButton(newer, "newer")}
          {navButton(older, "older")}
        </div>
      </div>

      {hasStrip ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {event.length > 1 &&
            event.map((s) => {
              const result = sessionResult(s);
              const isCurrent = s.slug === summary?.slug;
              return (
                <Link
                  key={s.slug}
                  to={sessionSummaryPath(s)}
                  className={cn(
                    "rounded-lg px-2.5 py-1 text-xs ring-1",
                    isCurrent
                      ? "text-tone-50 ring-active/50"
                      : "text-tone-400 ring-tone-800 hover:text-tone-100",
                  )}
                >
                  <SessionKindIcon kind={summaryKind(s)} className="mr-1" />
                  {summaryKind(s) === "race" ? "Race" : "Quali"}{" "}
                  {result && (
                    <b className="font-semibold text-tone-50">{result.main}</b>
                  )}
                  {summaryKind(s) === "qualifying" && sessionBestLapMs(s) && (
                    <span className="font-mono">
                      {" "}
                      · {msToLapTime(sessionBestLapMs(s)!)}
                    </span>
                  )}
                </Link>
              );
            })}
          {actions}
          {trackLink()}
        </div>
      ) : (
        <div className="mt-3 flex sm:hidden">{trackLink()}</div>
      )}

      <div
        id={PAGE_TAB_BAR_ID}
        className={cn(
          "mt-1 flex items-start gap-4 border-b border-tone-800",
          pageTabBarClass,
        )}
      >
        <div role="tablist" className={cn("min-w-0 flex-1", pageTabListClass)}>
          {tabs.map((tab) => [
            tab.key === "lap-telemetry" && recording && (
              <PageTab
                key="replay"
                tab="replay"
                selected={replay}
                onSelect={() => {
                  const next = new URLSearchParams(params);
                  next.set(SESSION_TAB_QUERY_PARAM, "replay");
                  setParams(next, { state: LAP_TELEMETRY_ENTRY });
                }}
              >
                Replay
              </PageTab>
            ),
            <PageTab
              key={tab.key}
              tab={tab.key}
              selected={!replay && tab.key === activeTab}
              onSelect={() => onTabChange(tab.key)}
            >
              {tab.label}
            </PageTab>,
          ])}
        </div>
        {!hasStrip && trackLink("max-sm:hidden")}
      </div>
      <div
        id={PAGE_TAB_PANEL_ID}
        className={cn("mt-5 space-y-5", pageTabPanelClass)}
      >
        {replay ? (
          <LapTelemetryFrame
            track={trackName}
            replay
            detail={`${titleLabel(summary, kind, info["session-type"])} replay`}
          >
            {pending ? (
              <ReplayLoading track={trackName} />
            ) : manifest ? (
              <Suspense fallback={<ReplayLoading track={trackName} />}>
                <SessionReplay
                  key={manifest.id}
                  session={session}
                  manifest={manifest}
                />
              </Suspense>
            ) : (
              <p className="py-6 text-sm text-tone-400">
                {failed
                  ? "Could not open this recording."
                  : "Replay needs the .pngt recording from this save."}
              </p>
            )}
          </LapTelemetryFrame>
        ) : (
          children
        )}
      </div>
    </div>
  );
}
