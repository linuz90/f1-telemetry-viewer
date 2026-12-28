import {
  memo,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useState,
  useRef,
  type RefObject,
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
import { lapRows, raceBoard } from "../../analysis/replayBoard";
import { estimatedClearance } from "../../analysis/replayGeometry";
import { carSize } from "../lap-telemetry/RoadMapLayers";
import {
  carStateAt,
  REPLAY_AFTER_S,
  REPLAY_BEFORE_S,
} from "../../analysis/incidentReplay";
import type { TrackMapGeometry } from "../../analysis/trackMap";
import { INCIDENT_QUERY_PARAM } from "../../constants/routes";
import { useDriverParams } from "../../hooks/useDriverParams";
import { useReplayIndex, useSessionReplay } from "../../hooks/useSessionReplay";
import { useTrackMap } from "../../hooks/useTrackMap";
import type { TelemetrySession } from "../../types/telemetry";
import type { LapRecordingManifest } from "../../utils/lapRecording/types";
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
import { LoadingRegion } from "../ui/Skeleton";
import { CircuitLoader, ReplayLoading, replayLayout } from "./ReplayLoading";
import { ReplayHud } from "./ReplayHud";
import { DriverPicker, ReplayLapPicker } from "./ReplayPickers";
import { ReplayRail } from "./ReplayRail";
import { FieldMap, ReplayScene } from "./ReplayScene";
import "../lap-telemetry/cockpit/coach.css";

const NO_CARS: FieldCar[] = [];

/** The arrows' step in seconds and how fast they glide, alone and with Shift. */
const FINE: readonly [stepS: number, boost: number] = [0.1, 1];
const FAST: typeof FINE = [5, 4];
/** How many times a second of the race the lists take the running order while
 * it plays. The picture's own tags and HUD take every frame's. */
const LISTS_HZ = 4;
/** And the small map: its cars move half a pixel in that time. */
const MAP_HZ = 12;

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
  if (!index || map === undefined)
    return <ReplayLoading track={manifest.trackName} />;
  if (!map || !index.drivers.length || !(manifest.trackLengthM > 0))
    return (
      <p className="py-6 text-sm text-tone-400">
        {!map
          ? "No circuit map for this layout."
          : "This save has no recorded laps with usable timing."}
      </p>
    );
  return (
    <Player
      session={session}
      index={index}
      manifest={manifest}
      geometry={map}
      initialDriver={viewed?.index ?? manifest.playerIndex}
    />
  );
}

function Player({
  session,
  index,
  manifest,
  geometry,
  initialDriver,
}: {
  session: TelemetrySession;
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
  const [drawn, setDrawn] = useState(false);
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
  const across = selected?.drivers.find((i) => i !== driver.index);
  const other = byIndex(across);
  const { tracks, failed, retry } = useSessionReplay(
    manifest,
    index,
    driver,
    atS,
    pending,
    across,
  );
  const live = useMemo(
    () =>
      tracks && !pending
        ? {
            tracks,
            driver,
            across,
            mark,
            measured: tracks.some((t) => t.timeline?.frames),
            atS,
            cars: sampleField(tracks, atS, geometry),
          }
        : null,
    [tracks, pending, driver, across, mark, atS, geometry],
  );
  // While laps load the last picture stays up, with the car, the instruments
  // and the order that belong to it.
  const last = useRef(live);
  useLayoutEffect(() => {
    if (live) last.current = live;
  }, [live]);
  const shown = live ?? last.current;
  const cars = shown?.cars ?? NO_CARS;
  const onScreen = shown?.driver ?? driver;
  const shownS = shown?.atS ?? atS;
  const car = cars.find((c) => c.index === onScreen.index);
  const board = useMemo(
    () => raceBoard(index, cars, shownS),
    [index, cars, shownS],
  );
  const positions = useMemo(
    () =>
      race
        ? new Map(board.map((row) => [row.driver.index, row.position]))
        : undefined,
    [board, race],
  );
  const laps = useMemo(
    () => lapRows(session, index, driver),
    [session, index, driver],
  );
  const timelineOf = (id: number | undefined) =>
    shown?.tracks.find((t) => t.driver.index === id)?.timeline;
  const timeline = timelineOf(onScreen.index);
  const first = timeline?.t[0];
  const nextSample =
    !car && timeline ? timeline.t.find((t) => t > atS) : undefined;
  const from = mark === null ? start : Math.max(start, mark - REPLAY_BEFORE_S);
  const to = mark === null ? end : Math.min(end, mark + REPLAY_AFTER_S);
  const replayFrom =
    first !== undefined && first >= from && first - from < 1 ? first : from;
  const clock = useReplayTransport(atS, setAtS, from, to, {
    buffering: !live,
    loop,
    restartS: replayFrom,
  });
  const moving = clock.playing || clock.gliding;
  const listed = useMemo(
    () => board,
    [index, moving ? Math.floor(shownS * LISTS_HZ) : board],
  );
  const mapped = useMemo(
    () => cars,
    [onScreen, moving ? Math.floor(shownS * MAP_HZ) : cars],
  );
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
  /** A place chosen by hand wins over an incident that is still loading. */
  function seek(t: number) {
    if (pending) leaveReview();
    clock.seek(t);
  }
  const nudge = (byS: number) => seek(atS + byS);
  const press: typeof clock.press = (...how) => {
    if (pending) leaveReview();
    clock.press(...how);
  };
  function seekLap(n: number) {
    const lap = driver.laps.find((l) => l.lap.lapNumber === n);
    if (!lap) return;
    leaveReview();
    clock.pause();
    setAtS(Math.min(lap.endS, lap.startS + 0.1));
  }
  const currentLap = driver.laps.find((l) => l.startS <= atS && l.endS > atS);
  const rival = cars.find((c) => c.index === shown?.across);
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
    if (moving || pending || !tracks || warning) return;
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
  }, [atS, driver, shot, inMap, mark, moving, pending, tracks, warning]);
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
      !target.closest('[role="radio"]')
    ) {
      const way = e.key === "ArrowLeft" ? -1 : 1;
      if (!e.repeat) press(way, ...(e.shiftKey ? FAST : FINE));
    } else if (e.key.toLowerCase() === "c" && available) {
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
    // A focused menu button would take the letter as a search of its options.
    e.stopPropagation();
  });
  const keyUp = useEffectEvent((e: KeyboardEvent) => {
    if (e.key === "ArrowLeft") clock.release(-1);
    else if (e.key === "ArrowRight") clock.release(1);
  });
  useEffect(() => {
    window.addEventListener("keydown", key, true);
    window.addEventListener("keyup", keyUp, true);
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("keyup", keyUp, true);
    };
  }, []);
  // The menus and buttons are rendered again only when they change. Every frame,
  // they took longer than the rest of the page. So they act on what is latest
  // when they are pressed, not on what was there when they were rendered.
  const latest = useRef({ clock, link, press, seekLap, nudge });
  useLayoutEffect(() => {
    latest.current = { clock, link, press, seekLap, nudge };
  });
  const lapNumber = currentLap?.lap.lapNumber;
  const controls = useMemo(
    () => (
      <div className="flex min-w-0 flex-wrap items-center gap-2 lg:gap-3">
        <DriverPicker
          driver={driver}
          board={listed}
          race={race}
          select={(id) => select(byIndex(id)!)}
          className="max-lg:flex-1"
        />
        <ReplayLapPicker
          rows={laps}
          current={lapNumber}
          race={race}
          seek={(n) => latest.current.seekLap(n)}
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
          getText={() => latest.current.link()}
          label="Copy link to this moment"
          className="text-tone-400"
        />
      </div>
    ),
    [driver, listed, race, select, laps, lapNumber, available, inMap, labels],
  );
  const cameraMenu = useMemo(
    () =>
      available && (
        <ReplayCameraControls view={shot} map={inMap} choose={chooseCamera} />
      ),
    [available, shot, inMap],
  );
  const showRail = drivers.length > 1 || moments.length > 0;
  return (
    <div className={cn(replayLayout.grid, showRail && replayLayout.withRail)}>
      <div ref={main} className={replayLayout.main}>
        {slot && createPortal(controls, slot)}
        <div className="lg:hidden">{controls}</div>
        <div className={replayLayout.frame}>
          <div className={replayLayout.view}>
            {!inMap && (
              <ReplayScene
                manifest={manifest}
                geometry={geometry}
                cars={cars}
                driver={onScreen}
                drivers={drivers}
                positions={positions}
                shot={shot}
                setShot={setShot}
                moving={moving}
                select={select}
                onFailure={failScene}
                onDrawn={setDrawn}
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
                <FieldMap
                  geometry={geometry}
                  cars={cars}
                  focus={onScreen.index}
                />
              </div>
            )}
            {car && !inMap && !mapFallback && (
              <div
                data-over-scene
                className="pointer-events-none absolute top-4 right-4 h-26 w-38 rounded-xl bg-zinc-950/55 p-1.5 ring-1 ring-white/10 ring-inset max-sm:top-2 max-sm:right-2 max-sm:h-14 max-sm:w-20 max-sm:rounded-lg max-sm:p-1"
              >
                <FieldMap
                  geometry={geometry}
                  cars={mapped}
                  focus={onScreen.index}
                  mini
                />
              </div>
            )}
            {!shown ? (
              <p role="status" className="sr-only">
                Loading recorded laps
              </p>
            ) : !live ? (
              <LoadingRegion
                label="Loading recorded laps"
                className="absolute top-4 left-1/2 flex h-9 -translate-x-1/2 items-center rounded-lg bg-zinc-950 px-3 text-xs font-medium whitespace-nowrap text-white max-sm:top-13 max-sm:left-2 max-sm:translate-x-0"
              >
                Loading{currentLap ? ` lap ${currentLap.lap.lapNumber}` : ""}…
              </LoadingRegion>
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
            {car && timeline && (
              <ReplayHud
                manifest={manifest}
                geometry={geometry}
                car={car}
                timeline={timeline}
                rival={rival}
                rivalTimeline={timelineOf(shown?.across)}
                row={board.find((row) => row.driver === onScreen)}
                tyreLaps={
                  onScreen.laps.find(
                    (l) => l.startS <= shownS && l.endS > shownS,
                  )?.lap.tyreLaps
                }
                race={race}
                atS={shownS}
                nearS={shown?.mark ?? undefined}
                outside={inMap || camera !== "onboard"}
              />
            )}
            {cameraMenu}
            <CircuitLoader
              geometry={geometry}
              done={!!shown && (inMap || mapFallback || drawn)}
            />
          </div>
        </div>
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
          {missing && live && (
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
            moving={moving}
            seek={seek}
            mark={mark}
            driver={driver}
            moments={moments}
          />
          <div className="flex flex-wrap items-center gap-x-1 gap-y-1 sm:gap-x-2">
            <Transport
              playing={clock.playing}
              speed={clock.speed}
              rates={clock.rates}
              loop={loop}
              setLoop={setLoop}
              latest={latest}
            />
            <span className="ml-auto text-xs tabular-nums text-tone-400">
              <span className="font-medium text-tone-100">{stamp(atS)}</span> /{" "}
              {stamp(to)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 text-xs text-tone-400">
            <span title="Positions, timing and vehicle dimensions can differ from the game. Use race-control reports to confirm contact.">
              {race
                ? shown?.measured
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
          board={listed}
        />
      )}
    </div>
  );
}

type Clock = ReturnType<typeof useReplayTransport>;

/** The buttons that play, step and loop. */
const Transport = memo(function Transport({
  playing,
  speed,
  rates,
  loop,
  setLoop,
  latest,
}: Pick<Clock, "playing" | "speed" | "rates"> & {
  loop: boolean;
  setLoop: (loop: boolean) => void;
  latest: RefObject<{
    clock: Clock;
    press: Clock["press"];
    nudge: (byS: number) => void;
  }>;
}) {
  return (
    <>
      <div className="[&_button]:h-9 [&_svg]:size-4 [&>div>button]:w-9">
        <PlaybackControls
          playback={{
            playing,
            speed,
            toggle: () => latest.current.clock.toggle(),
            restart: () => latest.current.clock.restart(),
            cycleSpeed: () => latest.current.clock.cycleSpeed(),
          }}
          playLabel="Play session"
          speedPicker={
            <PillSelect
              ariaLabel="Playback speed"
              value={speed}
              trigger={{
                className:
                  "h-9 w-14 rounded-lg text-xs font-medium text-tone-200 hover:bg-tone-800",
                children: `${speed}×`,
              }}
              options={rates.map((v) => ({
                label: v + "×",
                value: v,
              }))}
              onChange={(v) =>
                latest.current.clock.setSpeed(
                  rates.find((r) => String(r) === v) ?? 1,
                )
              }
            />
          }
        />
      </div>
      {(
        [
          [-1, FAST, Rewind],
          [-1, FINE, ChevronLeft],
          [1, FINE, ChevronRight],
          [1, FAST, FastForward],
        ] as const
      ).map(([way, pace, Icon]) => {
        const [step] = pace;
        const label = `${way < 0 ? "Back" : "Forward"} ${step} s`;
        const keys = `${pace === FAST ? "⇧" : ""}${way < 0 ? "←" : "→"}`;
        return (
          <Button
            key={way * step}
            size="icon"
            variant="ghost"
            className={cn(
              "touch-none text-tone-400 select-none",
              step > 1 && "max-sm:hidden",
            )}
            title={`${label} (${keys}) · Hold to ${way < 0 ? "rewind" : "fast-forward"}`}
            aria-label={label}
            onPointerDown={(e) => {
              if (e.button) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              latest.current.press(way, ...pace);
            }}
            onLostPointerCapture={() => latest.current.clock.release(way)}
            onContextMenu={(e) => e.preventDefault()}
            // A pointer's own click has already stepped.
            onClick={(e) => {
              if (!e.detail) latest.current.nudge(way * step);
            }}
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
    </>
  );
});

function Scrubber({
  start,
  end,
  atS,
  moving,
  seek,
  mark,
  driver,
  moments,
}: {
  start: number;
  end: number;
  atS: number;
  moving: boolean;
  seek: (t: number) => void;
  mark: number | null;
  driver: ReplayDriver;
  moments: ReplayMoment[];
}) {
  // To a tenth of a pixel or so. Over a race the playhead takes a quarter of a
  // second to get that far, and until then there is nothing to lay out again.
  const position = (t: number) =>
    `${((100 * (t - start)) / (end - start)).toFixed(2)}%`;
  // The slider itself is unseen, and only says where it is.
  const value = moving ? Math.max(start, Math.floor(atS)) : atS;
  // Laps and contacts, which stay put while the playhead moves.
  const marks = useMemo(() => {
    const ticks =
      mark !== null
        ? [mark]
        : moments
            .filter((m) => m.event["message-type"] === "COLLISION")
            .map((m) => m.atS);
    return (
      <>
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
      </>
    );
  }, [mark, moments, driver, start, end]);
  return (
    <div className="relative flex h-8 items-center rounded-md focus-within:ring-1 focus-within:ring-tone-500">
      <div className="pointer-events-none absolute inset-x-1.5 h-1 rounded-full bg-tone-700">
        <div
          className="h-full rounded-full bg-tone-200"
          style={{ width: position(atS) }}
        />
        {marks}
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
        value={value}
        aria-label="Replay time"
        aria-valuetext={stamp(value)}
        onChange={(e) => seek(Number(e.target.value))}
        className="absolute h-full w-full cursor-pointer opacity-0"
      />
    </div>
  );
}
