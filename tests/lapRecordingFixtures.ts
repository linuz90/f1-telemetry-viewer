import JSZip from "jszip";

/** Build a 1-D little-endian float32 or int32 `.npy` the way numpy writes it. */
export function encodeNpy(
  values: ArrayLike<number>,
  type: "f4" | "i4" = "f4",
): Uint8Array {
  let header = `{'descr': '<${type}', 'fortran_order': False, 'shape': (${values.length},), }`;
  // numpy pads the header so the data starts on a 64-byte boundary.
  const unpadded = 10 + header.length + 1;
  header =
    header.padEnd(header.length + ((64 - (unpadded % 64)) % 64), " ") + "\n";
  const bytes = new Uint8Array(10 + header.length + values.length * 4);
  bytes.set([0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59, 1, 0], 0);
  new DataView(bytes.buffer).setUint16(8, header.length, true);
  bytes.set(new TextEncoder().encode(header), 10);
  const view = new DataView(bytes.buffer, 10 + header.length);
  for (let i = 0; i < values.length; i += 1)
    if (type === "f4") view.setFloat32(i * 4, values[i], true);
    else view.setInt32(i * 4, Math.round(values[i]), true);
  return bytes;
}

export type FixtureChannels = Record<string, ArrayLike<number>>;

export async function encodeLapNpz(
  channels: FixtureChannels,
  type?: "f4" | "i4",
): Promise<Uint8Array> {
  const zip = new JSZip();
  for (const [name, values] of Object.entries(channels)) {
    zip.file(`${name}.npy`, encodeNpy(values, type), {
      compression: "DEFLATE",
    });
  }
  return zip.generateAsync({ type: "uint8array" });
}

export interface FixtureLap {
  lapNumber: number;
  lapTimeMs: number | null;
  valid?: boolean | number;
  isGood?: boolean;
  channels: FixtureChannels;
  /** Coverage written into laps.json, as 5.0.0-beta.3 and later do. */
  stored?: {
    startM: number | null;
    endM: number | null;
    maxGapM: number | null;
  };
  /** laps.json `standing_start`, as 5.0.0-beta.5 and later write it. Left out when undefined. */
  standingStart?: boolean | null;
}

export interface FixtureDriver {
  index: number;
  name: string;
  team?: string;
  laps: FixtureLap[];
}

/**
 * A `.pngt` laid out like Pits n' Giggles 5.0.0-beta.1 writes it, or with
 * `sessionData` like a 5.0.0-beta.4 all-in-one save, embedding its session.
 */
export async function buildPngt(options: {
  sessionType?: string;
  track?: string;
  sessionUid?: string;
  /** Session start as exported, local time with its offset. */
  timestamp?: string;
  /** The car that recorded the file and its track, as 5.0.0-beta.4 and later write them. */
  recordedBy?: { playerIndex: number; trackLengthM: number };
  /** The session JSON text and where the archive keeps it, deflated unless `stored`. */
  sessionData?: { path: string; text: string; stored?: boolean };
  /** The game's weather codes by frame. Makes the file a version 3 one. */
  weather?: {
    frame_id: number[];
    weather: number[];
    time_of_day?: number[];
  };
  drivers: FixtureDriver[];
}): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(
    "header.json",
    JSON.stringify({
      format: "pngt",
      version: options.weather ? 3 : 1,
      ...(options.sessionData && {
        contents: {
          lap_telemetry: {
            session: "session.json",
            sensor_manifest: "manifest.json",
            drivers: "drivers.json",
            drivers_dir: "drivers",
          },
          session_data: { path: options.sessionData.path },
        },
      }),
    }),
  );
  if (options.sessionData) {
    zip.file(options.sessionData.path, options.sessionData.text, {
      compression: options.sessionData.stored ? "STORE" : "DEFLATE",
    });
  }
  // Written by hand so the 64-bit UID stays an unquoted integer, as exported.
  zip.file(
    "session.json",
    `{"session_uid": ${options.sessionUid ?? "6148745969696205249"}, "session_name": "Fixture", "session_type": ${JSON.stringify(options.sessionType ?? "Short Qualifying")}, "app_version": "5.0.0-beta.1", "game_year": 25, "formula": "F1 26", "game_version": "1.0", "timestamp": ${JSON.stringify(options.timestamp ?? "2026-10-05T20:49:14.000000+00:00")}, "track": {"id": 0, "name": ${JSON.stringify(options.track ?? "Melbourne")}}, ${options.recordedBy ? `"player_index": ${options.recordedBy.playerIndex}, "track_length_m": ${options.recordedBy.trackLengthM}, ` : ""}"laps": {"count": 0, "session_best": null}}`,
  );
  // Version 3 packs whole numbers and names how; these keep each value as it is.
  const type = options.weather ? "i4" : "f4";
  const plain = { encoding: { scale: 1, order: 0 } };
  // Every array a lap holds needs a manifest entry, apart from the two every lap has.
  const sensorKeys = new Set(
    options.drivers.flatMap((driver) =>
      driver.laps.flatMap((lap) => Object.keys(lap.channels)),
    ),
  );
  sensorKeys.delete("lap_distance");
  sensorKeys.delete("lap_time_ms");
  if (options.weather) sensorKeys.delete("frame_id");
  zip.file(
    "manifest.json",
    JSON.stringify({
      sensors: Object.fromEntries(
        [...sensorKeys].map((key) => [
          key,
          {
            label: key,
            unit: "",
            type: "continuous",
            ...(options.weather && plain),
          },
        ]),
      ),
      ...(options.weather && {
        mandatory_channels: {
          lap_distance: plain,
          lap_time_ms: plain,
          frame_id: plain,
        },
        environment_channels: { frame_id: plain },
        environment_sensors: {
          weather: { label: "Weather", unit: "", type: "discrete", ...plain },
          ...(options.weather.time_of_day && {
            time_of_day: {
              label: "Time of Day",
              unit: "min",
              type: "continuous",
              ...plain,
            },
          }),
        },
      }),
    }),
  );
  if (options.weather)
    zip.file(
      "environment_telemetry.npz",
      await encodeLapNpz(options.weather, type),
    );
  zip.file(
    "drivers.json",
    JSON.stringify({
      drivers: options.drivers.map((driver) => ({
        driver_index: driver.index,
        name: driver.name,
        team: driver.team ?? "Mercedes '26",
        car_number: 63,
        is_telemetry_public: true,
      })),
    }),
  );
  for (const driver of options.drivers) {
    const folder = String(driver.index).padStart(2, "0");
    zip.file(
      `drivers/${folder}/laps.json`,
      JSON.stringify({
        laps: driver.laps.map((lap) => ({
          lap_number: lap.lapNumber,
          lap_time_ms: lap.lapTimeMs,
          valid: lap.valid ?? 1,
          tyre_compound: "Soft",
          tyre_laps: 69,
          pit_in_lap: false,
          pit_out_lap: false,
          num_points: lap.channels.lap_distance?.length ?? 0,
          is_good: lap.isGood ?? true,
          ...(lap.stored && {
            start_distance_m: lap.stored.startM,
            end_distance_m: lap.stored.endM,
            max_gap_m: lap.stored.maxGapM,
          }),
          ...(lap.standingStart !== undefined && {
            standing_start: lap.standingStart,
          }),
        })),
      }),
    );
    for (const lap of driver.laps) {
      // The exporter stores each lap's .npz uncompressed in the outer zip.
      zip.file(
        `drivers/${folder}/lap_${String(lap.lapNumber).padStart(3, "0")}.npz`,
        await encodeLapNpz(lap.channels, type),
        { compression: "STORE" },
      );
    }
  }
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}
