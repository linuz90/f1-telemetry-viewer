/**
 * How much the driver's eye takes in, free of three.js so a still of the
 * onboard can be laid out to match it (`landing/OnboardBackdrop.tsx`).
 */

/** The onboard's vertical field of view, degrees. */
export const VIEW_FOV = 38.5;
/** Metres seen either side per metre ahead, at least: both mirror tips. */
export const VIEW_HALF_WIDTH = 0.62;
/** Metres seen above and below per metre ahead, at least. */
export const VIEW_HALF_HEIGHT = Math.tan((VIEW_FOV * Math.PI) / 360);
