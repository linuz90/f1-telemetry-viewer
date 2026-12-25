import { ERS_MODE_COLORS } from "../../constants/colors";
import { F1_26_COMPARISON_KEY } from "../../constants/formulas";
import { getFormulaComparisonKey } from "../../utils/sessionTypes";

/** Whether a recording is of the 2026 cars: Boost, active aero, Overtake Mode. */
export function isF126(recording: {
  formula?: string;
  gameYear?: number;
}): boolean {
  return (
    getFormulaComparisonKey(recording.formula, recording.gameYear) ===
    F1_26_COMPARISON_KEY
  );
}

/**
 * `ers.deploy_mode` is the game's UDP enum: 0 None, 1 Medium, 2 Hotlap,
 * 3 the manual burst. 2025 cars call that Overtake; the 2026 Season Pack
 * renamed it Boost, and its new Overtake Mode (unlocked within 1 s of the car
 * ahead) has no value of its own: `analysis/overtakeMode.ts` works it out.
 */
export function ersModeLabel(mode: number, is2026: boolean): string | null {
  switch (Math.round(mode)) {
    case 0:
      return "None";
    case 1:
      return "Medium";
    case 2:
      return "Hotlap";
    case 3:
      return is2026 ? "Boost" : "Overtake";
    default:
      return null;
  }
}

/**
 * What lights the battery up while the manual burst is on, as in the game:
 * Boost alone, or with Overtake Mode unlocked (`useOvertakeMode`).
 */
export type BoostLight = "boost" | "overtake";

export const boostLight = (
  mode: number | null,
  overtake: boolean,
): BoostLight | null =>
  mode === null || Math.round(mode) !== 3
    ? null
    : overtake
      ? "overtake"
      : "boost";

export const BOOST_COLORS: Record<BoostLight, string> = {
  boost: "var(--color-boost)",
  overtake: "var(--color-overtake)",
};

/** The deploying modes, strongest first, with Pits n' Giggles' HUD colours. */
export function deployModeLegend(is2026: boolean) {
  return ([3, 2, 1] as const).map((mode) => ({
    mode,
    label: ersModeLabel(mode, is2026)!,
    color: ERS_MODE_COLORS[mode],
  }));
}
