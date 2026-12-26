import { memo, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import type {
  ReplayIndex,
  ReplayDriver,
  ReplayMoment,
  FieldCar,
} from "../../analysis/sessionReplay";
import { collisionSeverity } from "../../analysis/collisionSeverity";
import { formatRaceControlLocation } from "../../utils/raceControl";
import { cn } from "../../utils/cn";
import { SegmentedControl } from "../ui/SegmentedControl";
import { ScrollArea } from "../ui/ScrollArea";
import { listItemClass } from "../ui/surfaces";

const Events = memo(function Events({
  moments,
  selected,
  jump,
  index,
}: {
  moments: ReplayMoment[];
  selected?: ReplayMoment;
  jump: (m: ReplayMoment) => void;
  index: ReplayIndex;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const list = ref.current;
    if (!list) return;
    const row = list.querySelector<HTMLButtonElement>("[aria-pressed=true]");
    list.scrollTop = row ? row.offsetTop - list.clientHeight / 3 : 0;
  }, [moments, selected]);
  return (
    <ScrollArea
      ref={ref}
      tone="subtle"
      className="relative min-h-0 flex-1 divide-y divide-tone-800/70"
    >
      {moments.length === 0 && (
        <p className="px-3 py-6 text-sm text-tone-500">No matching events.</p>
      )}
      {moments.map((m) => {
        const { event } = m;
        const collision = event["message-type"] === "COLLISION";
        const severity = collisionSeverity(event);
        const names = event["involved-drivers"].map(
          (id, i) =>
            index.drivers.find((d) => d.index === id)?.name ??
            (i ? event["driver-2-info"] : event["driver-1-info"])?.name ??
            `Car ${id}`,
        );
        const location = formatRaceControlLocation(event);
        return (
          <button
            key={event.id}
            type="button"
            className={cn(
              listItemClass,
              "flex w-full items-center gap-1 rounded-none px-3 py-2.5 text-left text-xs",
            )}
            aria-pressed={selected === m}
            onClick={() => jump(m)}
          >
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5 tabular-nums text-tone-400">
                <span
                  className="shrink-0"
                  title="Leader’s lap when race control logged the event"
                >
                  Leader lap {event["lap-number"] ?? "–"}
                </span>
                {location && <span className="truncate">· {location}</span>}
                {collision && severity !== "Unrated" && (
                  <span
                    className={cn(
                      "ml-auto shrink-0 text-2xs",
                      severity === "High" ? "text-behind" : "text-tone-500",
                    )}
                  >
                    {severity}
                  </span>
                )}
              </span>
              <span
                className="mt-1 block truncate text-[13px] font-medium text-tone-100"
                title={names.join(" / ")}
              >
                {names.join(collision ? " · " : " → ")}
              </span>
            </span>
            <ChevronRight className="size-3.5 text-tone-500" />
          </button>
        );
      })}
    </ScrollArea>
  );
});

type Filter = "COLLISION" | "OVERTAKE" | "field";
export function ReplayRail({
  index,
  selected,
  jump,
  driver,
  select,
  cars,
}: {
  index: ReplayIndex;
  selected?: ReplayMoment;
  jump: (m: ReplayMoment) => void;
  driver: ReplayDriver;
  select: (d: ReplayDriver) => void;
  cars: FieldCar[];
}) {
  const options = useMemo(() => {
    const tabs: { value: Filter; label: string }[] = [];
    if (index.moments.some((m) => m.event["message-type"] === "COLLISION"))
      tabs.push({ value: "COLLISION", label: "Contacts" });
    if (index.moments.some((m) => m.event["message-type"] === "OVERTAKE"))
      tabs.push({ value: "OVERTAKE", label: "Overtakes" });
    tabs.push({ value: "field", label: "Drivers" });
    return tabs;
  }, [index]);
  const [filter, setFilter] = useState<Filter>(
    () =>
      options.find((o) => o.value === selected?.event["message-type"])?.value ??
      options[0].value,
  );
  const [only, setOnly] = useState(false);
  const moments = useMemo(
    () =>
      index.moments.filter(
        (m) =>
          m.event["message-type"] === filter &&
          (!only || m.drivers.includes(driver.index)),
      ),
    [filter, index, only, driver],
  );
  return (
    <aside className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl bg-canvas text-sm ring-1 ring-tone-800 max-lg:h-96">
      <div className="space-y-3 border-b border-tone-800 p-3">
        {options.length > 1 ? (
          <SegmentedControl
            options={options}
            value={filter}
            onChange={setFilter}
            size="sm"
            fullWidth
            ariaLabel="Replay list"
          />
        ) : (
          <div className="font-medium">Drivers</div>
        )}
        {filter !== "field" && (
          <div className="flex items-center gap-2 text-xs text-tone-400">
            <label className="flex min-w-0 cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                className="size-3.5 accent-active"
                checked={only}
                onChange={(e) => setOnly(e.target.checked)}
              />
              <span className="truncate">{driver.name} only</span>
            </label>
            <span
              className="ml-auto tabular-nums"
              title="Events by the leader’s lap"
            >
              {moments.length} events
            </span>
          </div>
        )}
      </div>
      {filter === "field" ? (
        <ScrollArea tone="subtle" className="min-h-0 flex-1">
          {index.drivers.map((d) => {
            const car = cars.find((c) => c.index === d.index);
            return (
              <button
                key={d.index}
                type="button"
                aria-pressed={d === driver}
                onClick={() => select(d)}
                className={cn(
                  listItemClass,
                  "flex w-full items-center gap-2 rounded-none px-3 py-2.5 text-left text-[13px]",
                )}
              >
                <span
                  className="size-2 shrink-0 rounded-full"
                  style={{ background: d.color }}
                />
                <span className="min-w-0 flex-1 truncate">{d.name}</span>
                <span className="text-xs tabular-nums text-tone-400">
                  {index.race
                    ? car
                      ? `Lap ${car.state.lap}`
                      : "No samples"
                    : `${d.laps.length} lap${d.laps.length === 1 ? "" : "s"}`}
                </span>
              </button>
            );
          })}
        </ScrollArea>
      ) : (
        <Events
          moments={moments}
          selected={selected}
          jump={jump}
          index={index}
        />
      )}
    </aside>
  );
}
