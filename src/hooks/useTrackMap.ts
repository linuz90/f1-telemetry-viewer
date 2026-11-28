import { useQuery } from "@tanstack/react-query";
import type { TrackMapGeometry } from "../analysis/trackMap";
import { trackMapQueryOptions } from "../queries/trackMaps";

/**
 * A layout's road and furniture: undefined while it loads (or without a
 * track), null when the game data has none for this layout.
 */
export function useTrackMap(
  track: string | undefined,
): TrackMapGeometry | null | undefined {
  const { data } = useQuery({
    ...trackMapQueryOptions(track ?? ""),
    enabled: !!track,
  });
  return data;
}
