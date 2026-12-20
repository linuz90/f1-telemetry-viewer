import type { ReactNode } from "react";
import { X } from "lucide-react";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { getTeamColor, getTeamName } from "../../utils/colors";
import { cn } from "../../utils/cn";
import { Modal } from "../ui/Modal";
import { floatingSurface } from "../ui/surfaces";
import { stickyBelowPageTabsClass } from "../ui/pageTabs";

/** Width of the drawer column beside a results table on large screens. */
export const driverDrawerColumnClass = "lg:grid-cols-[minmax(0,1fr)_22rem]";

/**
 * A driver picked from a results table: a sticky column beside the table on
 * large screens, so clicking down the rows swaps it in place, and a dialog on
 * smaller ones, where a column would land below the whole table.
 */
export function DriverDrawer({
  name,
  team,
  badge,
  onClose,
  actions,
  children,
}: {
  name: string;
  team: string;
  badge?: ReactNode;
  onClose: () => void;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const wide = useMediaQuery("(min-width: 1024px)");
  const title = (
    <span className="flex items-center gap-2">
      <span
        className="h-4 w-1 shrink-0 rounded-sm"
        style={{ backgroundColor: getTeamColor(team) }}
      />
      <span className="truncate">{name}</span>
      {badge}
    </span>
  );
  const body = (
    <>
      <div className="flex flex-col gap-4">{children}</div>
      {actions && (
        <div className="mt-5 flex flex-wrap items-center gap-2">{actions}</div>
      )}
    </>
  );

  if (!wide) {
    return (
      <Modal
        onClose={onClose}
        title={title}
        description={getTeamName(team)}
        className="max-h-[85dvh] overflow-y-auto"
      >
        <div className="px-5 pb-5">{body}</div>
      </Modal>
    );
  }

  return (
    <aside
      className={cn(
        floatingSurface,
        "min-w-0 self-start rounded-2xl p-5",
        stickyBelowPageTabsClass,
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-lg font-semibold tracking-tight text-tone-50">
            {title}
          </div>
          <div className="mt-0.5 pl-3 text-xs text-tone-500">
            {getTeamName(team)}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="rounded-lg p-1 text-tone-500 hover:bg-tone-800 hover:text-tone-100"
        >
          <X className="size-4" />
        </button>
      </div>
      <div className="mt-4">{body}</div>
    </aside>
  );
}

/** A labelled block inside the drawer. */
export function DrawerSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section>
      <h3 className="text-xs text-tone-500">{title}</h3>
      <div className="mt-1.5">{children}</div>
    </section>
  );
}

/** "+0.123" against the page's driver: red when they beat you, green when
 *  you beat them, on any "lower is better" figure. */
export function DeltaVsYou({
  value,
  format,
}: {
  value: number | null | undefined;
  format: (abs: number) => string;
}) {
  if (value == null || !Number.isFinite(value)) return null;
  const tone =
    Math.abs(value) < 1e-9
      ? "text-tone-500"
      : value < 0
        ? "text-behind"
        : "text-ahead";
  return (
    <span className={cn("text-2xs tabular-nums", tone)}>
      {value > 0 ? "+" : value < 0 ? "−" : "±"}
      {format(Math.abs(value))}
    </span>
  );
}
