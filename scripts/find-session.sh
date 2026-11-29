#!/usr/bin/env bash
#
# Resolve a session slug or URL to the telemetry JSON file on disk.
#
# Usage:
#   ./scripts/find-session.sh race-baku-manual-2026-02-21-16-39-26
#   ./scripts/find-session.sh http://localhost:5173/f1-25/sessions/race-baku-manual-2026-02-21-16-39-26
#
# Reads TELEMETRY_DIR from .env in the project root.
# Prints the absolute path to the matching JSON file, or the all-in-one .pngt
# that embeds it (if found).

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"

# Load TELEMETRY_DIR from .env
if [[ ! -f "$PROJECT_ROOT/.env" ]]; then
  echo "Error: .env file not found at $PROJECT_ROOT/.env" >&2
  exit 1
fi

TELEMETRY_DIR="$(grep '^TELEMETRY_DIR=' "$PROJECT_ROOT/.env" | cut -d'=' -f2-)"
TELEMETRY_DIR="${TELEMETRY_DIR%$'\r'}"
TELEMETRY_DIR="${TELEMETRY_DIR%\"}"
TELEMETRY_DIR="${TELEMETRY_DIR#\"}"
TELEMETRY_DIR="${TELEMETRY_DIR%\'}"
TELEMETRY_DIR="${TELEMETRY_DIR#\'}"
if [[ -z "$TELEMETRY_DIR" ]]; then
  echo "Error: TELEMETRY_DIR not set in .env" >&2
  exit 1
fi

if [[ ! -d "$TELEMETRY_DIR" ]]; then
  echo "Error: TELEMETRY_DIR does not exist: $TELEMETRY_DIR" >&2
  exit 1
fi

# Accept a slug or a full URL — extract the slug part
INPUT="${1:-}"
if [[ -z "$INPUT" ]]; then
  echo "Usage: $0 <slug-or-url>" >&2
  echo "  e.g. $0 race-baku-manual-2026-02-21-16-39-26" >&2
  echo "  e.g. $0 http://localhost:5173/f1-25/sessions/race-baku-manual-2026-02-21-16-39-26" >&2
  exit 1
fi

# Strip URL prefix if present (handle any host/port). Scoped app URLs use
# /:formulaKey/sessions/:slug; if the input is already a slug, the final
# segment fallback leaves it unchanged.
SLUG="${INPUT##*/sessions/}"
SLUG="${SLUG##*/}"

# Convert slug to filename pattern: replace hyphens with underscores
# The toSlug() function does: basename → lowercase → replace _ with -
# So we reverse: replace - with _ to get a case-insensitive filename pattern
PATTERN="$(echo "$SLUG" | tr '-' '_')"

# Find matching file (case-insensitive since slug is lowercased). An
# all-in-one .pngt save embeds its session JSON when no .json sits beside it.
MATCH="$(find "$TELEMETRY_DIR" -iname "${PATTERN}.json" -type f 2>/dev/null | head -1)"
if [[ -z "$MATCH" ]]; then
  while IFS= read -r CANDIDATE; do
    # Lap-only recordings share the name pattern but hold no session.
    if unzip -Z1 "$CANDIDATE" 2>/dev/null | grep -q '^session_data/'; then
      MATCH="$CANDIDATE"
      break
    fi
  done < <(find "$TELEMETRY_DIR" -iname "${PATTERN}.pngt" -type f 2>/dev/null)
fi

if [[ -z "$MATCH" ]]; then
  echo "Error: No file matching slug '$SLUG' found under $TELEMETRY_DIR" >&2
  exit 1
fi

echo "$MATCH"
