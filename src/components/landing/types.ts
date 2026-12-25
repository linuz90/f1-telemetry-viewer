import type { DriverRace } from "../../analysis/fieldStrategy";
import type { WorthItem } from "../../analysis/worthALook";

/**
 * What the landing page's cards draw, worked out ahead of time from the demo's
 * own sessions by `pnpm generate-landing`, so the page needs none of their
 * files. Ages, laps and times are the real demo's.
 */
export interface LandingCards {
  debrief: {
    position: number;
    headline: string;
    /** Index 0 is the grid, index n the end of lap n. */
    trace: number[];
    insight: Pick<WorthItem, "claim" | "evidence">;
  };
  comparison: {
    laps: { name: string; timeMs: number; speed: number[]; brake: number[] }[];
    /** Time lost into the corner the traces show. */
    tip: { title: string; timeS: number; summary: string };
  };
  strategy: {
    laps: number;
    drivers: {
      position: number;
      name: string;
      isPlayer: boolean;
      race: DriverRace;
    }[];
  };
  longRun: {
    compound: string;
    /** This run and the earlier one, over the laps both ran. */
    paceMs: [number, number];
    /** What the earlier one is called: "18:24 run". */
    versus: string;
    lapsMs: [(number | null)[], (number | null)[]];
    /** Lap times left out of the pace, such as the start. */
    uncounted: number[];
    detail: string;
  };
  plan: {
    track: string;
    laps: number;
    stints: { compound: string; laps: number }[];
    pit: { lap: number; from: number; to: number }[];
    /** Start fuel as the game's menu shows it. */
    fuelDeltaLaps: number;
    /** Laps to the puncture threshold on each tyre. */
    life: { compound: string; laps: number }[];
    /** Front and rear wing: "48-21". */
    wings: string;
  };
}
