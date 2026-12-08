# Lap telemetry

Lap recordings (`.pngt`, Pits n' Giggles 5.0 beta) and the Lap telemetry tab that compares two of them. Keep this file current when a rule here changes in code.

## Where recordings come from

- `src/plugin/lap-recording-index.ts` indexes recordings on their own and serves the Pits n' Giggles lap analyzer API (`/lap-analyzer/api/v1/...`) for both the dev and self-hosted servers. Upload mode and browser imports open them through the same reader in `src/utils/lapRecording/`.
- The index persists manifests in `.cache/f1-telemetry-viewer/` ([src/plugin/AGENTS.md](../src/plugin/AGENTS.md)), so a restart re-reads only new or changed files. Bump `LAP_MANIFEST_CACHE_VERSION` in `reader.ts` whenever a manifest or anything it is computed from changes, completeness rules and pairing included.
- The reader opens `.pngt` files through Pits n' Giggles' own reader, `@pits_n_giggles/pngt`, which checks the format and rejects files it can't read. A file held in the browser decodes only the channels in `LapChannel`. `reader.ts` is the one place that maps the library's shapes to the viewer's, except channel units, which `prepareLap()` normalises. In API mode both servers send every array of a lap as JSON, as Pits n' Giggles' own server does, `null` for a missing sample, and `parseLapTrace()` keeps the `LapChannel` ones. An all-in-one save's session is read from its header and session entry alone, so a lap section the library rejects never hides it.
- Car position (`motion.position.x/z`), yaw (`motion.yaw`) and wheel surface (`surface_type.*`) are off by default in Pits n' Giggles' Lap analyzer sensors, so most recordings lack them; `PreparedLap.position`, `.yaw` and `.surface` are optional and every view that draws a line says so when they are missing. The line views and car markers were built on positions generated on the real road; the first real recording (Imola, 5.0.0-beta.4) confirmed the yaw frame, its heading agreeing with the driven direction at a mean cosine of 0.9996.
- Lap coverage comes from laps.json (`start_distance_m`, `end_distance_m`, `max_gap_m`) when the exporter stored it, as 5.0.0-beta.3 and later do with their port of `measureCoverage()`; older files decode every lap's `lap_distance`, about six times slower to open. A change to `measureCoverage()` needs the same change in Pits n' Giggles' `lib/pngt/completeness.py`, or newer files keep the old measure.
- An all-in-one save ([telemetry-data.md](telemetry-data.md)) pairs with its own embedded session, ahead of any sidecar, and is listed by the session index through `src/plugin/embedded-session.ts`. The rest of this list is about lap-only recordings.
- Lap-only recordings stay out of `SessionSummary` and the session index. They pair with session JSON through `resolvePairKey()` (a `_Manual_` save can be stamped up to 5 s after its recording, the same window Pits n' Giggles uses) and stay reachable when `deduplicateSessions` hides their session. That is where restarted qualifying runs keep their only complete laps: the surviving row claims them through `duplicateSlugs` (`sessionSaveSlugs()`) for its glyph and session page.
- Player index, track length and sector starts come from the paired session JSON. Recordings from 5.0.0-beta.3 also carry them in `session.json`, which the viewer does not read yet.
- Over the bundled demo or nothing at all, a dropped all-in-one save opens its session as well as its laps (`useDropOpensSaves()`); over the user's own data, a lone `.pngt` of either kind is an import, below.
- A `.pngt` dropped on its own is a browser import (`src/context/lapImports.ts`, IndexedDB), never written to `TELEMETRY_DIR`. "Whose laps are these?" names its owner: a friend's car takes the friend's name and is never `isPlayer`, even when a paired JSON marks it as the player. Imports sit in the shared lap-recording store, which every mode reads first, so they work in the embedded PnG viewer too. An unpaired lap borrows sector starts from the other selected lap.

## Lap data

- A recorded lap is complete only by `judgeLapCoverage()`: timed, first and last samples within 30 m of the line, no gap over 30 m. Ignore the exporter's `is_good`; most flagged laps start mid-lap.
- Online, another car's recorded clock is the game's estimate: late at the line and corrected after each sector line. `prepareLap()` rebuilds it, so every caller passes the sector starts and the lap's official `sectorEndsMs` (`RecordedLap.sectorEndsMs`, from the paired JSON) when known; `clockDriftS` flags laps it cannot trust.
- Turn numbers and map paths come from real reference laps in the generated `src/constants/trackGeometry.ts` (`pnpm generate-track-geometry`, MultiViewer), read through `getTrackCorners()` and `getTrackPath()`. Markers sit up to about 50 m from the game's slowest point, so `nameUnits()` matches them by stretch, not exact distance.
- Layouts without published geometry (short, reverse, Madring) keep lap-distance names, and their map falls back to the outline drawing lined up by `calibrateOutline()`.

## The road

- `src/assets/track-maps/<trackId>.json` holds each layout's two white lines and its furniture (corner spans and names, brake boards, active aero and DRS zones, overtake lines, speed trap), from Pits n' Giggles' `assets/track-data` (read from the game files) and `assets/track-segments`. `pnpm generate-track-maps <pits-n-giggles checkout>` rebuilds them; the data lives on PnG's `feat/telemetry-analysis-base` branch until 5.0 ships.
- `src/analysis/trackMap.ts` is the only code that knows the road's frame. The generator turns each layout to sit like the official map and stores that turn, and `toMapFrame()` applies the same turn to a recorded position, which is in the game's world frame like the road. Game x and z plot unmirrored.
- `acrossRoad()` gives a car's place across the road (0 on the left white line, 1 on the right, outside that past a line). It finds the cross-section the car is on, scoring patches of road by how far past a line the car would be and how far along the lap they are from the car's own lap distance. That keeps a hairpin's two legs and roads running alongside apart, and tolerates a lap distance about 20 m out; past about 30 m out a few hairpin points mismatch.
- `buildTrackMarkers()` puts the furniture on the recording's own lap length, which can differ from the data's by a few metres; traces and maps then place every mark by the same lap fraction.
- The road loads per layout through `useTrackMap()`; it is `null` where the game data has none, and every map then falls back to the outline above. Turn numbers in tips still come from `trackGeometry.ts`: the road's corner spans are drawn, not yet used for naming.
- A lap without recorded position is drawn as a lane beside the road's centre line. So is every lap while the road is under about 1 px per metre on screen, where two real lines would overlap.
- On its own driven line, each lap's car on the map points where the car pointed (`LapLine.heading`), so its angle to the line is the slip. Everywhere else it points along the road: a lane folds back on itself in tight corners when zoomed out, and yaw against a line the car never drove would read as slip. A lap with position but no yaw gets no notice; its car simply follows its line.
- `buildLapLine()` takes yaw in the track radar's frame (at yaw ψ the car faces world (sin ψ, cos ψ)) and drops it when it disagrees with the line's direction over the lap, which only a wrong frame or a channel holding something else would do. Held positions from gaps in the recording are left out of that check.
- Cars grow to scale once the view is close enough, sized per formula like PnG's radar (`carSize()` in `RoadMapLayers.tsx`).

## Battery

- `src/analysis/lapEnergy.ts` owns where the battery went: `deployStretches()` for the trace lanes, `buildEnergyLedger()` for energy per corner unit. Ledger rows are the tips' own units, so they add up to the lap and sit beside the time each stretch moved.
- Sensors are optional per recording, and a missing channel fills with zeros: read `ersRecorded` before treating the store as empty or the mode as None.
- Deployed and recovered energy are every drop and every rise of the store added up, not the net change, since a stretch both spends and harvests. Deployment continues after a mode ends (the derate), so a lap deploys more than its Boost blocks show.

## Tips

- Tips come from `compareLaps()` corner units, which telescope to the official lap-time gap; tips plus remainder always equal it. `TIP_FLOOR_S` (0.03 s) is about three times the error of one stretch measured against official sector times.
- Every lap-tip threshold is a documented constant in the Tuning section of `src/analysis/lapTelemetryAnalysis.ts`; add new ones there, never inline. Run `pnpm check:lap-telemetry` before and after changing one: it prints aggregates only, and a change shows up as tips moving between rows of its census.
- A corner unit starts at the lift even when the throttle is back before the slowest point, and is named for every turn up to where both laps are flat again. A corner that nets under the floor still gets a note when one phase moved 0.05 s or more; its time stays the true net.
- A tip's evidence itemises every phase of its unit, so the cause it names is never credited with the whole stretch.
- Battery is a lap-long budget: a battery tip names the earlier stretch its energy came from, and that stretch's tip says where it paid back and loses its imperative when the battery was worth more.
- On full-throttle stretches, check battery before driving: a flat-out difference with equal battery is car, setup or tow and gets no driving advice. Imperative advice is only for the player's own lap A.

## Picking and showing laps

- Lap B is picked automatically only when the reference is obviously fair (`defaultComparison()`): in a session, the race page's rival or the session's fastest lap by someone else; on a track page, your best from another run for qualifying and time trial. Track-page race laps open alone, since laps from different races compare fuel, tyres and traffic before the driving. Lap A alone always gets one-tap suggestions (`CompareSuggestions`, from `resolvePresets()`), and a pair from two races says so in the comparability line.
- The tip list labels each tip by its unit's turns (`CornerUnit.marker`: "T4", "T6–7", "→T11" for the run into Turn 11), never a running count, which a driver reads as a turn number. The map labels only the active tip and the three worth most, the rest are dots, so a 27-turn circuit stays legible. Without a hover or a parked playback head, the cursor rests on the active tip, else the one worth most, instead of dashes: at its corner's slowest point, which the map frames, or halfway down a straight. The traces, the readouts and the cars on the map all show it (`HoverStore.setRest()`). Picking a tip lets go of a parked head and of the hover; a zoom that leaves the head outside lets go of it too, or, while playing, carries it to the zoom's start.
- The battery gauge takes the deploy mode's colour from `ERS_MODE_COLORS`, PnG's own palette, so it matches its HUD. Lap A and B use the chart's you/compare colours ([ui.md](ui.md#charts)).
- The traces stay in the middle (`LapPanels`): Tips opens in a panel on the left, Track (the `RoadMap` and both drivers' readouts) in one on the right.
  - Both start open when the traces keep 600 px beside them; with room for one, Track starts open and the one opened last stays; narrower, both start closed and open above the traces.
  - A driver's own toggles stick per browser (`useLapPanels()`).
  - The gap at the line sits beside the lap chips, and each sector's gap on its zoom preset.
- The card runs past the page column to the window's gutters, and its full screen button covers the window, page header included (`LapTelemetryFrame`). The sticky toolbar and panels take their top from `--lap-sticky-top`, which full screen sets to 0.
- The traces and the map share one hover cursor, and moving along the road on a `RoadMap` scrubs the traces (the outline fallback only shows the cursor). A tip frames its corner on the map from 160 m before the slowest point, not from the first lift its stretch starts at.
- The PnG build (`VITE_LAP_ANALYZER_URL`) adds an "Open in Lap Analyzer" button that links the selected laps as `?laps=` refs (`lapAnalyzerUrl()`). Imported laps are left out, because the analyzer has no copy of them. Without the variable the button is hidden.
