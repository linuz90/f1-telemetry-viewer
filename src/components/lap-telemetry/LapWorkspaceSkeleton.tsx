import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useTrackMap } from "../../hooks/useTrackMap";
import { cn } from "../../utils/cn";
import { getTrackId } from "../../utils/tracks";
import { LoadingRegion, Skeleton } from "../ui/Skeleton";
import { wellClass } from "../ui/surfaces";
import { OnboardNotice, type OnboardOffer } from "./LapComparisonView";
import { LapPanels } from "./LapPanels";
import { cockpitQueryOptions, hasCockpit, LapStageSkeleton } from "./LapStage";
import { LapTracesSkeleton } from "./LapTraceCharts";
import { useLapPanels } from "./lapView";
import { PANE_IDS } from "./panes";
import { panelMapAspect } from "./RoadMap";

/** The lap chips' place in the header, before the laps are known. */
export function LapChipsSkeleton({ count }: { count: number }) {
  return (
    <>
      {/* Below `lg` their usual widths decide how the header wraps. */}
      <div className="flex min-w-0 flex-wrap gap-2 lg:flex-nowrap">
        {Array.from({ length: count }, (_, index) => (
          <Skeleton
            key={index}
            className={cn(
              "h-11.5 max-w-full rounded-xl lg:w-60",
              index > 0 ? "w-106" : "w-75",
            )}
          />
        ))}
      </div>
      {count === 1 && (
        // `CompareSuggestions`, with the usual two laps to offer.
        <div className="flex min-w-0 flex-wrap gap-2 lg:hidden">
          <Skeleton className="h-4.5 basis-full" />
          <Skeleton className="h-11.5 w-54 rounded-xl" />
          <Skeleton className="h-11.5 w-44 rounded-xl" />
          <Skeleton className="h-11.5 w-26 rounded-xl" />
        </div>
      )}
    </>
  );
}

/** On a narrow window an open panel sits above the cockpit, and how tall it
 *  gets isn't known yet: fill the screen, so nothing under it is seen to move. */
const aboveClass = "max-lg:min-h-dvh";

/**
 * Lap telemetry before its laps are here: `LapPanels` itself, holding blocks
 * the size of what they stand in for, so the laps arrive without moving
 * anything. The window opens on it, so it shows at once. It also starts
 * loading the onboard view, which would otherwise wait for the laps.
 */
export function LapWorkspaceSkeleton({
  label,
  track,
  lapCount,
  hideGap = false,
  loneReference = false,
  onboard: offer,
}: {
  label: string;
  track: string;
  lapCount: number;
  /** The laps' gap means nothing, so nothing of it shows. */
  hideGap?: boolean;
  /** A reference lap by itself has no sectors and no battery to show. */
  loneReference?: boolean;
  /** When lap A is known to lack the car's position: the lap it can turn to. */
  onboard?: OnboardOffer;
}) {
  const layout = getTrackId(track);
  const [panels] = useLapPanels();
  const hasStage = hasCockpit(layout);
  const wantStage = hasStage && (panels.onboard ?? true);
  const cockpit = wantStage && (!offer || !!offer.lap);
  const client = useQueryClient();
  useEffect(() => {
    if (cockpit) void client.prefetchQuery(cockpitQueryOptions(layout));
  }, [client, cockpit, layout]);
  const trackMap = useTrackMap(track || undefined);
  const pair = lapCount > 1;
  const panes = PANE_IDS.filter((id) =>
    id === "gap"
      ? pair && !hideGap
      : !loneReference || (id !== "ers" && id !== "deploy"),
  );

  return (
    <LoadingRegion label={label} immediate className="lg:h-full">
      {/* Its controls work, but focus in them would go with the placeholders. */}
      <div inert className="lg:h-full">
        <LapPanels
          summary={
            pair &&
            !hideGap && (
              <div className="space-y-1.5">
                <Skeleton className="h-5 w-56 max-w-full" />
                <Skeleton className="h-3 w-72 max-w-full" />
              </div>
            )
          }
          tips={
            pair ? (
              <div className={cn("space-y-3", aboveClass)}>
                {[0, 1, 2].map((index) => (
                  <Skeleton key={index} className="h-20 rounded-xl" />
                ))}
              </div>
            ) : null
          }
          tools={
            <>
              {!loneReference && (
                <Skeleton
                  className={cn("h-7.5", pair && !hideGap ? "w-73" : "w-41")}
                />
              )}
              {hasStage && <Skeleton className="h-7.5 w-23" />}
              <Skeleton className="h-7.5 w-30" />
              <Skeleton className="size-4 rounded-full" />
            </>
          }
          stage={
            <LapStageSkeleton
              open={cockpit}
              pair={pair}
              notice={
                wantStage &&
                offer && (
                  <OnboardNotice
                    {...offer}
                    borrowed={!!offer.lap}
                    onShow={() => {}}
                  />
                )
              }
            />
          }
          cockpit={cockpit}
          traces={<LapTracesSkeleton available={panes} lapCount={lapCount} />}
          track={
            <div className={cn("space-y-2", aboveClass)}>
              {/* Its height follows the circuit's shape, so it waits for that. */}
              {trackMap !== undefined && (
                <>
                  <div className={cn(wellClass, "overflow-hidden")}>
                    <div className="px-3 pt-2.5">
                      <Skeleton className="h-7.5 w-60" />
                    </div>
                    <div
                      className="p-3"
                      style={{
                        aspectRatio: trackMap ? panelMapAspect(trackMap) : 1.5,
                      }}
                    >
                      <Skeleton className="size-full rounded-xl" />
                    </div>
                    <div className="h-6.5" />
                  </div>
                  <div className={cn(wellClass, "@container px-3 py-2.5")}>
                    <Skeleton className="h-3.5 w-40" />
                    <Skeleton className="my-2 h-22" />
                    <div className="grid gap-x-6 gap-y-2 @2xl:grid-cols-2">
                      {Array.from({ length: lapCount }, (_, index) => (
                        <Skeleton key={index} className="h-8.5" />
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          }
        />
      </div>
    </LoadingRegion>
  );
}
