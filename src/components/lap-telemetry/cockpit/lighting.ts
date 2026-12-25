import * as T from "three";
import { sessionTime, sunAzimuth, sunElevation } from "./sun";

/** Cloud cover and standing water by the game's weather names. */
const WEATHER: Record<string, [cloud: number, wet: number]> = {
  Clear: [0, 0],
  "Light Cloud": [0.35, 0],
  Overcast: [0.8, 0],
  "Light Rain": [0.9, 0.6],
  "Heavy Rain": [1, 1],
  Storm: [1, 1],
  Thunderstorm: [1, 1],
};

/**
 * The floodlit sky from overhead down to the horizon, and the haze over the
 * track. The first is most night races; the others are bluer in the onboards.
 */
const NIGHT = {
  neutral: ["#0e1417", "#1a2023", "#2c3236", "#22272b"],
  jeddah: ["#1c2741", "#2a3450", "#373c49", "#2c3242"],
  "yas-marina": ["#0b1424", "#15202e", "#252d37", "#1d252f"],
};

/**
 * A clear afternoon's sky per circuit, some way up and at the horizon, fitted
 * to the onboards: hazy grey at Zandvoort, deep blue at Monaco.
 */
const SKY: Record<string, [mid: string, horizon: string]> = {
  spielberg: ["#99b6ca", "#ccd4d7"],
  catalunya: ["#b5c6d5", "#d1d9d5"],
  imola: ["#a4bbcf", "#bdcbce"],
  montreal: ["#a8c1d1", "#c4c9cd"],
  spa: ["#a2bfd0", "#c1ced2"],
  hungaroring: ["#93adba", "#c5c3c3"],
  austin: ["#73a5c8", "#9bbcc9"],
  baku: ["#96a9b5", "#c9cdce"],
  interlagos: ["#a4bbd1", "#b7c0cb"],
  madring: ["#8fb9d5", "#b1c6d2"],
  melbourne: ["#99b1c0", "#cccecc"],
  "mexico-city": ["#caf3ff", "#f8feff"],
  miami: ["#c1d6e1", "#b8cfe0"],
  monaco: ["#84b8d3", "#a7d0df"],
  monza: ["#accbdb", "#d4dcdd"],
  "paul-ricard": ["#a6b4c6", "#d3d8dc"],
  portimao: ["#93b9e3", "#bfd4ee"],
  shanghai: ["#a4bed3", "#bbc5d1"],
  silverstone: ["#8ab4ce", "#b4ccd5"],
  suzuka: ["#94b8ce", "#b9c6cf"],
  zandvoort: ["#9db8c2", "#98a8ab"],
};

export interface Lighting {
  /** Floodlights on. */
  lamps: number;
  cloud: number;
  wet: number;
  /** Where the sun stands in the sky, and where the scene's light comes from:
   * the same by day, the floodlights overhead at night. */
  sun: T.Vector3;
  key: T.Vector3;
  sunColor: T.Color;
  sunIntensity: number;
  /** How much of the sun's disc shows through the cloud. */
  disc: number;
  /** How dark cast shadows fall, 0 to 1. */
  shadow: number;
  sky: { top: T.Color; mid: T.Color; horizon: T.Color; glow: T.Color };
  fog: T.Color;
  fogDensity: number;
  /** Bright haze over everything towards a low sun, 0 for none. */
  veil: number;
  hemi: [sky: T.Color, ground: T.Color, intensity: number];
  bloom: [strength: number, threshold: number];
  exposure: number;
}

const color = (hex: string) => new T.Color(hex);
const grey = (c: T.Color) =>
  new T.Color().setScalar(0.21 * c.r + 0.72 * c.g + 0.07 * c.b);
const mix = (a: T.Color, b: T.Color, t: number) => a.clone().lerp(b, t);
const smooth = T.MathUtils.smoothstep;
const { lerp } = T.MathUtils;

function direction(azimuth: number, elevation: number) {
  const el = T.MathUtils.degToRad(elevation);
  return new T.Vector3(
    Math.cos(azimuth) * Math.cos(el),
    Math.sin(el),
    Math.sin(azimuth) * Math.cos(el),
  );
}

/**
 * Light for a session. Scenery paint is each surface's own daylight colour;
 * everything the hour and the weather do to it happens here. By day the sun
 * gives most of a sunlit road's light and the blue sky the rest: shaded road in
 * the onboards gets about 8% of the red, 13% of the green and 28% of the blue.
 */
export function lightingFor(
  layout: string,
  timeOfDay?: number,
  weather?: string,
): Lighting {
  const { minutes } = sessionTime(layout, timeOfDay);
  const hour = minutes / 60;
  const e = sunElevation(layout, hour);
  const [cloud, wet] = WEATHER[weather ?? ""] ?? [0, 0];
  const day = smooth(e, -4, 13);
  const night = 1 - smooth(e, -12, -3);
  const dusk = (1 - day) * (1 - night);
  // The onboards at Imola and Miami, with the sun near 15°, are still neutral.
  const warm = smooth(e, -2, 5) * (1 - smooth(e, 4, 14)) * (1 - cloud);
  const lamps = 1 - smooth(e, -1, 9);
  // With the sun gone the floodlights are what lights the road.
  const flood = 1 - smooth(e, -1, 3);
  // Street circuits lined with floodlights keep the walls bright at night.
  const streetLights =
    layout === "marina-bay" || layout === "las-vegas" ? night : 0;

  const azimuth = sunAzimuth(layout, hour);
  const sun = direction(azimuth, Math.max(e, 2));
  // A grazing sun would leave the road black, so the light stays higher.
  const key = direction(azimuth, Math.max(e, 14))
    .lerp(new T.Vector3(0.35, 0.86, 0.3), flood)
    .normalize();

  const overcast = color("#b4bcc3");
  const tone = (c: T.Color, t: number) => mix(c, overcast, cloud * t);
  // The floodlit twilight at Sakhir stays blue down to the horizon.
  const cool = layout === "sakhir";
  const [clear, haze] = SKY[layout.replace(/-reverse$/, "")] ?? [
    "#a3c4dc",
    "#d9e4ea",
  ];
  const dark = (NIGHT[layout as keyof typeof NIGHT] ?? NIGHT.neutral).map(
    color,
  );
  const sky = {
    top: mix(
      mix(dark[0], color("#1b2b56"), 1 - night),
      tone(color("#5b93c8"), 0.85),
      day,
    ),
    mid: mix(
      mix(dark[1], color(cool ? "#436993" : "#4b5884"), 1 - night),
      tone(color(clear), 0.85),
      day,
    ),
    horizon: mix(
      mix(dark[2], color(cool ? "#607789" : "#a58a93"), 1 - night),
      tone(mix(color(haze), color("#f2d3ae"), warm), 0.8),
      day,
    ),
    glow: mix(color("#000000"), color(cool ? "#638cc1" : "#ff9a5c"), dusk)
      .lerp(color("#fff3dc"), day)
      .multiplyScalar(1 - 0.9 * cloud),
  };
  // Under cloud, dusk is only dim: its colours are above.
  const veiled = 0.75 * cloud * (1 - night);
  for (const c of [sky.top, sky.mid, sky.horizon])
    c.lerp(grey(c).multiply(color("#f1f6ff")), veiled);
  const fog = mix(
    mix(dark[3], color(cool ? "#556882" : "#6d6a80"), 1 - night),
    tone(mix(color("#c6d4dc"), color("#e6cbaa"), warm), 0.7),
    day,
  ).lerp(sky.horizon.clone().multiplyScalar(0.68), 0.9 * wet);
  return {
    lamps,
    cloud,
    wet,
    sun,
    key,
    sunColor: mix(
      mix(color("#f3f1ff"), color(cool ? "#f4f5ff" : "#ffb98c"), 1 - night),
      mix(color("#fff3e2"), color("#ffc890"), warm),
      day,
      // Cloud lets through the light of the whole sky, not the sunset's.
    ).lerp(overcast, 0.85 * cloud * (1 - night)),
    sunIntensity:
      lerp(1.9, lerp(2.6, 6, day), 1 - flood) *
      (1 - 0.72 * cloud * (1 - night)),
    disc: smooth(e, -1, 1) * (1 - smooth(cloud, 0.2, 0.7)),
    shadow: (1 - flood) * (1 - 0.88 * cloud),
    sky,
    fog,
    fogDensity: lerp(0.0009, 0.0004, day) + 0.0009 * cloud ** 2,
    veil: 0.62 * day * (1 - 0.8 * cloud) * (1 - 0.6 * smooth(e, 25, 60)),
    hemi: [
      mix(
        mix(
          color(streetLights ? "#e5e6e3" : "#cfd6ee"),
          color("#a9b8ea"),
          1 - night,
        ),
        mix(color("#b9caf5"), color("#e8ecf0"), cloud),
        day,
      ),
      // By day, sunlight thrown back up by the road and the land keeps walls
      // and roofs in shade from going black.
      mix(color("#4b4a50"), color("#7d7663"), day).multiplyScalar(
        1 + 2.1 * day * (1 - 0.8 * cloud),
      ),
      lerp(2.3 + 1.25 * streetLights, lerp(1.6, 0.95, day), 1 - night) +
        (1.35 + 0.65 * day) * cloud * (1 - night),
    ],
    bloom: [lerp(0.6, 0.17, day), lerp(0.8, 0.95, day)],
    exposure: lerp(1.2 + 0.36 * streetLights, 1.1, day),
  };
}
