import { queryOptions } from "@tanstack/react-query";
import type { LandingLaps } from "../components/landing/landingLaps";

/** The landing page hero's two laps, in a chunk of their own. */
export const landingLapsQueryOptions = queryOptions({
  queryKey: ["landing-laps"],
  queryFn: async () => {
    const { default: data } = await import("../assets/landing/laps.json");
    // JSON types its pairs as plain arrays.
    return data as unknown as LandingLaps;
  },
  staleTime: Infinity,
});
