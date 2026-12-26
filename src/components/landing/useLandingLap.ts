import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { buildLapCoach } from "../../analysis/lapCoach";
import {
  buildLapSeries,
  ersCapacityJ,
  prepareLap,
} from "../../analysis/lapTelemetryAnalysis";
import { buildLapLine } from "../../analysis/trackMap";
import { useTrackMap } from "../../hooks/useTrackMap";
import { landingLapsQueryOptions } from "../../queries/landingLaps";
import { cockpitQueryOptions } from "../lap-telemetry/LapStage";
import { closeLine, unpackTrace } from "./landingLaps";

/** The circuit of the demo's qualifying, whose two best laps these are. */
export const LANDING_TRACK = "spielberg";
/** Coming out of Turn 3, where the ghost has just gained: where the still was
 *  taken and the lap starts. */
export const LANDING_START_M = 1420;
/** How far ahead the ghost starts its lap, in seconds: close enough to stay
 *  large on the straights, and still a gap in the slowest corner. */
const GHOST_LEAD_S = 0.35;
/** Early morning, when the way out of Turn 3 faces a low sun that shines off
 *  the asphalt. */
const LANDING_SESSION = {
  layout: LANDING_TRACK,
  timeOfDay: 7 * 60,
  weather: "Clear",
};

/** The hero's laps with their circuit and renderer; undefined until all are in. */
export function useLandingLap() {
  const { data } = useQuery(landingLapsQueryOptions);
  const { data: cockpit } = useQuery(cockpitQueryOptions(LANDING_TRACK));
  const trackMap = useTrackMap(LANDING_TRACK);
  return useMemo(() => {
    if (!data || !cockpit || !trackMap) return undefined;
    const series = buildLapSeries(
      data.laps.map(({ context, trace }) =>
        prepareLap(
          unpackTrace(trace),
          context,
          data.trackLengthM,
          data.sectorStartsM,
        ),
      ),
    );
    const { grid, trackLengthM, laps } = series;
    const lines = laps.map(({ position, yaw }) =>
      closeLine(
        buildLapLine(trackMap, grid, trackLengthM, position, yaw),
        grid,
      ),
    );
    const { track, createRenderer, interval } = cockpit;
    const [{ context }] = data.laps;
    const coach = buildLapCoach(
      series,
      lines,
      track.edges,
      ersCapacityJ(context) / 1e6,
      undefined,
      track.bankedRunoff,
    );
    // The ghost laps faster, so it would drop back at the line every time the
    // lap starts over. Its lead gives that much back on the way round.
    const [you, ghost] = laps.map(({ clock }) => clock.at(-1)!);
    const gained = (you - ghost) / trackLengthM;
    return {
      series,
      sample: (d: number) => coach.sample(d, GHOST_LEAD_S - gained * d),
      interval,
      createView: (canvas: HTMLCanvasElement) =>
        createRenderer(canvas, track, coach, {
          ...LANDING_SESSION,
          compound: context.compound,
          lapNumber: context.lapNumber,
        }),
    };
  }, [data, cockpit, trackMap]);
}

export type LandingLap = NonNullable<ReturnType<typeof useLandingLap>>;
