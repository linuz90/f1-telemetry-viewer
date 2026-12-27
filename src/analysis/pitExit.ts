/** How much of a lap's start tells where it began, metres. */
export const LAP_START_M = 250;
/** Past the white line by this much a car is off the track. */
const OUTSIDE_M = 1;

/**
 * Whether a lap began in the pits, from how far outside the white lines the car
 * was over its first `LAP_START_M`. Pits n' Giggles leaves the laps out of a
 * stop unflagged in races. Most of the places decide: online, a car can hang
 * still on the track for a moment. It takes a pit lane that runs on that far
 * beside the track, as one with a tunnel does. Monaco's has rejoined by then.
 */
export function startsInPits(outsideM: readonly number[]) {
  const beside = outsideM.filter((m) => m > OUTSIDE_M).length;
  return outsideM.length > 2 && beside > outsideM.length / 2;
}
