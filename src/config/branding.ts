const configuredAppName = import.meta.env.VITE_APP_NAME?.trim();

export const APP_NAME = configuredAppName || "F1 Telemetry Viewer";
/** A host's own logo, shown instead of the stopwatch. */
export const APP_LOGO_URL = import.meta.env.VITE_APP_LOGO_URL?.trim();
export const PNG_VERSION_TITLE_PREFIX = "Pits n' Giggles - Save";
