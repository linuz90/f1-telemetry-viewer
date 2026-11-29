import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { cva } from "class-variance-authority";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../utils/cn";
import { scrollAxisClass, scrollbarClass } from "./ScrollArea";

export interface SegmentedOption<T extends string = string> {
  value: T;
  label: string;
  /** Shorter copy for narrow screens; included in the accessible name when set. */
  mobileLabel?: string;
  /** Secondary text, such as a count, rendered quieter than the main label. */
  meta?: ReactNode;
  /** Replaces the meta's quiet colour when it carries meaning, e.g. a gap. */
  metaClassName?: string;
  /** Leading icon — dimmed when inactive, matches label tone when active. */
  icon?: LucideIcon;
  /** Leading colour dot, e.g. a tyre compound's colour. */
  swatch?: string;
}

interface Props<T extends string> {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (next: T) => void;
  /** "sm" is used in compact menus; "md" is the default for page-level controls. */
  size?: "sm" | "md";
  ariaLabel?: string;
  /** Stretch buttons equally to fill the container width. */
  fullWidth?: boolean;
  /** Allow horizontal scrolling when content overflows. */
  scrollable?: boolean;
  className?: string;
}

const containerVariants = cva("flex rounded-lg bg-tone-900/60", {
  variants: { size: { sm: "gap-0.5 p-0.5", md: "gap-1 p-1" } },
});
const optionVariants = cva(
  "rounded-md font-medium transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-tone-600",
  {
    variants: { size: { sm: "px-2 py-1 text-xs", md: "px-3 py-1.5 text-xs" } },
  },
);

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  size = "md",
  ariaLabel,
  fullWidth = false,
  scrollable = false,
  className,
}: Props<T>) {
  // Radios keep one choice selected and share a single Tab stop with arrow navigation.
  return (
    <RadioGroup
      value={value}
      onValueChange={onChange}
      aria-label={ariaLabel}
      className={cn(
        containerVariants({ size }),
        scrollable && ["max-w-full", scrollAxisClass.x, scrollbarClass.subtle],
        className,
      )}
    >
      {options.map((opt) => {
        const active = value === opt.value;
        const Icon = opt.icon;
        const accessibleLabel =
          opt.mobileLabel && opt.mobileLabel !== opt.label
            ? `${opt.mobileLabel}, ${opt.label}`
            : opt.label;
        return (
          <Radio.Root
            key={opt.value}
            value={opt.value}
            nativeButton
            render={<button type="button" />}
            aria-label={
              opt.meta != null
                ? `${accessibleLabel} ${opt.meta}`
                : accessibleLabel
            }
            className={cn(
              optionVariants({ size }),
              fullWidth ? "flex-1" : "shrink-0",
              active
                ? "bg-tone-800 text-tone-100"
                : "text-tone-500 hover:text-tone-300",
            )}
          >
            <span className="inline-flex min-w-0 items-center justify-center gap-1.5 whitespace-nowrap">
              {opt.swatch && (
                <span
                  aria-hidden
                  className={cn(
                    "inline-block size-2 shrink-0 rounded-full",
                    !active && "opacity-70",
                  )}
                  style={{ backgroundColor: opt.swatch }}
                />
              )}
              {Icon && (
                // Icon size matches the `text-xs` (12px) x-height + caps so
                // it doesn't grow the flex row and shift the label up by ~1px
                // when added. Keeps the labels at their pre-icon vertical
                // position.
                <Icon
                  className={cn("size-3 shrink-0", !active && "opacity-70")}
                />
              )}
              <span className={cn("truncate", !!Icon && "translate-y-px")}>
                {opt.mobileLabel ? (
                  <>
                    <span className="sm:hidden">{opt.mobileLabel}</span>
                    <span className="hidden sm:inline">{opt.label}</span>
                  </>
                ) : (
                  opt.label
                )}
              </span>
              {opt.meta != null && (
                <span
                  className={cn(
                    `text-2xs font-medium leading-none tabular-nums`,
                    active ? "text-tone-400/75" : "text-tone-600",
                    opt.metaClassName,
                  )}
                >
                  {opt.meta}
                </span>
              )}
            </span>
          </Radio.Root>
        );
      })}
    </RadioGroup>
  );
}
