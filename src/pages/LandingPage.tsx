import {
  ArrowRight,
  ArrowUpRight,
  FolderUp,
  Github,
  Pause,
  Play,
} from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import helmet from "../assets/landing/pits-n-giggles.avif";
import { AppBrand } from "../components/AppBrand";
import { AppLogo } from "../components/AppLogo";
import { LandingCards } from "../components/landing/LandingCards";
import { OnboardBackdrop } from "../components/landing/OnboardBackdrop";
import { buttonVariants } from "../components/ui/Button";
import { pageGutterClass } from "../components/ui/page";
import {
  AUTHOR_NAME,
  AUTHOR_SITE_URL,
  PNG_URL,
  REPO_URL,
} from "../constants/links";
import { useTelemetry } from "../context/TelemetryContext";
import { useScrollMemory } from "../hooks/useScrollMemory";
import { cn } from "../utils/cn";
import { dashboardPath } from "../utils/routes";

const external = { target: "_blank", rel: "noopener noreferrer" } as const;
/** The app's own focus ring is lost on the moving scene. */
const heroButtonClass = "h-11 rounded-xl px-5 focus-visible:ring-white/80";
const barLinkClass =
  "flex items-center gap-1.5 text-white/70 transition-colors hover:text-white";
const footerLinkClass = "transition-colors hover:text-tone-200";

/**
 * The hosted site's front door, until a visitor opens telemetry of their own:
 * then `/` is their sessions, as it always is for a local or embedded viewer.
 * The hero is the onboard, dark in either theme; the demo is a click away.
 */
export function LandingPage() {
  const { activeFormulaKey, setShowUploadModal } = useTelemetry();
  useScrollMemory();
  const [live, setLive] = useState(false);
  const [paused, setPaused] = useState(false);
  const demo = dashboardPath(activeFormulaKey);
  const openFiles = () => setShowUploadModal(true);
  return (
    <div className="min-h-dvh bg-canvas">
      <section className="relative h-[min(100svh,58rem)] min-h-[40rem] overflow-hidden bg-zinc-950 text-white">
        {/* A phone is too tall for the cockpit, so there it takes the lower
            half and leaves the dark above to the pitch. Where the view is
            tall its instruments sit low, so they move up clear of the cards,
            and turn solid over the wheel. */}
        <OnboardBackdrop
          paused={paused}
          onLive={setLive}
          className="absolute inset-x-0 bottom-0 h-[56%] max-sm:mask-t-from-72% max-sm:[&_.coach-hud]:bottom-[25%]! [@container(max-aspect-ratio:6/5)]:[&_.coach-hud]:bottom-[25%]! [@container(max-aspect-ratio:6/5)]:[&_.coach-hud]:bg-zinc-950!  [@container(max-aspect-ratio:6/5)]:[&_.coach-hud]:bg-none! sm:top-0 sm:bottom-auto sm:h-[118%]"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-linear-to-b from-zinc-950 via-zinc-950/65 via-32% to-transparent to-55% max-sm:hidden"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-0 h-56 bg-linear-to-t from-canvas to-transparent"
        />
        <div className="relative">
          <header
            className={cn(pageGutterClass, "flex h-16 items-center text-sm")}
          >
            <span className="flex items-center gap-2.5 font-semibold tracking-tight">
              <AppLogo />
              <AppBrand />
            </span>
            <nav className="ml-auto flex items-center gap-5">
              <Link to={demo} className={cn(barLinkClass, "max-sm:hidden")}>
                Demo
              </Link>
              <a href={REPO_URL} {...external} className={barLinkClass}>
                <Github className="size-4" />
                <span className="max-sm:sr-only">Source</span>
              </a>
            </nav>
          </header>
          <div className="flex flex-col items-center px-4 pt-8 text-center sm:pt-10">
            <a
              href={PNG_URL}
              {...external}
              className="group inline-flex items-center gap-2.5 text-sm text-white/70"
            >
              <img src={helmet} alt="" className="h-9 w-auto" />
              <span>
                Made for{" "}
                <span className="font-medium text-white underline decoration-white/40 underline-offset-4 transition-colors group-hover:decoration-white">
                  Pits n' Giggles
                </span>
              </span>
            </a>
            <h1 className="mt-6 text-5xl/[1.02] font-semibold tracking-[-0.035em] text-balance sm:text-7xl/[0.98]">
              See where the lap time went.
            </h1>
            <p className="mt-5 max-w-[34ch] text-balance text-white/80 [text-shadow:0_0_14px_rgb(9_9_11/0.9)] sm:max-w-none sm:text-lg">
              Race debriefs, lap comparisons and cockpit replays for your F1
              game sessions.
            </p>
            <div className="mt-7 flex flex-wrap justify-center gap-3">
              <button
                type="button"
                onClick={openFiles}
                className={cn(
                  buttonVariants({ variant: "primary" }),
                  heroButtonClass,
                )}
              >
                Open your telemetry
              </button>
              <Link
                to={demo}
                className={cn(
                  buttonVariants({ variant: "secondary" }),
                  heroButtonClass,
                  "bg-white/10 text-white backdrop-blur-md hover:bg-white/20 hover:text-white",
                )}
              >
                Explore the demo
              </Link>
            </div>
          </div>
        </div>
        {live && (
          <div
            className={cn(
              pageGutterClass,
              "pointer-events-none absolute inset-x-0 bottom-24 flex justify-end",
            )}
          >
            <button
              type="button"
              onClick={() => setPaused(!paused)}
              aria-label={paused ? "Play the lap" : "Pause the lap"}
              className="pointer-events-auto grid size-9 place-items-center rounded-full bg-zinc-950/40 text-white/70 ring-1 ring-white/15 backdrop-blur-md transition-colors hover:bg-zinc-950/60 hover:text-white"
            >
              {paused ? (
                <Play className="size-3.5" />
              ) : (
                <Pause className="size-3.5" />
              )}
            </button>
          </div>
        )}
      </section>
      <main className={cn(pageGutterClass, "relative -mt-20")}>
        <LandingCards />
        <GetStarted onOpenFiles={openFiles} />
      </main>
      <footer
        className={cn(
          pageGutterClass,
          "flex flex-wrap items-center gap-x-5 gap-y-2 pt-14 pb-10 text-xs text-tone-500",
        )}
      >
        <a href={AUTHOR_SITE_URL} {...external} className={footerLinkClass}>
          Made by {AUTHOR_NAME}
        </a>
        <a href={REPO_URL} {...external} className={footerLinkClass}>
          Open source
        </a>
        <span className="sm:ml-auto">Also built into Pits n' Giggles.</span>
      </footer>
    </div>
  );
}

const stepTitleClass =
  "mb-0.5 flex items-center gap-1 text-base font-semibold text-tone-50";

/** How the two apps fit together, ending on the way in. */
function GetStarted({ onOpenFiles }: { onOpenFiles: () => void }) {
  return (
    <section
      aria-label="Get started"
      className="grid gap-4 pt-14 text-sm text-tone-400 md:grid-cols-[1fr_auto_1fr] md:items-center"
    >
      <a
        href={PNG_URL}
        {...external}
        className="flex items-center gap-5 rounded-2xl p-5 transition-colors hover:bg-tone-900"
      >
        <img src={helmet} alt="" className="h-16 w-auto shrink-0" />
        <span>
          <span className={stepTitleClass}>
            Race with Pits n' Giggles
            <ArrowUpRight className="size-3.5 text-tone-500" />
          </span>
          The free companion app for F1 23 to F1 25 and the 2026 Season Pack
          saves every session you drive. Its 5.0 beta records your laps too, for
          comparisons and cockpit replays.
        </span>
      </a>
      <ArrowRight
        aria-hidden
        className="mx-auto size-5 text-tone-600 max-md:rotate-90"
      />
      <button
        type="button"
        onClick={onOpenFiles}
        className="flex items-center gap-5 rounded-2xl border border-dashed border-tone-700 p-5 text-left transition-colors hover:border-tone-500 hover:bg-tone-900"
      >
        <span className="grid size-16 shrink-0 place-items-center rounded-2xl bg-tone-800/60">
          <FolderUp className="size-6 text-tone-300" />
        </span>
        <span>
          <span className={stepTitleClass}>Drop the saves here</span>
          One session, a lap recording or a .zip of the whole folder. Files stay
          in your browser.
        </span>
      </button>
    </section>
  );
}
