import { wellClass } from "./ui/surfaces";
import {
  AlertTriangle,
  Bot,
  Car,
  Circle,
  Flag,
  Gauge,
  Play,
  Rocket,
  Search,
  ShieldAlert,
  Square,
  Timer,
  Trophy,
  Wind,
  Wrench,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  collisionSeverity,
  collisionsBySeverity,
} from "../analysis/collisionSeverity";
import type { DriverData, RaceControlEvent } from "../types/telemetry";
import { cn } from "../utils/cn";
import { getTeamColor, getTeamName } from "../utils/colors";
import {
  eventMatchesRaceControlFocus,
  formatRaceControlClock,
  formatRaceControlEvent,
  formatRaceControlLap,
  leaderLapNote,
  formatRaceControlLocation,
  getRaceControlDriverInfos,
  humanizeRaceControlType,
  isKeyRaceControlEvent,
  raceControlEventMatchesSearch,
} from "../utils/raceControl";
import { EmptyState } from "./EmptyState";
import { RaceControlLapNavigator } from "./RaceControlLapNavigator";
import { Badge } from "./ui/Badge";
import { Button } from "./ui/Button";
import { Eyebrow } from "./ui/Eyebrow";
import { FocusToggle } from "./ui/FocusToggle";
import { Input } from "./ui/Input";
import { MultiPillSelect } from "./ui/MultiPillSelect";
import type { PillSelectOption } from "./ui/PillSelect";
import { ScrollArea } from "./ui/ScrollArea";
import { SectionHeader } from "./ui/SectionHeader";
import { SegmentedControl } from "./ui/SegmentedControl";
import { HStack } from "./ui/Stack";

interface RaceControlTimelineProps {
  events: RaceControlEvent[];
  focusedDriver?: DriverData;
  /** Whether a collision or overtake can be replayed: its laps were recorded. */
  canReplay?: (event: RaceControlEvent) => boolean;
  /** The incident being replayed, highlighted, and the lap the list opens on. */
  selectedEventId?: number;
  onReplay?: (event: RaceControlEvent) => void;
}

type ViewMode = "key" | "all" | "collisions";

const FILTER_CAPTION_CLASS =
  "mb-1.5 block text-2xs font-medium uppercase tracking-wider text-tone-600";

const VIEW_MODE_OPTIONS = [
  { value: "key", label: "Key events" },
  { value: "all", label: "All events" },
] as const;
const VIEW_MODE_OPTIONS_WITH_COLLISIONS = [
  ...VIEW_MODE_OPTIONS,
  { value: "collisions", label: "Collisions" },
] as const;

const ALL_MESSAGE_TYPES = "all";
const ALL_LAPS = "all";
const DEFAULT_LAP = "1";
const SESSION_EVENTS = "session";
const EVENT_PAGE_SIZE = 80;
const EVENT_VIEWPORT_HEIGHT = "min-h-[22rem] md:min-h-[35rem]";

interface EventStyle {
  label: string;
  icon: LucideIcon;
  iconClass: string;
  badgeClass: string;
}

const DEFAULT_STYLE: EventStyle = {
  label: "Event",
  icon: Circle,
  iconClass: "bg-tone-800 text-tone-400",
  badgeClass: "bg-tone-800/80 text-tone-400",
};

const EVENT_STYLES: Record<string, EventStyle> = {
  PENALTY: {
    label: "Penalty",
    icon: AlertTriangle,
    iconClass: "bg-amber-500/15 text-amber-400",
    badgeClass: "bg-amber-500/15 text-amber-300",
  },
  COLLISION: {
    label: "Collision",
    icon: Car,
    iconClass: "bg-red-500/15 text-red-400",
    badgeClass: "bg-red-500/15 text-red-300",
  },
  CAR_DAMAGE: {
    label: "Damage",
    icon: Wrench,
    iconClass: "bg-orange-500/15 text-orange-400",
    badgeClass: "bg-orange-500/15 text-orange-300",
  },
  RETIREMENT: {
    label: "Retirement",
    icon: Flag,
    iconClass: "bg-red-500/15 text-red-400",
    badgeClass: "bg-red-500/15 text-red-300",
  },
  PITTING: {
    label: "Pit",
    icon: Wrench,
    iconClass: "bg-cyan-500/15 text-cyan-400",
    badgeClass: "bg-cyan-500/15 text-cyan-300",
  },
  WING_CHANGE: {
    label: "Wing",
    icon: Wrench,
    iconClass: "bg-sky-500/15 text-sky-400",
    badgeClass: "bg-sky-500/15 text-sky-300",
  },
  TYRE_CHANGE: {
    label: "Tyres",
    icon: Circle,
    iconClass: "bg-tone-700 text-tone-300",
    badgeClass: "bg-tone-800/80 text-tone-300",
  },
  FASTEST_LAP: {
    label: "Fastest lap",
    icon: Zap,
    iconClass: "bg-purple-500/15 text-purple-400",
    badgeClass: "bg-purple-500/15 text-purple-300",
  },
  RACE_WINNER: {
    label: "Winner",
    icon: Trophy,
    iconClass: "bg-emerald-500/15 text-emerald-400",
    badgeClass: "bg-emerald-500/15 text-emerald-300",
  },
  CHEQUERED_FLAG: {
    label: "Flag",
    icon: Flag,
    iconClass: "bg-tone-700 text-tone-300",
    badgeClass: "bg-tone-800/80 text-tone-300",
  },
  OVERTAKE: {
    label: "Overtake",
    icon: Zap,
    iconClass: "bg-emerald-500/15 text-emerald-400",
    badgeClass: "bg-emerald-500/15 text-emerald-300",
  },
  SPEED_TRAP_RECORD: {
    label: "Speed trap",
    icon: Gauge,
    iconClass: "bg-blue-500/15 text-blue-400",
    badgeClass: "bg-blue-500/15 text-blue-300",
  },
  START_LIGHTS: {
    label: "Start",
    icon: Timer,
    iconClass: "bg-red-500/15 text-red-400",
    badgeClass: "bg-red-500/15 text-red-300",
  },
  LIGHTS_OUT: {
    label: "Start",
    icon: Flag,
    iconClass: "bg-emerald-500/15 text-emerald-400",
    badgeClass: "bg-emerald-500/15 text-emerald-300",
  },
  FLASHBACK: {
    label: "Flashback",
    icon: Timer,
    iconClass: "bg-yellow-500/15 text-yellow-400",
    badgeClass: "bg-yellow-500/15 text-yellow-300",
  },
  SESSION_START: {
    label: "Session",
    icon: Play,
    iconClass: "bg-tone-800 text-tone-400",
    badgeClass: "bg-tone-800/80 text-tone-400",
  },
  SESSION_END: {
    label: "Session",
    icon: Square,
    iconClass: "bg-tone-800 text-tone-400",
    badgeClass: "bg-tone-800/80 text-tone-400",
  },
  RED_FLAG: {
    label: "Red flag",
    icon: Flag,
    iconClass: "bg-red-500/15 text-red-400",
    badgeClass: "bg-red-500/15 text-red-300",
  },
  SAFETY_CAR: {
    label: "Safety car",
    icon: Car,
    iconClass: "bg-amber-500/15 text-amber-400",
    badgeClass: "bg-amber-500/15 text-amber-300",
  },
  DRIVE_THROUGH_SERVED: {
    label: "Penalty served",
    icon: AlertTriangle,
    iconClass: "bg-amber-500/15 text-amber-400",
    badgeClass: "bg-amber-500/15 text-amber-300",
  },
  STOP_GO_SERVED: {
    label: "Penalty served",
    icon: AlertTriangle,
    iconClass: "bg-amber-500/15 text-amber-400",
    badgeClass: "bg-amber-500/15 text-amber-300",
  },
  DRS_ENABLED: {
    label: "DRS",
    icon: Wind,
    iconClass: "bg-emerald-500/15 text-emerald-400",
    badgeClass: "bg-emerald-500/15 text-emerald-300",
  },
  DRS_DISABLED: {
    label: "DRS",
    icon: Wind,
    iconClass: "bg-tone-800 text-tone-400",
    badgeClass: "bg-tone-800/80 text-tone-400",
  },
  PARTIAL_AERO_MODE_ENABLED: {
    label: "Aero",
    icon: ShieldAlert,
    iconClass: "bg-amber-500/15 text-amber-400",
    badgeClass: "bg-amber-500/15 text-amber-300",
  },
  PARTIAL_AERO_MODE_DISABLED: {
    label: "Aero",
    icon: ShieldAlert,
    iconClass: "bg-tone-800 text-tone-400",
    badgeClass: "bg-tone-800/80 text-tone-400",
  },
  OVERTAKE_MODE_ENABLED: {
    label: "Overtake mode",
    icon: Rocket,
    iconClass: "bg-violet-500/15 text-violet-400",
    badgeClass: "bg-violet-500/15 text-violet-300",
  },
  OVERTAKE_MODE_DISABLED: {
    label: "Overtake mode",
    icon: Rocket,
    iconClass: "bg-tone-800 text-tone-400",
    badgeClass: "bg-tone-800/80 text-tone-400",
  },
  DRIVER_AI_STATUS_CHANGE: {
    label: "AI",
    icon: Bot,
    iconClass: "bg-tone-800 text-tone-400",
    badgeClass: "bg-tone-800/80 text-tone-400",
  },
};

export function RaceControlTimeline({
  events: allEvents,
  focusedDriver,
  canReplay,
  selectedEventId,
  onReplay,
}: RaceControlTimelineProps) {
  // A message type with no EVENT_STYLES entry has no renderer here, so it is
  // dropped rather than shown as an anonymous row with raw payload fields.
  const events = useMemo(
    () => allEvents.filter((event) => event["message-type"] in EVENT_STYLES),
    [allEvents],
  );
  const collisions = useMemo(() => collisionsBySeverity(events), [events]);
  const [requestedMode, setViewMode] = useState<ViewMode>("key");
  const viewMode =
    requestedMode === "collisions" && !collisions.length
      ? "key"
      : requestedMode;
  const bySeverity = viewMode === "collisions";
  const sourceEvents = bySeverity ? collisions : events;
  const [focusOnly, setFocusOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [messageTypeFilter, setMessageTypeFilter] = useState<string[]>([]);
  // A replay opened from a link lists its own lap.
  const [lapFilter, setLapFilter] = useState(() => {
    const selected = events.find((event) => event.id === selectedEventId);
    const firstNumbered = events.find(
      (event) => typeof event["lap-number"] === "number",
    )?.timestamp;
    return selected
      ? getRaceControlLapKey(selected, firstNumbered)
      : DEFAULT_LAP;
  });
  const [visiblePageCount, setVisiblePageCount] = useState(1);

  const keyEventCount = useMemo(
    () => events.filter(isKeyRaceControlEvent).length,
    [events],
  );

  const firstTimestamp = events[0]?.timestamp;
  const firstNumberedLapTimestamp = events.find(
    (event) => typeof event["lap-number"] === "number",
  )?.timestamp;

  const baseEvents = useMemo(
    () =>
      sourceEvents.filter((event) => {
        if (viewMode === "key" && !isKeyRaceControlEvent(event)) return false;
        if (focusOnly && !eventMatchesRaceControlFocus(event, focusedDriver)) {
          return false;
        }
        return true;
      }),
    [sourceEvents, focusedDriver, focusOnly, viewMode],
  );

  const messageTypeOptions = useMemo<PillSelectOption[]>(() => {
    const counts = new Map<string, number>();
    for (const event of baseEvents) {
      const type = event["message-type"];
      counts.set(type, (counts.get(type) ?? 0) + 1);
    }

    return [
      { value: ALL_MESSAGE_TYPES, label: `All types (${baseEvents.length})` },
      ...[...counts.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([type, count]) => ({
          value: type,
          label: `${humanizeRaceControlType(type)} (${count})`,
        })),
    ];
  }, [baseEvents]);

  useEffect(() => {
    if (bySeverity || messageTypeFilter.length === 0) return;
    const validTypes = new Set(
      messageTypeOptions.slice(1).map((o) => String(o.value)),
    );
    const filtered = messageTypeFilter.filter((type) => validTypes.has(type));
    if (filtered.length !== messageTypeFilter.length) {
      setMessageTypeFilter(filtered);
    }
  }, [bySeverity, messageTypeFilter, messageTypeOptions]);

  useEffect(() => {
    setVisiblePageCount(1);
  }, [focusOnly, lapFilter, messageTypeFilter, searchQuery, viewMode]);

  const matchingEvents = useMemo(
    () =>
      baseEvents.filter((event) => {
        if (
          !bySeverity &&
          messageTypeFilter.length > 0 &&
          !messageTypeFilter.includes(event["message-type"])
        ) {
          return false;
        }

        return raceControlEventMatchesSearch(
          event,
          searchQuery,
          firstTimestamp,
          bySeverity
            ? `${formatRaceControlLap(event)} ${collisionSeverity(event)}`
            : formatRaceControlLapLabel(event, firstNumberedLapTimestamp),
        );
      }),
    [
      baseEvents,
      bySeverity,
      firstNumberedLapTimestamp,
      firstTimestamp,
      messageTypeFilter,
      searchQuery,
    ],
  );

  const lapOptions = useMemo<PillSelectOption[]>(() => {
    const availableLapKeys = new Set(
      events.map((event) =>
        getRaceControlLapKey(event, firstNumberedLapTimestamp),
      ),
    );
    const matchingCounts = new Map<string, number>();
    for (const event of matchingEvents) {
      const lapKey = getRaceControlLapKey(event, firstNumberedLapTimestamp);
      matchingCounts.set(lapKey, (matchingCounts.get(lapKey) ?? 0) + 1);
    }

    const numberedLaps = [...availableLapKeys]
      .filter((lapKey) => lapKey !== SESSION_EVENTS)
      .sort((a, b) => Number(a) - Number(b));

    return [
      {
        value: ALL_LAPS,
        label: `All laps (${matchingEvents.length})`,
      },
      ...numberedLaps.map((lapKey) => ({
        value: lapKey,
        label: `Lap ${lapKey} (${matchingCounts.get(lapKey) ?? 0})`,
      })),
      ...(availableLapKeys.has(SESSION_EVENTS)
        ? [
            {
              value: SESSION_EVENTS,
              label: `Session (${matchingCounts.get(SESSION_EVENTS) ?? 0})`,
            },
          ]
        : []),
    ];
  }, [events, firstNumberedLapTimestamp, matchingEvents]);

  const activeLapFilter =
    lapFilter === ALL_LAPS ||
    lapOptions.some((option) => String(option.value) === lapFilter)
      ? lapFilter
      : ALL_LAPS;

  useEffect(() => {
    if (lapFilter !== activeLapFilter) setLapFilter(activeLapFilter);
  }, [activeLapFilter, lapFilter]);

  const visibleEvents = useMemo(
    () =>
      bySeverity || activeLapFilter === ALL_LAPS
        ? matchingEvents
        : matchingEvents.filter(
            (event) =>
              getRaceControlLapKey(event, firstNumberedLapTimestamp) ===
              activeLapFilter,
          ),
    [activeLapFilter, bySeverity, firstNumberedLapTimestamp, matchingEvents],
  );

  const pagedEvents = useMemo(
    () => visibleEvents.slice(0, visiblePageCount * EVENT_PAGE_SIZE),
    [visibleEvents, visiblePageCount],
  );

  const groups = useMemo(() => {
    const grouped = new Map<string, RaceControlEvent[]>();
    for (const event of pagedEvents) {
      const label = bySeverity
        ? collisionSeverity(event)
        : formatRaceControlLapLabel(event, firstNumberedLapTimestamp);
      const group = grouped.get(label);
      if (group) group.push(event);
      else grouped.set(label, [event]);
    }
    return [...grouped];
  }, [bySeverity, firstNumberedLapTimestamp, pagedEvents]);

  if (!events.length) return null;

  const hasMoreEvents = pagedEvents.length < visibleEvents.length;

  return (
    // Sized by its own width: beside a replay it is half the page.
    <div className="@container">
      <SectionHeader
        size="sm"
        title="Race control"
        hint={
          bySeverity
            ? "Game severity · All laps"
            : `${keyEventCount} key event${keyEventCount === 1 ? "" : "s"} · ${events.length} total`
        }
        className="mb-4"
        action={
          <HStack wrap className="gap-3 sm:gap-4">
            <SegmentedControl
              ariaLabel="Race control events"
              size="sm"
              value={viewMode}
              onChange={setViewMode}
              options={
                collisions.length
                  ? VIEW_MODE_OPTIONS_WITH_COLLISIONS
                  : VIEW_MODE_OPTIONS
              }
            />
            {focusedDriver && (
              <>
                <span
                  aria-hidden="true"
                  className="hidden h-4 w-px bg-tone-800 sm:block"
                />
                <FocusToggle
                  label="Focus driver"
                  value={focusOnly}
                  onChange={() => setFocusOnly((value) => !value)}
                />
              </>
            )}
          </HStack>
        }
      />

      <div
        className={cn(
          wellClass,
          "mb-5 grid gap-3 p-2.5 @2xl:grid-cols-2 @5xl:grid-cols-[minmax(16rem,1fr)_minmax(11rem,15rem)_minmax(16rem,19rem)]",
        )}
      >
        <div
          className={cn(
            "min-w-0",
            bySeverity ? "col-span-full" : "@2xl:col-span-2 @5xl:col-span-1",
          )}
        >
          <span className={FILTER_CAPTION_CLASS}>Search</span>
          <Input
            type="search"
            size="md"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder={
              bySeverity
                ? "Drivers, laps, or severity..."
                : "Events, drivers, or locations..."
            }
            aria-label="Search race-control events"
            leftAdornment={<Search aria-hidden="true" />}
          />
        </div>
        {!bySeverity && (
          <>
            <div className="min-w-0">
              <span className={FILTER_CAPTION_CLASS}>Event type</span>
              <MultiPillSelect
                value={messageTypeFilter}
                onChange={setMessageTypeFilter}
                options={messageTypeOptions}
                ariaLabel="Filter race-control event type"
                width="full"
                size="md"
              />
            </div>
            <div className="min-w-0">
              <span className={FILTER_CAPTION_CLASS}>Lap navigation</span>
              <RaceControlLapNavigator
                value={activeLapFilter}
                options={lapOptions}
                onChange={setLapFilter}
              />
            </div>
          </>
        )}
      </div>

      {visibleEvents.length === 0 ? (
        <div className={cn(EVENT_VIEWPORT_HEIGHT, "flex flex-col pt-3")}>
          <EmptyState
            icon={Flag}
            title={bySeverity ? "No collisions" : "No race-control events"}
            message="Nothing matches this view."
          />
        </div>
      ) : (
        <ScrollArea
          key={bySeverity ? "collisions" : activeLapFilter}
          axis="y"
          className={cn(
            // The sticky group headers bleed 4 px past each side; clip them
            // rather than scroll the list sideways.
            "overflow-x-hidden",
            pagedEvents.length > 8 &&
              cn(
                EVENT_VIEWPORT_HEIGHT,
                "scroll-mask-down-[1.5rem] max-h-[560px] pr-2 -mr-2",
              ),
          )}
        >
          <div className="space-y-5 pb-0.5">
            {groups.map(([label, group]) => (
              <section key={label} className="space-y-2">
                <HStack className="sticky top-0 z-10 -mx-1 gap-2 bg-card-surface px-1 py-1.5">
                  <Eyebrow className="text-tone-500">{label}</Eyebrow>
                  <span className="h-px flex-1 bg-tone-800/70" />
                </HStack>
                <div className="space-y-1.5">
                  {group.map((event) => (
                    <RaceControlEventRow
                      key={`${event.id}-${event["message-type"]}`}
                      event={event}
                      showLap={bySeverity}
                      firstTimestamp={firstTimestamp}
                      selected={event.id === selectedEventId}
                      onReplay={
                        onReplay && canReplay?.(event)
                          ? () => onReplay(event)
                          : undefined
                      }
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        </ScrollArea>
      )}
      <HStack
        wrap
        justify="between"
        className="mt-3 gap-2 text-xs text-tone-500"
      >
        <span>
          Showing {pagedEvents.length} of {visibleEvents.length} matching event
          {visibleEvents.length === 1 ? "" : "s"}
        </span>
        {hasMoreEvents && (
          <Button
            size="sm"
            variant="subtle"
            onClick={() => setVisiblePageCount((count) => count + 1)}
          >
            Show{" "}
            {Math.min(
              EVENT_PAGE_SIZE,
              visibleEvents.length - pagedEvents.length,
            )}{" "}
            more
          </Button>
        )}
      </HStack>
    </div>
  );
}

function getRaceControlLapKey(
  event: RaceControlEvent,
  firstNumberedLapTimestamp: number | undefined,
): string {
  if (typeof event["lap-number"] === "number") {
    return String(event["lap-number"]);
  }

  // PnG emits opening session messages before it starts attaching lap numbers.
  // Keep those lights/session-start events with lap 1 without relabeling any
  // truly session-wide message that arrives later.
  if (
    firstNumberedLapTimestamp != null &&
    event.timestamp <= firstNumberedLapTimestamp
  ) {
    return "1";
  }

  return SESSION_EVENTS;
}

function formatRaceControlLapLabel(
  event: RaceControlEvent,
  firstNumberedLapTimestamp: number | undefined,
): string {
  const lapKey = getRaceControlLapKey(event, firstNumberedLapTimestamp);
  return lapKey === SESSION_EVENTS ? "Session" : `Lap ${lapKey}`;
}

function RaceControlEventRow({
  event,
  showLap,
  firstTimestamp,
  selected,
  onReplay,
}: {
  event: RaceControlEvent;
  showLap: boolean;
  firstTimestamp: number | undefined;
  selected: boolean;
  onReplay?: () => void;
}) {
  const style = EVENT_STYLES[event["message-type"]] ?? {
    ...DEFAULT_STYLE,
    label: humanizeRaceControlType(event["message-type"]),
  };
  const Icon = style.icon;
  const clock = formatRaceControlClock(event, firstTimestamp);
  const location = formatRaceControlLocation(event);
  const driverInfos = getRaceControlDriverInfos(event);
  const primaryDriver = driverInfos[0];
  // A replay opened from a link shows its row: the list's own scroll box
  // moves, not the page. The severity list always opens on the biggest hits.
  const rowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = rowRef.current;
    if (!selected || !row || showLap) return;
    let box = row.parentElement;
    while (box && getComputedStyle(box).overflowY !== "auto")
      box = box.parentElement;
    if (!box) return;
    const rowTop =
      row.getBoundingClientRect().top - box.getBoundingClientRect().top;
    box.scrollTop += rowTop - box.clientHeight / 3;
    // Only on mount: a row picked from the list is already in view.
  }, []);

  return (
    <div
      ref={rowRef}
      className={cn(
        wellClass,
        "rounded-md px-3 py-2.5",
        selected && "ring-1 ring-tone-500",
      )}
    >
      <HStack align="start" className="gap-3">
        <HStack
          as="span"
          justify="center"
          className={cn("mt-0.5 size-8 shrink-0 rounded-lg", style.iconClass)}
        >
          <Icon className="size-5" />
        </HStack>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <span className="min-w-0 text-sm leading-snug text-tone-200">
              {formatRaceControlEvent(event)}
            </span>
            <HStack
              wrap
              justify="end"
              className="shrink-0 gap-x-2 gap-y-1 sm:max-w-[45%]"
            >
              <Badge
                size="xs"
                shape="square"
                className={
                  showLap
                    ? "bg-tone-800/80 text-tone-300 tabular-nums"
                    : style.badgeClass
                }
              >
                {showLap
                  ? (leaderLapNote(event) ?? formatRaceControlLap(event))
                  : style.label}
              </Badge>
              {location && (
                <Badge
                  size="xs"
                  shape="square"
                  className="bg-sky-500/10 text-sky-300"
                >
                  {location}
                </Badge>
              )}
              {onReplay && (
                <button
                  type="button"
                  onClick={onReplay}
                  aria-pressed={selected}
                  // Named per event, so a list of buttons tells them apart.
                  aria-label={`Replay: ${formatRaceControlEvent(event)}`}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-2xs font-medium transition-colors",
                    selected
                      ? "bg-tone-100 text-tone-900"
                      : "bg-tone-800 text-tone-200 hover:bg-tone-700 hover:text-tone-50",
                  )}
                >
                  <Play
                    className="size-2.5"
                    fill="currentColor"
                    strokeWidth={0}
                  />
                  Replay
                </button>
              )}
            </HStack>
          </div>
          {(primaryDriver || clock) && (
            <div
              className={cn(
                "mt-1.5 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1",
                primaryDriver ? "justify-between" : "justify-end",
              )}
            >
              {primaryDriver && (
                <HStack as="p" className="gap-1.5 text-xs text-tone-500">
                  <span
                    className="inline-block size-1.5 rounded-full"
                    style={{
                      backgroundColor: getTeamColor(primaryDriver.team),
                    }}
                  />
                  <span>
                    {primaryDriver.name} - {getTeamName(primaryDriver.team)}
                  </span>
                </HStack>
              )}
              {clock && (
                <span className="ml-auto font-mono text-2xs text-tone-500">
                  {clock}
                </span>
              )}
            </div>
          )}
        </div>
      </HStack>
    </div>
  );
}
