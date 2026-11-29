import { useQuery } from "@tanstack/react-query";
import type { TrackMapGeometry } from "../analysis/trackMap";
import { trackMapQueryOptions } from "../queries/trackMaps";

/**
 * A layout's road and furniture: undefined while it loads (or without a
 * track), null when the game data has none for this layout or it failed to
 * load.
 */
export function useTrackMap(
  track: string | undefined,
): TrackMapGeometry | null | undefined {
  const { data, isError } = useQuery({
    ...trackMapQueryOptions(track ?? ""),
    enabled: !!track,
  });
  // A road that failed to load is a layout without one, not one still loading.
  return isError ? null : data;
}
