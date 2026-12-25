/** Display order for tyre compounds: softest dry first, then wets. Unknown
 *  compounds sort last in their original order. */
const COMPOUND_DISPLAY_ORDER = [
  "Super Soft",
  "Soft",
  "Medium",
  "Hard",
  "Inters",
  "Intermediate",
  "Wet",
  "Wets",
];

/** The letter on the sidewall, except that Super Soft and Soft share an S. */
export function compoundInitial(compound: string): string {
  return compound === "Super Soft" ? "SS" : compound.charAt(0);
}

export function compoundDisplayRank(compound: string): number {
  const index = COMPOUND_DISPLAY_ORDER.indexOf(compound);
  return index === -1 ? COMPOUND_DISPLAY_ORDER.length : index;
}
