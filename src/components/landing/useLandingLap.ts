import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { buildLapCoach } from "../../analysis/lapCoach";
import {
  buildLapSeries,
  prepareLap,
} from "../../analysis/lapTelemetryAnalysis";
import { buildLapLine } from "../../analysis/trackMap";
import { useTelemetry } from "../../context/TelemetryContext";
import { useTrackMap } from "../../hooks/useTrackMap";
import {
  lapRecordingManifestQueryOptions,
  lapTraceQueryOptions,
} from "../../queries/lapRecordings";
import { cockpitQueryOptions } from "../lap-telemetry/LapStage";

/** The hero's circuit: its reference lap ships with the app and has a line. */
export const LANDING_TRACK = "imola";
/** Climbing out of Acque Minerali: where the still was taken and the lap
 *  starts. */
export const LANDING_START_M = 3090;
/** How far ahead the ghost runs, in seconds: close enough to fill the view on
 *  the straights, and still a gap in the slowest corner. */
const GHOST_LEAD_S = 0.35;
/** Just after sunrise, when that climb and the straight after it face the sun
 *  and it shines off the asphalt. */
export const LANDING_SESSION = {
  layout: LANDING_TRACK,
  timeOfDay: 7.1 * 60,
  weather: "Clear",
  compound: "Soft",
};

/** The reference lap has no battery, so this only satisfies the model. */
const BATTERY_MJ = 4;

/** The hero's lap with its circuit and renderer; undefined until all are in. */
export function useLandingLap() {
  const { mode, lapRecordingStore } = useTelemetry();
  const slug = `reference:${LANDING_TRACK}`;
  const { data: manifest } = useQuery(
    lapRecordingManifestQueryOptions(mode, slug, lapRecordingStore),
  );
  const { data: trace } = useQuery(
    lapTraceQueryOptions(mode, slug, 0, 1, lapRecordingStore),
  );
  const { data: cockpit } = useQuery(cockpitQueryOptions(LANDING_TRACK));
  const trackMap = useTrackMap(LANDING_TRACK);
  return useMemo(() => {
    const [driver] = manifest?.drivers ?? [];
    const [lap] = driver?.laps ?? [];
    if (!lap?.lapTime || !manifest?.trackLengthM) return undefined;
    if (!trace || !cockpit || !trackMap) return undefined;
    const series = buildLapSeries([
      prepareLap(
        trace,
        {
          key: slug,
          driverName: driver.name,
          isPlayer: false,
          sessionType: manifest.type,
          lapNumber: lap.lapNumber,
          lapTimeMs: lap.lapTime,
        },
        manifest.trackLengthM,
      ),
    ]);
    const [you] = series.laps;
    const line = buildLapLine(
      trackMap,
      series.grid,
      series.trackLengthM,
      you.position,
      you.yaw,
    );
    const { track, createRenderer, interval } = cockpit;
    // The ghost is this same lap, driven a moment earlier. Only the road needs
    // it: `series` keeps the one lap, so the HUD compares it with nothing.
    const coach = buildLapCoach(
      { ...series, laps: [you, you] },
      [line, line],
      track.edges,
      BATTERY_MJ,
    );
    return {
      series,
      sample: (d: number) => coach.sample(d, GHOST_LEAD_S),
      interval,
      createView: (canvas: HTMLCanvasElement) =>
        createRenderer(canvas, track, coach, LANDING_SESSION),
    };
  }, [manifest, trace, cockpit, trackMap, slug]);
}

export type LandingLap = NonNullable<ReturnType<typeof useLandingLap>>;
