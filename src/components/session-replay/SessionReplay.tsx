import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useState,
  useRef,
} from "react";
import { createPortal } from "react-dom";
import { useSearchParams, useLocation } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  FastForward,
  Play,
  Repeat,
  Rewind,
  Tags,
  X,
} from "lucide-react";
import {
  locateMoment,
  sampleField,
  type FieldCar,
  type ReplayDriver,
  type ReplayIndex,
  type ReplayMoment,
} from "../../analysis/sessionReplay";
import { estimatedClearance } from "../../analysis/replayGeometry";
import { carSize } from "../lap-telemetry/RoadMapLayers";
import {
  carStateAt,
  REPLAY_AFTER_S,
  REPLAY_BEFORE_S,
} from "../../analysis/incidentReplay";
import type { TrackMapGeometry } from "../../analysis/trackMap";
import { INCIDENT_QUERY_PARAM } from "../../constants/routes";
import { CHART_THEME } from "../../constants/colors";
import { useDriverParams } from "../../hooks/useDriverParams";
import { useReplayIndex, useSessionReplay } from "../../hooks/useSessionReplay";
import { useTrackMap } from "../../hooks/useTrackMap";
import type { TelemetrySession } from "../../types/telemetry";
import type { LapRecordingManifest } from "../../utils/lapRecording/types";
import { msToLapTime } from "../../utils/format";
import { getTrackId } from "../../utils/tracks";
import { cn } from "../../utils/cn";
import { hasCockpit } from "../lap-telemetry/LapStage";
import { useLapHeaderSlot } from "../lap-telemetry/LapTelemetryFrame";
import {
  adjustView,
  cameras,
  initialView,
  orbitParam,
  preset,
  type ReplayCamera,
} from "../lap-telemetry/cockpit/replayCamera";
import { PlaybackControls } from "../lap-telemetry/PlaybackControls";
import { useReplayTransport } from "../race-control/useReplayClock";
import { Button } from "../ui/Button";
import { CopyButton } from "../ui/CopyButton";
import { PillSelect } from "../ui/PillSelect";
import { ReplayCameraControls } from "./ReplayCameraControls";
import { Skeleton } from "../ui/Skeleton";
import { ReplayRail } from "./ReplayRail";
import { FieldMap, ReplayScene } from "./ReplayScene";

function stamp(t: number) {
  const n = Math.max(0, Math.round(t * 100));
  return `${Math.floor(n / 6000)}:${String(Math.floor(n / 100) % 60).padStart(2, "0")}.${String(n % 100).padStart(2, "0")}`;
}

export default function SessionReplay({
  session,
  manifest,
}: {
  session: TelemetrySession;
  manifest: LapRecordingManifest;
}) {
  const index = useReplayIndex(session, manifest);
  const map = useTrackMap(manifest.trackName);
  const { viewed } = useDriverParams(session["classification-data"] ?? []);
  if (!index) return <Skeleton className="my-4 h-[60dvh]" />;
  if (!map || !index.drivers.length || !(manifest.trackLengthM > 0)) {
    if (map === undefined) return <Skeleton className="my-4 h-[60dvh]" />;
    return (
      <p className="py-6 text-sm text-tone-400">
        {!map
          ? "No circuit map for this layout."
          : "This save has no recorded laps with usable timing."}
      </p>
    );
  }
  return (
    <Player
      index={index}
      manifest={manifest}
      geometry={map}
      initialDriver={viewed?.index ?? manifest.playerIndex}
    />
  );
}

function Player({
  index,
  manifest,
  geometry,
  initialDriver,
}: {
  index: ReplayIndex;
  manifest: LapRecordingManifest;
  geometry: TrackMapGeometry;
  initialDriver?: number;
}) {
  const slot = useLapHeaderSlot();
  const [params, setParams] = useSearchParams();
  const locationState = useLocation().state;
  const { drivers, race, moments } = index;
  const main = useRef<HTMLDivElement>(null);
  const byIndex = (id: number | undefined) =>
    drivers.find((d) => d.index === id);
  const firstMoment = params.has(INCIDENT_QUERY_PARAM)
    ? moments.find(
        (m) => m.event.id === Number(params.get(INCIDENT_QUERY_PARAM)),
      )
    : undefined;
  const preferred =
    firstMoment && !firstMoment.drivers.includes(initialDriver ?? -1)
      ? firstMoment.drivers[0]
      : initialDriver;
  const [driver, setDriver] = useState(
    () =>
      byIndex(params.has("car") ? Number(params.get("car")) : preferred) ??
      byIndex(preferred) ??
      drivers[0],
  );
  const field = race ? drivers : [driver];
  const start = Math.min(...field.map((d) => d.laps[0].startS));
  const end = Math.max(...field.map((d) => d.laps.at(-1)!.endS));
  const [atS, setAtS] = useState(() => {
    const time = Number(params.get("time"));
    if (firstMoment) return firstMoment.atS;
    return params.has("time") && Number.isFinite(time)
      ? Math.min(end, Math.max(start, time))
      : driver.laps[0].startS + (race ? 2 : 0.1);
  });
  const [selected, setSelected] = useState(firstMoment);
  const [pending, setPending] = useState(firstMoment);
  const savedTime = useRef(
    params.has("time") ? Number(params.get("time")) : NaN,
  );
  const [markLabel, setMarkLabel] = useState("");
  const [mark, setMark] = useState<number | null>(null);
  const [loop, setLoop] = useState(false);
  const [failedScene, setFailedScene] = useState(false);
  const [mapView, setMapView] = useState(params.get("camera") === "map");
  const [shot, setShot] = useState(() => initialView(params));
  const { camera } = shot;
  function chooseCamera(next: ReplayCamera | "map") {
    if (next === "map") {
      setMapView(true);
      return;
    }
    setFailedScene(false);
    setMapView(false);
    setShot(preset(next));
  }
  const [labels, setLabels] = useState(true);
  const [warning, setWarning] = useState(
    params.has(INCIDENT_QUERY_PARAM) && !firstMoment
      ? "This event has no recorded lap."
      : "",
  );
  const { tracks, failed, retry } = useSessionReplay(
    manifest,
    index,
    driver,
    atS,
    pending,
  );
  const cars = useMemo(
    () => (tracks ? sampleField(tracks, atS, geometry) : []),
    [tracks, atS, geometry],
  );
  const car = cars.find((c) => c.index === driver.index);
  const measured = tracks?.some((t) => t.timeline?.frames);
  const timeline = tracks?.find((t) => t.driver === driver)?.timeline;
  const first = timeline?.t[0];
  const nextSample =
    !car && timeline ? timeline.t.find((t) => t > atS) : undefined;
  const from = mark === null ? start : Math.max(start, mark - REPLAY_BEFORE_S);
  const to = mark === null ? end : Math.min(end, mark + REPLAY_AFTER_S);
  const replayFrom =
    first !== undefined && first >= from && first - from < 1 ? first : from;
  const clock = useReplayTransport(atS, setAtS, from, to, {
    buffering: !tracks || !!pending,
    loop,
    restartS: replayFrom,
  });
  const available =
    hasCockpit(getTrackId(manifest.trackName)) && manifest.position !== false;
  const inMap = mapView || !available || failedScene;
  const mapFallback = !!car && !car.positioned;
  const failScene = useCallback(() => setFailedScene(true), []);
  const showStage = () =>
    main.current?.closest('[role="region"]')?.scrollTo({ top: 0 });
  const select = useCallback(
    (d: ReplayDriver) => {
      if (!race && d !== driver) {
        setAtS(d.laps[0].startS + 0.1);
        setLoop(false);
        clock.pause();
      }
      setDriver(d);
      showStage();
    },
    [race, driver],
  );
  const jump = useCallback(
    (m: ReplayMoment) => {
      savedTime.current = NaN;
      setSelected(m);
      setPending(m);
      setWarning("");
      setMark(null);
      setLoop(false);
      setDriver((current) =>
        m.drivers.includes(current.index)
          ? current
          : drivers.find((d) => d.index === m.drivers[0])!,
      );
      setAtS(m.atS);
      showStage();
    },
    [drivers],
  );

  useEffect(() => {
    if (!pending || !tracks) return;
    const resolved = locateMoment(pending, tracks);
    const hit = resolved?.atS ?? null;
    setMarkLabel(resolved?.label ?? "");
    setPending(undefined);
    if (
      hit !== null &&
      !Number.isFinite(savedTime.current) &&
      !tracks.some(
        (t) => t.driver === driver && t.timeline && carStateAt(t.timeline, hit),
      )
    ) {
      const available = tracks.find(
        (t) =>
          pending.drivers.includes(t.driver.index) &&
          t.timeline &&
          carStateAt(t.timeline, hit),
      );
      if (available) setDriver(available.driver);
    }
    // A millisecond-rounded URL can land just beyond either clip boundary.
    // Restore those endpoints and the incident on the exact recording clock.
    const saved = savedTime.current;
    savedTime.current = NaN;
    const time =
      hit === null
        ? pending.atS
        : ([hit - REPLAY_BEFORE_S, hit, hit + REPLAY_AFTER_S].find(
            (t) => Number(t.toFixed(3)) === saved,
          ) ??
          (saved >= hit - REPLAY_BEFORE_S && saved <= hit + REPLAY_AFTER_S
            ? saved
            : hit));
    clock.seek(time);
    if (hit === null)
      setWarning("The event frame is missing from this recording.");
    else setMark(hit);
  }, [pending, tracks]);

  function leaveReview() {
    setSelected(undefined);
    setMark(null);
    setPending(undefined);
    setWarning("");
    setLoop(false);
  }
  function seekLap(n: number) {
    const lap = driver.laps.find((l) => l.lap.lapNumber === n);
    if (!lap) return;
    leaveReview();
    clock.pause();
    setAtS(Math.min(lap.endS, lap.startS + 0.1));
  }
  const currentLap = driver.laps.find((l) => l.startS <= atS && l.endS > atS);
  const across = selected?.drivers.find((i) => i !== driver.index);
  const other = byIndex(across);
  const rival = cars.find((c) => c.index === across);
  const missing = selected?.event["involved-drivers"]
    .filter((id) => !cars.some((c) => c.index === id))
    .map((id) => byIndex(id)?.name ?? `Car ${id}`)
    .join(", ");
  const gap = estimatedClearance(
    car?.state ?? null,
    rival?.state ?? null,
    carSize(manifest),
  );

  const nextLap = driver.laps.find((l) => l.startS > atS) ?? driver.laps[0];

  const link = () => {
    const url = new URL(location.href);
    url.searchParams.set("time", atS.toFixed(3));
    url.searchParams.set("car", String(driver.index));
    url.searchParams.set("camera", inMap ? "map" : camera);
    const orbit = orbitParam(shot);
    if (orbit && !inMap) url.searchParams.set("orbit", orbit);
    else url.searchParams.delete("orbit");
    if (selected && mark !== null)
      url.searchParams.set(INCIDENT_QUERY_PARAM, String(selected.event.id));
    else url.searchParams.delete(INCIDENT_QUERY_PARAM);
    return url.href;
  };
  // Replace a paused address, never push a history entry per camera or tick.
  useEffect(() => {
    if (clock.playing || pending || !tracks || warning) return;
    const timer = setTimeout(() => {
      const next = new URL(link()).searchParams;
      if (next.toString() !== params.toString())
        setParams(next, {
          replace: true,
          state: locationState,
          preventScrollReset: true,
        });
    }, 300);
    return () => clearTimeout(timer);
  }, [atS, driver, shot, inMap, mark, clock.playing, pending, tracks, warning]);
  const key = useEffectEvent((e: KeyboardEvent) => {
    if (
      e.altKey ||
      e.ctrlKey ||
      e.metaKey ||
      e.defaultPrevented ||
      e.isComposing
    )
      return;
    const target = e.target;
    if (
      !(target instanceof HTMLElement) ||
      target.isContentEditable ||
      target.closest(
        'input:not([type="range"]):not([type="checkbox"]),textarea,select,[role="textbox"],[role="dialog"],[aria-expanded="true"]',
      )
    )
      return;
    // A closing popup retains focus until its exit transition finishes.
    if (
      target.closest('[role="listbox"],[role="menu"]') &&
      !target.closest("[data-closed]")
    )
      return;
    // Space belongs to playback even after a camera, row or transport
    // button took focus. Capture before Base UI or the browser clicks it.
    if (e.key === " ") {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) clock.toggle();
      return;
    }
    if (
      e.key === "Enter" &&
      target instanceof HTMLInputElement &&
      target.type === "checkbox"
    ) {
      e.preventDefault();
      target.click();
      return;
    }
    if (e.key === "Escape" && selected) leaveReview();
    else if (
      (e.key === "ArrowLeft" || e.key === "ArrowRight") &&
      !target.closest('input,[role="radio"]')
    )
      clock.seek(
        atS + (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 5 : 0.1),
      );
    else if (e.key.toLowerCase() === "c" && available) {
      chooseCamera(
        cameras[
          (cameras.findIndex((c) => c.value === camera) + 1) % cameras.length
        ].value,
      );
    } else if (
      !inMap &&
      camera !== "onboard" &&
      ["0", "+", "=", "-"].includes(e.key)
    ) {
      setShot((v) =>
        e.key === "0"
          ? preset(v.camera)
          : adjustView(v, 0, 0, e.key === "-" ? 1 / 1.15 : 1.15),
      );
    } else return;
    e.preventDefault();
  });
  useEffect(() => {
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);
  const controls = (
    <div className="flex min-w-0 flex-wrap items-center gap-2 lg:gap-3">
      <PillSelect
        value={driver.index}
        onChange={(v) => select(byIndex(Number(v))!)}
        ariaLabel="Follow driver"
        className="max-w-48 max-lg:flex-1 max-lg:[&_button]:h-9"
        dotColor={driver.color}
        options={drivers.map((d) => ({ label: d.name, value: d.index }))}
      />
      <PillSelect
        value={currentLap?.lap.lapNumber ?? -1}
        onChange={(v) => seekLap(Number(v))}
        ariaLabel="Jump to lap"
        className="max-lg:[&_button]:h-9"
        leadingIcon={Repeat}
        options={[
          ...(!currentLap
            ? [{ label: "Jump to lap", value: -1, disabled: true }]
            : []),
          ...driver.laps.map((l) => ({
            label: `Lap ${l.lap.lapNumber}${!race && l.lap.lapTime ? " · " + msToLapTime(l.lap.lapTime) : ""}`,
            value: l.lap.lapNumber,
          })),
        ]}
      />
      <div className="ml-auto">
        {available && !inMap && (
          <Button
            size="icon"
            variant="ghost"
            title="Driver labels"
            aria-label="Driver labels"
            aria-pressed={labels}
            className="aria-pressed:text-tone-100"
            onClick={() => setLabels(!labels)}
          >
            <Tags className="size-4" />
          </Button>
        )}
      </div>
      <CopyButton
        getText={link}
        label="Copy link to this moment"
        className="text-tone-400"
      />
    </div>
  );
  const showRail = drivers.length > 1 || moments.length > 0;
  return (
    <div
      className={cn(
        "grid min-h-0 gap-4 lg:flex-1 lg:py-4",
        showRail &&
          "lg:grid-cols-[minmax(0,1fr)_18rem] xl:grid-cols-[minmax(0,1fr)_20rem] lg:grid-rows-[minmax(0,1fr)]",
      )}
    >
      <div ref={main} className="flex min-h-0 min-w-0 flex-col gap-2 lg:gap-3">
        {slot && createPortal(controls, slot)}
        <div className="lg:hidden">{controls}</div>
        <div className="relative isolate min-h-52 overflow-hidden rounded-xl bg-canvas ring-1 ring-tone-800 max-lg:aspect-[16/10] lg:flex-1">
          {!inMap && (
            <ReplayScene
              manifest={manifest}
              cars={cars}
              driver={driver}
              drivers={drivers}
              shot={shot}
              setShot={setShot}
              moving={clock.playing}
              select={select}
              onFailure={failScene}
              labels={labels}
            />
          )}
          {(inMap || mapFallback) && (
            <div
              className={cn(
                "absolute inset-0 bg-canvas lg:pb-20",
                available && "pt-12 sm:pt-14",
              )}
            >
              <FieldMap geometry={geometry} cars={cars} focus={driver.index} />
            </div>
          )}
          {car && !inMap && !mapFallback && (
            <div className="pointer-events-none absolute top-4 right-4 h-24 w-36 max-sm:top-2 max-sm:right-2 max-sm:h-12 max-sm:w-18">
              <FieldMap
                geometry={geometry}
                cars={cars}
                focus={driver.index}
                mini
              />
            </div>
          )}
          {!tracks || pending ? (
            <div
              role="status"
              className="absolute inset-0 grid place-items-center bg-canvas text-sm text-tone-400"
            >
              Loading recorded laps…
            </div>
          ) : !car ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-canvas/90 text-sm text-tone-400">
              <p>{driver.name} wasn’t recorded here.</p>
              {nextSample !== undefined && nextSample <= to ? (
                <Button size="sm" onClick={() => clock.seek(nextSample)}>
                  Jump to next sample
                </Button>
              ) : (
                <Button
                  size="sm"
                  onClick={() => seekLap(nextLap.lap.lapNumber)}
                >
                  Jump to lap {nextLap.lap.lapNumber}
                </Button>
              )}
            </div>
          ) : null}
          {car && (
            <div className="pointer-events-none absolute inset-x-4 bottom-4 hidden items-end justify-between gap-4 lg:flex">
              <Telemetry car={car} />
              {rival && <Telemetry car={rival} />}
            </div>
          )}
          {available && (
            <ReplayCameraControls
              view={shot}
              map={inMap}
              choose={chooseCamera}
            />
          )}
        </div>
        {car && (
          <div className="flex gap-2 lg:hidden">
            <Telemetry car={car} />
            {rival && <Telemetry car={rival} />}
          </div>
        )}
        <div className="space-y-2">
          {(warning || failed || failedScene || (car && !car.positioned)) && (
            <div className="flex items-center gap-2 text-xs text-tone-400">
              <AlertCircle className="size-3.5" />
              {warning ||
                (failed
                  ? "Some laps failed to load."
                  : failedScene
                    ? "3D unavailable. Showing the circuit map."
                    : "No recorded position. The map shows lap distance only.")}
              {failed && (
                <Button size="xs" onClick={retry}>
                  Retry
                </Button>
              )}
              {failedScene && (
                <Button size="xs" onClick={() => setFailedScene(false)}>
                  Retry 3D
                </Button>
              )}
            </div>
          )}
          {missing && !!tracks && !pending && (
            <p className="text-xs text-tone-400">
              No samples here for {missing}.
            </p>
          )}
          {selected && mark !== null && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Button size="sm" onClick={clock.restart}>
                <Play className="size-3" />
                Play run-up
              </Button>
              <Button
                size="sm"
                variant="subtle"
                onClick={() => clock.seek(mark)}
              >
                {markLabel}{" "}
                <span className="tabular-nums">
                  {atS - mark >= 0 ? "+" : ""}
                  {(atS - mark).toFixed(2)} s
                </span>
              </Button>
              {other && (
                <Button
                  size="sm"
                  variant="subtle"
                  onClick={() => select(other)}
                  className="max-w-44"
                >
                  <ArrowLeftRight className="size-3.5 shrink-0" />
                  <span className="truncate">{other.name}</span>
                </Button>
              )}
              {gap !== null && (
                <span
                  className="text-tone-400"
                  title="Estimated body clearance. An overlap alone cannot establish contact."
                >
                  Est. gap {gap.toFixed(1)} m
                </span>
              )}
              <Button
                size="sm"
                variant="ghost"
                onClick={leaveReview}
                className="ml-auto"
              >
                <X className="size-3.5" />
                Full session
              </Button>
            </div>
          )}
          <Scrubber
            start={from}
            end={to}
            atS={atS}
            seek={clock.seek}
            mark={mark}
            driver={driver}
            moments={moments}
          />
          <div className="flex flex-wrap items-center gap-x-1 gap-y-1 sm:gap-x-2">
            <div className="[&_button]:h-9 [&_svg]:size-4 [&>div>button]:w-9">
              <PlaybackControls
                playback={clock}
                playLabel="Play session"
                speedPicker={
                  <PillSelect
                    ariaLabel="Playback speed"
                    value={clock.speed}
                    trigger={{
                      className:
                        "h-9 w-14 rounded-lg text-xs font-medium text-tone-200 hover:bg-tone-800",
                      children: `${clock.speed}×`,
                    }}
                    options={clock.rates.map((v) => ({
                      label: v + "×",
                      value: v,
                    }))}
                    onChange={(v) =>
                      clock.setSpeed(
                        clock.rates.find((r) => String(r) === v) ?? 1,
                      )
                    }
                  />
                }
              />
            </div>
            {(
              [
                [-5, Rewind],
                [-0.1, ChevronLeft],
                [0.1, ChevronRight],
                [5, FastForward],
              ] as const
            ).map(([step, Icon]) => {
              const label = `${step < 0 ? "Back" : "Forward"} ${Math.abs(step)} s`;
              return (
                <Button
                  key={step}
                  size="icon"
                  variant="ghost"
                  className={cn(
                    "text-tone-400",
                    Math.abs(step) > 1 && "max-sm:hidden",
                  )}
                  title={label}
                  aria-label={label}
                  onClick={() => clock.seek(atS + step)}
                >
                  <Icon className="size-4" />
                </Button>
              );
            })}
            <Button
              size="icon"
              variant="ghost"
              aria-pressed={loop}
              title="Loop playback"
              aria-label="Loop playback"
              className="aria-pressed:text-active"
              onClick={() => setLoop(!loop)}
            >
              <Repeat className="size-4" />
            </Button>
            <span className="ml-auto text-xs tabular-nums text-tone-400">
              <span className="font-medium text-tone-100">{stamp(atS)}</span> /{" "}
              {stamp(to)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 text-xs text-tone-400">
            <span title="Positions, timing and vehicle dimensions can differ from the game. Use race-control reports to confirm contact.">
              {race
                ? measured
                  ? "Synced by game frame"
                  : "Estimated sync from lap times"
                : "Individual playback · Recorded laps only"}
            </span>
            {!inMap && (
              <span className="hidden text-tone-500 sm:inline">
                Fixed lighting · Weather effects off
              </span>
            )}
            <span className="shrink-0">
              {race
                ? `${cars.length} / ${drivers.length} cars`
                : `${driver.laps.length} lap${driver.laps.length === 1 ? "" : "s"}`}
            </span>
          </div>
        </div>
      </div>
      {showRail && (
        <ReplayRail
          index={index}
          selected={selected}
          jump={jump}
          driver={driver}
          select={select}
          cars={cars}
        />
      )}
    </div>
  );
}

function Telemetry({ car }: { car: FieldCar }) {
  const { speed, gear, throttle, brake } = car.state;
  return (
    <div className="flex min-w-0 items-center gap-4 rounded-lg px-3 py-2 text-xs tabular-nums max-lg:flex-1 max-lg:bg-canvas max-lg:text-tone-100 max-sm:flex-col max-sm:items-stretch max-sm:gap-1 lg:bg-black/75 lg:text-white">
      <div className="min-w-0 ">
        <div className="flex min-w-0 items-center gap-1.5" title={car.name}>
          <span
            className="size-2 shrink-0 rounded-full"
            style={{ background: car.color }}
          />
          <span className="max-w-40 truncate font-medium max-sm:max-w-full">
            {car.name}
          </span>
        </div>
        <div className="mt-1 whitespace-nowrap">
          <b className="text-xl font-medium leading-none max-sm:text-sm">
            {Number.isFinite(speed) ? Math.round(speed) : "–"}
          </b>{" "}
          <span className="text-2xs opacity-75">km/h</span>{" "}
          <b
            className="ml-1 inline-block min-w-4 rounded bg-white/15 text-center font-medium max-lg:bg-tone-800"
            title="Gear"
          >
            {Number.isFinite(gear)
              ? gear < 0
                ? "R"
                : gear === 0
                  ? "N"
                  : Math.round(gear)
              : "–"}
          </b>
        </div>
      </div>
      <div className="space-y-1.5">
        {(
          [
            ["Throttle", throttle, CHART_THEME.ahead],
            ["Brake", brake, CHART_THEME.behind],
          ] as const
        ).map(([label, v, color]) => (
          <div key={label} className="flex items-center gap-2 text-2xs">
            <span className="w-10 opacity-75">{label}</span>
            <div className="h-1 w-16 overflow-hidden rounded-full bg-white/25 max-lg:bg-tone-700 max-sm:flex-1">
              <div
                className="h-full"
                style={{
                  background: color,
                  width: `${Number.isFinite(v) ? v : 0}%`,
                }}
              />
            </div>
            <span className="w-7 text-right">
              {Number.isFinite(v) ? Math.round(v) + "%" : "–"}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Scrubber({
  start,
  end,
  atS,
  seek,
  mark,
  driver,
  moments,
}: {
  start: number;
  end: number;
  atS: number;
  seek: (t: number) => void;
  mark: number | null;
  driver: ReplayDriver;
  moments: ReplayMoment[];
}) {
  const position = (t: number) => `${(100 * (t - start)) / (end - start)}%`;
  const ticks = useMemo(
    () =>
      mark !== null
        ? [mark]
        : moments
            .filter((m) => m.event["message-type"] === "COLLISION")
            .map((m) => m.atS),
    [mark, moments],
  );
  return (
    <div className="relative flex h-8 items-center rounded-md focus-within:ring-1 focus-within:ring-tone-500">
      <div className="pointer-events-none absolute inset-x-1.5 h-1 rounded-full bg-tone-700">
        <div
          className="h-full rounded-full bg-tone-200"
          style={{ width: position(atS) }}
        />
        {mark === null &&
          driver.laps
            .slice(1)
            .map((l) => (
              <span
                key={l.lap.lapNumber}
                className="absolute top-0 h-2.5 w-px bg-tone-500"
                style={{ left: position(l.startS) }}
              />
            ))}
        {ticks.map(
          (t, i) =>
            t >= start &&
            t <= end && (
              <span
                key={i}
                className="absolute -top-2.5 h-1.5 w-0.5 rounded-full bg-behind"
                style={{ left: position(t) }}
              />
            ),
        )}
        <span
          className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-tone-50 ring-2 ring-tone-900"
          style={{ left: position(atS) }}
        />
      </div>
      <input
        type="range"
        min={start}
        max={end}
        step={0.01}
        value={atS}
        aria-label="Replay time"
        aria-valuetext={stamp(atS)}
        onChange={(e) => seek(Number(e.target.value))}
        className="absolute h-full w-full cursor-pointer opacity-0"
      />
    </div>
  );
}
