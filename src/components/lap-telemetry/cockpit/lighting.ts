import * as T from "three";
import { sessionTime, sunElevation } from "./sun";

/** Cloud cover by the game's weather names. */
const CLOUD: Record<string, number> = {
  Clear: 0,
  "Light Cloud": 0.35,
  Overcast: 0.8,
  "Light Rain": 0.9,
  "Heavy Rain": 1,
  Storm: 1,
};

/** Daylight versions of the scenery's dusk-authored colours. */
const DAY: Record<string, string> = {
  "#2d3d5d": "#5d6168", // asphalt
  "#142b2e": "#4a7438", // verge grass
  "#132636": "#55733f", // ground
  "#172a37": "#2d5632",
  "#192c3d": "#335d35",
  "#213747": "#3b663b",
  "#263b49": "#44703f",
  "#525979": "#a7b9c9", // far ridge, hazy
  "#394765": "#86a08c",
  "#223449": "#62804f",
  "#c7dafa": "#f2f4f5", // white lines
  "#c9ced6": "#eef0f2",
  "#b43749": "#d33a3f", // kerbs
  "#ffebc5": "#d3d9df", // floodlights, switched off
};

export interface Lighting {
  /** Session time of day, minutes since midnight, and whether it was recorded. */
  minutes: number;
  recorded: boolean;
  /** 0 at night, 1 in full daylight. */
  day: number;
  /** Twilight's afterglow on the horizon. */
  dusk: number;
  /** Floodlights on. */
  lamps: number;
  cloud: number;
  sun: T.Vector3;
  sunColor: T.Color;
  sunIntensity: number;
  sky: { top: T.Color; mid: T.Color; horizon: T.Color; glow: T.Color };
  fog: T.Color;
  fogDensity: number;
  hemi: [sky: T.Color, ground: T.Color, intensity: number];
  bloom: [strength: number, threshold: number];
  /** A dusk-authored colour as it looks in this light. */
  grade(hex: string): T.Color;
}

const color = (hex: string) => new T.Color(hex);
const mix = (a: T.Color, b: T.Color, t: number) => a.clone().lerp(b, t);
const smooth = T.MathUtils.smoothstep;

export function lightingFor(
  layout: string,
  timeOfDay?: number,
  weather?: string,
): Lighting {
  const { minutes, recorded, rise, set } = sessionTime(layout, timeOfDay);
  const hour = minutes / 60;
  const e = sunElevation(hour, rise, set);
  const cloud = CLOUD[weather ?? ""] ?? 0;
  const day = smooth(e, -4, 22);
  const night = 1 - smooth(e, -12, -3);
  const dusk = (1 - day) * (1 - night);
  const warm = smooth(e, -2, 5) * (1 - smooth(e, 12, 30)) * (1 - cloud);
  const lamps = 1 - smooth(e, -1, 9);

  const el = T.MathUtils.degToRad(Math.max(e, 2));
  const az = -0.68 + 1.5 * ((hour - (rise + set) / 2) / (set - rise));
  const sun = new T.Vector3(
    Math.sin(az) * Math.cos(el),
    Math.sin(el),
    -Math.cos(az) * Math.cos(el),
  ).normalize();

  const overcast = color("#9aa3ad");
  const tone = (c: T.Color, t = 0.55) => mix(c, overcast, cloud * t);
  const sky = {
    top: tone(
      mix(
        mix(color("#010309"), color("#071238"), 1 - night),
        color("#3a72b8"),
        day,
      ),
    ),
    mid: tone(
      mix(
        mix(color("#03060f"), color("#253255"), 1 - night),
        color("#79a6d6"),
        day,
      ),
    ),
    horizon: tone(
      mix(
        mix(color("#070a14"), color("#61597c"), 1 - night),
        mix(color("#c4d8ea"), color("#f2c79c"), warm),
        day,
      ),
      0.7,
    ),
    glow: mix(
      color("#000000"),
      color("#ff9a5c"),
      (dusk * 0.6 + warm) * (1 - cloud),
    ),
  };
  const fog = mix(
    mix(color("#070b14"), color("#233450"), 1 - night),
    tone(mix(color("#b4c6d8"), color("#e2c7a8"), warm), 0.7),
    day,
  );
  const sunColor = mix(
    mix(color("#8fa3c8"), color("#f0e2d5"), 1 - night),
    mix(color("#fff4e4"), color("#ffc890"), warm),
    day,
  );
  const tint = mix(color("#ffffff"), color("#ffd9b4"), warm * 0.4);
  return {
    minutes,
    recorded,
    day,
    dusk,
    lamps,
    cloud,
    sun,
    sunColor,
    sunIntensity: (0.9 + 1.15 * (1 - night) + 0.75 * day) * (1 - 0.45 * cloud),
    sky,
    fog,
    fogDensity: T.MathUtils.lerp(0.00112, 0.00062 + 0.0008 * cloud, day),
    hemi: [
      mix(color("#cedfff"), color("#e4eeff"), day),
      mix(color("#344361"), color("#5d6a4c"), day),
      1.3 + 0.28 * (1 - night) + 0.5 * day,
    ],
    bloom: [
      T.MathUtils.lerp(0.32, 0.1, day),
      T.MathUtils.lerp(0.82, 0.96, day),
    ],
    grade(hex) {
      const dark = color(hex).multiplyScalar(1 - 0.18 * night);
      const lit = DAY[hex.toLowerCase()]
        ? color(DAY[hex.toLowerCase()])
        : lift(color(hex));
      const out = mix(dark, lit.multiply(tint), day);
      if (cloud && day) {
        const hsl = { h: 0, s: 0, l: 0 };
        out.getHSL(hsl, T.SRGBColorSpace);
        out.setHSL(
          hsl.h,
          hsl.s * (1 - 0.35 * cloud * day),
          hsl.l * (1 - 0.12 * cloud * day),
          T.SRGBColorSpace,
        );
      }
      return out;
    },
  };
}

/** Daylight for a colour picked for dusk: lighter, and without dusk's blue cast. */
function lift(c: T.Color) {
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl, T.SRGBColorSpace);
  const bluish = hsl.h > 0.52 && hsl.h < 0.72 && hsl.s < 0.5;
  // Paint keeps its colour and brightens a little; greys and dusk's blues
  // lift towards daylight neutrals.
  return bluish || hsl.s < 0.3
    ? c.setHSL(
        hsl.h,
        hsl.s * 0.4,
        Math.min(0.84, hsl.l * 1.55 + 0.1),
        T.SRGBColorSpace,
      )
    : c.setHSL(
        hsl.h,
        hsl.s,
        Math.min(0.6, hsl.l * 1.25 + 0.05),
        T.SRGBColorSpace,
      );
}
