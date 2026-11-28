import { ChartLine, Map as MapIcon } from "lucide-react";
import { useTrackMap } from "../../hooks/useTrackMap";
import { useLabFlags } from "../../lab/flags";
import { SegmentedControl } from "../ui/SegmentedControl";
import { useLapView, type LapView } from "./lapView";

/**
 * Traces or Map, for the Lap telemetry header. Hidden where the game data
 * has no road for the layout, since the Map view is drawn from it.
 */
export function LapViewSwitch({ track }: { track?: string }) {
  const flags = useLabFlags();
  const trackMap = useTrackMap(track);
  const [view, setView] = useLapView();
  if (!flags.mapView || !trackMap) return null;
  return (
    <SegmentedControl<LapView>
      ariaLabel="Lap telemetry view"
      size="sm"
      value={view}
      onChange={setView}
      options={[
        { value: "traces", label: "Traces", icon: ChartLine },
        { value: "map", label: "Map", icon: MapIcon },
      ]}
    />
  );
}
