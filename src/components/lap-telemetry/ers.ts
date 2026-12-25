import { ersModeLabel, OVERTAKE_BOOST_MODE } from "../../analysis/lapEnergy";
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

/** The deploying modes, strongest first, with Pits n' Giggles' HUD colours. */
export function deployModeLegend(is2026: boolean) {
  return [OVERTAKE_BOOST_MODE, 3, 2, 1].map((mode) => ({
    mode,
    label: ersModeLabel(mode, is2026)!,
    color: ERS_MODE_COLORS[mode],
  }));
}
