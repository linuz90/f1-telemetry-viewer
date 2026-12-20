import { useSearchParams } from "react-router-dom";
import type { DriverData } from "../types/telemetry";
import { SESSION_TAB_QUERY_PARAM } from "../constants/routes";
import {
  LAP_FOCUS_QUERY_PARAM,
  LAPS_QUERY_PARAM,
} from "../analysis/lapTelemetrySelection";
import { driverNameKey } from "../utils/stats/drivers";

/** `?driver=`: the drawer open beside a Results table (also ⌘K's target). */
const DRAWER_PARAM = "driver";
/** `?as=`: the whole session page re-centred on another driver. */
const VIEW_AS_PARAM = "as";
/** Picks that describe one driver's laps or stints (an incident spot, and
 *  `useStintComparison`'s `stint` and `vs`), which mean nothing once the
 *  page is about someone else. */
const DRIVER_SCOPED_PARAMS = [
  LAPS_QUERY_PARAM,
  LAP_FOCUS_QUERY_PARAM,
  "stint",
  "vs",
];

/**
 * A session page's driver state in the URL, so it survives reloads and tab
 * switches and can be linked: whose drawer is open and whose session the
 * page is about. A driver is named by their normalised name, so links from
 * older summaries and ⌘K match; hidden online names can repeat ("Ferrari"
 * twice), so a repeated name also carries the car index (`ferrari~7`).
 */
export function useDriverParams(drivers: readonly DriverData[]) {
  const [params, setParams] = useSearchParams();
  const byKey = (key: string) =>
    drivers.filter((d) => driverNameKey(d["driver-name"]) === key);
  const find = (value: string | null) => {
    if (!value) return undefined;
    // A name with "~" in it is still a name; only a trailing car index on a
    // repeated name picks one namesake, and a stale index picks none.
    const exact = byKey(driverNameKey(value));
    if (exact.length === 1) return exact[0];
    const indexed = /^(.*)~(\d+)$/.exec(value);
    if (!indexed) return exact[0];
    return byKey(driverNameKey(indexed[1])).find(
      (d) => String(d.index) === indexed[2],
    );
  };
  const toParam = (driver: DriverData) => {
    const key = driverNameKey(driver["driver-name"]);
    return byKey(key).length > 1 ? `${key}~${driver.index}` : key;
  };
  const player = drivers.find((d) => d["is-player"]);
  const asDriver = find(params.get(VIEW_AS_PARAM));
  const viewingOther =
    !!asDriver && !!player && asDriver.index !== player.index;

  const openDriver = (driver: DriverData | null) => {
    const next = new URLSearchParams(params);
    if (driver) next.set(DRAWER_PARAM, toParam(driver));
    else next.delete(DRAWER_PARAM);
    setParams(next, { replace: true });
  };

  /** Re-centre the page on a driver (or back on you). Opening someone from
   *  the drawer lands on their Overview; switching drivers or coming back
   *  keeps the tab you were comparing on. A lap selection belongs to the
   *  driver it was made for, so it goes. */
  const openSession = (
    driver: DriverData | undefined,
    tab: "first" | "keep" = "keep",
  ) => {
    const next = new URLSearchParams(params);
    next.delete(DRAWER_PARAM);
    for (const param of DRIVER_SCOPED_PARAMS) next.delete(param);
    if (tab === "first") next.delete(SESSION_TAB_QUERY_PARAM);
    if (driver && !driver["is-player"])
      next.set(VIEW_AS_PARAM, toParam(driver));
    else next.delete(VIEW_AS_PARAM);
    setParams(next);
    window.scrollTo({ top: 0 });
  };

  /** Close the drawer and switch tab in one history entry. */
  const closeDrawerOnTab = (tab: string) => {
    const next = new URLSearchParams(params);
    next.delete(DRAWER_PARAM);
    next.set(SESSION_TAB_QUERY_PARAM, tab);
    setParams(next, { replace: true });
  };

  return {
    player,
    /** The other driver the page is about, when it isn't you. */
    viewed: viewingOther ? asDriver : undefined,
    viewingOther,
    drawerDriver: find(params.get(DRAWER_PARAM)),
    openDriver,
    openSession,
    closeDrawerOnTab,
  };
}
