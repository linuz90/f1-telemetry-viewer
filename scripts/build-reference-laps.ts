/**
 * Builds a circuit's reference lap (`src/assets/reference-laps/`) from laps
 * other people recorded with Pits n' Giggles.
 *
 *   pnpm build-reference-laps <folder>                what is there, circuit by circuit
 *   pnpm build-reference-laps <folder> spielberg ...  build and write those circuits
 *
 * Keep the folder outside the repository, with one subfolder per driver:
 *
 *   <folder>/ann/Short_Qualifying_Austria_2027_01_04_21_10_00.pngt
 *   <folder>/ben/One_Shot_Qualifying_Austria_2027_01_05_19_30_12.pngt
 *
 * A subfolder can hold any number of recordings of any circuits; a file
 * outside one counts as a driver of its own. Only the car of whoever recorded
 * the file is read, so nobody else in the session ends up in a reference, and
 * each driver gives one lap per circuit: their quickest dry qualifying or time
 * trial lap in an F1 26 car with every channel a reference needs.
 *
 * What gets written holds the blended lap and nothing about who drove it.
 */
import { readFileSync, writeFileSync } from "node:fs";
import type { ReferenceLapData } from "../src/utils/lapRecording/referenceLap.ts";
import { getTrackDisplayName, getTrackId } from "../src/utils/tracks.ts";
import { blendReferenceLap, LAPS_PER_SECTION } from "./reference-lap-blend.ts";
import {
  collectDonations,
  type DonatedLap,
} from "./reference-lap-donations.ts";

/** With fewer there is no choosing the quickest: each section would average everyone. */
const MIN_DRIVERS = LAPS_PER_SECTION + 1;
/** What to collect. Below it the lap still depends on who happened to send one. */
const GOOD_DRIVERS = 8;

const OUT_DIR = new URL("../src/assets/reference-laps/", import.meta.url);
const INDEX_FILE = new URL("index.json", OUT_DIR);

const seconds = (ms: number) => (ms / 1000).toFixed(3);

function build(trackId: string, donated: readonly DonatedLap[]): void {
  const { data, sections } = blendReferenceLap(donated.map(({ lap }) => lap));
  const index = JSON.parse(readFileSync(INDEX_FILE, "utf8")) as Record<
    string,
    Pick<ReferenceLapData, "lapTimeMs" | "trackLengthM">
  >;
  console.log(`\n${getTrackDisplayName(trackId)}: ${seconds(data.lapTimeMs)}`);
  if (index[trackId])
    console.log(`  The one it replaces: ${seconds(index[trackId].lapTimeMs)}`);
  donated.forEach(({ driver, lap }, i) => {
    const used = sections.filter((section) => section.laps.includes(i)).length;
    console.log(
      `  ${seconds(lap.context.lapTimeMs)}  in ${used} of ${sections.length} sections  ${driver}`,
    );
  });
  index[trackId] = {
    lapTimeMs: data.lapTimeMs,
    trackLengthM: data.trackLengthM,
  };
  const sorted = Object.fromEntries(
    Object.entries(index).sort(([a], [b]) => (a < b ? -1 : 1)),
  );
  writeFileSync(
    new URL(`${trackId}.json`, OUT_DIR),
    `${JSON.stringify(data)}\n`,
  );
  writeFileSync(INDEX_FILE, `${JSON.stringify(sorted, null, 2)}\n`);
}

async function main(): Promise<void> {
  const [folder, ...names] = process.argv.slice(2);
  if (!folder)
    throw new Error("Usage: pnpm build-reference-laps <folder> [circuit ...]");
  const { laps, unused } = await collectDonations(folder);

  if (unused.length > 0) console.log("Not used:");
  for (const { file, reason } of unused) console.log(`  ${file} ${reason}`);
  console.log("\nDrivers with a usable lap:");
  if (laps.size === 0) console.log("  none");
  for (const [trackId, donated] of [...laps].sort(
    ([, a], [, b]) => b.length - a.length,
  )) {
    const more =
      donated.length < MIN_DRIVERS
        ? `needs ${MIN_DRIVERS - donated.length} more`
        : donated.length < GOOD_DRIVERS
          ? `can be built, better with ${GOOD_DRIVERS} or more`
          : "ready";
    console.log(
      `  ${String(donated.length).padStart(3)}  ${trackId}: ${seconds(donated[0].lap.context.lapTimeMs)} to ${seconds(donated.at(-1)!.lap.context.lapTimeMs)}, ${more}`,
    );
  }

  const trackIds = names.map(getTrackId);
  for (const trackId of trackIds) {
    const count = laps.get(trackId)?.length ?? 0;
    if (count < MIN_DRIVERS)
      throw new Error(
        `${trackId} has usable laps from ${count} drivers and needs ${MIN_DRIVERS}.`,
      );
  }
  for (const trackId of trackIds) build(trackId, laps.get(trackId)!);
  if (trackIds.length > 0)
    console.log(
      "\nWritten. Check with `pnpm test:lap-telemetry`, then watch the lap in Lap telemetry.",
    );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
