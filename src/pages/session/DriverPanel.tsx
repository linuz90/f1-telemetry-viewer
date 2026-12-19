import { useMemo } from "react";
import { ArrowRight } from "lucide-react";
import type {
  DriverData,
  RaceControlEvent,
  TelemetrySession,
} from "../../types/telemetry";
import type { RaceDriverStats } from "../../analysis/resultsAnalysis";
import {
  buildDriverRace,
  compoundAverages,
  describeDamage,
} from "../../analysis/fieldStrategy";
import { buildPositionTrace } from "../../analysis/raceStory";
import type { LapChartBand } from "../../analysis/lapChartModel";
import { useScopedSessions } from "../../hooks/useSessionLog";
import { getCompoundColor } from "../../utils/colors";
import { msToLapTime } from "../../utils/format";
import { driverNameKey } from "../../utils/stats/drivers";
import { formatOwnPenalty } from "../../utils/raceControl";
import { LapChart } from "../../components/charts/LapChart";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import {
  DeltaVsYou,
  DrawerSection,
  DriverDrawer,
} from "../../components/session/DriverDrawer";

/** Warnings listed one by one before they fold into a count with laps. */
const WARNINGS_LISTED = 2;

/**
 * A driver from the Results table: how their race went (result, position,
 * stints, damage, penalties) against yours on the same tyres, your history
 * together, and the way into their full race.
 */
export function DriverPanel({
  session,
  driver,
  you,
  stats,
  bands,
  penalties,
  compareLabel,
  onClose,
  onOpenRace,
  onCompare,
}: {
  session: TelemetrySession;
  driver: DriverData;
  /** The player, for "against yours"; undefined in a spectator save. */
  you: DriverData | undefined;
  stats: Map<number, RaceDriverStats>;
  bands: readonly LapChartBand[];
  penalties: readonly RaceControlEvent[];
  /** Who "Compare laps" puts them against: "you" or the driver in view. */
  compareLabel: string;
  onClose: () => void;
  onOpenRace: () => void;
  onCompare?: () => void;
}) {
  const scoped = useScopedSessions();
  const isYou = !!you && driver.index === you.index;
  const key = driverNameKey(driver["driver-name"]);
  // History across sessions is by name, so a name two cars share here
  // (hidden online names) has none.
  const namesake = (session["classification-data"] ?? []).some(
    (d) => d.index !== driver.index && driverNameKey(d["driver-name"]) === key,
  );
  const meetings =
    isYou || namesake
      ? []
      : scoped.filter((s) => s.rivals?.some((r) => r.key === key));
  const paced = meetings
    .map(
      (s) => s.rivals!.find((r) => r.key === key)!.compoundMatchedPaceDeltaMs,
    )
    .filter((d): d is number => typeof d === "number");
  const avgPace = paced.length
    ? paced.reduce((a, b) => a + b, 0) / paced.length
    : null;

  const race = useMemo(
    () => buildDriverRace(session, driver),
    [session, driver],
  );
  const yours = useMemo(
    () =>
      you && !isYou ? compoundAverages(buildDriverRace(session, you)) : null,
    [session, you, isYou],
  );
  const trace = useMemo(
    () => buildPositionTrace(session, driver),
    [session, driver],
  );
  const damage = describeDamage(race);
  const isWarning = (event: RaceControlEvent) =>
    /warning/i.test(event["penalty-type"] ?? "");
  const sanctions = penalties.filter((event) => !isWarning(event));
  const warnings = penalties.filter(isWarning);
  const fc = driver["final-classification"];
  const theirs = stats.get(driver.index);
  const own = you && !isYou ? stats.get(you.index) : undefined;
  const totalLaps = Math.max(
    session["session-info"]["total-laps"] ?? 0,
    race.lastLap,
    trace.length - 1,
    1,
  );
  const status = fc?.["result-status"] ?? "";
  const resultText = !fc
    ? null
    : /DISQUALIFIED|DSQ/i.test(status)
      ? "DSQ"
      : race.retired
        ? `DNF on lap ${race.lastLap}`
        : `P${fc.position}`;
  const gain =
    fc && fc["grid-position"] > 0 && !race.retired
      ? fc["grid-position"] - fc.position
      : null;

  return (
    <DriverDrawer
      name={isYou ? "You" : driver["driver-name"]}
      team={driver.team}
      badge={
        race.restricted ? (
          <Badge size="xs" shape="square" tone="zinc">
            Restricted
          </Badge>
        ) : undefined
      }
      onClose={onClose}
      actions={
        <>
          <Button size="sm" onClick={onOpenRace}>
            {isYou ? "Back to your race" : "Open their race"}
            <ArrowRight className="size-3.5" />
          </Button>
          {onCompare && !isYou && (
            <Button size="sm" variant="ghost" onClick={onCompare}>
              Compare laps with {compareLabel}
            </Button>
          )}
        </>
      }
    >
      {resultText && (
        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-semibold tracking-tight text-tone-50">
            {resultText}
          </span>
          {fc && fc["grid-position"] > 0 && (
            <span className="text-sm text-tone-400">
              from P{fc["grid-position"]}
              {gain != null && gain !== 0 && (
                <span className={gain > 0 ? "text-ahead" : "text-behind"}>
                  {" "}
                  {gain > 0 ? `+${gain}` : `−${-gain}`}
                </span>
              )}
            </span>
          )}
        </div>
      )}

      {trace.length > 1 && (
        <LapChart
          compact
          laps={totalLaps}
          panels={[
            {
              kind: "position",
              height: 56,
              trace,
              maxPosition: Math.max(9, ...trace),
            },
          ]}
          bands={[...bands]}
          pits={race.pitLaps}
          tooltip={(lap) =>
            trace[lap]
              ? {
                  title: `Lap ${lap}`,
                  rows: [
                    { tone: "you", value: `P${trace[lap]}`, label: "position" },
                  ],
                }
              : null
          }
        />
      )}

      <DrawerSection title={race.restricted ? "Stops" : "Stints"}>
        {race.restricted ? (
          <p className="text-sm text-tone-300">
            {race.pitLaps.length
              ? `Pitted on lap ${race.pitLaps.join(", ")}.`
              : "No stops."}{" "}
            <span className="text-tone-500">
              Restricted telemetry hides their tyres, wear and damage.
            </span>
          </p>
        ) : race.stints.length === 0 ? (
          <p className="text-sm text-tone-500">No stint data in this save.</p>
        ) : (
          <table className="w-full text-xs">
            <thead className="text-2xs text-tone-500">
              <tr>
                <th className="pb-1 text-left font-normal">Tyre</th>
                <th className="pb-1 text-right font-normal">Pace</th>
                <th className="pb-1 text-right font-normal">Wear a lap</th>
                <th className="pb-1 text-right font-normal">At stop</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {race.stints.map((stint) => {
                const mine = stint.compound
                  ? yours?.get(stint.compound)
                  : undefined;
                return (
                  <tr key={stint.from} className="border-t border-tone-800/70">
                    <td className="py-1.5 pr-2 align-top whitespace-nowrap text-tone-200">
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className="size-2 rounded-full"
                          style={{
                            backgroundColor: stint.compound
                              ? getCompoundColor(stint.compound)
                              : "var(--color-tone-600)",
                          }}
                        />
                        {stint.compound?.[0] ?? "?"} L{stint.from}–{stint.to}
                      </span>
                    </td>
                    <td className="py-1.5 text-right align-top font-mono text-tone-100">
                      <div>
                        {stint.paceMs ? msToLapTime(stint.paceMs) : "–"}
                      </div>
                      {stint.paceMs != null && mine?.paceMs != null && (
                        <DeltaVsYou
                          value={stint.paceMs - mine.paceMs}
                          format={(abs) => (abs / 1000).toFixed(3)}
                        />
                      )}
                    </td>
                    <td className="py-1.5 text-right align-top text-tone-300">
                      <div>
                        {stint.wearPerLap != null
                          ? `${stint.wearPerLap.toFixed(1)}%`
                          : "–"}
                      </div>
                      {stint.wearPerLap != null && mine?.wearPerLap != null && (
                        <DeltaVsYou
                          value={stint.wearPerLap - mine.wearPerLap}
                          format={(abs) => abs.toFixed(1)}
                        />
                      )}
                    </td>
                    <td className="py-1.5 text-right align-top text-tone-300">
                      {stint.endWear != null
                        ? `${Math.round(stint.endWear)}%`
                        : "–"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {yours && !race.restricted && race.stints.length > 0 && (
          <p className="mt-1.5 text-2xs text-tone-500">
            Small figures: against your stints on the same tyre.
          </p>
        )}
      </DrawerSection>

      {!race.restricted && (
        <DrawerSection title="Damage">
          {damage.length > 0 ? (
            <ul className="flex flex-col gap-1 text-sm text-tone-200">
              {damage.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-tone-500">No damage.</p>
          )}
        </DrawerSection>
      )}

      {penalties.length > 0 && (
        <DrawerSection title="Penalties and warnings">
          <ul className="flex flex-col gap-1 text-sm text-tone-300">
            {/* Real penalties always show; warnings fold into a count. */}
            {sanctions.map((event, i) => (
              <li
                key={`p-${event["lap-number"]}-${i}`}
                className="text-tone-100"
              >
                {formatOwnPenalty(event)}
              </li>
            ))}
            {warnings.length <= WARNINGS_LISTED ? (
              warnings.map((event, i) => (
                <li key={`w-${event["lap-number"]}-${i}`}>
                  {formatOwnPenalty(event)}
                </li>
              ))
            ) : (
              <li>
                {warnings.length} warnings, on laps{" "}
                {[...new Set(warnings.map((e) => e["lap-number"]))].join(", ")}
              </li>
            )}
          </ul>
        </DrawerSection>
      )}

      {(theirs?.racePace || meetings.length > 0) && !isYou ? (
        <DrawerSection title={`You and ${driver["driver-name"]}`}>
          <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-sm">
            {theirs && theirs.racePace > 0 && (
              <>
                <dt className="text-tone-400">Race pace</dt>
                <dd className="text-right font-mono text-tone-100">
                  {msToLapTime(theirs.racePace)}{" "}
                  {own && own.racePace > 0 && (
                    <DeltaVsYou
                      value={theirs.racePace - own.racePace}
                      format={(abs) => (abs / 1000).toFixed(3)}
                    />
                  )}
                </dd>
              </>
            )}
            {meetings.length > 0 && (
              <>
                <dt className="text-tone-400">Races together</dt>
                <dd className="text-right tabular-nums text-tone-100">
                  {meetings.length}
                </dd>
              </>
            )}
            {avgPace != null && (
              <>
                <dt className="text-tone-400">Usual pace gap</dt>
                <dd className="text-right">
                  <DeltaVsYou
                    value={avgPace}
                    format={(abs) => `${(abs / 1000).toFixed(3)} s`}
                  />
                </dd>
              </>
            )}
          </dl>
        </DrawerSection>
      ) : null}
    </DriverDrawer>
  );
}
