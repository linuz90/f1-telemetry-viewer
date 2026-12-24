import type { RaceControlEvent } from "../types/telemetry";
import { sortRaceControlEvents } from "../utils/raceControl";

const rank = { High: 0, Medium: 1, Low: 2, Unrated: 3 };

export function collisionSeverity(event: RaceControlEvent): keyof typeof rank {
  switch (event.severity) {
    case "HIGH":
      return "High";
    case "MEDIUM":
      return "Medium";
    case "LOW":
      return "Low";
    default:
      return "Unrated";
  }
}

/** Offer the ranking only when the game rated at least one collision. */
export function collisionsBySeverity(
  events: RaceControlEvent[],
): RaceControlEvent[] {
  const collisions = events.filter(
    (event) => event["message-type"] === "COLLISION",
  );
  if (!collisions.some((event) => collisionSeverity(event) !== "Unrated"))
    return [];
  // The stable severity sort keeps race-control order within each rating.
  return sortRaceControlEvents(collisions).sort(
    (a, b) => rank[collisionSeverity(a)] - rank[collisionSeverity(b)],
  );
}
