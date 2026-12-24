export const PLAYER_ONLY_STORAGE_KEY = "player-only";
export const PLAYER_ONLY_CHANGED_EVENT = "player-only-changed";

export const SESSION_FILTERS_STORAGE_KEY = "session-list-filters";
export const SESSION_FILTERS_CHANGED_EVENT = "session-list-filters-changed";

/** Window scroll by history entry, kept across a reload (session storage). */
export const SCROLL_POSITIONS_STORAGE_KEY = "scroll-positions";

export const CHANGELOG_SEEN_STORAGE_KEY = "changelog-last-seen";

export const LAP_TRACE_PANES_STORAGE_KEY = "f1.lapTelemetry.panes";
export const LAP_TRACE_HEIGHTS_STORAGE_KEY = "f1.lapTelemetry.paneHeights";
/** Where the driver dragged the onboard's HUD, as "x,y" shares of the view. */
export const LAP_HUD_PLACE_STORAGE_KEY = "f1.lapTelemetry.hudPlace";

/** IndexedDB database and object store holding imported `.pngt` files. */
export const LAP_IMPORTS_DB_NAME = "f1-telemetry-viewer";
export const LAP_IMPORTS_STORE_NAME = "lap-imports";

/** Lap telemetry's map colour layer, and its Tips and Track panels as the driver last left them. */
export const LAP_MAP_LAYER_STORAGE_KEY = "f1.lapTelemetry.mapLayer";
export const LAP_PANELS_STORAGE_KEY = "f1.lapTelemetry.panels";

/** Whether the battery ledger's stretch rows are open. */
export const LAP_LEDGER_OPEN_STORAGE_KEY = "f1.lapTelemetry.ledgerOpen";
/** The "no car position in these recordings" note was dismissed. */
export const LAP_POSITION_HINT_STORAGE_KEY = "f1.lapTelemetry.positionHint";
