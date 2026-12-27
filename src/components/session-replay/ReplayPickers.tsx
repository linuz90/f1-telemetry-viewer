import { useMemo } from "react";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import type { BoardRow, LapRow } from "../../analysis/replayBoard";
import type { ReplayDriver } from "../../analysis/sessionReplay";
import { cn } from "../../utils/cn";
import { msToLapTime } from "../../utils/format";
import { Button } from "../ui/Button";
import { PillSelect } from "../ui/PillSelect";
import { TyreMark } from "../ui/TyreMark";

const trigger =
  "flex h-9 min-w-0 items-center gap-2 rounded-lg bg-tone-800 px-3 text-left text-sm font-medium text-tone-100 ring-1 ring-tone-700/70 outline-none transition-colors hover:bg-tone-700/70 focus-visible:ring-2 focus-visible:ring-tone-500";

const chevron = (
  <ChevronDown aria-hidden className="size-3.5 shrink-0 text-tone-500" />
);

/** How far back, as a timing screen puts it. */
export function interval({ intervalS, lapsDown, status }: BoardRow) {
  if (status === "out") return "Out";
  if (lapsDown) return `+${lapsDown} lap${lapsDown === 1 ? "" : "s"}`;
  return intervalS === undefined ? "" : `+${intervalS.toFixed(3)}`;
}

/** Whose race to follow, in running order. */
export function DriverPicker({
  driver,
  board,
  race,
  select,
  className,
}: {
  driver: ReplayDriver;
  board: readonly BoardRow[];
  race: boolean;
  select: (index: number) => void;
  className?: string;
}) {
  const own = board.find((row) => row.driver === driver);
  return (
    <PillSelect
      ariaLabel="Follow driver"
      value={driver.index}
      onChange={(v) => select(Number(v))}
      trigger={{
        className: cn(trigger, "max-w-60", className),
        children: (
          <>
            {race && own && (
              <span className="shrink-0 tabular-nums text-tone-400">
                P{own.position}
              </span>
            )}
            <span
              aria-hidden
              className="h-4 w-1 shrink-0 rounded-full"
              style={{ background: driver.color }}
            />
            <span className="min-w-0 flex-1 truncate">{driver.name}</span>
            {chevron}
          </>
        ),
      }}
      options={board.map((row) => ({
        value: row.driver.index,
        label: row.driver.name,
        content: (
          <span className="flex w-72 max-w-full items-center gap-2.5 text-[13px]">
            {race && (
              <span className="w-4 shrink-0 text-right tabular-nums text-tone-500">
                {row.position}
              </span>
            )}
            <span
              aria-hidden
              className="h-4 w-1 shrink-0 rounded-full"
              style={{ background: row.driver.color }}
            />
            <span
              className={cn(
                "min-w-0 flex-1 truncate font-medium text-tone-100",
                row.status === "out" && "text-tone-500",
              )}
            >
              {row.driver.name}
            </span>
            {race ? (
              <>
                {row.lap?.tyreCompound && (
                  <TyreMark compound={row.lap.tyreCompound} />
                )}
                <span className="w-15 shrink-0 text-right text-xs tabular-nums text-tone-400">
                  {interval(row)}
                </span>
              </>
            ) : (
              <span className="shrink-0 text-xs tabular-nums text-tone-400">
                {row.driver.laps.length} lap
                {row.driver.laps.length === 1 ? "" : "s"}
              </span>
            )}
          </span>
        ),
      }))}
    />
  );
}

const NOTE_TONE: Record<LapRow["notes"][number], string> = {
  "Pit in": "bg-tone-700 text-tone-200",
  "Pit out": "bg-tone-700 text-tone-200",
  SC: "bg-amber-400/20 text-amber-300",
  VSC: "bg-amber-400/20 text-amber-300",
  Invalid: "bg-tone-700 text-tone-400",
};

function LapLine({ row, race }: { row: LapRow; race: boolean }) {
  const { lap, position, best, notes, contacts } = row;
  return (
    <span className="grid w-84 max-w-full grid-cols-[3.25rem_1.5rem_1.5rem_4.75rem_minmax(0,1fr)] items-center gap-x-2 text-[13px] tabular-nums">
      <span className="font-medium text-tone-100">Lap {lap.lapNumber}</span>
      {lap.tyreCompound ? <TyreMark compound={lap.tyreCompound} /> : <span />}
      <span className="text-xs text-tone-500" title="Laps on these tyres">
        {lap.tyreLaps ?? ""}
      </span>
      <span
        className={cn(
          "text-right",
          best === "race"
            ? "font-semibold text-best"
            : best === "own"
              ? "font-semibold text-ahead"
              : "text-tone-300",
        )}
        title={
          best === "race"
            ? "Fastest lap of all"
            : best === "own"
              ? "Best lap of this driver"
              : undefined
        }
      >
        {lap.lapTime ? msToLapTime(lap.lapTime) : "No time"}
      </span>
      <span className="flex min-w-0 items-center justify-end gap-1.5 text-2xs">
        {contacts > 0 && (
          <span
            className="flex items-center gap-1 text-tone-400"
            title={`${contacts} contact${contacts === 1 ? "" : "s"}`}
          >
            <span className="h-2.5 w-0.5 rounded-full bg-behind" />
            {contacts}
          </span>
        )}
        {notes.slice(0, 2).map((note) => (
          <span
            key={note}
            className={cn(
              "rounded px-1 py-px font-medium whitespace-nowrap",
              NOTE_TONE[note],
            )}
          >
            {note}
          </span>
        ))}
        {race && position && (
          <span className="w-6 text-right text-xs text-tone-400">
            P{position}
          </span>
        )}
      </span>
    </span>
  );
}

/** The lap being shown, its tyres, and every other lap to jump to. */
export function ReplayLapPicker({
  rows,
  current,
  race,
  seek,
  className,
}: {
  rows: readonly LapRow[];
  /** Undefined between two recorded laps. */
  current?: number;
  race: boolean;
  seek: (lapNumber: number) => void;
  className?: string;
}) {
  const at = rows.findIndex((row) => row.lap.lapNumber === current);
  const lap = rows[at]?.lap;
  const options = useMemo(
    () =>
      rows.map((row) => {
        const first = rows.find((r) => r.stint === row.stint)!.lap;
        const count = rows.filter((r) => r.stint === row.stint).length;
        return {
          value: row.lap.lapNumber,
          label: `Lap ${row.lap.lapNumber}`,
          content: <LapLine row={row} race={race} />,
          group: `Stint ${row.stint}${first.tyreCompound ? ` · ${first.tyreCompound}` : ""} · ${count} lap${count === 1 ? "" : "s"}`,
        };
      }),
    [rows, race],
  );
  const step = (by: -1 | 1) => {
    const next = rows[at + by];
    const Icon = by < 0 ? ChevronLeft : ChevronRight;
    const label = by < 0 ? "Previous lap" : "Next lap";
    return (
      <Button
        size="icon"
        variant="ghost"
        className="w-7 text-tone-400 max-sm:hidden"
        disabled={at < 0 || !next}
        title={label}
        aria-label={label}
        onClick={() => next && seek(next.lap.lapNumber)}
      >
        <Icon className="size-4" />
      </Button>
    );
  };
  return (
    <div className={cn("flex min-w-0 items-center gap-0.5", className)}>
      {step(-1)}
      <PillSelect
        ariaLabel="Jump to lap"
        value={current ?? ""}
        onChange={(v) => seek(Number(v))}
        trigger={{
          className: cn(trigger, "tabular-nums"),
          children: (
            <>
              <span className="whitespace-nowrap">
                {lap ? `Lap ${lap.lapNumber}` : "Between laps"}
                {lap && (
                  <span className="text-tone-500">
                    {" "}
                    / {rows.at(-1)!.lap.lapNumber}
                  </span>
                )}
              </span>
              {lap?.tyreCompound && (
                <span className="flex items-center gap-1.5 text-xs font-normal text-tone-400">
                  <TyreMark compound={lap.tyreCompound} />
                  {lap.tyreLaps !== undefined && (
                    <span title="Laps on these tyres">{lap.tyreLaps}</span>
                  )}
                </span>
              )}
              {chevron}
            </>
          ),
        }}
        options={options}
      />
      {step(1)}
    </div>
  );
}
