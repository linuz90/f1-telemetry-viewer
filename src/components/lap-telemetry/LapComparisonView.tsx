import { CircleHelp, PanelTop, Route, Video, VideoOff, X } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  coachStops,
  tipDistance,
  buildCoachChecks,
} from "../../analysis/lapCoach";
import { buildEnergyLedger } from "../../analysis/lapEnergy";
import {
  buildLapSeries,
  ersCapacityJ,
  compareLaps,
  positionOn,
  sectorGaps,
  type LapTip,
  type PreparedLap,
} from "../../analysis/lapTelemetryAnalysis";
import {
  buildLapLine,
  buildTrackMarkers,
  type LapLine,
} from "../../analysis/trackMap";
import { LAP_POSITION_HINT_STORAGE_KEY } from "../../constants/storage";
import type { LapCandidate } from "../../analysis/lapTelemetrySelection";
import { useOvertakeMode } from "../../hooks/useOvertakeMode";
import { useTrackMap } from "../../hooks/useTrackMap";
import { cn } from "../../utils/cn";
import { msToLapTime } from "../../utils/format";
import { readStoredBoolean, writeStoredBoolean } from "../../utils/storage";
import { getTrackCorners, getTrackId } from "../../utils/tracks";
import { buttonVariants } from "../ui/Button";
import { SegmentedControl } from "../ui/SegmentedControl";
import { Skeleton } from "../ui/Skeleton";
import { wellClass } from "../ui/surfaces";
import { EnergyLedger } from "./EnergyLedger";
import { boostLight, isF126 } from "./ers";
import { createHoverStore } from "./hoverStore";
import { LapPanels, PanelToggle } from "./LapPanels";
import { LapStage, hasCockpit } from "./LapStage";
import { LapReadout } from "./LapReadout";
import { LapGapHeadline, LapTipsList, signed, timeClass } from "./LapTipsList";
import { LapTraceCharts } from "./LapTraceCharts";
import { LapTrackMap } from "./LapTrackMap";
import { recordingLabel } from "./labels";
import { useLapPanels, useMapLayer } from "./lapView";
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

/**
 * The player's quickest lap here with a position, else the reference lap, and
 * whether any save has one.
 */
export interface OnboardOffer {
  lap?: LapCandidate;
  /** That lap's trace, whose line lap A can borrow; absent until it loads. */
  prepared?: PreparedLap;
  /** Still loading, so nothing is said about it yet. */
  pending?: boolean;
  recording: boolean;
}

/** "your 1:14.057", "the reference lap": the lap an Onboard can turn to. */
const offerName = (lap: LapCandidate) =>
  lap.recording.reference
    ? "the reference lap"
    : `your ${msToLapTime(lap.lapTimeMs)}`;

/**
 * For a lap A that never recorded where the car was. Over the cockpit it says
 * whose line the car follows; with no line to borrow, it stands in the
 * cockpit's place and says what gets one.
 */
function OnboardNotice({
  lap,
  recording,
  borrowed,
  onShow,
}: OnboardOffer & {
  borrowed: boolean;
  onShow: (lap: LapCandidate) => void;
}) {
  const Icon = borrowed ? Route : VideoOff;
  return (
    <div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-tone-950/40 px-3 py-1.5 text-xs text-tone-400">
      <Icon
        className={cn(
          "size-3.5 shrink-0",
          borrowed ? "text-amber-300" : "text-tone-500",
        )}
      />
      <p className="min-w-0 grow basis-64">
        <span className="text-tone-200">
          {borrowed ? "Borrowed line." : "No onboard for this lap."}
        </span>{" "}
        {borrowed && lap ? (
          `This lap was saved without the car's position, so it follows ${offerName(lap)}. Speed, pedals and timing are its own.`
        ) : lap ? (
          "It was saved without the car's position."
        ) : recording ? (
          "It was saved without the car's position. Your newer saves have it: drive one lap here and this one can borrow its line."
        ) : (
          <>
            It was saved without the car's position. For your next laps, turn on
            Position X, Position Z and Yaw in Pits n' Giggles, under Lap
            analyzer sensors.
          </>
        )}
      </p>
      {lap && (
        <button
          type="button"
          onClick={() => onShow(lap)}
          className={cn(
            buttonVariants({ variant: "secondary", size: "sm" }),
            "shrink-0",
          )}
        >
          <Video className="size-3.5 text-chart-you" />
          Watch {offerName(lap)}
          <span className="text-tone-500">
            {recordingLabel(lap.recording, lap.ref.driverIndex)}
          </span>
        </button>
      )}
    </div>
  );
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
  incidentAtM,
  hideGap = false,
  footer,
  onboard,
  onShowOnboard,
}: {
  /** The lap to turn to when lap A has no position of its own. */
  onboard?: OnboardOffer;
  onShowOnboard?: (lap: LapCandidate) => void;
  slots: readonly SlotLap[];
  laps: readonly PreparedLap[];
  loadedLaps?: readonly PreparedLap[];
  sectorStarts?: [number, number];
  /** Exporter track name, for the outline map. */
  track?: string;
  /** Lap distance of a linked race-control incident, opened zoomed on. */
  incidentAtM?: number;
  /**
   * Leave out the time gap, for an incident between a car and the one
   * lapping it: their laps began a lap apart, so the gap between them is not.
   */
  hideGap?: boolean;
  /** Under the traces, such as the imported lap files. */
  footer?: ReactNode;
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
    // Skips Esc already claimed by an open menu or dialog, or by Drive, which
    // it leaves first.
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
  const overtakeLines = useMemo(() => {
    const at = (kind: "detection" | "activation") =>
      is2026 && markers?.points.find((point) => point.kind === kind)?.atM;
    const detectionM = at("detection");
    const activationM = at("activation");
    return typeof detectionM === "number" && typeof activationM === "number"
      ? { detectionM, activationM }
      : undefined;
  }, [markers, is2026]);
  const overtake = useOvertakeMode(
    useMemo(
      () =>
        slots.map(({ key, candidate }) =>
          isF126(candidate.recording) &&
          laps
            .find((lap) => lap.context.key === key)
            ?.ersMode.some((mode) => boostLight(mode, false))
            ? {
                ref: candidate.ref,
                sessionType: candidate.recording.type,
                sessionSlug: candidate.recording.sessionSlug,
              }
            : undefined,
        ),
      [slots, laps],
    ),
    overtakeLines,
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
  // The Onboard stage opens wherever the layout has a cockpit, until folded.
  const [panels, setPanels] = useLapPanels();
  const hasStage = !!lines && hasCockpit(layout);
  const wantStage = hasStage && (panels.onboard ?? true);
  // Without its own position lap A can follow another lap's real line, said
  // wherever it shows. No lap here with one, no onboard: a line is never made up.
  const lender = onboard?.prepared;
  const borrowedLine = useMemo((): LapLine | undefined => {
    const position = lender && positionOn(lender, series.grid);
    if (!trackMap || !position || lines?.[0].recorded) return undefined;
    return {
      ...buildLapLine(trackMap, series.grid, series.trackLengthM, position),
      borrowed: true,
    };
  }, [trackMap, lender, series, lines]);
  const cockpit = wantStage && (lines[0].recorded || !!borrowedLine);
  const [mode, setMode] = useState<"Coach" | "Free">("Coach");

  const stops = useMemo(
    () => coachStops(cockpit ? comparison : null),
    [cockpit, comparison],
  );
  const checks = useMemo(
    () => buildCoachChecks(series, cockpit ? (comparison?.tips ?? []) : []),
    [series, comparison, cockpit],
  );
  // Where nobody publishes turns (Madring, the reverse layouts), the road's
  // own corners still give the transport somewhere to jump.
  const corners = useMemo(() => {
    const published = track ? getTrackCorners(track, trackLengthM) : [];
    if (published.length) return published;
    return (markers?.corners ?? []).map(({ number, startM, endM }) => ({
      number,
      distanceM: (startM + endM) / 2,
    }));
  }, [track, trackLengthM, markers]);
  // Laps that began a lap apart share no clock, so the other car has no place
  // in this one's replay.
  const replay = useMemo(() => {
    const driven =
      lines && borrowedLine ? [borrowedLine, ...lines.slice(1)] : lines;
    return hideGap
      ? {
          series: { ...series, laps: series.laps.slice(0, 1) },
          lines: driven?.slice(0, 1),
        }
      : { series, lines: driven };
  }, [hideGap, series, lines, borrowedLine]);
  function setZoom(next: [number, number] | null) {
    setLoop(null);
    updateZoom(next);
  }
  const playback = useLapPlayback({
    store: hoverStore,
    grid: series.grid,
    time: series.laps[0].clock,
    range: domain,
    loop,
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
      {hasStage && (
        <PanelToggle
          icon={PanelTop}
          label="Onboard"
          open={wantStage}
          onClick={() => setPanels({ ...panels, onboard: !wantStage })}
        />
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

  const positionHint = trackMap &&
    !hasStage &&
    !hasLine &&
    !positionHintDismissed && (
      <p className="flex items-start justify-between gap-3 rounded-lg bg-tone-800/40 px-3 py-2 text-xs text-tone-400">
        <span>
          To compare racing lines, record the car's position: turn on{" "}
          <span className="text-tone-200">Position X</span>,{" "}
          <span className="text-tone-200">Position Z</span> and{" "}
          <span className="text-tone-200">Yaw</span> in the Lap analyzer's
          sensors in Pits n' Giggles. Yaw turns each car on the map to show its
          slip through corners.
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

  // The one transport for the lap, under the cockpit where there is one.
  const stage = (
    <LapStage
      open={cockpit}
      layout={layout}
      timeOfDay={laps[0].context.timeOfDay}
      clockMarks={laps[0].context.clockMarks}
      weather={laps[0].context.weather}
      compound={laps[0].context.compound}
      onReady={setReady}
      lineFrom={
        borrowedLine && onboard?.lap ? offerName(onboard.lap) : undefined
      }
      notice={
        wantStage &&
        !lines[0].recorded &&
        !onboard?.pending && (
          <OnboardNotice
            {...(onboard ?? { recording: false })}
            borrowed={!!borrowedLine}
            onShow={(lap) => onShowOnboard?.(lap)}
          />
        )
      }
      series={replay.series}
      lines={replay.lines ?? []}
      batteryMj={ersCapacityJ(laps[0].context) / 1_000_000}
      is2026={is2026}
      overtake={overtake[0]}
      name={
        // Another driver's ghost carries their name; one of the same
        // driver's laps, its lap number.
        !comparisonSlot || hideGap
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
  );

  const traces = (
    <>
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
      {footer}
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
        comparison &&
        comparisonSlot &&
        !hideGap && (
          <LapGapHeadline
            comparison={comparison}
            comparisonName={comparisonName}
          />
        )
      }
      tips={tips || null}
      tipCount={comparison?.tips.length ?? 0}
      tools={tools}
      stage={stage}
      cockpit={cockpit}
      traces={traces}
      track={
        <>
          {map}
          <LapReadout
            series={series}
            slots={slots}
            hoverStore={hoverStore}
            sectorStarts={sectorStarts}
            track={track}
            showBattery={hasBattery}
            overtake={overtake}
            restLabel={restOnIncident ? "Incident" : restTip?.title}
          />
        </>
      }
    />
  );
}
