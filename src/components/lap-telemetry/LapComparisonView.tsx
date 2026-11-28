import { CircleHelp, X } from "lucide-react";
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { buildEnergyLedger } from "../../analysis/lapEnergy";
import {
  buildLapSeries,
  compareLaps,
  sectorGaps,
  type LapTip,
  type PreparedLap,
} from "../../analysis/lapTelemetryAnalysis";
import { buildLapLine, buildTrackMarkers } from "../../analysis/trackMap";
import {
  LAP_POSITION_HINT_STORAGE_KEY,
  LAP_TIPS_OPEN_STORAGE_KEY,
} from "../../constants/storage";
import { useTrackDisclosure } from "../../hooks/useTrackDisclosure";
import { useTrackMap } from "../../hooks/useTrackMap";
import { useLabFlags } from "../../lab/flags";
import { simulateLapLine } from "../../lab/simulatedLine";
import { cn } from "../../utils/cn";
import { readStoredBoolean, writeStoredBoolean } from "../../utils/storage";
import { getTrackCorners } from "../../utils/tracks";
import { stickyBelowPageTabsClass } from "../ui/pageTabs";
import { ScrollArea } from "../ui/ScrollArea";
import { SegmentedControl } from "../ui/SegmentedControl";
import { LoadingRegion, Skeleton } from "../ui/Skeleton";
import { wellClass } from "../ui/surfaces";
import { EnergyLedger } from "./EnergyLedger";
import { isF126 } from "./ers";
import { createHoverStore } from "./hoverStore";
import { LapReadout } from "./LapReadout";
import { LapTipsList } from "./LapTipsList";
import { LapTraceCharts } from "./LapTraceCharts";
import { LapTrackMap } from "./LapTrackMap";
import { useLapView, useMapLayer } from "./lapView";
import { MAP_LAYERS, type MapLayer } from "./mapLayers";
import { DEFAULT_PANE_VISIBILITY, PANE_IDS, usePaneVisibility } from "./panes";
import { RoadMap } from "./RoadMap";
import { TracePaneMenu } from "./TracePaneMenu";
import type { TraceExtras } from "./traceLayout";
import type { SlotLap } from "./types";
import { useLapPlayback } from "./useLapPlayback";

/**
 * A zoom this short is a corner or two, worth framing on the side map; a
 * whole sector reads better on the full circuit.
 */
const SIDE_ZOOM_MAX_SHARE = 0.3;
/**
 * A corner close-up runs from this far before the slowest point, where the
 * braking is, to this far past it at most. A unit's own stretch starts at the
 * first lift, which on a fast approach is several hundred metres earlier.
 */
const CLOSE_UP_BEFORE_APEX_M = 160;
const CLOSE_UP_AFTER_APEX_M = 200;

type ZoomPreset = "all" | "s1" | "s2" | "s3";

/**
 * Tips, track map, readout and traces for prepared laps (A first). Owns only
 * view state; mount it with a `key` per selection so zoom and the picked tip
 * reset when the laps change.
 */
export function LapComparisonView({
  slots,
  laps,
  sectorStarts,
  track,
}: {
  slots: readonly SlotLap[];
  laps: readonly PreparedLap[];
  sectorStarts?: [number, number];
  /** Exporter track name, for the outline map. */
  track?: string;
}) {
  const [hoverStore] = useState(createHoverStore);
  const [paneVisibility, setPaneVisibility] = usePaneVisibility();
  const [zoom, setZoom] = useState<[number, number] | null>(null);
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
  // The list is long, so it starts collapsed; opening it sticks per circuit.
  const [tipsOpen, setTipsOpen] = useTrackDisclosure(
    LAP_TIPS_OPEN_STORAGE_KEY,
    track,
  );

  useEffect(() => {
    if (!zoom) return;
    // Skips Esc already claimed by an open menu or dialog.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      setSelectedTipId(null);
      setSelectedStretch(null);
      setZoom(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [zoom]);

  const series = useMemo(() => buildLapSeries(laps), [laps]);
  const comparison = useMemo(
    () =>
      laps.length >= 2
        ? compareLaps(laps[0], laps[1], {
            sectorStarts,
            corners: track
              ? getTrackCorners(track, laps[0].trackLengthM)
              : undefined,
          })
        : null,
    [laps, sectorStarts, track],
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

  const flags = useLabFlags();
  const [view] = useLapView();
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
  const lines = useMemo(
    () =>
      trackMap
        ? series.laps.map((lap) =>
            !lap.position && flags.simulateLine
              ? simulateLapLine(
                  trackMap,
                  series.grid,
                  series.trackLengthM,
                  lap.key,
                )
              : buildLapLine(
                  trackMap,
                  series.grid,
                  series.trackLengthM,
                  lap.position,
                ),
          )
        : undefined,
    [trackMap, series, flags.simulateLine],
  );
  const hasLine = !!lines?.some((line) => line.recorded);
  const extras = useMemo(
    (): TraceExtras => ({
      flags,
      markers,
      geometry: trackMap ?? undefined,
      lines,
      is2026,
    }),
    [flags, markers, trackMap, lines, is2026],
  );
  const ledger = useMemo(
    () =>
      comparison && flags.energyLedger !== "off"
        ? buildEnergyLedger(series, comparison.units)
        : null,
    [comparison, series, flags.energyLedger],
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
        return !!markers && flags.trackLane;
      case "deploy":
        return hasDeploy && flags.deployLanes === "pane";
      case "line":
        return hasLine && flags.linePane;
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
  const playback = useLapPlayback({
    store: hoverStore,
    grid: series.grid,
    time: series.laps[0].time,
    range: domain,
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
      selectedTip ? { from: selectedTip.from, to: selectedTip.to } : undefined,
    [selectedTip],
  );
  // Without a hover the readouts rest on the tip in focus, else the one
  // worth most, so the cards open on a moment that matters, not on dashes.
  // Zoomed to a sector, only tips in view count, and the resting point
  // stays inside it.
  const [viewFrom, viewTo] = zoom ?? [0, trackLengthM];
  const restTip =
    selectedTip ??
    comparison?.tips.reduce<LapTip | undefined>(
      (best, tip) =>
        tip.kind !== "note" &&
        tip.to > viewFrom &&
        tip.from < viewTo &&
        (!best || Math.abs(tip.timeS) > Math.abs(best.timeS))
          ? tip
          : best,
      undefined,
    );
  const rest = useMemo(
    () =>
      restTip
        ? {
            distance: Math.min(
              viewTo,
              Math.max(viewFrom, (restTip.from + restTip.to) / 2),
            ),
            label: restTip.title,
          }
        : undefined,
    [restTip, viewFrom, viewTo],
  );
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
      sectorStarts && series.laps.length >= 2
        ? sectorGaps(series, sectorStarts)[0]?.deltasS
        : undefined,
    [series, sectorStarts],
  );

  const selectTip = (tip: LapTip | null) => {
    setSelectedStretch(null);
    setSelectedTipId(tip?.id ?? null);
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
  // What the maps frame. A picked tip shows its corner, from the first lift
  // to where both laps are flat again, not the straight its stretch runs on
  // down; a zoom dragged on the traces shows that stretch.
  const mapView = view === "map" && flags.mapView && !!trackMap && !!lines;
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
  // The maps compare a focus by its two distances, so a new object each
  // render does not send them gliding.
  const pickedFocus = selectedCorner ?? zoomFocus;
  const sideFocus =
    flags.mapCloseUp === "zoom" &&
    pickedFocus &&
    pickedFocus.to - pickedFocus.from <= trackLengthM * SIDE_ZOOM_MAX_SHARE
      ? pickedFocus
      : null;
  // The inset always has a corner to show: the pick, else the tip the
  // readouts rest on.
  const insetFocus =
    selectedCorner ??
    (zoomFocus &&
    zoomFocus.to - zoomFocus.from <= trackLengthM * SIDE_ZOOM_MAX_SHARE
      ? zoomFocus
      : cornerOf(restTip));
  // The time layer is A against B; alone, a lap whose saved layer is Time
  // shows its line instead, and the picker says so.
  const shownLayer: MapLayer =
    !comparison && mapLayer === "time" ? "laps" : mapLayer;
  const closeUpLayer: MapLayer =
    flags.closeUpLayer === "auto"
      ? hasLine
        ? "laps"
        : "inputs"
      : flags.closeUpLayer;
  const mapProps = trackMap &&
    lines && {
      geometry: trackMap,
      markers,
      series,
      slots,
      lines,
      tips: comparison?.tips ?? [],
      // A hovered ledger row lights its own stretch, since many rows have no
      // tip; a hovered tip lights the tip's.
      highlight:
        hoveredStretch ??
        (hoveredTip ? { from: hoveredTip.from, to: hoveredTip.to } : null),
      activeTipId: hoveredTipId ?? selectedTipId,
      onSelectTip: (tip: LapTip | null) =>
        selectTip(tip?.id === selectedTipId ? null : tip),
      onHoverTip: (tip: LapTip | null) => setHoveredTipId(tip?.id ?? null),
      hoverStore,
      sectorStarts,
      flags,
      is2026,
    };
  const tipsColumn = comparison && comparisonSlot && (
    <div className="min-w-0 space-y-4">
      <LapTipsList
        comparison={comparison}
        comparisonName={comparisonName}
        sectorDeltasS={sectorDeltasS}
        selectedTipId={selectedTipId}
        hoveredTipId={hoveredTipId}
        expanded={tipsOpen}
        onExpandedChange={setTipsOpen}
        onSelectTip={selectTip}
        onHoverTip={(tip) => setHoveredTipId(tip?.id ?? null)}
      />
      {ledger && flags.energyLedger !== "off" && (
        <EnergyLedger
          ledger={ledger}
          slots={slots}
          variant={flags.energyLedger}
          rowsShown={flags.ledgerRows}
          is2026={is2026}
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
    </div>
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

  // The Map view was asked for and its road is still on the way: hold its
  // place rather than show the traces layout for a moment first.
  const mapLoading =
    view === "map" && flags.mapView && !!track && trackMap === undefined;

  return (
    <>
      {mapLoading ? (
        <LoadingRegion label="Loading the track map">
          <Skeleton
            className="rounded-xl"
            style={{ height: `min(${flags.mapHeight + 44}px, 90vw)` }}
          />
        </LoadingRegion>
      ) : mapView && mapProps ? (
        <div
          className={cn(
            "grid gap-4",
            tipsColumn && "lg:grid-cols-[minmax(0,1fr)_21rem]",
          )}
        >
          <div className={cn(wellClass, "overflow-hidden")}>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 pt-2.5">
              <SegmentedControl<MapLayer>
                ariaLabel="Colour the map by"
                size="sm"
                value={shownLayer}
                onChange={setMapLayer}
                // The time layer is A against B, so one lap has nothing to show.
                options={MAP_LAYERS.filter(
                  (entry) => comparison || entry.value !== "time",
                )}
              />
            </div>
            {/* On a phone the map is as tall as it is wide, not a full screen. */}
            <div style={{ height: `min(${flags.mapHeight}px, 90vw)` }}>
              <RoadMap
                {...mapProps}
                variant="view"
                layer={shownLayer}
                focus={pickedFocus}
                className="size-full"
              />
            </div>
          </div>
          {tipsColumn && (
            // The map sets the row's height; the tips scroll beside it.
            <ScrollArea
              tone="subtle"
              className="lg:max-h-(--map-column)"
              style={
                {
                  "--map-column": `${flags.mapHeight + 76}px`,
                } as CSSProperties
              }
            >
              {tipsColumn}
            </ScrollArea>
          )}
        </div>
      ) : (
        tipsColumn && (
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_17rem]">
            {tipsColumn}
            {track && (
              <div
                className={cn(
                  "mx-auto w-full max-w-68 space-y-2 lg:max-w-none lg:self-start",
                  stickyBelowPageTabsClass,
                )}
              >
                {flags.mapSource === "game" && mapProps ? (
                  <RoadMap
                    {...mapProps}
                    variant="side"
                    layer="time"
                    focus={sideFocus}
                    className="w-full"
                    // The circuit's own shape, within what a side column can hold.
                    aspect={Math.min(
                      1.8,
                      Math.max(0.75, trackMap.bounds[2] / trackMap.bounds[3]),
                    )}
                  />
                ) : (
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
                )}
                {flags.mapCloseUp === "inset" && mapProps && insetFocus && (
                  <div className={cn(wellClass, "overflow-hidden")}>
                    <RoadMap
                      {...mapProps}
                      variant="inset"
                      layer={closeUpLayer}
                      focus={insetFocus}
                      className="w-full"
                      aspect={16 / 10}
                    />
                  </div>
                )}
              </div>
            )}
          </div>
        )
      )}

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex flex-wrap items-center gap-3">
            {sectorStarts && (
              <SegmentedControl<ZoomPreset>
                ariaLabel="Zoom"
                size="sm"
                value={zoomPreset ?? ("" as ZoomPreset)}
                onChange={setZoomPreset}
                options={[
                  { value: "all", label: "Full lap" },
                  { value: "s1", label: "S1" },
                  { value: "s2", label: "S2" },
                  { value: "s3", label: "S3" },
                ]}
              />
            )}
            <TracePaneMenu
              available={availablePanes}
              visibility={visibility}
              onChange={setPaneVisibility}
            />
          </div>
          <span
            className="text-tone-600 transition-colors hover:text-tone-400"
            title="Drag across the traces to zoom; double-click or Esc to reset"
          >
            <CircleHelp
              className="size-4"
              aria-label="Drag across the traces to zoom; double-click or Esc to reset"
            />
          </span>
        </div>
        <LapReadout
          series={series}
          slots={slots}
          hoverStore={hoverStore}
          playback={playback}
          sectorStarts={sectorStarts}
          track={track}
          showBattery={hasBattery}
          rest={rest}
        />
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
        {trackMap && flags.linePane && !hasLine && !positionHintDismissed && (
          <p className="flex items-start justify-between gap-3 rounded-lg bg-tone-800/40 px-3 py-2 text-xs text-tone-400">
            <span>
              To compare racing lines, record the car's position: turn on{" "}
              <span className="text-tone-200">Position X</span> and{" "}
              <span className="text-tone-200">Position Z</span> in the Lap
              analyzer's sensors in Pits n' Giggles.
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
        )}
      </div>
    </>
  );
}
