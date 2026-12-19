import { Upload } from "lucide-react";
import { Link } from "react-router-dom";
import { useTelemetry } from "../context/TelemetryContext";
import { ActionEmptyState } from "./ActionEmptyState";
import { Button, buttonVariants } from "./ui/Button";
import { HStack } from "./ui/Stack";

/**
 * Shown when a page opens a synthetic demo session (`isSynthetic`): the hosted
 * demo lists them for its dashboard, but they have no detail JSON behind them
 * (`scripts/generate-demo-synthetic.ts`), so a detail page has nothing to draw.
 */
export function DemoPreviewState({
  title,
  backTo,
  backLabel,
}: {
  title: string;
  backTo: string;
  backLabel: string;
}) {
  const { setShowUploadModal } = useTelemetry();
  return (
    <div className="flex items-center justify-center h-full px-6">
      <ActionEmptyState
        icon={Upload}
        className="max-w-md"
        title={title}
        message="You're previewing the dashboard with sample data. Upload your own Pits n' Giggles telemetry to explore real per-lap charts, stints, sector breakdowns, and race-by-race comparisons."
        actions={
          <HStack className="gap-2">
            <Button variant="primary" onClick={() => setShowUploadModal(true)}>
              Upload telemetry
            </Button>
            <Link
              to={backTo}
              className={buttonVariants({ variant: "secondary" })}
            >
              {backLabel}
            </Link>
          </HStack>
        }
      />
    </div>
  );
}
