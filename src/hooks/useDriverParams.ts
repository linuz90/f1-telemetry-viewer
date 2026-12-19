import { useSearchParams } from "react-router-dom";
import type { DriverData } from "../types/telemetry";
import { SESSION_TAB_QUERY_PARAM } from "../constants/routes";
import { driverNameKey } from "../utils/stats/drivers";

/** `?driver=`: the drawer open beside a Results table (also ⌘K's target). */
const DRAWER_PARAM = "driver";
/** `?as=`: the whole session page re-centred on another driver. */
const VIEW_AS_PARAM = "as";

/**
 * A session page's driver state in the URL, so it survives reloads and tab
 * switches and can be linked: whose drawer is open and whose session the
 * page is about. Names are normalised so links from older summaries match.
 */
export function useDriverParams(drivers: readonly DriverData[]) {
  const [params, setParams] = useSearchParams();
  const find = (value: string | null) => {
    const key = value ? driverNameKey(value) : null;
    return key
      ? drivers.find((d) => driverNameKey(d["driver-name"]) === key)
      : undefined;
  };
  const player = drivers.find((d) => d["is-player"]);
  const asDriver = find(params.get(VIEW_AS_PARAM));
  const viewingOther =
    !!asDriver && !!player && asDriver.index !== player.index;

  const openDriver = (name: string | null) => {
    const next = new URLSearchParams(params);
    if (name) next.set(DRAWER_PARAM, driverNameKey(name));
    else next.delete(DRAWER_PARAM);
    setParams(next, { replace: true });
  };

  /** Re-centre the page on a driver (or back on you). Opening someone from
   *  the drawer lands on their Overview; switching drivers or coming back
   *  keeps the tab you were comparing on. */
  const openSession = (
    driver: DriverData | undefined,
    tab: "first" | "keep" = "keep",
  ) => {
    const next = new URLSearchParams(params);
    next.delete(DRAWER_PARAM);
    if (tab === "first") next.delete(SESSION_TAB_QUERY_PARAM);
    if (driver && !driver["is-player"])
      next.set(VIEW_AS_PARAM, driverNameKey(driver["driver-name"]));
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
