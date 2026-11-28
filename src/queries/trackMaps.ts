import { queryOptions } from "@tanstack/react-query";
import {
  buildTrackMapGeometry,
  type TrackMapData,
  type TrackMapGeometry,
} from "../analysis/trackMap";
import { getTrackId } from "../utils/tracks";

// One chunk per layout, fetched when a page first needs that circuit's road.
const FILES = import.meta.glob<TrackMapData>("../assets/track-maps/*.json", {
  import: "default",
});

/** The road of a layout, or null where the game data has none for it. */
export function trackMapQueryOptions(track: string) {
  const id = getTrackId(track);
  return queryOptions({
    queryKey: ["track-map", id] as const,
    queryFn: async (): Promise<TrackMapGeometry | null> => {
      const load = FILES[`../assets/track-maps/${id}.json`];
      return load ? buildTrackMapGeometry(await load()) : null;
    },
    // Static data bundled with the build.
    staleTime: Infinity,
    gcTime: Infinity,
  });
}
