/** Sunlight per circuit, kept free of three.js so the page can name the time. */

/**
 * Local sunrise and sunset around each Grand Prix weekend, and the race's
 * usual start, in hours. The game runs a session at the local time it
 * reports (`time-of-day`); a recording without it, such as a friend's
 * shared file, falls back to the race start.
 *
 * With the latitude they give the real sun's path. The game's stands lower
 * at most circuits: `seen` is its height in degrees at 16:18, where an
 * onboard shows it. Heights without a note are the ones whose shadows best
 * match the shaded road in the onboard, at some 35 spots around the lap.
 */
const SUN: Record<
  string,
  [rise: number, set: number, start: number, latitude: number, seen?: number]
> = {
  sakhir: [5.9, 17.9, 18, 26],
  jeddah: [6.3, 18.4, 20, 21.6],
  melbourne: [7.4, 19.5, 15, -37.8],
  suzuka: [5.5, 18.1, 14, 34.8, 22],
  // The bridges shade the pit straight but clear the final corner at 16:18.
  shanghai: [6.0, 18.3, 15, 31.3, 29],
  // The disc is about 15° above the back straight at 16:19.
  miami: [6.6, 20.0, 16, 26, 15],
  imola: [6.0, 20.3, 15, 44.3, 14],
  // From the sunlit pit straight and the shade at Casino and Rascasse.
  monaco: [5.9, 21.1, 15, 43.7, 50],
  // Fences and trees shade the whole width of the run to the last chicane.
  montreal: [5.1, 20.9, 14, 45.5, 22],
  catalunya: [6.7, 21.5, 15, 41.6, 36],
  spielberg: [5.0, 21.0, 15, 47.2, 18],
  silverstone: [4.8, 21.4, 15, 52.1],
  hungaroring: [5.1, 20.6, 15, 47.6],
  // A 9 m railing on the right shades the road 15 m away before Eau Rouge.
  spa: [6.0, 21.6, 15, 50.4, 30],
  zandvoort: [6.6, 21.0, 15, 52.4],
  monza: [7.0, 19.7, 15, 45.6, 19],
  madring: [7.4, 20.6, 15, 40.5, 53],
  baku: [6.6, 18.9, 15, 40.4, 15],
  "marina-bay": [7.0, 19.1, 20, 1.3],
  // The main canopy shades the outer apron at 16:18.
  austin: [7.6, 18.9, 14, 30.1, 40],
  "mexico-city": [6.5, 18.1, 14, 19.4, 36],
  interlagos: [5.3, 18.4, 14, -23.7, 14],
  "paul-ricard": [6.3, 21.1, 15, 43.3, 58],
  portimao: [6.6, 20.4, 15, 37.2, 51],
  "las-vegas": [6.4, 16.5, 22, 36.1],
  lusail: [5.7, 16.8, 19, 25.5],
  "yas-marina": [6.8, 17.6, 17, 24.5],
};

/** The session's local time, or the race's usual start when unrecorded. */
export function sessionTime(layout: string, timeOfDay?: number) {
  const [, , start] = sunFor(layout);
  return {
    minutes: timeOfDay ?? start * 60,
    recorded: timeOfDay !== undefined,
  };
}

const sunFor = (layout: string) =>
  SUN[layout.replace(/-reverse$/, "")] ?? [6, 20.5, 15, 45];

/** When the game runs its qualifying sessions, as in the onboards measured. */
const FILMED = 16.3;

/**
 * The real sun's height and its compass bearing, clockwise from north, in
 * radians. It swings fastest around noon, and the other way round, through
 * north, south of the equator.
 */
function solar(layout: string, hour: number) {
  const [rise, set, , latitude] = sunFor(layout);
  const { sin, cos, tan, PI } = Math;
  const lat = (latitude * PI) / 180;
  const turn = (hours: number) => (hours * PI) / 12;
  // The length of the day at this latitude gives the season.
  const season = Math.atan(-cos(turn((set - rise) / 2)) / tan(lat));
  const tilt = Math.max(-0.409, Math.min(0.409, season));
  const past = turn(hour - (rise + set) / 2);
  return {
    height: Math.asin(sin(lat) * sin(tilt) + cos(lat) * cos(tilt) * cos(past)),
    bearing: Math.atan2(
      -cos(tilt) * sin(past),
      sin(tilt) * cos(lat) - cos(tilt) * cos(past) * sin(lat),
    ),
  };
}

/** The game's sun beside the real one's height, where nobody measured it. */
const LOWER = 0.8;

/** How high the sun stands, in degrees, negative once it has set. */
export function sunElevation(layout: string, hour: number) {
  const degrees = (h: number) => (solar(layout, h).height * 180) / Math.PI;
  const now = degrees(hour);
  const seen = sunFor(layout)[4];
  if (now <= 0) return now;
  return Math.min(85, now * (seen ? seen / degrees(FILMED) : LOWER));
}

/**
 * Where the sun stands at 16:18, as an angle on the map. Fitted to the disc when visible, otherwise the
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
  return azimuth + solar(layout, hour).bearing - solar(layout, FILMED).bearing;
}

/** "16:18" for the chip under Drive. */
export function clock(minutes: number) {
  const m = Math.round(minutes) % 1440;
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
}
