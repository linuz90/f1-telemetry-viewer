import type { SessionSummary } from "../types/telemetry";
import { meanPaceMs } from "../utils/stats/racePace";
import { getTrackId } from "../utils/tracks";
import { summaryKind, type SessionKind } from "./sessionKind";

/**
 * The session log groups saves the way a driver remembers them: by day, then
 * circuit, the online event (quali → race) as one block, everything offline
 * (practice quali runs, long runs, time trials) folded into one group with a
 * summary line, and saves with no player car (`isSpectator`) in a block of
 * their own, so someone else's laps never read as the driver's runs. Pure
 * model; `SessionLog` renders it.
 */

export interface SessionLogDay {
  /** YYYY-MM-DD from the save timestamp (local game-PC time, no zone). */
  key: string;
  /** The day's circuits, the one driven most recently first. */
  tracks: SessionLogTrack[];
  /** Every group in display order (`tracks` flattened). */
  groups: SessionLogGroup[];
}

export interface SessionLogTrack {
  trackId: string;
  track: string;
  /** The online event first, then the offline group, then spectator saves. */
  groups: SessionLogGroup[];
}

export interface SessionLogGroup {
  key: string;
  dayKey: string;
  trackId: string;
  track: string;
  /** Online event block or the offline practice group. */
  online: boolean;
  /** Saves with no player car, online or offline; `online` is false. */
  spectator: boolean;
  /** Newest first. */
  sessions: SessionSummary[];
  /** Largest classified field in the group (online sessions only). */
  driverCount?: number;
  /** "AI 110", "Time trial", or "Offline" for mixed difficulties. */
  offlineLabel?: string;
  counts: Record<SessionKind, number>;
  /** Best lap per kind, for the folded summary line. */
  bestMs: Partial<Record<SessionKind, number>>;
  /** Quickest long-run pace (`sessionPaceMs()`), beside its best lap. */
  longRunPaceMs?: number;
}

export function sessionDayKey(session: SessionSummary): string {
  return session.date.split("T")[0];
}

/** Best lap a log row shows: quali/TT best, or the race/long-run best lap. */
export function sessionBestLapMs(session: SessionSummary): number | undefined {
  const ms = session.bestLapTimeMs ?? session.playerRaceResult?.bestLapTimeMs;
  return ms && ms > 0 ? ms : undefined;
}

/**
 * A run's pace: `meanPaceMs()` over every lap Race Pace counts, all its
 * stints together. A long run is judged on it more than on its best lap, so
 * the log shows both. Summaries without `stintLaps` (Pits n' Giggles' own)
 * have none.
 */
export function sessionPaceMs(session: SessionSummary): number | undefined {
  const times = (session.stintLaps?.stints ?? []).flatMap((stint) =>
    stint.lapMs.filter(
      (ms, age): ms is number => ms != null && stint.counted[age],
    ),
  );
  return meanPaceMs(times) ?? undefined;
}

function offlineLabel(sessions: SessionSummary[]): string {
  const difficulties = new Set(
    sessions
      .filter((s) => summaryKind(s) !== "time-trial")
      .map((s) => s.aiDifficulty)
      .filter((d): d is number => typeof d === "number" && d > 0),
  );
  if (difficulties.size === 0) {
    return sessions.every((s) => summaryKind(s) === "time-trial")
      ? "Time trial"
      : "Offline";
  }
  return difficulties.size === 1 ? `AI ${[...difficulties][0]}` : "Offline";
}

function emptyCounts(): Record<SessionKind, number> {
  return { race: 0, "long-run": 0, qualifying: 0, "time-trial": 0 };
}

/** Sessions must already be scoped and filtered; any order. */
export function buildSessionLog(sessions: SessionSummary[]): SessionLogDay[] {
  const sorted = [...sessions].sort((a, b) => b.date.localeCompare(a.date));
  const days = new Map<string, Map<string, SessionLogGroup>>();

  for (const session of sorted) {
    const dayKey = sessionDayKey(session);
    const trackId = getTrackId(session.track);
    const spectator = session.isSpectator === true;
    const online = !spectator && session.isOnline === true;
    const groupKey = `${dayKey}::${trackId}::${
      spectator ? "spectator" : online ? "online" : "offline"
    }`;
    let groups = days.get(dayKey);
    if (!groups) {
      groups = new Map();
      days.set(dayKey, groups);
    }
    let group = groups.get(groupKey);
    if (!group) {
      group = {
        key: groupKey,
        dayKey,
        trackId,
        track: session.track,
        online,
        spectator,
        sessions: [],
        counts: emptyCounts(),
        bestMs: {},
      };
      groups.set(groupKey, group);
    }
    group.sessions.push(session);
    const kind = summaryKind(session);
    group.counts[kind] += 1;
    const best = sessionBestLapMs(session);
    if (best && (group.bestMs[kind] == null || best < group.bestMs[kind]!)) {
      group.bestMs[kind] = best;
    }
    const pace = kind === "long-run" ? sessionPaceMs(session) : undefined;
    if (pace && (group.longRunPaceMs == null || pace < group.longRunPaceMs)) {
      group.longRunPaceMs = pace;
    }
    if (session.isOnline === true) {
      group.driverCount = Math.max(
        group.driverCount ?? 0,
        session.classifiedDriverCount ?? 0,
      );
    }
  }

  return [...days.entries()].map(([key, groups]) => {
    const tracks = new Map<string, SessionLogTrack>();
    // Groups arrive newest first, so each circuit's first group dates it.
    const list = [...groups.values()].sort((a, b) =>
      b.sessions[0].date.localeCompare(a.sessions[0].date),
    );
    for (const group of list) {
      if (!group.online && !group.spectator) {
        group.offlineLabel = offlineLabel(group.sessions);
      }
      let track = tracks.get(group.trackId);
      if (!track) {
        track = { trackId: group.trackId, track: group.track, groups: [] };
        tracks.set(group.trackId, track);
      }
      track.groups.push(group);
    }
    // The online event leads its circuit; spectator saves close it.
    const rank = (group: SessionLogGroup) =>
      group.online ? 0 : group.spectator ? 2 : 1;
    for (const track of tracks.values()) {
      track.groups.sort((a, b) => rank(a) - rank(b));
    }
    const trackList = [...tracks.values()];
    return {
      key,
      tracks: trackList,
      groups: trackList.flatMap((track) => track.groups),
    };
  });
}

/** The log flattened in display order, for ‹ › stepping on session pages. */
export function sessionLogOrder(days: SessionLogDay[]): SessionSummary[] {
  return days.flatMap((day) => day.groups.flatMap((group) => group.sessions));
}
