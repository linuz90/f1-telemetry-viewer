import type { CSSProperties, ReactNode } from "react";
import { cn } from "../../utils/cn";

/** A placeholder block in the shape of content still loading. Callers size
 *  and round it to match the element it stands in for. */
export function Skeleton({
  className,
  style,
}: {
  className?: string;
  /** For a size that is computed, such as a height a setting controls. */
  style?: CSSProperties;
}) {
  return (
    <div
      aria-hidden
      className={cn(
        "rounded-lg bg-tone-800/60 motion-safe:animate-pulse",
        className,
      )}
      style={style}
    />
  );
}

/**
 * Wraps the skeletons that stand in for one loading surface: one status for
 * assistive tech, and the delayed reveal (`loading-reveal` in `index.css`).
 */
export function LoadingRegion({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      role="status"
      aria-label={label}
      aria-busy
      className={cn("loading-reveal", className)}
    >
      {children}
    </div>
  );
}
