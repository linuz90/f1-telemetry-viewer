import { compoundInitial } from "../../constants/compounds";
import { getCompoundColor } from "../../utils/colors";
import { cn } from "../../utils/cn";

/** A tyre seen from the side: the compound's ring round its letter. */
export function TyreMark({
  compound,
  className,
}: {
  compound: string;
  className?: string;
}) {
  const known = compound !== "Unknown";
  return (
    <span
      role="img"
      aria-label={known ? compound : "Unknown tyres"}
      title={known ? compound : "Unknown tyres"}
      className={cn(
        "inline-grid size-[1.55em] shrink-0 place-items-center rounded-full bg-zinc-950 text-[.72em]/none font-bold text-white",
        className,
      )}
      style={{ boxShadow: `inset 0 0 0 .18em ${getCompoundColor(compound)}` }}
    >
      {known ? compoundInitial(compound) : "?"}
    </span>
  );
}
