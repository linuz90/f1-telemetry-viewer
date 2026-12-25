import { useLapRecordingList } from "../hooks/useLapRecordings";

/**
 * Ends the line on which files to drop. Only Pits n' Giggles 5 records laps,
 * so only its users hear about a friend's. Mount it over the user's own data
 * alone: listing the demo's recordings downloads them.
 */
export function FriendLapsHint() {
  const { recordings } = useLapRecordingList();
  return recordings.length > 0 ? ", or a friend's .pngt laps to compare" : null;
}
