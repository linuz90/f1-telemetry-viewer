import { cardSurface } from "../ui/surfaces";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { ChevronRight, Eye } from "lucide-react";
import type {
  SessionLogDay,
  SessionLogGroup,
  SessionLogTrack,
} from "../../analysis/sessionLog";
import { sessionBestLapMs, sessionPaceMs } from "../../analysis/sessionLog";
import { sessionRowLabel, summaryKind } from "../../analysis/sessionKind";
import type { SessionSummary } from "../../types/telemetry";
import { compoundInitial } from "../../constants/compounds";
import { getCompoundColor, getCompoundTextColor } from "../../utils/colors";
import { getTrackDisplayName } from "../../utils/tracks";
import { msToLapTime } from "../../utils/format";
import { sessionSummaryPath } from "../../utils/routes";
import { cn } from "../../utils/cn";
import { sessionSaveSlugs } from "../../utils/deduplicateSessions";
import { SessionKindIcon } from "../SessionKindIcon";
import { TrackFlag } from "../TrackFlag";
import { RecordedLapsIcon } from "../lap-telemetry/RecordedLapsIcon";
import { SessionResult } from "./SessionResult";
import {
  formatDayLabel,
  offlineGroupLabel,
  offlineGroupSummary,
  sessionClock,
  sessionCompounds,
  sessionLapCount,
  sessionResult,
} from "./sessionFormat";

const DAYS_PER_PAGE = 14;
/** A practice group folds behind its summary line from this many sessions;
 *  fewer read faster as rows, and a lone session is just its row. */
const OFFLINE_FOLD_FROM = 5;
/** Days shown per history entry, so Back returns to a log as long as it was. */
const visibleDaysByEntry = new Map<string, number>();

const ROW_GRID =
  "grid grid-cols-[3.25rem_1fr_auto_1rem] items-center gap-x-3 gap-y-0.5 md:grid-cols-[6rem_9rem_10rem_6.5rem_1fr_1rem]";

function CompoundDots({ compounds }: { compounds: string[] }) {
  return (
    <span className="inline-flex gap-0.5">
      {compounds.map((compound, i) => (
        <span
          key={i}
          title={compound}
          className="grid size-4 place-items-center rounded-full text-[9px] font-bold"
          style={{
            backgroundColor: getCompoundColor(compound),
            color: getCompoundTextColor(compound),
          }}
        >
          {compoundInitial(compound)}
        </span>
      ))}
    </span>
  );
}

function SessionLogRow({
  session,
  isPb,
}: {
  session: SessionSummary;
  isPb: boolean;
}) {
  const spectator = session.isSpectator === true;
  const result = spectator ? null : sessionResult(session);
  const best = sessionBestLapMs(session);
  const compounds = sessionCompounds(session);
  const laps = sessionLapCount(session);
  // A long run has no result; its pace says more than its best lap, so the
  // result cell carries it and the row shows both.
  const pace =
    !spectator && summaryKind(session) === "long-run"
      ? sessionPaceMs(session)
      : undefined;
  return (
    <Link
      to={sessionSummaryPath(session)}
      className={cn(
        ROW_GRID,
        "border-t border-tone-800/70 px-4 py-2.5 text-sm first:border-t-0 hover:bg-tone-800/50",
      )}
    >
      <span className="text-xs text-tone-500 tabular-nums">
        {sessionClock(session)}
      </span>
      <span className="text-tone-100">
        <SessionKindIcon
          kind={summaryKind(session)}
          className="mr-1.5 text-tone-500"
        />
        {sessionRowLabel(session)}
      </span>
      <span className="col-start-2 row-start-2 md:col-start-auto md:row-start-auto">
        {result ? (
          <SessionResult result={result} />
        ) : spectator ? (
          // Whose time the best lap is, since it is not yours.
          best &&
          session.spectatedDriver && (
            <span className="block truncate text-tone-400">
              {session.spectatedDriver}
            </span>
          )
        ) : pace ? (
          <span className="whitespace-nowrap text-tone-500">
            Pace{" "}
            <span className="font-mono text-tone-200 tabular-nums">
              {msToLapTime(pace)}
            </span>
          </span>
        ) : isPb ? (
          <span className="rounded px-1 text-[11px] text-best ring-1 ring-best/40">
            PB
          </span>
        ) : null}
      </span>
      <span
        className={cn(
          "text-right font-mono text-sm tabular-nums md:text-left",
          isPb ? "text-best" : spectator ? "text-tone-400" : "text-tone-200",
        )}
      >
        {best ? msToLapTime(best) : ""}
      </span>
      <span className="col-start-3 row-start-2 flex items-center justify-end gap-1.5 text-xs text-tone-500 md:col-start-auto md:row-start-auto md:justify-start">
        {laps > 0 && `${laps} lap${laps === 1 ? "" : "s"}`}
        {compounds.length > 0 && <CompoundDots compounds={compounds} />}
        <RecordedLapsIcon sessionSlugs={sessionSaveSlugs(session)} />
      </span>
      <ChevronRight
        aria-hidden
        className="col-start-4 row-span-2 row-start-1 size-3.5 text-tone-600 md:col-start-auto md:row-span-1 md:row-start-auto"
      />
    </Link>
  );
}

function OnlineGroup({
  group,
  isPb,
}: {
  group: SessionLogGroup;
  isPb: (s: SessionSummary) => boolean;
}) {
  return (
    // The active-tinted ring sets online events apart from practice.
    <div
      className={cn(cardSurface, "overflow-hidden rounded-xl ring-active/25")}
    >
      <div className="px-4 pt-2.5 pb-1 text-xs font-medium text-active">
        Online{group.driverCount ? ` · ${group.driverCount} drivers` : ""}
      </div>
      {group.sessions.map((session) => (
        <SessionLogRow
          key={session.slug}
          session={session}
          isPb={isPb(session)}
        />
      ))}
    </div>
  );
}

/** Saves with no player car: someone else's laps, kept apart from yours and
 *  never marked as a PB. Its header mirrors the online card's, quieter, so a
 *  log of mostly spectated sessions stays calm. */
function SpectatorGroup({ group }: { group: SessionLogGroup }) {
  const online = group.sessions.some((s) => s.isOnline);
  return (
    <div className={cn(cardSurface, "overflow-hidden rounded-xl")}>
      <div className="flex items-center gap-1.5 px-4 pt-2.5 pb-1 text-xs font-medium text-tone-500">
        <Eye aria-hidden className="size-3.5" />
        <span>
          Spectator
          {online && " · Online"}
          {online && group.driverCount ? ` · ${group.driverCount} drivers` : ""}
        </span>
      </div>
      {group.sessions.map((session) => (
        <SessionLogRow key={session.slug} session={session} isPb={false} />
      ))}
    </div>
  );
}

function OfflineGroup({
  group,
  isPb,
  defaultOpen,
}: {
  group: SessionLogGroup;
  isPb: (s: SessionSummary) => boolean;
  defaultOpen: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const newest = group.sessions[0];
  const oldest = group.sessions[group.sessions.length - 1];
  const span =
    newest === oldest
      ? sessionClock(newest)
      : `${sessionClock(oldest)}–${sessionClock(newest)}`;
  const hasPb = group.sessions.some(isPb);
  return (
    <div className={cn(cardSurface, "overflow-hidden rounded-xl")}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="grid w-full grid-cols-[1fr_1rem] items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-tone-800/50 md:grid-cols-[6rem_9rem_1fr_1rem]"
      >
        <span className="text-xs whitespace-nowrap text-tone-500 tabular-nums max-md:hidden">
          {span}
        </span>
        <span className="text-tone-400 max-md:hidden">
          {offlineGroupLabel(group)}
        </span>
        <span className="text-tone-400">
          <span className="md:hidden">{span} · </span>
          {offlineGroupSummary(group).map((part, i) => (
            <span key={part.label}>
              {i > 0 && " · "}
              {/* Keeps the glyph on the line of the count it labels. */}
              <span className="whitespace-nowrap">
                <SessionKindIcon
                  kind={part.kind}
                  className="mr-1 text-tone-500"
                />
                {part.label}
              </span>
              {part.pace && (
                <>
                  , {part.pace.several ? "best pace" : "pace"}{" "}
                  <b className="font-mono font-medium text-tone-100">
                    {msToLapTime(part.pace.ms)}
                  </b>
                </>
              )}
              {part.bestMs && (
                <>
                  , {part.pace ? "best lap" : "best"}{" "}
                  <b
                    className={cn(
                      "font-mono font-medium",
                      hasPb && part.label.includes("quali")
                        ? "text-best"
                        : "text-tone-100",
                    )}
                  >
                    {msToLapTime(part.bestMs)}
                  </b>
                </>
              )}
            </span>
          ))}
        </span>
        <ChevronRight
          aria-hidden
          className={cn(
            "size-3.5 text-tone-600 transition-transform",
            open && "rotate-90",
          )}
        />
      </button>
      {open &&
        group.sessions.map((session) => (
          <SessionLogRow
            key={session.slug}
            session={session}
            isPb={isPb(session)}
          />
        ))}
    </div>
  );
}

function TrackName({ track }: { track: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 font-medium text-tone-200">
      <TrackFlag track={track} />
      {getTrackDisplayName(track)}
    </span>
  );
}

function TrackGroups({
  track,
  isPb,
  expandOffline,
}: {
  track: SessionLogTrack;
  isPb: (s: SessionSummary) => boolean;
  expandOffline: boolean;
}) {
  return (
    <div className="space-y-2">
      {track.groups.map((group) =>
        group.spectator ? (
          <SpectatorGroup key={group.key} group={group} />
        ) : group.online ? (
          <OnlineGroup key={group.key} group={group} isPb={isPb} />
        ) : group.sessions.length === 1 ? (
          <div
            key={group.key}
            className={cn(cardSurface, "overflow-hidden rounded-xl")}
          >
            <SessionLogRow
              session={group.sessions[0]}
              isPb={isPb(group.sessions[0])}
            />
          </div>
        ) : (
          <OfflineGroup
            key={`${group.key}:${expandOffline}`}
            group={group}
            isPb={isPb}
            defaultOpen={
              expandOffline || group.sessions.length < OFFLINE_FOLD_FROM
            }
          />
        ),
      )}
    </div>
  );
}

/**
 * The session log: days newest first, split by circuit, each circuit's online
 * event as one block, its offline runs in a practice group (open under
 * `OFFLINE_FOLD_FROM` sessions, a lone session as its plain row), and saves
 * with no player car in a spectator block.
 * Renders a couple of weeks at a time and keeps growing as you scroll.
 * `expandOffline` opens the practice groups, for a log already filtered to one
 * kind of session.
 */
export function SessionLog({
  days,
  isPb,
  expandOffline = false,
}: {
  days: SessionLogDay[];
  isPb: (session: SessionSummary) => boolean;
  expandOffline?: boolean;
}) {
  const location = useLocation();
  const [visible, setVisible] = useState(
    () => visibleDaysByEntry.get(location.key) ?? DAYS_PER_PAGE,
  );
  const sentinel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    visibleDaysByEntry.set(location.key, visible);
  }, [location.key, visible]);

  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) setVisible((v) => v + DAYS_PER_PAGE);
      },
      { rootMargin: "600px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [days.length, visible]);

  const shown = days.slice(0, visible);
  return (
    <div className="space-y-6">
      <div className={cn(ROW_GRID, "px-4 text-xs text-tone-500 max-md:hidden")}>
        <span>Time</span>
        <span>Session</span>
        <span>Result</span>
        <span>Best lap</span>
        <span>Details</span>
        <span />
      </div>
      {shown.map((day) => {
        // A one-circuit day names it in the day header; a day across several
        // gives each circuit its own heading over its sessions.
        const single = day.tracks.length === 1 ? day.tracks[0] : undefined;
        return (
          <section key={day.key}>
            <h3 className="mb-2 flex items-baseline gap-2 border-b border-tone-800 px-0.5 pb-2 text-sm">
              <b className="font-semibold text-tone-50">
                {formatDayLabel(day.key)}
              </b>
              {single && <TrackName track={single.track} />}
            </h3>
            {single ? (
              <TrackGroups
                track={single}
                isPb={isPb}
                expandOffline={expandOffline}
              />
            ) : (
              <div className="space-y-5">
                {day.tracks.map((track) => (
                  <div key={track.trackId}>
                    <h4 className="mb-1.5 px-0.5 text-sm">
                      <TrackName track={track.track} />
                    </h4>
                    <TrackGroups
                      track={track}
                      isPb={isPb}
                      expandOffline={expandOffline}
                    />
                  </div>
                ))}
              </div>
            )}
          </section>
        );
      })}
      {visible < days.length ? (
        <div ref={sentinel} className="py-6 text-center text-xs text-tone-500">
          Loading older days…
        </div>
      ) : (
        days.length > 0 && (
          <p className="py-4 text-center text-xs text-tone-600">
            That's every session in this scope.
          </p>
        )
      )}
    </div>
  );
}
