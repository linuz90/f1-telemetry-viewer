import { useMemo } from "react";
import { ArrowRight } from "lucide-react";
import type { DriverData } from "../../types/telemetry";
import { buildQualiDriverCard } from "../../analysis/qualiDriver";
import { getCompoundColor } from "../../utils/colors";
import { msToLapTime, msToSectorTime } from "../../utils/format";
import { Button } from "../../components/ui/Button";
import { insetTileClass } from "../../components/ui/surfaces";
import { cn } from "../../utils/cn";
import {
  DeltaVsYou,
  DrawerSection,
  DriverDrawer,
} from "../../components/session/DriverDrawer";

const seconds = (abs: number) => (abs / 1000).toFixed(3);

/**
 * A driver from the qualifying Results: their best lap and sectors against
 * yours, the tyre and how much they ran, and the way into their session.
 */
export function QualiDriverPanel({
  driver,
  you,
  position,
  gapToPoleMs,
  onClose,
  onOpenSession,
}: {
  driver: DriverData;
  you: DriverData | undefined;
  position: number | null;
  gapToPoleMs: number | null;
  onClose: () => void;
  onOpenSession: () => void;
}) {
  const isYou = !!you && you.index === driver.index;
  const card = useMemo(() => buildQualiDriverCard(driver, you), [driver, you]);
  return (
    <DriverDrawer
      name={isYou ? "You" : driver["driver-name"]}
      team={driver.team}
      onClose={onClose}
      actions={
        <Button size="sm" onClick={onOpenSession}>
          {isYou ? "Back to your session" : "Open their session"}
          <ArrowRight className="size-3.5" />
        </Button>
      }
    >
      {position != null && (
        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-semibold tracking-tight text-tone-50">
            P{position}
          </span>
          {gapToPoleMs != null && gapToPoleMs > 0 && (
            <span className="text-sm text-tone-400 tabular-nums">
              +{seconds(gapToPoleMs)} to pole
            </span>
          )}
        </div>
      )}
      <DrawerSection title="Best lap">
        {card.bestMs != null ? (
          <>
            <div className="flex items-baseline gap-2">
              <span className="font-mono text-lg text-tone-50">
                {msToLapTime(card.bestMs)}
              </span>
              <DeltaVsYou value={card.deltaMs} format={seconds} />
            </div>
            {card.sectors && (
              <dl className="mt-2 grid grid-cols-3 gap-2">
                {card.sectors.map((ms, i) => (
                  <div key={i} className={cn(insetTileClass, "px-2.5 py-1.5")}>
                    <dt className="text-2xs text-tone-500">S{i + 1}</dt>
                    <dd className="font-mono text-sm text-tone-100">
                      {msToSectorTime(ms)}
                    </dd>
                    <dd>
                      <DeltaVsYou
                        value={card.sectorDeltasMs?.[i]}
                        format={seconds}
                      />
                    </dd>
                  </div>
                ))}
              </dl>
            )}
            {card.deltaMs != null && (
              <p className="mt-1.5 text-2xs text-tone-500">
                Small figures: against your best lap.
              </p>
            )}
            <p className="mt-2 inline-flex items-center gap-1.5 text-xs text-tone-400">
              {card.compound && (
                <span
                  className="size-2 rounded-full"
                  style={{ backgroundColor: getCompoundColor(card.compound) }}
                />
              )}
              {[
                card.compound,
                card.bestLapNumber ? `lap ${card.bestLapNumber}` : null,
              ]
                .filter(Boolean)
                .join(", ")}
            </p>
          </>
        ) : (
          <p className="text-sm text-tone-500">No valid lap.</p>
        )}
      </DrawerSection>
      <DrawerSection title="Running">
        <p className="text-sm text-tone-200">
          {card.lapsRun} timed {card.lapsRun === 1 ? "lap" : "laps"},{" "}
          {card.validLaps} valid
        </p>
      </DrawerSection>
    </DriverDrawer>
  );
}
