/** Sunlight per circuit, kept free of three.js so the page can name the time. */

/**
 * Local sunrise and sunset around each Grand Prix weekend, and the race's
 * usual start, in hours. The game runs a session at the local time it
 * reports (`time-of-day`); a recording without it, such as a friend's
 * shared file, falls back to the race start.
 */
const SUN: Record<
  string,
  [rise: number, set: number, start: number, peak?: number]
> = {
  sakhir: [5.9, 17.9, 18],
  jeddah: [6.3, 18.4, 20],
  melbourne: [7.4, 19.5, 15],
  suzuka: [5.5, 18.1, 14, 51],
  // The bridges shade the pit straight but clear the final corner at 16:18.
  shanghai: [6.0, 18.3, 15, 59],
  // The disc is about 15° above the back straight at 16:19.
  miami: [6.6, 20.0, 16, 20],
  imola: [6.0, 20.3, 15],
  // Estimated from the sunlit pit straight and the shade at Casino and Rascasse.
  monaco: [5.9, 21.1, 15, 60],
  montreal: [5.1, 20.9, 14],
  catalunya: [6.7, 21.5, 15],
  spielberg: [5.0, 21.0, 15],
  silverstone: [4.8, 21.4, 15],
  hungaroring: [5.1, 20.6, 15],
  spa: [6.0, 21.6, 15],
  zandvoort: [6.6, 21.0, 15],
  monza: [7.0, 19.7, 15],
  madring: [7.4, 20.6, 15, 62],
  baku: [6.6, 18.9, 15],
  "marina-bay": [7.0, 19.1, 20],
  // The main canopy shades the outer apron at 16:18.
  austin: [7.6, 18.9, 14, 60],
  "mexico-city": [6.5, 18.1, 14, 76],
  interlagos: [5.3, 18.4, 14],
  "paul-ricard": [6.3, 21.1, 15, 68],
  portimao: [6.6, 20.4, 15, 63],
  "las-vegas": [6.4, 16.5, 22],
  lusail: [5.7, 16.8, 19],
  "yas-marina": [6.8, 17.6, 17],
};

/** The session's local time, or the race's usual start when unrecorded. */
export function sessionTime(layout: string, timeOfDay?: number) {
  const [rise, set, start, peak] = SUN[layout.replace(/-reverse$/, "")] ?? [
    6, 20.5, 15,
  ];
  return {
    minutes: timeOfDay ?? start * 60,
    recorded: timeOfDay !== undefined,
    rise,
    set,
    peak,
  };
}

/**
 * Sun elevation in degrees: a sine over daylight, falling 15° an hour after.
 * Its peak is low, for the long afternoon shadows the onboards show.
 */
export function sunElevation(
  hour: number,
  rise: number,
  set: number,
  peak = 42,
) {
  if (hour >= rise && hour <= set)
    return peak * Math.sin((Math.PI * (hour - rise)) / (set - rise));
  return -Math.min(
    30,
    15 * Math.min(Math.abs(hour - rise), Math.abs(hour - set)),
  );
}

/**
 * Where the sun stands at 16:18, when the game runs its qualifying sessions,
 * as an angle on the map. Fitted to the disc when visible, otherwise the
 * brightness of the sky across the onboard.
 */
const AZIMUTH: Record<string, number> = {
  melbourne: 2.91,
  suzuka: 1.77,
  shanghai: -1.49,
  spielberg: 2.91,
  silverstone: 0.03,
  catalunya: -2.23,
  miami: -3.06,
  imola: 3.14,
  monaco: 2.88,
  hungaroring: 2.33,
  montreal: 1.97,
  spa: 1.43,
  monza: 1.32,
  madring: 1.5,
  zandvoort: 2.83,
  baku: 2.82,
  "mexico-city": 0.89,
  austin: 1.76,
  interlagos: -1.39,
  "paul-ricard": 1.79,
  portimao: 0.25,
};

/** The sun's angle on the map, in radians from +x towards +y. */
export function sunAzimuth(layout: string, hour: number) {
  const azimuth = AZIMUTH[layout.replace(/-reverse$/, "")] ?? -2.2;
  return azimuth + ((hour - 16.3) * Math.PI) / 12;
}

/** "16:18" for the chip under Drive. */
export function clock(minutes: number) {
  const m = Math.round(minutes) % 1440;
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
}
