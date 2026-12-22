/** Sunlight per circuit, kept free of three.js so the page can name the time. */

/**
 * Local sunrise and sunset around each Grand Prix weekend, and the race's
 * usual start, in hours. The game runs a session at the local time it
 * reports (`time-of-day`); a recording without it, such as a friend's
 * shared file, falls back to the race start.
 */
const SUN: Record<string, [rise: number, set: number, start: number]> = {
  sakhir: [5.9, 17.9, 18],
  jeddah: [6.3, 18.4, 20],
  melbourne: [7.4, 19.5, 15],
  suzuka: [5.5, 18.1, 14],
  shanghai: [6.0, 18.3, 15],
  miami: [6.6, 20.0, 16],
  imola: [6.0, 20.3, 15],
  monaco: [5.9, 21.1, 15],
  montreal: [5.1, 20.9, 14],
  catalunya: [6.7, 21.5, 15],
  spielberg: [5.0, 21.0, 15],
  silverstone: [4.8, 21.4, 15],
  hungaroring: [5.1, 20.6, 15],
  spa: [6.0, 21.6, 15],
  zandvoort: [6.6, 21.0, 15],
  monza: [7.0, 19.7, 15],
  madring: [7.4, 20.6, 15],
  baku: [6.6, 18.9, 15],
  "marina-bay": [7.0, 19.1, 20],
  austin: [7.6, 18.9, 14],
  "mexico-city": [6.5, 18.1, 14],
  interlagos: [5.3, 18.4, 14],
  "las-vegas": [6.4, 16.5, 22],
  lusail: [5.7, 16.8, 19],
  "yas-marina": [6.8, 17.6, 17],
};

/** The session's local time, or the race's usual start when unrecorded. */
export function sessionTime(layout: string, timeOfDay?: number) {
  const [rise, set, start] = SUN[layout.replace(/-reverse$/, "")] ?? [
    6, 20.5, 15,
  ];
  return { minutes: timeOfDay || start * 60, recorded: !!timeOfDay, rise, set };
}

/** Sun elevation in degrees: a sine over daylight, falling 15° an hour after. */
export function sunElevation(hour: number, rise: number, set: number) {
  if (hour >= rise && hour <= set)
    return 62 * Math.sin((Math.PI * (hour - rise)) / (set - rise));
  return -Math.min(
    30,
    15 * Math.min(Math.abs(hour - rise), Math.abs(hour - set)),
  );
}

/** "16:18" for the chip under Drive. */
export function clock(minutes: number) {
  const m = Math.round(minutes) % 1440;
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
}
