import { ChartSpline } from "lucide-react";
import { Link } from "react-router-dom";
import { cn } from "../../utils/cn";
import { LAP_TELEMETRY_ENTRY } from "./LapTelemetryFrame";

/** Lap-row entry point: opens the lap as A in Lap telemetry, over the page. */
export function LapTraceLink({
  href,
  className,
  title = "Open in Lap Telemetry",
}: {
  href: string;
  className?: string;
  title?: string;
}) {
  return (
    <Link
      to={href}
      state={LAP_TELEMETRY_ENTRY}
      title={title}
      aria-label={title}
      className={cn(
        "inline-flex items-center rounded p-0.5 align-middle text-tone-500 transition-colors hover:bg-tone-800 hover:text-cyan-300",
        className,
      )}
    >
      <ChartSpline className="size-3.5" />
    </Link>
  );
}
