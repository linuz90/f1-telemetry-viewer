import { CircleHelp, View, X } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  coachStops,
  tipDistance,
  buildCoachChecks,
} from "../../analysis/lapCoach";
import { LapCoach, hasCockpit } from "./LapCoach";
import { buildEnergyLedger } from "../../analysis/lapEnergy";
import {
  buildLapSeries,
  ersCapacityJ,
  compareLaps,
  sectorGaps,
  type LapTip,
  type PreparedLap,
} from "../../analysis/lapTelemetryAnalysis";
import { buildLapLine, buildTrackMarkers } from "../../analysis/trackMap";
import { LAP_POSITION_HINT_STORAGE_KEY } from "../../constants/storage";
import { useTrackMap } from "../../hooks/useTrackMap";
import { cn } from "../../utils/cn";
import { readStoredBoolean, writeStoredBoolean } from "../../utils/storage";
import { getTrackCorners, getTrackId } from "../../utils/tracks";
import { SegmentedControl } from "../ui/SegmentedControl";
import { Skeleton } from "../ui/Skeleton";
import { wellClass } from "../ui/surfaces";
import { EnergyLedger } from "./EnergyLedger";
import { isF126 } from "./ers";
import { createHoverStore } from "./hoverStore";
import { LapPanels } from "./LapPanels";
import { LapReadout } from "./LapReadout";
import { LapGapHeadline, LapTipsList, signed, timeClass } from "./LapTipsList";
import { LapTraceCharts } from "./LapTraceCharts";
import { LapTrackMap } from "./LapTrackMap";
import { useMapLayer } from "./lapView";
import { MAP_LAYERS, type MapLayer } from "./mapLayers";
import { DEFAULT_PANE_VISIBILITY, PANE_IDS, usePaneVisibility } from "./panes";
import { RoadMap } from "./RoadMap";
import { TracePaneMenu } from "./TracePaneMenu";
import type { TraceExtras } from "./traceLayout";
import type { SlotLap } from "./types";
import { useLapPlayback } from "./useLapPlayback";

/**
 * A corner close-up runs from this far before the slowest point, where the
 * braking is, to this far past it at most. A unit's own stretch starts at the
 * first lift, which on a fast approach is several hundred metres earlier.
 */
const CLOSE_UP_BEFORE_APEX_M = 160;
const CLOSE_UP_AFTER_APEX_M = 200;
/**
 * A linked incident opens on the run-up, where the moves that led to it
 * are: from the turn before the incident's own, at least the shorter reach
 * back and at most the longer one, so a long straight stays in proportion.
 * Then a little of the aftermath; a narrow band marks the spot itself.
 */
const INCIDENT_MIN_RUNUP_M = 300;
const INCIDENT_MAX_RUNUP_M = 800;
const INCIDENT_AFTER_M = 150;
const INCIDENT_MARK_M = 12;

/** Where an incident's run-up starts: the last turn at least the shorter reach back. */
function incidentRunUpStart(
  incidentM: number,
  corners: readonly { distanceM: number }[],
): number {
  const turnBefore = corners
    .map((corner) => corner.distanceM)
    .filter((d) => d <= incidentM - INCIDENT_MIN_RUNUP_M)
    .reduce((last, d) => Math.max(last, d), Number.NEGATIVE_INFINITY);
  return Math.max(0, incidentM - INCIDENT_MAX_RUNUP_M, turnBefore);
}

type ZoomPreset = "all" | "s1" | "s2" | "s3";

/**
 * Tips, traces, track map and readout for prepared laps (A first), arranged by
 * `LapPanels`. Owns only view state; mount it with a `key` per selection so
 * zoom and the picked tip reset when the laps change.
 */
export function LapComparisonView({
  slots,
  laps,
  loadedLaps,
  sectorStarts,
  track,
  chips,
  incidentAtM,
  hideGap = false,
}: {
  slots: readonly SlotLap[];
  laps: readonly PreparedLap[];
  loadedLaps?: readonly PreparedLap[];
  sectorStarts?: [number, number];
  /** Exporter track name, for the outline map. */
  track?: string;
  /** The section's lap chips, set here beside the gap at the line; absent with one lap. */
  chips?: ReactNode;
  /** Lap distance of a linked race-control incident, opened zoomed on. */
  incidentAtM?: number;
  /**
   * Leave out the time gap, for an incident between a car and the one
   * lapping it: their laps began a lap apart, so the gap between them is not.
   */
  hideGap?: boolean;
}) {
  const [hoverStore] = useState(createHoverStore);
  const [paneVisibility, setPaneVisibility] = usePaneVisibility();
  const lapLengthM = laps[0].trackLengthM;
  const incidentD =
    incidentAtM === undefined
      ? undefined
      : Math.min(lapLengthM, Math.max(0, incidentAtM));
  const [loop, setLoop] = useState<[number, number] | null>(null);
  const [zoom, updateZoom] = useState<[number, number] | null>(() =>
    incidentD === undefined
      ? null
      : [
          incidentRunUpStart(
            incidentD,
            track ? getTrackCorners(track, lapLengthM) : [],
          ),
          Math.min(lapLengthM, incidentD + INCIDENT_AFTER_M),
        ],
  );
  const [selectedTipId, setSelectedTipId] = useState<string | null>(null);
  // Hovering a row lights up its stretch on the map, and the other way round.
  const [hoveredTipId, setHoveredTipId] = useState<string | null>(null);
  const [hoveredStretch, setHoveredStretch] = useState<{
    from: number;
    to: number;
  } | null>(null);
  // A battery ledger row picked where no tip exists to carry the selection.
  const [selectedStretch, setSelectedStretch] = useState<{
    unitIndex: number;
  } | null>(null);

  useEffect(() => {
    if (!zoom) return;
    // Skips Esc already claimed by an open menu or dialog, and claims it so
    // full screen stays on (`LapTelemetryFrame`).
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      setSelectedTipId(null);
      setSelectedStretch(null);
      setZoom(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [zoom]);

  const fullSeries = useMemo(() => buildLapSeries(laps), [laps]);
  // Every gap shown (pane, readout, the map's time layer) reads `series.gaps`.
  const series = useMemo(
    () => (hideGap ? { ...fullSeries, gaps: [] } : fullSeries),
    [fullSeries, hideGap],
  );
  // Cars without ERS record a flat or missing battery trace.
  const hasBattery = useMemo(
    () =>
      series.laps.some(
        (lap) => lap.ersRecorded.store && lap.channels.ersMj.some((v) => v > 0),
      ),
    [series],
  );
  const hasDeploy = useMemo(
    () =>
      series.laps.some(
        (lap) =>
          lap.ersRecorded.mode && lap.channels.ersMode.some((v) => v >= 1),
      ),
    [series],
  );

  const [mapLayer, setMapLayer] = useMapLayer();
  // The road and its furniture; absent while loading and for layouts the
  // game data does not cover, where every map falls back to the old outline.
  const trackMap = useTrackMap(track);
  const is2026 = isF126(slots[0].candidate.recording);
  const markers = useMemo(
    () =>
      trackMap
        ? buildTrackMarkers(trackMap.data, is2026, series.trackLengthM)
        : undefined,
    [trackMap, is2026, series.trackLengthM],
  );
  const comparison = useMemo(
    () =>
      laps.length >= 2
        ? compareLaps(laps[0], laps[1], {
            sectorStarts,
            loadedLaps: loadedLaps ?? laps,
            wingZones: markers?.wingZones,
            corners: track
              ? getTrackCorners(track, laps[0].trackLengthM)
              : undefined,
          })
        : null,
    [laps, loadedLaps, markers, sectorStarts, track],
  );

  const lines = useMemo(
    () =>
      trackMap
        ? series.laps.map((lap) =>
            buildLapLine(
              trackMap,
              series.grid,
              series.trackLengthM,
              lap.position,
              lap.yaw,
            ),
          )
        : undefined,
    [trackMap, series],
  );
  const hasLine = !!lines?.some((line) => line.recorded);
  const extras = useMemo(
    (): TraceExtras => ({
      markers,
      geometry: trackMap ?? undefined,
      lines,
      is2026,
    }),
    [markers, trackMap, lines, is2026],
  );
  const ledger = useMemo(
    () => (comparison ? buildEnergyLedger(series, comparison.units) : null),
    [comparison, series],
  );
  const [positionHintDismissed, setPositionHintDismissed] = useState(() =>
    readStoredBoolean(LAP_POSITION_HINT_STORAGE_KEY),
  );

  const availablePanes = PANE_IDS.filter((id) => {
    switch (id) {
      case "gap":
        return series.gaps.length > 0;
      case "ers":
        return hasBattery;
      case "track":
        return !!markers;
      case "deploy":
        return hasDeploy;
      case "line":
        return hasLine;
      default:
        return true;
    }
  });

  const trackLengthM = series.trackLengthM;
  // Stable props keep memoized trace panes from redrawing on tip hover.
  const domain = useMemo(
    (): [number, number] => zoom ?? [0, trackLengthM],
    [zoom, trackLengthM],
  );
  const layout = track ? getTrackId(track) : "";
  const [ready, setReady] = useState(false);
  const [cockpit, setCockpit] = useState(false);
  const [mode, setMode] = useState<"Coach" | "Free">("Coach");

  const stops = useMemo(
    () => coachStops(cockpit ? comparison : null),
    [cockpit, comparison],
  );
  const checks = useMemo(
    () => buildCoachChecks(series, cockpit ? (comparison?.tips ?? []) : []),
    [series, comparison, cockpit],
  );
  const corners = useMemo(
    () => (track ? getTrackCorners(track, trackLengthM) : []),
    [track, trackLengthM],
  );
  function setZoom(next: [number, number] | null) {
    setLoop(null);
    updateZoom(next);
  }
  const playback = useLapPlayback({
    store: hoverStore,
    grid: series.grid,
    time: series.laps[0].time,
    range: domain,
    loop: ready ? loop : null,
    stops: ready && mode === "Coach" ? stops : undefined,
    checkEnds: ready ? checks.ends : undefined,
  });
  // A stored preference can hide every pane these laps can draw, e.g. Gap
  // alone and then a single lap; fall back to the defaults.
  const visibility = availablePanes.some((id) => paneVisibility[id])
    ? paneVisibility
    : DEFAULT_PANE_VISIBILITY;
  const panes = availablePanes.filter((id) => visibility[id]);
  const selectedTip = comparison?.tips.find((tip) => tip.id === selectedTipId);
  const hoveredTip = comparison?.tips.find((tip) => tip.id === hoveredTipId);
  const highlight = useMemo(
    () =>
      selectedTip
        ? { from: selectedTip.from, to: selectedTip.to }
        : incidentD !== undefined
          ? {
              from: incidentD - INCIDENT_MARK_M,
              to: incidentD + INCIDENT_MARK_M,
            }
          : undefined,
    [selectedTip, incidentD],
  );
  // Without a hover the cursor rests on the tip in focus, else the one worth
  // most (an observation only when nothing else is in view), so the readouts
  // and the cars on the map open on a moment that matters, not on dashes. It
  // rests at the corner's slowest point, inside what the map frames, or
  // halfway down a straight. Zoomed to a sector, only tips in view count, and
  // the resting point stays inside it.
  const [viewFrom, viewTo] = zoom ?? [0, trackLengthM];
  const restTip =
    selectedTip ??
    comparison?.tips.reduce<LapTip | undefined>(
      (best, tip) =>
        tip.to > viewFrom &&
        tip.from < viewTo &&
        (!best ||
          ((tip.kind === "note") === (best.kind === "note")
            ? Math.abs(tip.timeS) > Math.abs(best.timeS)
            : best.kind === "note"))
          ? tip
          : best,
      undefined,
    );
  // A linked incident in view holds the cursor until a tip is picked.
  const restOnIncident =
    incidentD !== undefined &&
    !selectedTip &&
    incidentD >= viewFrom &&
    incidentD <= viewTo;
  const restDistance = restOnIncident
    ? incidentD
    : restTip && comparison
      ? Math.min(
          viewTo,
          Math.max(viewFrom, tipDistance(restTip, comparison.units)),
        )
      : null;
  useEffect(() => hoverStore.setRest(restDistance), [hoverStore, restDistance]);
  const comparisonSlot = slots[1];
  const comparisonName = !comparisonSlot
    ? ""
    : comparisonSlot.label !== "You"
      ? comparisonSlot.label
      : slots[0].label === "You"
        ? "your other lap"
        : "you";
  const sectorDeltasS = useMemo(
    () =>
      sectorStarts && series.laps.length >= 2 && !hideGap
        ? sectorGaps(series, sectorStarts)[0]?.deltasS
        : undefined,
    [series, sectorStarts, hideGap],
  );

  const selectTip = (tip: LapTip | null) => {
    setSelectedStretch(null);
    setSelectedTipId(tip?.id ?? null);
    // The tip takes the cursor: a parked head lets go, and so does a hover
    // until the pointer moves again, such as the click on a map pill that
    // the map then glides away from.
    hoverStore.set(null);
    if (cockpit && tip && comparison) {
      // A manual selection can be outside the three automatic stops. Park
      // the shared head even when playback was already running.
      hoverStore.setPlaying(false);
      hoverStore.seek(tipDistance(tip, comparison.units));
    } else if (!hoverStore.isPlaying()) hoverStore.seek(null);
    if (!tip) {
      setZoom(null);
      return;
    }
    const pad = Math.max(60, (tip.to - tip.from) * 0.12);
    setZoom([
      Math.max(0, tip.from - pad),
      Math.min(trackLengthM, tip.to + pad),
    ]);
    // Battery tips are read off the stored-energy trace.
    if (tip.category === "Battery" && !visibility.ers)
      setPaneVisibility({ ...visibility, ers: true });
  };

  const setZoomPreset = (preset: ZoomPreset) => {
    setSelectedTipId(null);
    setSelectedStretch(null);
    if (preset === "all" || !sectorStarts) {
      setZoom(null);
      return;
    }
    const bounds: Record<Exclude<ZoomPreset, "all">, [number, number]> = {
      s1: [0, sectorStarts[0]],
      s2: [sectorStarts[0], sectorStarts[1]],
      s3: [sectorStarts[1], trackLengthM],
    };
    setZoom(bounds[preset]);
  };
  // What the map frames. A picked tip shows its corner, from the first lift
  // to where both laps are flat again, not the straight its stretch runs on
  // down; a zoom dragged on the traces shows that stretch.
  const cornerOf = (tip: LapTip | undefined) => {
    const unit = comparison?.units.find((u) => u.index === tip?.unitIndex);
    if (!unit) return null;
    return unit.kind === "corner"
      ? {
          from: Math.max(unit.from, unit.apexD - CLOSE_UP_BEFORE_APEX_M),
          to: Math.min(
            unit.to,
            Math.max(unit.flatD, unit.apexD + 40),
            unit.apexD + CLOSE_UP_AFTER_APEX_M,
          ),
        }
      : { from: unit.from, to: unit.to };
  };
  const selectedCorner = cornerOf(selectedTip);
  const zoomFocus = useMemo(
    () => (zoom ? { from: zoom[0], to: zoom[1] } : null),
    [zoom],
  );
  // The map compares a focus by its two distances, so a new object each
  // render does not send it gliding.
  const focus = selectedCorner ?? zoomFocus;
  // The time layer is A against B; alone, a lap whose saved layer is Time
  // shows its line instead, and the picker says so.
  const timeLayer = !!comparison && !hideGap;
  const shownLayer: MapLayer =
    !timeLayer && mapLayer === "time" ? "laps" : mapLayer;
  // The circuit's own shape, within what the Track panel holds well.
  const mapAspect = trackMap
    ? Math.min(1.6, Math.max(1.1, trackMap.bounds[2] / trackMap.bounds[3]))
    : 1.5;

  const tips = comparison && comparisonSlot && (
    <>
      <LapTipsList
        comparison={comparison}
        selectedTipId={selectedTipId}
        hoveredTipId={hoveredTipId}
        onSelectTip={selectTip}
        onHoverTip={(tip) => setHoveredTipId(tip?.id ?? null)}
      />
      {ledger && (
        <EnergyLedger
          ledger={ledger}
          slots={slots}
          is2026={is2026}
          batteryMj={ersCapacityJ(laps[0].context) / 1_000_000}
          selectedUnitIndex={
            selectedTip?.unitIndex ?? selectedStretch?.unitIndex ?? null
          }
          onHoverRow={(row) => {
            setHoveredTipId(
              comparison.tips.find((tip) => tip.unitIndex === row?.unitIndex)
                ?.id ?? null,
            );
            setHoveredStretch(row && { from: row.from, to: row.to });
          }}
          onSelectRow={(row) => {
            const tip =
              row && comparison.tips.find((t) => t.unitIndex === row.unitIndex);
            if (!row || tip) {
              setSelectedStretch(null);
              selectTip(tip ?? null);
              return;
            }
            // A stretch under the tip floor has no tip to select; zoom to it.
            setSelectedTipId(null);
            setSelectedStretch({ unitIndex: row.unitIndex });
            const pad = Math.max(60, (row.to - row.from) * 0.12);
            setZoom([
              Math.max(0, row.from - pad),
              Math.min(trackLengthM, row.to + pad),
            ]);
          }}
        />
      )}
    </>
  );

  const zoomPreset: ZoomPreset | undefined = !zoom
    ? "all"
    : sectorStarts && zoom[0] === 0 && zoom[1] === sectorStarts[0]
      ? "s1"
      : sectorStarts &&
          zoom[0] === sectorStarts[0] &&
          zoom[1] === sectorStarts[1]
        ? "s2"
        : sectorStarts &&
            zoom[0] === sectorStarts[1] &&
            zoom[1] === trackLengthM
          ? "s3"
          : undefined;

  // Each sector's gap rides on its zoom preset, so the gaps and the way into
  // each sector are one control.
  const tools = (
    <>
      {sectorStarts && (
        <SegmentedControl<ZoomPreset>
          ariaLabel="Zoom"
          size="sm"
          value={zoomPreset ?? ("" as ZoomPreset)}
          onChange={setZoomPreset}
          options={[
            { value: "all", label: "Full lap" },
            ...(["s1", "s2", "s3"] as const).map((value, index) => {
              const delta = sectorDeltasS?.[index];
              return {
                value,
                label: `S${index + 1}`,
                meta: delta === undefined ? undefined : signed(delta),
                metaClassName:
                  delta === undefined ? undefined : timeClass(delta),
              };
            }),
          ]}
        />
      )}
      {lines && hasCockpit(layout) && (
        <button
          type="button"
          aria-pressed={cockpit}
          onClick={() => {
            setCockpit(!cockpit);
            setLoop(null);
          }}
          className={cn(
            "flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium",
            cockpit
              ? "bg-tone-800 text-tone-100"
              : "text-tone-400 ring-1 ring-inset ring-tone-800 hover:text-tone-100",
          )}
        >
          <View className="size-3.5" />
          Lap Coach
        </button>
      )}
      <TracePaneMenu
        available={availablePanes}
        visibility={visibility}
        onChange={setPaneVisibility}
      />
      <span
        className="text-tone-600 transition-colors hover:text-tone-400"
        title="Drag across the traces to zoom; double-click or Esc to reset"
      >
        <CircleHelp
          className="size-4"
          aria-label="Drag across the traces to zoom; double-click or Esc to reset"
        />
      </span>
    </>
  );

  const positionHint = trackMap && !hasLine && !positionHintDismissed && (
    <p className="flex items-start justify-between gap-3 rounded-lg bg-tone-800/40 px-3 py-2 text-xs text-tone-400">
      <span>
        To compare racing lines, record the car's position: turn on{" "}
        <span className="text-tone-200">Position X</span>,{" "}
        <span className="text-tone-200">Position Z</span> and{" "}
        <span className="text-tone-200">Yaw</span> in the Lap analyzer's sensors
        in Pits n' Giggles. Yaw turns each car on the map to show its slip
        through corners.
      </span>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={() => {
          setPositionHintDismissed(true);
          writeStoredBoolean(LAP_POSITION_HINT_STORAGE_KEY, true);
        }}
        className="-m-1 shrink-0 rounded-md p-1 text-tone-500 transition-colors hover:bg-tone-800 hover:text-tone-200"
      >
        <X className="size-3.5" />
      </button>
    </p>
  );

  const traces = (
    <>
      {cockpit && lines && (
        <LapCoach
          layout={layout}
          timeOfDay={laps[0].context.timeOfDay}
          weather={laps[0].context.weather}
          onReady={setReady}
          series={series}
          lines={lines}
          batteryMj={ersCapacityJ(laps[0].context) / 1_000_000}
          name={
            // Another driver's ghost carries their name; one of the same
            // driver's laps, its lap number.
            !comparisonSlot
              ? ""
              : comparisonSlot.label !== slots[0].label
                ? comparisonSlot.label
                : `L${comparisonSlot.candidate.ref.lapNumber}`
          }
          store={hoverStore}
          playback={playback}
          range={domain}
          mode={mode}
          setMode={setMode}
          loop={loop}
          setLoop={setLoop}
          stops={stops}
          checkAt={checks.at}
          picked={
            selectedTip && restDistance !== null
              ? { tip: selectedTip, distance: restDistance }
              : null
          }
          corners={corners}
          onLeaveZoom={() => setZoomPreset("all")}
        />
      )}
      <LapTraceCharts
        series={series}
        slots={slots}
        panes={panes}
        domain={domain}
        onDomainChange={(next) => {
          setSelectedTipId(null);
          setSelectedStretch(null);
          setZoom(next);
        }}
        highlight={highlight}
        sectorStarts={sectorStarts}
        hoverStore={hoverStore}
        extras={extras}
      />
      {positionHint}
    </>
  );

  // The game's road, to scale; while it loads, its place is held. Layouts the
  // game data does not cover get the old outline instead.
  const map =
    track && trackMap === undefined ? (
      <Skeleton className="rounded-xl" style={{ aspectRatio: mapAspect }} />
    ) : trackMap && lines ? (
      <div className={cn(wellClass, "overflow-hidden")}>
        <div className="px-3 pt-2.5">
          <SegmentedControl<MapLayer>
            ariaLabel="Colour the map by"
            size="sm"
            value={shownLayer}
            onChange={setMapLayer}
            // The time layer is A against B, so one lap has nothing to show.
            options={MAP_LAYERS.filter(
              (entry) => timeLayer || entry.value !== "time",
            )}
          />
        </div>
        <RoadMap
          geometry={trackMap}
          markers={markers}
          series={series}
          slots={slots}
          lines={lines}
          tips={comparison?.tips ?? []}
          // A hovered ledger row lights its own stretch, since many rows have
          // no tip; a hovered tip lights the tip's.
          highlight={
            hoveredStretch ??
            (hoveredTip ? { from: hoveredTip.from, to: hoveredTip.to } : null)
          }
          activeTipId={hoveredTipId ?? selectedTipId}
          onSelectTip={(tip) =>
            selectTip(tip?.id === selectedTipId ? null : tip)
          }
          onHoverTip={(tip) => setHoveredTipId(tip?.id ?? null)}
          hoverStore={hoverStore}
          sectorStarts={sectorStarts}
          layer={shownLayer}
          focus={focus}
          is2026={is2026}
          className="w-full"
          aspect={mapAspect}
        />
      </div>
    ) : (
      track &&
      comparison && (
        <div className="mx-auto w-full max-w-96">
          <LapTrackMap
            track={track}
            tips={comparison.tips}
            trackLengthM={trackLengthM}
            speedGrid={series.grid}
            speed={series.laps[0].channels.speed}
            hoverStore={hoverStore}
            cursorColor={slots[0].color}
            activeTipId={hoveredTipId ?? selectedTipId}
            onSelectTip={(tip) =>
              selectTip(tip?.id === selectedTipId ? null : tip)
            }
            onHoverTip={(tip) => setHoveredTipId(tip?.id ?? null)}
          />
        </div>
      )
    );

  return (
    <LapPanels
      summary={
        (chips || (comparison && comparisonSlot && !hideGap)) && (
          <>
            {chips && <div className="min-w-0 max-w-full">{chips}</div>}
            {comparison && comparisonSlot && !hideGap && (
              <LapGapHeadline
                comparison={comparison}
                comparisonName={comparisonName}
              />
            )}
          </>
        )
      }
      tips={tips || null}
      tipCount={comparison?.tips.length ?? 0}
      tools={tools}
      traces={traces}
      track={
        <>
          {map}
          <LapReadout
            series={series}
            slots={slots}
            hoverStore={hoverStore}
            playback={playback}
            sectorStarts={sectorStarts}
            track={track}
            showBattery={hasBattery}
            restLabel={restOnIncident ? "Incident" : restTip?.title}
          />
        </>
      }
    />
  );
}
