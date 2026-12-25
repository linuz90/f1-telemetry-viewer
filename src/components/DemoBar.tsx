import { ArrowLeft } from "lucide-react";
import { Link } from "react-router-dom";
import onboard from "../assets/landing/onboard-small.avif";
import { useTelemetry } from "../context/TelemetryContext";
import { cn } from "../utils/cn";
import { buttonVariants } from "./ui/Button";
import { pageGutterClass } from "./ui/page";

/**
 * Over every demo page: whose data this is, the way back to the landing page
 * and the way in with your own. It keeps a strip of the landing page's
 * cockpit, dark in either theme, so the two read as one place.
 */
export function DemoBar() {
  const { setShowUploadModal } = useTelemetry();
  return (
    <div className={cn(pageGutterClass, "pt-4")}>
      <div className="relative flex h-14 items-center gap-4 overflow-hidden rounded-xl bg-zinc-950 pr-2 pl-2 text-sm text-white ring-1 ring-tone-0/10">
        <img
          src={onboard}
          alt=""
          className="absolute inset-0 size-full object-cover object-[50%_44%] max-sm:hidden"
        />
        <div
          aria-hidden
          className="absolute inset-0 bg-linear-to-r from-zinc-950 from-35% via-zinc-950/35 via-65% to-zinc-950 to-88%"
        />
        <Link
          to="/"
          className="relative flex h-10 items-center gap-2 rounded-lg px-3 font-medium transition-colors hover:bg-white/10"
        >
          <ArrowLeft className="size-4 text-white/60" />
          <span className="max-sm:hidden">Back to home</span>
          <span className="sm:hidden">Home</span>
        </Link>
        <span className="relative text-white/60 max-sm:hidden">
          You're exploring demo data
        </span>
        <span className="relative text-white/60 sm:hidden">Demo data</span>
        <button
          type="button"
          onClick={() => setShowUploadModal(true)}
          className={cn(
            buttonVariants({ variant: "primary" }),
            "relative ml-auto h-10",
          )}
        >
          Open your telemetry
        </button>
      </div>
    </div>
  );
}
