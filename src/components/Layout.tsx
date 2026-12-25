import { useCallback, useEffect, useState } from "react";
import { Outlet } from "react-router-dom";
import changelog from "virtual:changelog";
import { CHANGELOG_SEEN_STORAGE_KEY } from "../constants/storage";
import { useTelemetry } from "../context/TelemetryContext";
import { useScrollMemory } from "../hooks/useScrollMemory";
import { readStoredString, writeStoredString } from "../utils/storage";
import { ChangelogModal } from "./ChangelogModal";
import { DemoBar } from "./DemoBar";
import { CommandPalette } from "./shell/CommandPalette";
import { setCommandPaletteOpen } from "./shell/commandPaletteStore";
import { TopBar } from "./shell/TopBar";

export function Layout() {
  const { mode } = useTelemetry();
  const [showChangelog, setShowChangelog] = useState(false);
  const latestHash = changelog[0]?.hash ?? "";
  const [hasUnseen, setHasUnseen] = useState(
    () =>
      latestHash !== "" &&
      readStoredString(CHANGELOG_SEEN_STORAGE_KEY) !== latestHash,
  );
  useScrollMemory();

  const openChangelog = useCallback(() => {
    setShowChangelog(true);
    if (latestHash) {
      writeStoredString(CHANGELOG_SEEN_STORAGE_KEY, latestHash);
      setHasUnseen(false);
    }
  }, [latestHash]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCommandPaletteOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div className="min-h-screen bg-canvas">
      <TopBar
        hasUnseenChangelog={hasUnseen}
        onOpenChangelog={latestHash ? openChangelog : undefined}
      />
      <main className="min-w-0">
        {mode === "demo" && <DemoBar />}
        <Outlet />
      </main>
      <CommandPalette onOpenChangelog={openChangelog} />
      {showChangelog && (
        <ChangelogModal onClose={() => setShowChangelog(false)} />
      )}
    </div>
  );
}
