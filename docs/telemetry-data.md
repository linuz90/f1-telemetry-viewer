# Telemetry data

How to read Pits n' Giggles (PnG) session JSON: identity, units, and the exporter quirks behind each field. Keep this file current when a rule here changes in code.

## Sessions and slugs

- Filenames follow `[SessionType]_[Track]_YYYY_MM_DD_HH_mm_ss.json`, sometimes with `_Manual_` before the date. Filename parsing (`src/utils/parseFilename.ts`) gives stable dates and slugs; `session-info` wins for display metadata.
- A slug is the lowercased basename with `_` turned into `-`: `Race_Baku_Manual_2026_02_21_16_39_26.json` is `race-baku-manual-2026-02-21-16-39-26`. The formula scope in a URL is not part of the file lookup.
- Since 5.0.0-beta.4 Pits n' Giggles can save each session as one all-in-one `.pngt` with no `.json`: the session JSON sits inside, at the path header.json names in `contents.session_data.path` (`session_data/<same name>.json`). Such a file is a session under its own name, `.pngt` dropped from the slug; a valid `.json` of the same name beside it wins. Older `.pngt` files hold laps only. Both layouts share one folder.
- `summaryKind()` / `sessionKind()` decide what a session is: race, long run (an offline race with no final classification status), qualifying, or time trial. Use them rather than matching `session-type` strings. F2 sprints are `session-type` "Race" and the feature race is "Race 2".

## Formula scope

- The first URL segment is the active scope: `/f1-26`, `/f1-25`, `/f2-25`. Add no `?formula=` param and no new legacy alias routes.
- `F1 Modern` canonicalizes to `f1-25`; `f1-modern` is only a legacy redirect alias.
- F2 exports with `game-year: 25` display as `F2 25`. F1 26 and 2026 Season Pack sessions compare under `f1-26`.
- Pass the active formula key to `sortTracksByCalendar()` so F1 26 uses the canonical Madring calendar slot.

## Tracks and turns

- `src/utils/tracks.ts` is the one entry point for track identity and per-track lookups; per-track tables in `src/constants/` are keyed by its canonical ids.
- `SessionSummary.track` keeps the raw exporter label; persisted summaries are never rewritten for presentation. Use `getTrackId()` / `isSameTrack()` to group and compare, `getTrackDisplayName()` for UI copy, and `trackPath()` for canonical URLs.
- Legacy exporter-derived track slugs keep resolving, so old bookmarks redirect to the canonical circuit route.
- Turn numbers follow the official numbering in `getTrackCorners()`. Race-control locations come from PnG's `segment-info`, so `normalizeSession()` relabels the segments in `PNG_TURN_FIXES` where PnG's numbers differ; add a range there rather than patching labels in components.

## Race control

- A message's `lap-number` is the leader's lap when it fired, not the involved cars'. `lap-distance`, `sector` and `segment-info` are the first involved car's.
- `lap-number` stays on the last lap after the chequered flag. A message after `RACE_WINNER` came after the winner's finish, so `raceIncident()` matches each car to the lap, among those it was classified with, that puts it at the spot after the finish (10 s slack for an even-pace estimate), whatever the leader's lap: a collision on the slowing-down lap has no recorded lap and no replay.
- Pits n' Giggles' incident viewer branch adds `car-laps`, each involved car's own lap; until a save carries it, `raceIncident()` (`src/analysis/raceIncidents.ts`) matches each car's lap from the lap history. Read it from there rather than trusting `lap-number` for a car.
- The same branch adds `frame-id`, the game's frame number the message was logged on. It counts on through a flashback and matches the `frame_id` channel of a `.pngt` version 3 recording, so it places a message without any lap times.

## Lap timing validity

- PnG can mark a partial sector fragment as a valid lap while copying that sector into `lap-time-in-ms`. Use `hasCompleteLapTiming()` / `isCompleteValidLap()` for full-lap stats, not just the bit flags and a positive total.
- Prefer final-classification best-lap fields for classified race and quali drivers, falling back to complete lap history when classification is missing. Time Trial is the exception: its classification can hold a persistent PB or ghost, so current-run UI uses complete history.

## Start reaction

- Read `session-info["start-reaction-time"]` only: the player's reaction time as a float in seconds. `0`, missing, non-finite or negative means unavailable.
- Exports carry no per-driver reaction times, so build no all-driver ranking until a real per-driver field exists. Never estimate it from session duration, system time, race-control events, packet timestamps or lap-one movement.
- It depends on the telemetry format, not the formula scope: F1 25 and F2 sessions recorded with the 2026 format can include it.
- The race hero's Start chip shows it on every race that has it, beside places gained or lost; over `0.5s` reads as a severe start.

## ERS

- Session and race stats show deployment as energy (`MJ/lap`), not battery percentage: F1 26 can deploy more than 4 MJ in a lap. Show battery-store values there as percentages only when displaying remaining store.
- Lap telemetry's tips and battery ledger write every amount as a share of the battery (`ersCapacityJ()`, 4 MJ when the session doesn't say), the way the game's gauge reads, with MJ in hover titles; a lap's deployment can pass 100%.
- Deployment: prefer `per-lap-info[].ers-stats["ers-deployed-j"]`, falling back to `car-status-data["ers-deployed-this-lap"]` on older exports.
- Harvest utilization is `ers-harv-mguk-j / ers-harv-limit-mguk-j` (falling back to the matching car-status fields), MGU-H excluded. Keep explicit zero-harvest laps in the average, exclude pre-race, final-reset and neutralized laps, and allow slightly over 100% from packet timing.
- Older exports without a harvest limit show raw harvested energy (`MJ/lap`) rather than an invented percentage.

## Fuel

- `fuel-remaining-laps` is the game's indicator, and on lap 0 the load the player set. It counts laps at the game's own kg per lap for the circuit, the same figure on every lap: 3-12% above the player's real burn at most F1 26 circuits and 47% at Imola, which kept F1 25's figure. So it climbs through a dry race, a third of a lap every lap at Imola: never read it as physical range.
- In online races the last lap's `per-lap-info` snapshot is taken after the flag, 0.3-0.7 kg of cool-down burn late, and `fuel-in-tank` stops at 0.10 kg. Fuel at the flag is the previous lap's reading minus one lap of burn.

## Speed

- Every product-facing speed value comes from `src/analysis/speedAnalysis.ts`; pages and components never read raw `top-speed-kmph` fields. `speedProfileAnalysis.ts` is its internal detail, so callers import `speedAnalysis.ts` only.
- Keep the meanings apart: Session peak is the highest credible session observation, Lap peak one completed lap's maximum, Representative high speed the upper end of repeated eligible laps, Speed trap the best fixed-gate crossing. Never label any of them, or a driver delta, bare `Top Speed`.
- `speed-trap-records` is authoritative for trap value and rank. Attach its lap only when `lap-data` reports a matching trap speed; race numbers are not unique enough for identity.
- Aero tendency is a conservative race-only inference from repeated same-lap comparisons, not recorded setup truth. Type absolute speeds and deltas separately, cap current-export confidence at Medium, and show why evidence is inconclusive.

## Tyre wear data

- Compact `session-history.tyre-stints-history-data[].end-lap` is one lap before the detailed outgoing stint boundary; use `getDriverStints()` rather than raw compact data so pit-in/out filtering stays aligned.
- PnG may emit a fresh incoming-tyre `0%` snapshot on the previous pit-boundary lap. The shared tyre helpers normalize duplicate lap wear so the incoming fresh set never overwrites the outgoing worn one.
- Wet compounds export as `Inters` and `Wet`, not `Intermediate`. F2 rounds bring two dry compounds, which can include a `Super Soft`, softer than `Soft`.

## Rivals

- Online race summaries may carry `SessionSummary.rivals`, keyed by normalized `driver-name`. Qualifying and offline-AI sessions skip the roster to keep summaries slim.
- Rival facts appear in context: the Results driver drawer (`DriverPanel`: races together, shared finishes, average matched pace), ⌘K driver search, and the rival's own view of the session (`?as=`).
- “You finished ahead” needs two distinct online races in the current scope where both drivers have a `FINISHED` result and distinct valid places. Only compare named humans. Skip ambiguous identities, spectator saves and missing roster data. The broader race count and pace comparison can include retirements.
- A rival on Restricted telemetry (`isRestrictedTelemetry()`, which reads `telemetry-settings` or `participant-data.telemetry-setting`) exports detailed tyre sets as `Unknown` and car status, damage and ERS as made-up values; lap times, positions, pit stops and race-control events stay real. Every consumer of wear, damage, detailed compounds or ERS skips them.
- Hidden online names can repeat ("Ferrari" twice): resolve a driver by car index first (`findStintResult()`, `penaltiesForDriver()`, `vehicle-index`), by name only when it is unique in the session.
