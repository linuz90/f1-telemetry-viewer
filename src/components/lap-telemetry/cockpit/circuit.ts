import * as T from "three";
import {
  building,
  marquee,
  gantry,
  crane,
  mast,
  flag,
  monument,
  ferrisWheel,
} from "./structures";
import { broadcast, screen } from "./screens";
import {
  roadSection,
  SHOULDER_M,
  slopeOn,
  type BankedSpan,
} from "../../../analysis/lapCoach";
import { asphalt, landscape, underRoof } from "./surface";
import { cutRamps } from "./pitTunnel";
import type { Lighting } from "./lighting";
import { forest, photograph } from "./trees";
import { blades, contact } from "./verge";
import {
  buildPitLane,
  LANE_DIP_M,
  laneFloor,
  laneRuns as pitRoads,
  lanePath,
  lanePaved,
  laneSurface,
  railGap,
  type PitLane,
} from "./pitLane";
import {
  clothMaterial,
  fenceMaterial,
  KIND,
  lettering,
  worldMaterial,
  type Kind,
  type Shared,
  seeded,
} from "./world";

export type Side = "L" | "R";
type Span = [Side, number, number];
type Placement = [number, Side, number, number, number, number];
/** A name from `kerbPaint`, or the colours to alternate. */
type KerbPaint = keyof typeof kerbPaint | string[];
export interface Circuit {
  circuit: number;
  length: number;
  edges: number[][];
  /** The circuit's kerb paint, its trees (none leaves the land bare) and,
   * where it is unlike the others, the colour of its asphalt. */
  style?: {
    kerbs?: KerbPaint;
    trees?: "conifer" | "broadleaf";
    road?: string;
    edge?: string;
    /** One shirt colour, or two a stand mixes. */
    crowd?: string | [string, string];
    standCrowds?: Record<number, string | [string, string]>;
    /** The verges, where they are greener or drier than most. */
    grass?: string;
    gravel?: string;
    rail?: string;
    palmLeaf?: string;
    canopy?: [string, string];
    fenceBoards?: boolean;
    darkBoards?: boolean;
    boardColors?: Record<number, string>;
    fencePost?: string;
    lightRail?: boolean;
    grassBanks?: boolean;
    /** How far the kerbs reach from the line, the length of a stripe, and how
     * much bare asphalt lies between line and kerb. */
    kerbSize?: [width: number, stripe: number, gap?: number];
  };
  /** `behind` paints a strip behind the kerb. The rest set one kerb apart from
   * the circuit's own: how far it reaches (a pair tapers from start to end, a
   * negative width lies on the road), its paint, its stripe length and, for
   * one that leaves the line, how far out it starts. */
  kerbs: [
    ...Span,
    behind?: string | null,
    width?: number | [start: number, end: number] | null,
    paint?: KerbPaint | null,
    stripe?: number | null,
    from?: number | [start: number, end: number] | null,
  ][];
  /** Public road markings, inset from the edge. Omit dash length for a solid line. */
  lanes?: [...Span, inset: number, dash?: number, gap?: number][];
  /** `bare` leaves a wall without lettering, as plain concrete always is. The
   * style `none` leaves a gap up to the next row. */
  walls: Record<
    Side,
    [
      metre: number,
      setback: number,
      style: string,
      height?: number | null,
      base?: number | null,
      bare?: boolean,
    ][]
  >;
  /** The pit lane, in pieces where one can't hold it. Its side's `walls` are
   * the pit wall beside it, with a `none` gap where cars leave and rejoin. */
  pitLanes?: PitLane[];
  bankedRunoff?: BankedSpan[];
  vergeLimit?: [...Span, width: number][];
  /** Paint between two distances from the line, which may differ at its far
   * end. `rise` makes it a raised kerb, that high along its middle. */
  runoff: [
    ...Span,
    inner: number,
    outer: number,
    paint: string,
    innerEnd?: number | null,
    outerEnd?: number | null,
    rise?: number,
  ][];
  /** Painted triangles, one every `spacing` metres: straight across from
   * `inner` to `outer`, then `length` metres on along the outer edge, or back
   * along it where that is negative. */
  teeth?: [
    ...Span,
    inner: number,
    outer: number,
    spacing: number,
    length?: number | null,
    paint?: string,
  ][];
  gantries: [
    metre: number,
    span: number,
    height: number,
    paint: string,
    kind?: string,
    pierPaintOrSetback?: string | number | null,
    depth?: number | null,
    board?: number,
  ][];
  /** An `open` stand shows its steel frame instead of a concrete base. */
  stands: [
    ...Placement,
    rise: number,
    roof: number,
    label?: string | null,
    fascia?: string | null,
    base?: "open" | null,
    roofPaint?: string,
  ][];
  buildings: [...Placement, string, string?][];
  screens: Placement[];
  ferrisWheels?: [
    metre: number,
    side: Side,
    setback: number,
    radius: number,
    angle?: number,
    accent?: string | null,
    cabins?: number,
    spokes?: string,
  ][];
  poles: [...Span, number, number, number, number?][];
  cableways?: [...Span, setback: number, height: number][];
  palms?: [...Span, spacing: number, setback: number, height: number][];
  tunnels?: [
    from: number,
    to: number,
    height: number,
    solidSide: Side | "both",
  ][];
  decks?: [from: number, to: number, shoulder: number, fascia: string][];
  viaducts?: [
    x1: number,
    z1: number,
    x2: number,
    z2: number,
    width: number,
    deckY: number,
    paint?: string,
    forked?: boolean,
    cap?: string,
  ][];
  flags?: [
    ...Span,
    step: number,
    setback: number,
    height: number,
    colors: string[],
    width?: number,
    drop?: number,
  ][];
  /** Spectators on the grass, standing on any bank they share. */
  people?: [...Span, setback: number][];
  /** Boards standing on the verge. */
  panels?: [
    metre: number,
    side: Side,
    setback: number,
    width: number,
    height: number,
    paint: string,
  ][];
  fences: Span[];
  /** Shade `cloth` lets the crowd behind it show; a `sign` has lettering. */
  fenceBanners?: [
    ...Span,
    string,
    top?: number | null,
    kind?: "cloth" | "sign",
  ][];
  terrain: {
    flat?: boolean;
    cuts?: [from: number, to: number][];
    ground?: string;
    axis: [number, number];
    hills: [number, Side, number, number, number][];
    ridge: number[][];
    /** Bare rock showing through the woods on the skyline. */
    rock?: string;
    /** The skyline's woods, and its haze against the usual 1. */
    woods?: string;
    haze?: number;
    /** Under 1 for rounded hills instead of peaks. */
    rough?: number;
  };
  /** Three rows deep unless the last value says otherwise. */
  forest: [
    ...Span,
    setback: number,
    height: number,
    tint?: string | null,
    mix?: number | null,
    rows?: number | null,
    /** Under 1 for poplars, over 1 for flat crowns. */
    spread?: number,
  ][];
  /** Grass, unless painted as rock or scrub. */
  banks?: [...Span, setback: number, rise: number, paint?: string][];
  boards: { m: number; side: Side; distanceM: number; mounted?: boolean }[];
  finish: number;
}

/** Each surface's own colour in daylight, measured against the onboards. */
const paint: Record<string, string> = {
  red: "#c4262c",
  ice: "#d5dade",
  ink: "#202328",
  berry: "#8c1d48",
  yellow: "#dba828",
  lemon: "#ffd039",
  blue: "#2c66b4",
  navy: "#23407f",
  indigo: "#3d2f86",
  rail: "#949a9e",
  whiteRail: "#dedbd1",
  stone: "#8b877e",
  gravel: "#aba08e",
  wine: "#6b2540",
  paint: "#b23b40",
  green: "#1f8d55",
  steel: "#8d9398",
  pearl: "#e2e2dd",
  carbon: "#2a2d32",
  grass: "#626d36",
  white: "#dcdad2",
  kerb: "#bf2c35",
  orange: "#e88836",
  gold: "#cdbd4c",
  sand: "#b98f4f",
  concrete: "#98958e",
  plaster: "#c8a67d",
  tile: "#96503a",
  glass: "#3a444e",
  glow: "#fbf8f0",
  litWindow: "#554f46",
  edge: "#d2cfc6",
};

/** Paints alternate along a kerb, except for the lengthwise stripes of `italy`. */
const kerbPaint = {
  wine: ["#701039", "white"],
  black: ["ink", "white"],
  orange: ["orange", "white"],
  red: ["kerb", "white"],
  magenta: ["#ad305f", "white"],
  gold: ["kerb", "gold"],
  greenGold: ["#18794c", "#efc44b"],
  brazil: ["#18794c", "white", "#efc44b"],
  italy: ["green", "white", "kerb"],
  tricolour: ["kerb", "white", "#70aa69", "white"],
};
const KERB_FROM = 0.05,
  KERB_TO = 1.6,
  KERB_STRIPE = 2.5;
/** Near flush: recorded cars don't rise when they ride one. */
const KERB_HEIGHT = 0.02;

/** The kinds of surface some paints imply. */
const texture: Record<string, Kind> = {
  grass: "grass",
  gravel: "gravel",
  glow: "glow",
  litWindow: "glow",
  glass: "glass",
};

type Gate = ReturnType<typeof roadSection>;

/** One white line as a curve of its own. The game's gates cross the road at up
 * to 50 degrees, so neither the way straight off it nor a length along it can
 * be read off a gate. */
function whiteLine(gates: Gate[], side: Side) {
  const n = gates.length;
  const points = gates.map((g) => {
    const reach = (sign(side) * g.width) / 2;
    return [g.x + g.nx * reach, g.z + g.nz * reach];
  });
  const lengths = [0];
  const outward = points.map(([x, z], m) => {
    const [ax, az] = points[(m + n - 1) % n],
      [bx, bz] = points[(m + 1) % n];
    lengths.push(lengths[m] + Math.hypot(bx - x, bz - z));
    const long = sign(side) * Math.hypot(bx - ax, bz - az);
    return [(bz - az) / long, (ax - bx) / long];
  });
  const total = lengths[n];
  return {
    outward: (m: number) => {
      const i = Math.floor(m);
      const a = outward[((i % n) + n) % n],
        b = outward[(((i + 1) % n) + n) % n];
      return [a[0] + (b[0] - a[0]) * (m - i), a[1] + (b[1] - a[1]) * (m - i)];
    },
    /** Metres of line from the start of the lap to a lap metre, and back. */
    length: (m: number) => {
      const lap = Math.floor(m / n),
        i = Math.floor(m) - lap * n;
      const step = lengths[i + 1] - lengths[i];
      return lap * total + lengths[i] + step * (m - Math.floor(m));
    },
    metre: (length: number) => {
      const lap = Math.floor(length / total),
        rest = length - lap * total;
      const i = lengths.findIndex((end) => end > rest) - 1;
      const step = lengths[i + 1] - lengths[i];
      return lap * n + i + (rest - lengths[i]) / step;
    },
  };
}
const sign = (side: Side) => (side === "L" ? 1 : -1);
/** The one or two shirt colours of a crowd, as a single key. */
const shirts = (colors: string | [string, string] = "#000000") =>
  [colors].flat().join("/");

/** Which metres of road pass within `reach` of a point. */
function roadIndex(gates: Gate[]) {
  const cell = 8,
    grid = new Map<number, number[]>();
  // Numbers, not strings: a lap asks this millions of times.
  const key = (x: number, z: number) =>
    Math.floor(x / cell) * 65536 + Math.floor(z / cell);
  gates.forEach((g, m) => {
    const k = key(g.x, g.z);
    grid.get(k)?.push(m) ?? grid.set(k, [m]);
  });
  return (
    x: number,
    z: number,
    reach: number,
    counts: (m: number) => boolean = () => true,
  ) => {
    const cells = Math.ceil((reach + 9) / cell);
    for (let i = -cells; i <= cells; i++)
      for (let j = -cells; j <= cells; j++)
        for (const m of grid.get(key(x + i * cell, z + j * cell)) ?? []) {
          if (!counts(m)) continue;
          const g = gates[m];
          const d2 = (g.x - x) ** 2 + (g.z - z) ** 2;
          if (d2 < (g.width / 2 + reach) ** 2) return true;
        }
    return false;
  };
}

/** How far grass may run out from each white line, metre by metre, before
 * it would reach another part of the track (a hairpin's other leg, a
 * parallel straight) and paint over it. */
function grassReach(
  gates: Gate[],
  nearRoad: ReturnType<typeof roadIndex>,
  side: Side,
  max: number,
  decks: NonNullable<Circuit["decks"]>,
) {
  const n = gates.length;
  // Tight hairpins turn back on themselves within 40 m or so.
  const onRoad = (m: number, x: number, z: number) =>
    nearRoad(x, z, 1.5, (k) => {
      if (decks.some(([a, b]) => k >= a && k <= b)) return false;
      const gap = Math.abs(k - m);
      return Math.min(gap, n - gap) >= 25;
    });
  const reach = gates.map((g, m) => {
    for (let d = 0; d <= max; d++) {
      const lateral = sign(side) * (g.width / 2 + d);
      if (onRoad(m, g.x + g.nx * lateral, g.z + g.nz * lateral))
        return Math.max(0, d - 1);
    }
    return max;
  });
  // The nearest limit a few metres either side, so the edge doesn't zigzag.
  return reach.map((_, m) => {
    let r = max;
    for (let k = -3; k <= 3; k++) r = Math.min(r, reach[(m + k + n) % n]);
    return r;
  });
}
/** Beyond the radius of an inside bend the offset curve doubles back.
 * Replace the loop with the chord between the two verges where they meet.
 * The chord must run forwards on both legs, which can differ in grade. */
function unfoldVerge(gates: Gate[], reach: number[], edge: T.Vector3[]) {
  const bends: [number, number][] = [];
  const forwards = (i: number, a: number, b: number) => {
    const { nx, nz } = gates[i];
    return nx * (edge[b].z - edge[a].z) - nz * (edge[b].x - edge[a].x) >= 0;
  };
  const reversed = (a: number, b: number) =>
    !forwards(a, a, b) || !forwards(b, a, b);
  for (let i = 0; i < edge.length - 1; i++) {
    if (!reversed(i, i + 1)) continue;
    let a = i,
      b = i + 1;
    while (b < edge.length - 1 && reversed(b, b + 1)) b++;
    i = b - 1;
    // Keep the 2 m shoulder intact, including narrow streets and decks.
    while (a > 0 && b < edge.length - 1 && b - a < 120 && reversed(a, b)) {
      const left = !forwards(a, a, b),
        right = !forwards(b, a, b);
      if (left) a--;
      if (right) b++;
    }
    if (reversed(a, b) || reach.slice(a, b + 1).some((width) => width <= 2))
      continue;
    const last = bends.at(-1);
    if (last && a <= last[1]) last[1] = b;
    else bends.push([a, b]);
    i = b - 1;
  }
  return bends;
}

function at(f: Gate, lateral: number, height = 0) {
  const bank =
    f.bank * T.MathUtils.clamp(lateral, -f.width / 2 - 2, f.width / 2 + 2);
  return new T.Vector3(
    f.x + f.nx * lateral,
    f.y + height + bank,
    f.z + f.nz * lateral,
  );
}

// Spatial batches let the frustum skip distant corners without one draw per
// kerb, window, seat or tree. The world is static once the laps are selected.
function scenery(
  scene: T.Scene,
  light: Lighting,
  shared: Shared,
  style: Circuit["style"] = {},
) {
  const own: Record<string, string | undefined> = {
    rail: style.rail,
    grass: style.grass,
    gravel: style.gravel,
  };
  const crowd = shirts(style.crowd);
  const inks = new Map<string, T.Color>();
  const shade = (ink: string) => {
    let c = inks.get(ink);
    if (!c) inks.set(ink, (c = new T.Color(own[ink] ?? paint[ink] ?? ink)));
    return c;
  };
  interface Batch {
    positions: number[];
    colors: number[];
    kinds: number[];
  }
  // Crowd colour is a material uniform. Only stands with a different tint
  // need a separate batch in their cell.
  const batches = new Map<string, Map<number, Batch>>();
  const color = new T.Color();
  const cube = new T.BoxGeometry().toNonIndexed();
  function batch(p: T.Vector3, shirts = crowd) {
    let cells = batches.get(shirts);
    if (!cells) batches.set(shirts, (cells = new Map()));
    const id = Math.floor(p.x / 170) * 1000 + Math.floor(p.z / 170);
    let b = cells.get(id);
    if (!b) {
      b = { positions: [], colors: [], kinds: [] };
      cells.set(id, b);
    }
    return b;
  }
  function face(
    a: T.Vector3,
    b: T.Vector3,
    c: T.Vector3,
    d: T.Vector3,
    ink: string,
    kind: number = KIND[texture[ink] ?? "plain"],
    /** The kind at `b` and `c`, for one that says how far along a point is. */
    kindEnd = kind,
  ) {
    const buf = batch(a);
    color.copy(shade(ink));
    for (const p of [a, b, c, a, c, d]) {
      buf.positions.push(p.x, p.y, p.z);
      buf.colors.push(color.r, color.g, color.b);
      buf.kinds.push(p === b || p === c ? kindEnd : kind);
    }
  }
  const v = new T.Vector3();
  /** A box at `p`, turned by `yaw` and scaled to the given size. */
  function block(
    p: T.Vector3,
    yaw: number,
    w: number,
    h: number,
    l: number,
    ink: string,
    kind: Kind = texture[ink] ?? "plain",
  ) {
    const buf = batch(p, kind === "crowd" ? ink : crowd);
    const tint = shade(kind === "crowd" ? "carbon" : ink);
    const { position } = cube.attributes;
    const cos = Math.cos(yaw),
      sin = Math.sin(yaw);
    for (let i = 0; i < position.count; i++) {
      v.fromBufferAttribute(position, i);
      const x = v.x * w,
        z = v.z * l;
      buf.positions.push(
        p.x + x * cos + z * sin,
        p.y + v.y * h,
        p.z + z * cos - x * sin,
      );
      // A row of people needs no paint: it carries where along the row each
      // point is, which row it is, and how high up.
      if (kind === "crowd") buf.colors.push(v.z * l, p.y % 7, 0);
      else buf.colors.push(tint.r, tint.g, tint.b);
      buf.kinds.push(KIND[kind] + (kind === "crowd" ? v.y * 0.8 : 0));
    }
  }
  function finish() {
    for (const [shirts, cells] of batches) {
      const mat = worldMaterial(light, shared, shirts, style.grass);
      for (const { positions, colors, kinds } of cells.values()) {
        const g = new T.BufferGeometry();
        g.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
        g.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
        g.setAttribute("kind", new T.Float32BufferAttribute(kinds, 1));
        const mesh = new T.Mesh(g, mat);
        mesh.castShadow = mesh.receiveShadow = true;
        scene.add(mesh);
      }
    }
    cube.dispose();
  }
  return { face, block, finish };
}

type Triangle = [T.Vector3, T.Vector3, T.Vector3];

/** The height of a triangle over a point, or null beside it. */
function heightAt([a, b, c]: Triangle, { x, z }: T.Vector3) {
  const area = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z);
  const u = ((b.z - c.z) * (x - c.x) + (c.x - b.x) * (z - c.z)) / area,
    v = ((c.z - a.z) * (x - c.x) + (a.x - c.x) * (z - c.z)) / area;
  return u >= 0 && v >= 0 && u + v <= 1
    ? u * a.y + v * b.y + (1 - u - v) * c.y
    : null;
}

/** Ground that dips under run-off is cut this fine, and is back at its own
 * height this far from it, in metres. */
const DIP_M = 1.2,
  EASE_M = 6;

/**
 * Dips the ground that fills a tight corner wherever run-off, given as points
 * on it, would lie buried in it. The `outline` stays put, as the verge beside
 * it does, and a corner with nothing buried stays as it is. Edges are halved
 * by their own length and place, so triangles that share one still meet.
 */
function underRunoff(
  ground: Triangle[],
  outline: T.Vector3[],
  runoff: T.Vector3[],
  /** Its last side only faces the land below, so may dip too. */
  open: boolean,
  /** Corners that sink along, taking whatever else is drawn to them. */
  loose: T.Vector3[] = [],
) {
  const buried = runoff.flatMap((p) => {
    const top = Math.max(...ground.map((t) => heightAt(t, p) ?? -Infinity));
    return top > p.y - 0.01 ? [{ x: p.x, z: p.z, drop: top - p.y + 0.05 }] : [];
  });
  if (!buried.length) return ground;
  const dip = ({ x, z }: T.Vector3) => {
    let deepest = 0;
    for (const o of buried) {
      const away = Math.hypot(o.x - x, o.z - z);
      deepest = Math.max(
        deepest,
        o.drop * (1 - T.MathUtils.smoothstep(away, 0.8, EASE_M)),
      );
    }
    return deepest;
  };
  if (loose.length) {
    ground = ground.map((t) => t.map((p) => p.clone()) as Triangle);
    for (const p of loose) p.y -= dip(p);
  }
  const middle = (from: T.Vector3, to: T.Vector3) => {
    const long = Math.hypot(from.x - to.x, from.z - to.z);
    if (long <= DIP_M) return null;
    const m = from.clone().lerp(to, 0.5);
    const reach = (long / 2 + EASE_M) ** 2;
    return buried.some((o) => (o.x - m.x) ** 2 + (o.z - m.z) ** 2 < reach)
      ? m
      : null;
  };
  const key = ({ x, z }: T.Vector3) => `${x.toFixed(2)},${z.toFixed(2)}`;
  const laid = new Map<string, T.Vector3>();
  const pin = (from: T.Vector3, to: T.Vector3) => {
    laid.set(key(from), from);
    const m = middle(from, to);
    if (!m) return;
    pin(from, m);
    pin(m, to);
  };
  outline.forEach((p, i) => {
    if (!open || i + 1 < outline.length)
      pin(p, outline[(i + 1) % outline.length]);
  });
  const cut = ([p, q, r]: Triangle): Triangle[] => {
    const [a, b, c] = [middle(p, q), middle(q, r), middle(r, p)];
    if (!a && !b && !c) return [[p, q, r]];
    // Turned so the first edge is a cut one.
    if (!a) return b ? cut([q, r, p]) : cut([r, p, q]);
    if (!b && !c) return [...cut([p, a, r]), ...cut([a, q, r])];
    if (!c) return [...cut([a, q, b!]), ...cut([p, a, b!]), ...cut([p, b!, r])];
    if (!b) return [...cut([p, a, c]), ...cut([a, q, r]), ...cut([a, r, c])];
    return [
      ...cut([p, a, c]),
      ...cut([a, q, b]),
      ...cut([c, b, r]),
      ...cut([a, b, c]),
    ];
  };
  const lay = (p: T.Vector3) => {
    const at = key(p);
    let known = laid.get(at);
    if (!known) {
      laid.set(at, (known = p.clone().setY(p.y - dip(p))));
    }
    return known;
  };
  return ground.flatMap(cut).map((t) => t.map(lay) as Triangle);
}

/** A dash of the white line, and the gap after it, where pit cars cross. */
const DASH_M = 3;

/** How far from the road the land nobody drew begins and ends, in metres. */
const WILD_FROM = 85,
  WILD_TO = 320;

/**
 * Where trees grow on the land beyond what was drawn from the onboards, in
 * copses with clearings between them. They stay behind everything placed by
 * hand, so no landmark is lost behind a tree.
 */
function* wilds(detail: Circuit, gates: Gate[], random: () => number) {
  const { ground } = detail.terrain;
  const { r, g, b } = new T.Color(ground ?? paint.grass);
  // Woods need green land: not a city, a desert or a car park with palms.
  if (!detail.style?.trees || detail.palms || g < r * 1.02 || g < b * 1.6)
    return;
  const placed = [...detail.stands, ...detail.buildings].map(
    ([m, side, setback, long, deep]) => ({ m, side, long, to: setback + deep }),
  );
  const near = gates.filter((_, i) => i % 12 === 0);
  /** Inside the lap you look right across to stands on the other side. */
  const infield = (x: number, z: number) =>
    near.reduce((inside, a, i) => {
      const b = near[(i + 1) % near.length];
      const crosses =
        a.z > z !== b.z > z &&
        x < a.x + ((b.x - a.x) * (z - a.z)) / (b.z - a.z);
      return crosses ? !inside : inside;
    }, false);
  const seeds = Array.from({ length: 90 }, () => {
    const from = gates[Math.floor(random() * gates.length)];
    const turn = random() * Math.PI * 2,
      far = WILD_FROM + random() * (WILD_TO - WILD_FROM);
    return {
      x: from.x + Math.cos(turn) * far,
      z: from.z + Math.sin(turn) * far,
      reach: 18 + 55 * random(),
    };
  });
  for (const { x, z, reach } of seeds)
    for (let i = 0; i < reach * 1.5; i++) {
      const turn = random() * Math.PI * 2,
        out = reach * Math.sqrt(random());
      const p = new T.Vector3(
        x + Math.cos(turn) * out * 1.6,
        0,
        z + Math.sin(turn) * out,
      );
      let best = Infinity,
        at = 0;
      near.forEach((gate, k) => {
        const d = (gate.x - p.x) ** 2 + (gate.z - p.z) ** 2;
        if (d < best) {
          best = d;
          at = k;
        }
      });
      const off = Math.sqrt(best);
      if (off < WILD_FROM || off > WILD_TO || infield(p.x, p.z)) continue;
      const gate = near[at];
      const side =
        (p.x - gate.x) * gate.nx + (p.z - gate.z) * gate.nz > 0 ? "L" : "R";
      const hides = placed.some(
        (thing) =>
          thing.side === side &&
          Math.abs(thing.m - at * 12) < thing.long / 2 + 60 &&
          off < thing.to + 25,
      );
      if (!hides) yield p;
    }
}

/** Flat textured panels: words on walls, chain-link on fences. */
function panels(scene: T.Scene, material: T.Material) {
  const positions: number[] = [],
    uvs: number[] = [],
    colors: number[] = [];
  return {
    /** Corners run along the bottom, then back along the top. */
    add(corners: T.Vector3[], uv: number[][], tint = new T.Color(1, 1, 1)) {
      for (const i of [0, 1, 2, 0, 2, 3]) {
        positions.push(...corners[i].toArray());
        uvs.push(...uv[i]);
        colors.push(tint.r, tint.g, tint.b);
      }
    },
    finish() {
      const g = new T.BufferGeometry();
      g.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
      g.setAttribute("uv", new T.Float32BufferAttribute(uvs, 2));
      g.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
      const mesh = new T.Mesh(g, material);
      mesh.receiveShadow = true;
      scene.add(mesh);
    },
  };
}

export type Local = {
  (
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    l: number,
    ink: string,
    kind?: Kind,
  ): void;
  point: (x: number, y: number, z: number) => T.Vector3;
  face: ReturnType<typeof scenery>["face"];
};

/** Builds the circuit into the scene. Call `free` to let its textures go. */
export function buildCircuit(
  renderer: T.WebGLRenderer,
  scene: T.Scene,
  detail: Circuit,
  light: Lighting,
  layout: string,
  shared: Shared,
) {
  const gates = detail.edges.map((_, m) => roadSection(detail.edges, m));
  const gate = (m: number) =>
    gates[m % gates.length] ?? roadSection(detail.edges, m);
  const nearRoad = roadIndex(gates);
  const decks = detail.decks ?? [];
  const onDeck = (m: number) => decks.some(([a, b]) => m >= a && m <= b);
  const { face, block, finish } = scenery(scene, light, shared, detail.style);
  const standing = blades(
    light,
    new T.Color(detail.style?.grass ?? paint.grass),
    shared,
  );
  const creases = contact();
  const random = seeded(detail.circuit);
  const wear = seeded(detail.circuit + 803);
  const roadside = (m: number, side: Side, off: number, y = 0) => {
    const f = gate(m);
    // Continue the crossfall into banked gravel traps and their barriers.
    if (off > SHOULDER_M)
      y +=
        sign(side) *
        f.bank *
        (off - SHOULDER_M) *
        slopeOn(detail.bankedRunoff, side, m);
    return at(f, sign(side) * (f.width / 2 + off), y);
  };
  const lines = { L: whiteLine(gates, "L"), R: whiteLine(gates, "R") };
  /** Like `roadside`, but straight off the white line, for whatever runs along
   * it. Further out it joins the gates, which don't cross inside a hairpin. */
  const beside = (m: number, side: Side, off: number, y = 0) => {
    const p = roadside(m, side, off, y);
    const far = T.MathUtils.smoothstep(off, 2.5, 9);
    if (far === 1) return p;
    const f = gate(m);
    const [x, z] = lines[side].outward(m);
    p.x += (1 - far) * off * (x - sign(side) * f.nx);
    p.z += (1 - far) * off * (z - sign(side) * f.nz);
    return p;
  };
  function local(m: number, side: Side | null, off: number) {
    const f = gate(m);
    const base = side ? roadside(m, side, off) : at(f, 0);
    const yaw = Math.atan2(-f.nz, f.nx);
    const point = (x: number, y: number, z: number) => {
      const dx = side ? x * sign(side) : x;
      return new T.Vector3(
        base.x + f.nx * dx - f.nz * z,
        base.y + y,
        base.z + f.nz * dx + f.nx * z,
      );
    };
    const put = (
      x: number,
      y: number,
      z: number,
      w: number,
      h: number,
      l: number,
      ink: string,
      kind?: Kind,
    ) => block(point(x, y, z), yaw, w, h, l, ink, kind);
    return Object.assign(put, { point, face });
  }
  const len = gates.length;
  const pitLanes = detail.pitLanes ?? [];
  const roads = pitRoads(pitLanes, len, roadside);
  const laneRuns = roads.filter((lane) => !lane.covered);
  const groundFace = cutRamps(laneRuns, face);
  const roofed = underRoof(detail.tunnels);
  /** How dry a roof keeps paint, up to the 0.4 its kind can carry. */
  const dry = (m: number) => {
    const from = Math.floor(m);
    const [a, b] = [from, from + 1].map((k) => roofed.get(k) ?? 0);
    return 0.4 * T.MathUtils.lerp(a, b, m - from);
  };
  const strip = (
    side: Side,
    a: number,
    b: number,
    u: number,
    v: number,
    y: number,
    ink: string,
    uEnd = u,
    vEnd = v,
    rise = 0,
    ridged = false,
  ) => {
    // Whatever lies on the ground is worn, unless it is loose.
    const kind = KIND[ridged ? "kerb" : (texture[ink] ?? "paint")];
    const along = (from: number, to: number, m: number) =>
      from + ((to - from) * (m - a)) / (b - a);
    // A metre of lap can be 40 cm of kerb at a hairpin.
    const scale = ridged
      ? (lines[side].length(b) - lines[side].length(a)) / (b - a)
      : 1;
    // Where a slanted edge crosses the 2 m at which the ground can change slope.
    const crossings = [
      [u, uEnd],
      [v, vEnd],
    ]
      .filter(([from, to]) => (from - 2) * (to - 2) < 0)
      .map(([from, to]) => a + ((b - a) * (2 - from)) / (to - from));
    // Bend where the asphalt's own edge does, at whole metres.
    for (let i = a, j; i < b; i = j) {
      j = Math.min(
        Math.floor(i) + 1,
        b,
        ...crossings.filter((m) => m > i + 1e-6),
      );
      const band = (
        [near, far]: number[],
        [nearEnd, farEnd]: number[],
        low = y,
        high = y,
      ) =>
        (ridged ? face : groundFace)(
          beside(i, side, near, low),
          beside(j, side, nearEnd, low),
          beside(j, side, farEnd, high),
          beside(i, side, far, high),
          ink,
          ridged ? kind + (i - a) * scale : kind + dry(i),
          ridged ? kind + (j - a) * scale : kind + dry(j),
        );
      const here = [along(u, uEnd, i), along(v, vEnd, i)],
        there = [along(u, uEnd, j), along(v, vEnd, j)];
      if (rise) {
        const cut = ([near, far]: number[], from: number, to: number) => [
          near + (far - near) * from,
          near + (far - near) * to,
        ];
        const top = y + rise;
        band(cut(here, 0, 0.3), cut(there, 0, 0.3), y, top);
        band(cut(here, 0.3, 0.7), cut(there, 0.3, 0.7), top, top);
        band(cut(here, 0.7, 1), cut(there, 0.7, 1), top, y);
        for (const [m, ends] of [
          [i, here],
          [j, there],
        ] as const)
          if (m === a || m === b) {
            const [near, far] = cut([...ends], 0.3, 0.7);
            face(
              beside(m, side, ends[0], y),
              beside(m, side, near, top),
              beside(m, side, far, top),
              beside(m, side, ends[1], y),
              ink,
              kind,
            );
          }
        continue;
      }
      for (const [low, high] of [
        [-Infinity, 2],
        [2, Infinity],
      ]) {
        const [p, q] = [here, there].map((ends) =>
          ends.map((off) => T.MathUtils.clamp(off, low, high)),
        );
        if (p[0] !== p[1] || q[0] !== q[1]) band(p, q);
      }
    }
  };
  const location = layout.replace(/-reverse$/, "");
  const title = location.replaceAll("-", " ").toUpperCase();
  const {
    material,
    spans: [name, tag, ...seatSpans],
  } = lettering(
    [title, "LAP TELEMETRY"],
    detail.stands.flatMap((stand) => (stand[8] ? [stand[8]] : [])),
  );
  const spans = [name, tag];
  /** The round board at a pit lane's speed limit, struck through at its end. */
  const speedSign = (m: number, side: Side, out: number, kmh?: number) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 256;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#e6e5df";
    ctx.fillRect(0, 0, 256, 256);
    ctx.lineWidth = kmh ? 24 : 10;
    ctx.strokeStyle = kmh ? "#c4262c" : "#15171a";
    ctx.beginPath();
    ctx.arc(128, 128, 100, 0, 2 * Math.PI);
    ctx.stroke();
    ctx.fillStyle = "#15171a";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = '800 108px "Geist Variable", sans-serif';
    if (kmh) ctx.fillText(String(kmh), 128, 136);
    else {
      ctx.lineWidth = 26;
      ctx.moveTo(58, 198);
      ctx.lineTo(198, 58);
      ctx.stroke();
    }
    const map = new T.CanvasTexture(canvas);
    map.colorSpace = T.SRGBColorSpace;
    map.anisotropy = 8;
    const sign = new T.Mesh(
      new T.PlaneGeometry(0.62, 0.62),
      new T.MeshLambertMaterial({ map }),
    );
    const f = gate(m);
    sign.position.copy(roadside(m, side, out, 0.85));
    sign.rotation.y = Math.atan2(f.nz, -f.nx);
    scene.add(sign);
  };
  let seatIndex = 0;
  const words = panels(scene, material),
    mesh = panels(scene, fenceMaterial()),
    cloth = panels(scene, clothMaterial());
  const wordUv = ({ u, v0, v1 }: (typeof spans)[number]) => [
    [0, v0],
    [u, v0],
    [u, v1],
    [0, v1],
  ];
  /** Letters that stand out: dark on a bright board, bright on a dark one. */
  const letters = (ink: string) => {
    const { r, g, b } = new T.Color(paint[ink] ?? ink);
    return 0.21 * r + 0.72 * g + 0.07 * b > 0.4 ? dark : bright;
  };
  const plain = new Set(["concrete", "stone", "plaster", "tile", "steel"]);
  // A vertical bank has no area in the lawn texture's horizontal projection.
  const footing = detail.style?.trees
    ? (detail.style.grass ?? paint.grass)
    : "stone";
  const railRidge = detail.style?.rail ? "steel" : "pearl";
  const dark = new T.Color("#22252b"),
    bright = new T.Color("#e9e8e3");
  scene.add(asphalt(gates, light, shared, roofed, detail.style?.road));
  const wood = detail.style?.trees ?? "broadleaf";
  const palms = detail.palms ?? [];
  const album = photograph(
    renderer,
    wood,
    palms.length > 0,
    detail.terrain.ridge.length > 1,
  );
  const { terrainHeight, crests } = landscape(
    scene,
    detail,
    gates,
    roadside,
    light,
    shared,
    album,
    // The land lies low under a lane that leaves the verge.
    [
      ...roads.flatMap(({ points, half }) =>
        points.flatMap(({ p, passage }, i) =>
          passage && i % 5 === 0 ? [{ ...p, width: 2 * half + 8 }] : [],
        ),
      ),
      ...pitLanes.flatMap((lane) =>
        lanePath(lane)
          .filter(({ out }) => out > 12)
          .map(({ m, out }) => ({
            ...roadside(((m % len) + len) % len, lane.side, out),
            width: 16,
          })),
      ),
    ],
  );
  // Taper isolated service aprons into a continuous painted shoulder. The
  // same spans have to mask the grass beneath them, in either lap direction.
  const runoff = detail.runoff.flatMap<Circuit["runoff"][number]>((row) => {
    const [side, a, b, u, v, ink, ue, ve, rise] = row;
    if (
      ink !== "#74716b" ||
      ue != null ||
      ve != null ||
      rise ||
      b - a < 20 ||
      u < 1 ||
      v - u > 4
    )
      return [row];
    if (
      !detail.runoff.some(
        ([s, start, end, , outer, paint, , outerEnd]) =>
          s === side &&
          start < a &&
          end > b &&
          outer === u &&
          (outerEnd ?? outer) === u &&
          paint === "green",
      )
    )
      return [row];
    const taper = Math.min(8, (v - u) * 3);
    return [
      [side, a, a + taper, u, u, ink, u, v],
      [side, a + taper, b - taper, u, v, ink],
      [side, b - taper, b, u, v, ink, u, u],
    ];
  });
  /** Whether a pit lane runs close behind that side's wall. */
  const byLane = (side: Side, m: number) =>
    laneRuns.some(
      (lane) =>
        lane.side === side &&
        lane.points.some(
          (point) =>
            point.out < 9 && Math.abs((((point.m % len) + len) % len) - m) < 2,
        ),
    );
  /** Where a pit lane lies over that side's white line, in lap order. */
  const crossings = (side: Side) => {
    const found: [from: number, to: number, ink: string | undefined][] = [];
    for (const lane of laneRuns) {
      if (lane.side !== side) continue;
      const over = new Set(
        lane.points
          .filter(({ out }) => Math.abs(out) < lane.half)
          .map(({ m }) => ((Math.floor(m) % len) + len) % len),
      );
      for (const from of over) {
        if (over.has(from - 1)) continue;
        let to = from + 1;
        while (over.has(to)) to++;
        found.push([from, to, lane.paint]);
      }
    }
    return found
      .sort(([a], [b]) => a - b)
      .map(([from, to, ink]) => [from, to, ink ?? "#6d6b67"] as const);
  };
  // Blades keep off the pit lane as they do off run-off.
  const covered = [
    ...runoff,
    ...pitLanes.flatMap((lane) => lanePaved(lane, len)),
  ];
  for (const s of ["L", "R"] as const) {
    // The white line, broken where pit cars cross it.
    let solid = 0;
    const paintLine = (to: number) => {
      if (to > solid)
        strip(s, solid, to, -0.1, 0.12, 0.016, detail.style?.edge ?? "edge");
    };
    for (const [from, to, ink] of crossings(s))
      for (let m = from; m < to; m += 2 * DASH_M) {
        const end = Math.min(m + DASH_M, to);
        paintLine(m);
        strip(s, m, end, -0.02, 0.16, 0.012, ink);
        solid = end;
      }
    paintLine(len);
    const reach = grassReach(gates, nearRoad, s, 26, decks);
    const slopes = new Map<number, number>();
    // A wide, flat verge can hang above the hillside when seen from a lower road.
    for (const [side, from, to, width] of detail.vergeLimit ?? []) {
      if (s !== side) continue;
      for (let m = from; m < to; m++) {
        const drop = Math.min(
          9,
          reach[m] - width,
          reach[(m + 1) % len] - width,
        );
        reach[m] = Math.min(reach[m], width);
        if (drop > 0) slopes.set(m, drop);
      }
    }
    // Keep the upper shoulder on the deck. The lower road has its own verge.
    for (const [a, b, shoulder] of decks) {
      reach.fill(shoulder, a, b + 1);
      // Slope down from the verge on each approach. A flat grass strip
      // here would hang in mid-air above the lower road.
      for (const [end, dir] of [
        [a, -1],
        [b, 1],
      ]) {
        const verge = (d: number, drop: number) => {
          const m = (end + dir * d + len) % len;
          return beside(m, s, reach[m] + drop, -drop);
        };
        for (let d = 1; d <= 35; d++) {
          const m = (end + dir * d + len) % len;
          reach[m] = Math.min(reach[m], shoulder + Math.max(0, d - 12));
          face(
            verge(d - 1, 0),
            verge(d, 0),
            verge(d, 9),
            verge(d - 1, 9),
            "grass",
          );
        }
        face(
          verge(0, 0),
          verge(0, 9),
          beside(end, s, shoulder, -9),
          verge(0, 0),
          "carbon",
        );
      }
    }
    const edge = reach.map((r, i) => beside(i, s, r, -0.01));
    const bends = unfoldVerge(gates, reach, edge);
    const dips = new Uint8Array(len + 1);
    for (const [side, from, to] of pitLanes.flatMap((l) => lanePaved(l, len)))
      if (side === s)
        for (let m = Math.floor(from); m <= Math.ceil(to); m++)
          dips[m % len] = 1;
    const verge = (i: number, d: number) => {
      if (d >= reach[i]) return edge[i];
      return beside(i, s, d, -0.01 - (d >= 2 ? LANE_DIP_M * dips[i] : 0));
    };
    // A pit lane on a bank of its own has its own grass either side.
    const outer = new Map<number, T.Vector3>();
    for (const { side, half, points } of laneRuns) {
      const banked = points.filter(({ own }) => own > 0.1);
      if (side !== s || !banked.length) continue;
      const first = Math.floor(banked[0].m) - 30,
        last = Math.ceil(banked[banked.length - 1].m) + 30;
      for (let m = first; m <= last; m++) {
        const i = (m + len) % len;
        for (let d = 11; d < reach[i]; d += 0.5) {
          const q = beside(i, s, d, -0.01);
          if (
            banked.some(
              ({ p }) => Math.hypot(p.x - q.x, p.z - q.z) < half + 0.6,
            )
          ) {
            outer.set(i, q);
            break;
          }
        }
      }
    }
    const inner = new Map<number, T.Vector3>();
    /** How far out the verge keeps its own shape there. */
    const kept = new Map<number, number>();
    for (const [a, b] of bends) {
      // Follow the camber under painted runoff and gravel. A triangle across
      // the turn starting at the line would poke up through it on a climb.
      const widths = new Float32Array(b - a + 1).fill(3);
      for (const [side, start, end, , outer, , , outerEnd] of runoff) {
        if (side !== s || end < a || start > b) continue;
        for (
          let i = Math.max(a, Math.floor(start));
          i <= Math.min(b, Math.ceil(end));
          i++
        )
          widths[i - a] = Math.max(widths[i - a], outer, outerEnd ?? outer);
      }
      // If the high road sheds its bank towards the lower one, join them
      // across the gap, easing back to the usual widths as they separate.
      let join: T.Vector3[] = [];
      if (slopes.has(a) || slopes.has(b)) {
        let prev: T.Vector3[] | undefined;
        for (let d = 0; d <= 32 && a >= d && b + d < len; d++) {
          const i = a - d,
            j = b + d;
          if (
            reach[i] <= 2 ||
            reach[j] <= 2 ||
            nearRoad(
              (edge[i].x + edge[j].x) / 2,
              (edge[i].z + edge[j].z) / 2,
              1.5,
            )
          )
            break;
          const t = T.MathUtils.smoothstep(d, 0, 32);
          for (const k of [i, j]) {
            reach[k] = Math.min(reach[k], 11 + 15 * t);
            edge[k] = beside(k, s, reach[k], -0.01);
          }
          const row = Array.from({ length: 9 }, (_, k) => {
            const p = edge[i].clone().lerp(edge[j], k / 8);
            p.y -= t * t * 6 * Math.sin((Math.PI * k) / 8);
            return p;
          });
          if (!prev) join = row.slice(1, -1).reverse();
          if (prev) {
            for (let k = 0; k < 8; k++)
              groundFace(prev[k], prev[k + 1], row[k + 1], row[k], "grass");
            slopes.delete(i);
            slopes.delete(j - 1);
          }
          prev = row;
        }
      }
      // A sharp apex can turn back even at the edge of the paint. Leave
      // the join just under it, before the shoulder normals cross.
      for (let i = a; i < b; i++) {
        const d = Math.min(11, Math.max(widths[i - a], widths[i - a + 1]));
        const step = verge(i + 1, d)
          .clone()
          .sub(verge(i, d));
        if (step.z * gates[i].nx - step.x * gates[i].nz < 0.035) {
          for (let k = Math.max(a, i - 2); k <= Math.min(b, i + 3); k++)
            widths[k - a] = 2.4;
        }
      }
      // Share the outer strip's two edges to avoid cracks in the shadow map.
      widths[0] = widths[b - a] = 11;
      const patch: T.Vector3[] = [],
        rim: T.Vector3[] = [];
      if (reach[a] > 11) patch.push(edge[a]);
      for (let i = a; i <= b; i++) {
        const p = verge(i, Math.min(11, widths[i - a]));
        if (widths[i - a] > 2 && widths[i - a] < 2.5) p.y -= 0.065;
        inner.set(i, p);
        kept.set(i, Math.min(11, widths[i - a]));
        patch.push(p);
        if (i > a && i < b) rim.push(p);
      }

      if (reach[b] > 11) patch.push(edge[b]);
      patch.push(...join);
      const ground = T.ShapeUtils.triangulateShape(
        patch.map((p) => new T.Vector2(p.x, p.z)),
        [],
      ).map(([i, j, k]): Triangle => [patch[i], patch[j], patch[k]]);
      const paved = runoff.flatMap(([side, start, end, u, v, , uEnd, vEnd]) => {
        if (side !== s) return [];
        const points: T.Vector3[] = [];
        for (
          let i = Math.max(a, Math.floor(start));
          i <= Math.min(b, Math.ceil(end));
          i++
        ) {
          const t = T.MathUtils.clamp((i - start) / (end - start), 0, 1);
          // Up to there the strip beside the patch lies under it already.
          const near = Math.max(
              T.MathUtils.lerp(u, uEnd ?? u, t),
              kept.get(i) ?? 11,
            ),
            far = T.MathUtils.lerp(v, vEnd ?? v, t);
          if (far > near)
            for (let d = near; d < far + 0.7; d += 0.7)
              points.push(beside(i, s, Math.min(d, far)));
        }
        return points;
      });
      const lanes = pitLanes.filter(({ side }) => side === s);
      for (const lane of lanes) paved.push(...laneSurface(lane, len, roadside));
      const open = lanes.length > 0 && !join.length;
      for (const [p, q, r] of underRunoff(
        ground,
        patch,
        paved,
        open,
        lanes.length ? rim : [],
      ))
        groundFace(p, q, r, p, "grass");
    }
    for (const [m, drop] of slopes) {
      if (inner.has(m) && inner.has(m + 1)) continue;
      const slope = (i: number, d: number) =>
        beside(i, s, reach[m] + d, -0.01 - d);
      groundFace(
        slope(m, 0),
        slope(m + 1, 0),
        slope(m + 1, drop),
        slope(m, drop),
        "grass",
      );
    }
    for (let i = 0; i < len; i++) {
      const j = (i + 1) % len;
      const a = verge(i, 2),
        b = verge(j, 2);
      groundFace(verge(i, 0), verge(j, 0), b, a, "grass");
      if (Math.max(reach[i], reach[j]) <= 2) continue;
      const c = inner.get(i),
        d = inner.get(j);
      if (c && d) {
        groundFace(a, b, d, c, "grass");
        continue;
      }
      const u = verge(i, 11),
        v = verge(j, 11);
      groundFace(a, b, v, u, "grass");
      if (Math.max(reach[i], reach[j]) > 11)
        groundFace(
          u,
          v,
          outer.get(j) ?? edge[j],
          outer.get(i) ?? edge[i],
          "grass",
        );
    }
    const wall = detail.walls[s];
    // Blades stand wherever that grass shows between the line and the wall.
    const paved = [
      ...covered.map(
        ([side, a, b, u, v, , uEnd, vEnd]) =>
          [side, a, b, u, v, uEnd ?? u, vEnd ?? v] as const,
      ),
      ...detail.kerbs.map(([side, a, b, behind, width]) => {
        const [to, toEnd = to] = [
          width ?? detail.style?.kerbSize?.[0] ?? KERB_TO,
        ].flat();
        const strip = behind ? 0.95 : 0;
        return [side, a, b, 0, to + strip, 0, toEnd + strip] as const;
      }),
      ...(detail.teeth ?? []).map(
        ([side, a, b, u, v]) => [side, a, b, u, v, u, v] as const,
      ),
    ].filter(([side]) => side === s);
    for (let m = 0, i = 1; m < len; m++) {
      while (i < wall.length - 1 && wall[i][0] <= m) i++;
      const [a, u] = wall[i - 1],
        [b, v] = wall[i];
      const barrier = u + ((v - u) * (m - a)) / (b - a || 1);
      const edge = Math.min(reach[m], reach[(m + 1) % len], barrier, 7);
      const here = paved.filter(([, a, b]) => m + 1 > a && m < b);
      for (let k = 0; k < edge * 4.5; k++) {
        // Thickest by the road, where the eye rests.
        const off = 0.2 + (edge - 0.25) * standing.random() ** 1.4;
        const along = m + standing.random();
        // The ground filling a tight corner lies lower than its verge did.
        const own = Math.min(
          kept.get(m) ?? Infinity,
          kept.get((m + 1) % len) ?? Infinity,
        );
        if (
          off < Math.min(edge, own) &&
          !here.some(([, a, b, u, v, uEnd, vEnd]) => {
            const t = T.MathUtils.clamp((along - a) / (b - a), 0, 1);
            return (
              off > u + (uEnd - u) * t - 0.08 && off < v + (vEnd - v) * t + 0.08
            );
          })
        )
          standing.add(
            along,
            beside(
              along,
              s,
              off,
              -0.01 - LANE_DIP_M * dips[m] * Math.min(1, off / 2),
            ),
          );
      }
    }
    for (let i = 1; i < wall.length; i++) {
      const [a, u, style, height, base, bare] = wall[i - 1],
        [b, v] = wall[i];
      if (style === "none") continue;
      const n = Math.ceil((b - a) / 4.3);
      const pos = (t: number, y: number, dx = 0) =>
        beside(a + (b - a) * t, s, u + (v - u) * t + dx, y);
      for (let j = 0; j < n; j++) {
        const t = j / n,
          r = (j + 1) / n,
          rail = style === "rail" || style === "whiteRail",
          h = height ?? (rail ? 0.83 : 1.16);
        const panel = (low: number, high: number, ink: string, dx = 0) =>
          face(
            pos(t, low, dx),
            pos(r, low, dx),
            pos(r, high, dx),
            pos(t, high, dx),
            ink,
          );
        const alternating = style === "tyres" || style === "blocks";
        const stripe = style === "blocks" ? "red" : "indigo";
        const ink = alternating ? (j % 2 ? "ice" : stripe) : style;
        // From a lower road, what holds the wall up is its bank, or the
        // retaining wall down to it.
        const deck = onDeck(a + (b - a) * t);
        const foot = deck ? -0.75 : -0.12;
        panel(foot, h, ink);
        if (base != null) panel(base, foot, "stone");
        else if (!deck) panel(-2, foot, footing);
        const cap = rail ? "steel" : alternating ? ink : "concrete";
        const depth = rail ? 0.16 : alternating ? 0.62 : 0.35;
        panel(h - 0.05, h, cap, -0.015);
        face(
          pos(t, h, -0.015),
          pos(r, h, -0.015),
          pos(r, h, depth),
          pos(t, h, depth),
          cap,
        );
        panel(foot, h, rail ? "steel" : ink, depth);
        // Closed where a gap lets cars through.
        for (const [open, at] of [
          [j === 0 && wall[i - 2]?.[2] === "none", t],
          [j === n - 1 && wall[i][2] === "none", r],
        ] as const)
          if (open)
            face(
              pos(at, -0.4, -0.015),
              pos(at, -0.4, depth),
              pos(at, h, depth),
              pos(at, h, -0.015),
              cap,
            );
        if (!rail) {
          const from = pos(t, 0, -0.015),
            to = pos(r, 0, -0.015);
          const edge = Math.min(
            0.12,
            0.075 / Math.max(0.1, from.distanceTo(to)),
          );
          const mark = (a: number, y: number) =>
            from
              .clone()
              .lerp(to, a)
              .add(new T.Vector3(0, y, 0));
          creases.add(
            [mark(0, 0), mark(0, h), mark(edge, h), mark(edge, 0)],
            0.59,
          );
          if (Math.min(u, v) < 8 && wear() < 0.28) {
            const y = 0.18 + 0.24 * wear(),
              end = wear() * 0.5 + 0.45;
            for (let k = 0; k < 3; k++) {
              const start = wear() * 0.37,
                low = y + k * 0.045;
              const finish = end + wear() * 0.05,
                thick = 0.03 + wear() * 0.065;
              creases.add(
                [
                  mark(start, low),
                  mark(finish, low + 0.02),
                  mark(finish, low + 0.025),
                  mark(start, low + thick),
                ],
                0.16 + wear() * 0.22,
              );
            }
          }
        }
        if (!deck) {
          const near = Math.min(0.9, u, v);
          creases.add(
            [
              pos(t, 0.02),
              pos(r, 0.02),
              pos(r, 0.02, -near),
              pos(t, 0.02, -near),
            ],
            0.5,
          );
          creases.add(
            [
              pos(t, 0, -0.022),
              pos(r, 0, -0.022),
              pos(r, 0.4, -0.022),
              pos(t, 0.4, -0.022),
            ],
            0.42,
          );
        }
        const ridge = style === "rail" ? railRidge : "stone";
        if (rail)
          for (const y of [0.22, 0.5]) panel(y, y + 0.065, ridge, -0.02);
        const print = (
          middle: number,
          tall: number,
          ink: string,
          dx: number,
          /** -1 on the far face, for the pit lane behind it. */
          facing = 1,
        ) => {
          // Words read left to right from the road, whichever side it is.
          const word = spans[(Math.floor(a) + j) % spans.length];
          const long = (b - a) / n;
          if (long <= 2.4) return;
          const high = Math.min(tall, (long * 0.84) / word.aspect);
          const half = (high * word.aspect) / long / 2;
          const low = middle - high / 2;
          // Along the panel's own straight face, not the curve it spans. Far
          // out inside a tight bend, a wall runs against the road.
          const from = pos(t, 0),
            to = pos(r, 0),
            f = gate(a + (b - a) * t);
          const turned =
            (to.z - from.z) * f.nx - (to.x - from.x) * f.nz < 0 ? -1 : 1;
          const on = (k: number, y: number) =>
            pos(t, y, dx).lerp(
              pos(r, y, dx),
              0.5 + k * half * sign(s) * turned * facing,
            );
          words.add(
            [on(-1, low), on(1, low), on(1, low + high), on(-1, low + high)],
            wordUv(word),
            letters(ink),
          );
        };
        if (!rail && !alternating && !bare && !plain.has(style))
          print(h > 1.7 ? h / 2 : 0.56, Math.max(0.56, h * 0.36), style, -0.03);
        const m = a + (b - a) * t;
        if (!rail && !alternating && !bare && !plain.has(style) && byLane(s, m))
          print(0.56, 0.6, style, depth + 0.03, -1);
        if (
          detail.fences.some(
            ([side, start, end]) => side === s && m >= start && m < end,
          )
        ) {
          const post = detail.style?.fencePost;
          const thick = post ? 0.13 : 0.075;
          block(
            pos(t, post ? 2.6 : 2.45),
            0,
            thick,
            post ? 2.92 : 3.3,
            thick,
            post ?? "steel",
          );
          if (post) {
            const a = pos(t, 4),
              b = pos(t, 4.65, -0.46);
            const end = t + 0.03 / n;
            face(a, b, pos(end, 4.65, -0.46), pos(end, 4), post);
            face(a, b, pos(t, 4.65, -0.35), pos(t, 4, 0.11), post);
          }
          panel(3.98, 4.03, "steel");
          panel(2.46, 2.49, "steel", -0.018);
          panel(h + 0.06, h + 0.12, "steel", -0.018);
          const banner = detail.fenceBanners?.find(
            ([side, start, end]) => side === s && m >= start && m < end,
          );
          if (banner) {
            const [, , , ink, top, kind] = banner;
            const to = top ?? 2.55;
            if (kind === "cloth")
              cloth.add(
                [
                  pos(t, h, 0.06),
                  pos(r, h, 0.06),
                  pos(r, to, 0.06),
                  pos(t, to, 0.06),
                ],
                wordUv(name),
                new T.Color(paint[ink] ?? ink),
              );
            else panel(h, to, ink, 0.06);
            if (kind === "sign") print((h + to) / 2, (to - h) / 2, ink, 0.03);
          }
          const u0 = m / 0.18,
            u1 = u0 + (b - a) / n / 0.18;
          mesh.add(
            [pos(t, h), pos(r, h), pos(r, 4), pos(t, 4)],
            [
              [u0, 0],
              [u1, 0],
              [u1, 15.8],
              [u0, 15.8],
            ],
          );
        }
      }
    }
  }
  // The terrain grid leaves a flat verge. Close banks rise just behind the rail.
  for (const [s, a, b, off, rise, ink] of detail.banks ?? []) {
    const crest = (m: number) =>
      roadside(m, s, off + 12, rise * Math.min(1, (m - a) / 30, (b - m) / 30));
    const step = ink ? 2 : 1;
    for (let m = a; m < b; m += step) {
      const end = Math.min(m + step, b);
      if (!ink) {
        face(
          roadside(m, s, off),
          roadside(end, s, off),
          crest(end),
          crest(m),
          "grass",
        );
        continue;
      }
      // Rock and scrub break up into ledges.
      const point = (at: number, k: number) => {
        const rough = k % 4 ? Math.sin(at * 1.7 + k * 2.3) : 0;
        return roadside(at, s, off)
          .lerp(crest(at), k / 4)
          .add(new T.Vector3(0, rough * rise * 0.07, 0));
      };
      for (let k = 0; k < 4; k++)
        face(
          point(m, k),
          point(end, k),
          point(end, k + 1),
          point(m, k + 1),
          ink,
          KIND.gravel,
        );
    }
  }
  /** How high a bank stands at a spot beside the road. */
  const bankHeight = (m: number, side: Side, setback: number) => {
    let high = 0;
    for (const [s, a, b, off, rise] of detail.banks ?? [])
      if (s === side && m > a && m < b && setback > off)
        high = Math.max(
          high,
          rise *
            Math.min(1, (m - a) / 30, (b - m) / 30) *
            Math.min(1, (setback - off) / 12),
        );
    return high;
  };
  const worn = [detail.style?.crowd ?? "#6d6a68"]
    .flat()
    .concat("#2a2c31", "#3a4356", "#b9b6ae");
  for (const [s, a, b, setback] of detail.people ?? [])
    for (let m = a; m < b; m += 0.6 + random() * 2.2) {
      const off = setback + random() * 1.8;
      const put = local(m, s, off);
      const y = bankHeight(m, s, off);
      const shirt = worn[Math.floor(random() * worn.length)];
      put(0, y + 0.42, 0, 0.24, 0.84, 0.34, "#26282e");
      put(0, y + 1.14, 0, 0.27, 0.62, 0.46, shirt);
      put(0, y + 1.6, 0, 0.2, 0.26, 0.2, "#8d6a55");
    }
  for (const [m, s, off, w, h, ink] of detail.panels ?? []) {
    local(m, s, off)(0, h / 2, 0, w, h, 0.12, ink);
    const f = gate(m);
    const corner = (x: number, y: number) =>
      roadside(m, s, off - sign(s) * x, y).add(
        new T.Vector3(f.nz * 0.08, 0, -f.nx * 0.08),
      );
    const half = Math.min(w * 0.42, h * 0.32 * name.aspect);
    const tall = half / name.aspect;
    words.add(
      [
        corner(-half, h / 2 - tall),
        corner(half, h / 2 - tall),
        corner(half, h / 2 + tall),
        corner(-half, h / 2 + tall),
      ],
      wordUv(name),
      letters(ink),
    );
  }
  // Each paint has its own height, up to a millimetre apart, so two that touch
  // along a slant never flicker.
  const paints = [...new Set(detail.runoff.map((row) => row[5]))];
  const layer = Math.min(0.001, 0.01 / paints.length);
  for (const [s, a, b, u, v, ink, uEnd, vEnd, rise] of runoff) {
    const y = 0.003 + paints.indexOf(ink) * layer;
    strip(s, a, b, u, v, y, ink, uEnd ?? u, vEnd ?? v, rise);
  }
  for (const lane of roads)
    buildPitLane(lane, {
      length: len,
      face,
      place: roadside,
      local,
      print(from, to, high, ink, turn, via) {
        const word = spans[Math.floor(turn) % spans.length];
        const long = from.distanceTo(to);
        const tall = Math.min(high, (long * 0.86) / word.aspect);
        const reach = (tall * word.aspect) / long / 2;
        // A flat label would float clear of a tight bend. Split its
        // texture at the same joints as the wall beneath it.
        const path = via ? [from, ...via, to] : [from, to],
          n = path.length - 1;
        const uv = (i: number) =>
          T.MathUtils.clamp(((i / n - 0.5) / reach + 1) / 2, 0, 1);
        for (let i = 0; i < n; i++) {
          const a = uv(i),
            b = uv(i + 1);
          if (a === b) continue;
          const edge = (u: number, y: number) =>
            path[i]
              .clone()
              .lerp(path[i + 1], (0.5 + reach * (2 * u - 1)) * n - i)
              .add(new T.Vector3(0, y, 0));
          words.add(
            [
              edge(a, -tall / 2),
              edge(b, -tall / 2),
              edge(b, tall / 2),
              edge(a, tall / 2),
            ],
            [
              [a * word.u, word.v0],
              [b * word.u, word.v0],
              [b * word.u, word.v1],
              [a * word.u, word.v1],
            ],
            letters(ink),
          );
        }
      },
      net(from, to, top) {
        const up = (p: T.Vector3) => p.clone().setY(p.y + top);
        const wide = from.distanceTo(to) / 0.18,
          tall = top / 0.18;
        mesh.add(
          [from, to, up(to), up(from)],
          [
            [0, 0],
            [wide, 0],
            [wide, tall],
            [0, tall],
          ],
        );
      },
      speedSign,
    });
  for (const [side, from, to, inset, dash, gap] of detail.lanes ?? []) {
    const run = dash && dash > 0 ? dash : to - from;
    const spacing = gap !== undefined && gap >= 0 ? run + gap : 3 * run;
    for (let m = from; m < to; m += spacing) {
      const end = Math.min(m + run, to);
      strip(side, m, end, -inset, 0.13 - inset, 0.012, "edge");
    }
  }
  const [reach, pitch, gap = KERB_FROM] = detail.style?.kerbSize ?? [
    KERB_TO,
    KERB_STRIPE,
  ];
  for (const [s, a, b, behind, width, own, stripe, away] of detail.kerbs) {
    const kind = own ?? detail.style?.kerbs ?? "red";
    const inks = Array.isArray(kind) ? kind : kerbPaint[kind];
    const [first, last = first] = [width ?? reach].flat();
    const [near, nearEnd = near] = [away ?? []].flat();
    /** How far a share of the kerb's width reaches at a lap metre. */
    const out = (m: number, share: number) => {
      const t = (m - a) / (b - a);
      const wide = first + (last - first) * t;
      const from =
        near !== undefined && nearEnd !== undefined
          ? near + (nearEnd - near) * t
          : wide > 0
            ? Math.min(gap, wide)
            : KERB_FROM;
      return from + (wide - from) * share;
    };
    const lay = (
      from: number,
      to: number,
      u: number,
      v: number,
      y: number,
      ink: string,
    ) =>
      strip(
        s,
        from,
        to,
        out(from, u),
        out(from, v),
        y,
        ink,
        out(to, u),
        out(to, v),
        0,
        true,
      );
    if (gap > KERB_FROM && !away)
      strip(
        s,
        a,
        b,
        KERB_FROM,
        out(a, 0),
        0.014,
        "#5b5a57",
        KERB_FROM,
        out(b, 0),
      );
    if (behind) {
      const [from, to] = [a, b].map((m) => Math.max(KERB_FROM, out(m, 1)));
      strip(s, a, b, from, from + 0.95, 0.014, behind, to, to + 0.95);
    }
    if (inks === kerbPaint.italy) {
      inks.forEach((ink, i) =>
        lay(a, b, i / 3, (i + 1) / 3, KERB_HEIGHT + i * 0.002, ink),
      );
      continue;
    }
    // Stripes are even along the kerb, not along the lap: a metre of lap is
    // 40 cm of kerb at the inside of a hairpin.
    const { length, metre } = lines[s];
    const start = length(a),
      long = length(b) - start;
    const n = Math.max(1, Math.round(long / (stripe ?? pitch)));
    for (let i = 0; i < n; i++)
      lay(
        i ? metre(start + (long * i) / n) : a,
        i < n - 1 ? metre(start + (long * (i + 1)) / n) : b,
        0,
        1,
        KERB_HEIGHT,
        inks[i % inks.length],
      );
  }
  for (const [s, a, b, inner, outer, spacing, long, ink] of detail.teeth ?? [])
    for (let m = a; m < b - 0.05; m += spacing) {
      const tip = Math.min(m + (long ?? spacing), b);
      const [from, to] = tip > m ? [inner, outer] : [outer, inner];
      strip(
        s,
        Math.min(m, tip),
        Math.max(m, tip),
        from,
        outer,
        KERB_HEIGHT + 0.002,
        ink ?? "white",
        to,
      );
    }
  const line = gate(detail.finish),
    end = gate(detail.finish + 0.38);
  face(
    at(line, -line.width / 2, 0.016),
    at(line, line.width / 2, 0.016),
    at(end, end.width / 2, 0.016),
    at(end, -end.width / 2, 0.016),
    "white",
  );
  // Only the open gallery gets daylight between piers and a luminous ceiling.
  for (const [from, to, h, solid] of detail.tunnels ?? []) {
    const enclosed = solid === "both";
    const rib = enclosed ? 0.4 : 0.09;
    const edge = (m: number, s: Side, y: number) => roadside(m, s, 1, y);
    for (let m = from; m < to; m += 4) {
      const end = Math.min(m + 4, to);
      face(
        edge(m, "L", h),
        edge(end, "L", h),
        edge(end, "R", h),
        edge(m, "R", h),
        enclosed ? "#765c50" : "#6a6456",
        enclosed ? KIND.plain : KIND.fixture,
      );
      face(
        edge(m, "L", h - 0.04),
        edge(m, "R", h - 0.04),
        edge(m + rib, "R", h - 0.04),
        edge(m + rib, "L", h - 0.04),
        enclosed ? "#59453e" : "pearl",
      );
      for (const s of ["L", "R"] as const) {
        const put = local(m, s, 1);
        const panel = (a: number, b: number, color: string, off = 1) => {
          const point = (at: number, y: number) => roadside(at, s, off, y);
          face(point(m, a), point(end, a), point(end, b), point(m, b), color);
        };
        if (enclosed) {
          panel(-1, h, "#806961");
        } else if (s === solid) {
          panel(-1, h, "#e8d9bf");
          for (let k = m; k < end; k++)
            local(k, s, 1)(0, h / 2, 0, 0.06, h, 0.018, "stone");
          for (let y = 1.5; y < h; y += 0.65)
            panel(y, y + 0.017, "stone", 0.98);
        } else if ((m - from) % 8 === 0) {
          put(0, h / 2 - 1, 0, 0.58, h + 2, 0.72, "pearl");
        }
        if (!enclosed || (m - from) % 8 === 0)
          put(-0.65, h - 0.25, 0, 0.38, 0.25, 1.15, "glow", "fixture");
        panel(enclosed || s === solid ? h : h - 0.45, h + 0.75, "pearl");
      }
    }
  }
  // Carry the actual road across the underpass, following grade and bank.
  for (const [a, b, shoulder, fascia] of decks) {
    const bottom = (i: number, s: Side) => roadside(i, s, shoulder + 0.15, -1);
    for (let m = a; m < b; m++) {
      face(
        bottom(m, "L"),
        bottom(m + 1, "L"),
        bottom(m + 1, "R"),
        bottom(m, "R"),
        "carbon",
      );
      for (const s of ["L", "R"] as const)
        face(
          bottom(m, s),
          bottom(m + 1, s),
          roadside(m + 1, s, shoulder + 0.15, 1.1),
          roadside(m, s, shoulder + 0.15, 1.1),
          fascia,
        );
    }
    for (const s of ["L", "R"] as const) {
      const centre = (a + b) / 2;
      const half = Math.min((b - a) / 3, name.aspect * 0.8);
      const label = (x: number, y: number) =>
        roadside(centre - sign(s) * x, s, shoulder + 0.28, y);
      words.add(
        [
          label(-half, -0.75),
          label(half, -0.75),
          label(half, 0.85),
          label(-half, 0.85),
        ],
        wordUv(name),
        bright,
      );
    }
    for (let m = a + 3; m < b; m += 4)
      local(m, null, 0)(
        0,
        -1.07,
        0,
        gate(m).width + 2 * shoulder,
        0.18,
        0.4,
        "steel",
      );
    // Bury the flat support top inside the slab, below the low edge of the bank.
    for (const m of [a, b])
      local(m, null, 0)(
        0,
        -5.5,
        0,
        gate(m).width + 2 * shoulder,
        10,
        1.6,
        "carbon",
      );
  }
  // Elevated roads can cross several bends at an angle unrelated to a gate.
  for (const [
    x,
    z,
    endX,
    endZ,
    width,
    y,
    ink = "#317e79",
    forked,
    cap = "pearl",
  ] of detail.viaducts ?? []) {
    const dx = endX - x,
      dz = endZ - z,
      length = Math.hypot(dx, dz),
      yaw = Math.atan2(dx, dz);
    const point = (d: number, h: number) =>
      new T.Vector3(x + (dx * d) / length, h, z + (dz * d) / length);
    block(point(length / 2, y), yaw, width, 1.6, length, ink);
    block(point(length / 2, y + 1.05), yaw, width + 0.4, 0.6, length, cap);
    for (let d = 12; d < length; d += 33) {
      const p = point(d, y);
      if (nearRoad(p.x, p.z, 5)) continue;
      // Some circuits sit entirely below map zero.
      const foot = Math.min(-4, (terrainHeight(p.x, p.z) ?? 0) - 2);
      if (forked) {
        const across = new T.Vector3(dz / length, 0, -dx / length);
        const corner = (offset: number, up: number, along: number) =>
          point(d + along, up).addScaledVector(across, offset);
        for (const side of [-1, 1]) {
          const tip = side * width * 0.21;
          const base = side * 0.9;
          for (const edge of [-1, 1]) {
            const x = edge * 1.15;
            face(
              corner(base - x, foot, x),
              corner(base + x, foot, x),
              corner(tip + x, y, x),
              corner(tip - x, y, x),
              ink,
            );
            face(
              corner(base + x, foot, -x),
              corner(base + x, foot, x),
              corner(tip + x, y, x),
              corner(tip + x, y, -x),
              ink,
            );
          }
        }
      } else block(p.setY((y + foot) / 2), yaw, 2.1, y - foot, 2.1, "concrete");
      block(point(d, y - 1.3), yaw, width * 0.84, 1.3, 2.6, "concrete");
    }
  }
  for (const row of detail.gantries) {
    const [m, w, h, color, kind, pier, long, tall = 1.72] = row;
    const depth = long ?? 4;
    const f = gate(m);
    if (kind === "bow") {
      // Through truss. Follow the road grade between the two portals.
      const bays = Math.ceil(depth / 6);
      for (let i = 0; i <= bays; i++) {
        const a = m + (depth * i) / bays;
        const b = m + (depth * (i + 1)) / bays;
        const top = h + 1.5 * Math.sin((i * Math.PI) / bays);
        const put = local(a, null, 0);
        // The arch is highest over the centre of the carriageway.
        const rib = (x: number, y: number) =>
          at(gate(a), x, top + y + 0.65 - 2.6 * (x / w) ** 2);
        for (let j = -5; j < 5; j++) {
          const u = (w * j) / 10,
            v = (w * (j + 1)) / 10;
          face(rib(u, 0), rib(v, 0), rib(v, 0.35), rib(u, 0.35), color);
        }
        for (const side of [-1, 1]) {
          const x = (side * w) / 2;
          put(x, top / 2, 0, 0.48, top, 0.48, color);
          if (i === 0 || i === bays) {
            put(x + side * 0.75, top / 2, 0, 1.9, top + 2, 2, color);
            put(x + side * 0.75, top + 1, 0, 2.4, 0.5, 2.4, color);
          }
          const joint = (atM: number, y: number) => at(gate(atM), x, y);
          const knee = side * (w / 2 - 3);
          face(
            joint(a, top - 2.8),
            joint(a, top - 2.1),
            rib(knee, 0.22),
            rib(knee, -0.08),
            color,
          );
          if (i === bays) continue;
          const next = h + 1.5 * Math.sin(((i + 1) * Math.PI) / bays);
          for (const [from, to] of [
            [top, next],
            [top, 1],
            [1, next],
          ]) {
            face(
              joint(a, from),
              joint(b, to),
              joint(b, to - 0.42),
              joint(a, from - 0.42),
              color,
            );
          }
        }
      }
      continue;
    }
    if (kind === "wing" || kind === "arch") {
      const arch = kind === "arch";
      const frame = arch ? "pearl" : color;
      const glazing = arch ? color : "carbon";
      // A glazed bridge tapering to a point at each end. Its supports
      // are buildings, placed separately to match the pit complex.
      const point = (t: number, z: number, y: number) =>
        at(f, (w * t) / 2, h + (arch ? 0.55 : 1) * (7 + y * (1 - t * t))).add(
          new T.Vector3(-f.nz * z, 0, f.nx * z),
        );
      for (let i = -16; i < 16; i++) {
        const a = i / 16,
          b = (i + 1) / 16;
        for (const side of [-1, 1]) {
          const z = side * 10;
          const panel = (low: number, high: number, ink: string) =>
            face(
              point(a, z, low),
              point(b, z, low),
              point(b, z, high),
              point(a, z, high),
              ink,
            );
          panel(-7, -4, frame);
          const section = Math.abs(a + b) / 2;
          panel(
            -4,
            4,
            section < 0.53
              ? glazing
              : section > 0.62 && section < 0.82
                ? "glass"
                : frame,
          );
          panel(4, 7, frame);
          const y = side * 7;
          face(
            point(a, -10, y),
            point(b, -10, y),
            point(b, 10, y),
            point(a, 10, y),
            frame,
          );
        }
      }
      if (arch) {
        const half = Math.min(0.4, (name.aspect * 2.2) / w);
        words.add(
          [
            point(half, -10.04, -2),
            point(-half, -10.04, -2),
            point(-half, -10.04, 2),
            point(half, -10.04, 2),
          ],
          wordUv(name),
          bright,
        );
      }
      continue;
    }
    // An arm can start behind a wide run-off without spanning both verges.
    let shift = kind === "rightArm" ? w / 2 - f.width / 2 - 1.6 : 0;
    if (typeof pier === "number" && (kind === "arm" || kind === "rightArm"))
      shift = (kind === "arm" ? 1 : -1) * (f.width / 2 + pier - w / 2 + 0.24);
    const put = local(m, null, 0);
    if (kind === "lights") {
      put(w / 2 - 0.24, h / 2, 0, 0.24, h, 0.24, color);
      put(w / 2 - 0.24, 0, 0, 0.86, 1.6, 0.86, "concrete");
      put(w / 4 - 1, h + 0.25, 0, w / 2 + 2, 0.16, 0.3, "steel");
      put(w / 4 - 1, h, 0, w / 2 + 2, 0.22, 0.26, color);
      for (let j = -2; j <= 2; j++) {
        put(j * 0.7, h - 0.6, 0, 0.55, 1.2, 0.5, color);
        for (const y of [0.35, 0.85])
          put(j * 0.7, h - y, -0.27, 0.32, 0.32, 0.09, "#71252a");
      }
      continue;
    }
    if (kind === "bridge") {
      // Keep the sign at the approach face as the covered road grows behind it.
      const ink = typeof pier === "string" ? pier : "#36b4bb";
      const centre = depth / 2 - 2;
      for (const side of [-1, 1])
        put(side * (w / 2 + 1.6), h / 2, centre, 4, h + 3.4, depth, ink);
      if (depth > 4) put(0, h + 0.8, centre + 1.3, w, 1.6, depth - 2.6, ink);
    }
    const signWidth = gantry(put, shift, w, h, tall, color, kind);
    // The circuit name takes the centre, with room for the tag on wide signs.
    const board = (x: number, y: number) => put.point(x, y, -0.64);
    const count = signWidth > 21 ? 3 : 1;
    for (let i = 0; i < count; i++) {
      const word = i === Math.floor(count / 2) ? name : tag;
      const high = Math.min(
        tall * (word === name ? 0.69 : 0.47),
        (signWidth * 0.86) / count / word.aspect,
      );
      const x = shift + signWidth * (0.5 - (i + 0.5) / count),
        half = (high * word.aspect) / 2,
        y = h - 0.02 + (tall - high) / 2;
      words.add(
        [
          board(x + half, y),
          board(x - half, y),
          board(x - half, y + high),
          board(x + half, y + high),
        ],
        wordUv(word),
        letters(color),
      );
    }
    if (kind === "start")
      for (let j = -2; j <= 2; j++) {
        put(j * 0.7, 4.55, 0, 0.54, 1.5, 0.57, "carbon");
        for (let i = 0; i < 3; i++)
          put(j * 0.7, 4.1 + i * 0.42, -0.295, 0.28, 0.27, 0.08, "#7e3034");
      }
  }
  // Join successive elliptical rings into one surface in the static batch.
  function rings(
    f: Gate,
    base: T.Vector3,
    w: number,
    l: number,
    radius: number,
    bottom: number,
  ) {
    const ring = (radius: number, y: number) =>
      Array.from({ length: 32 }, (_, i) => {
        const a = (i * Math.PI) / 16;
        const x = (w / 2) * radius * Math.cos(a);
        const z = (l / 2) * radius * Math.sin(a);
        return new T.Vector3(
          base.x + f.nx * x - f.nz * z,
          base.y + y,
          base.z + f.nz * x + f.nx * z,
        );
      });
    let lower = ring(radius, bottom);
    return (radius: number, y: number, ink: string, material?: Kind) => {
      const upper = ring(radius, y);
      for (let i = 0; i < upper.length; i++) {
        const j = (i + 1) % upper.length;
        face(
          lower[i],
          lower[j],
          upper[j],
          upper[i],
          ink,
          material ? KIND[material] : undefined,
        );
      }
      lower = upper;
    };
  }
  function canopy(
    m: number,
    s: Side,
    o: number,
    l: number,
    depth: number,
    h: number,
  ) {
    const put = local(m, s, o);
    // Repeated fabric bays with a raised mast and a scalloped front edge.
    const bays = Math.max(1, Math.round(l / 18));
    // Tint the fabric as the lamps come up, keeping the folds visible.
    const fabric = (detail.style?.canopy ?? ["#786b59", "#897965"]).map(
      (ink) =>
        "#" +
        new T.Color(paint.pearl)
          .lerp(new T.Color(ink), light.lamps)
          .getHexString(),
    );
    const f = gate(m);
    const along = new T.Vector3(-f.nz, 0, f.nx);
    const point = (x: number, z: number, height: number) =>
      roadside(m, s, o + x, height).addScaledVector(along, z);
    for (let i = 0; i < bays; i++) {
      const a = l * (i / bays - 0.5);
      const b = l * ((i + 1) / bays - 0.5);
      const mid = (a + b) / 2;
      const peak = point(depth * 0.64, mid, h + 5);
      const rim = [
        point(-3, a, h),
        point(-5, mid, h + 1.5),
        point(-3, b, h),
        point(depth, b, h),
        point(depth, a, h),
      ];
      put(depth * 0.64, h + 1, mid, 0.13, 13, 0.13, "pearl");
      put(depth, h / 2, mid, 0.45, h, 0.45, "steel");
      for (let k = 0; k < rim.length; k++)
        face(
          rim[k],
          rim[(k + 1) % rim.length],
          peak,
          peak,
          fabric[k % 2],
          KIND.glow,
        );
      put(depth / 2, h - 0.25, mid, depth, 0.28, 0.3, "steel");
      put(0, h - 0.5, mid, 0.6, 0.25, 5, "glow");
    }
  }
  /** A long stand or garage on a slope steps down it in level bays. */
  function terraced<Row extends [number, Side, number, number, ...unknown[]]>(
    row: Row,
  ): Row[] {
    const [m, side, off, long, ...rest] = row;
    const from = gate((m - long / 2 + len) % len),
      to = gate((m + long / 2) % len);
    const straight = from.nx * to.nx + from.nz * to.nz > 0.9975;
    const count = Math.min(8, Math.round(Math.abs(to.y - from.y) / 1.4));
    if (count < 2 || !straight) return [row];
    return Array.from({ length: count }, (_, i) => {
      const at = m + long * ((i + 0.5) / count - 0.5);
      return [(at + len) % len, side, off, long / count, ...rest] as Row;
    });
  }
  const crowds = new Map<number, string | [string, string]>();
  const bays = detail.stands.flatMap((stand) => {
    const parts = stand[8] ? [stand] : terraced(stand);
    const own = detail.style?.standCrowds?.[stand[0]];
    if (own) for (const [m] of parts) crowds.set(m, own);
    return parts;
  });
  for (const [
    m,
    s,
    o,
    l,
    depth,
    y,
    rise,
    roof,
    label,
    fascia,
    base,
    roofPaint,
  ] of bays) {
    const put = local(m, s, o),
      step = depth / 16;
    const open = base === "open";
    if (open) {
      const bays = Math.max(1, Math.round(l / 5));
      for (let i = 0; i <= bays; i++) {
        const z = (l - 0.3) * (i / bays - 0.5);
        for (let k = 0; k < 4; k++) {
          const x = 0.2 + ((depth - 0.4) * k) / 3;
          const top = y + (rise * k) / 3 - 0.3;
          put(x, top / 2 - 2, z, 0.16, top + 4, 0.16, "steel");
          if (k)
            put(x - depth / 6, top * 0.55, z, depth / 3, 0.12, 0.12, "steel");
        }
      }
      for (const t of [0.3, 0.62, 0.94])
        put(depth - 0.2, (y + rise) * t, 0, 0.12, 0.12, l, "steel");
    } else put(depth / 2, y / 2 - 5, 0, depth, y + 10, l, "concrete");
    for (let i = 0; i < 16; i++) {
      const top = y + (rise * (i + 1)) / 16;
      const thick = open ? 0.3 : top - y + 0.4;
      put(
        (i + 0.5) * step,
        top - thick / 2,
        0,
        step + 0.03,
        thick,
        l,
        label ? "#c87973" : "concrete",
      );
      if (label) continue;
      const groups = Math.round(l / 6.5);
      const span = l / groups;
      for (let j = 0; j < groups; j++)
        if (random() < 0.94)
          put(
            (i + 0.5) * step,
            top + 0.36,
            (j + 0.5) * span - l / 2,
            step * 0.6,
            0.8,
            span - 0.5,
            shirts(crowds.get(m) ?? detail.style?.crowd),
            "crowd",
          );
    }
    put(-0.18, y - 0.08, 0, 0.28, 0.29, l, "steel");
    if (detail.style?.grassBanks && !roof) {
      const f = gate(m);
      const verge = (z: number, drop: number) =>
        roadside(m, s, o - 0.2 - drop, y - drop).add(
          new T.Vector3(-f.nz * z, 0, f.nx * z),
        );
      const d = Math.min(o / 2, y + 5);
      face(
        verge(-l / 2, 0),
        verge(l / 2, 0),
        verge(l / 2, d),
        verge(-l / 2, d),
        "grass",
      );
      // The mound falls away at both ends too.
      for (const end of [-1, 1]) {
        const slope = (x: number, top: number, fall: number) =>
          roadside(m, s, o + x, top - fall).add(
            new T.Vector3(
              -f.nz * end * (l / 2 + fall),
              0,
              f.nx * end * (l / 2 + fall),
            ),
          );
        const high = y + rise;
        face(
          slope(0, y, 0),
          slope(depth, high, 0),
          slope(depth, high, high + 3),
          slope(0, y, y + 3),
          "grass",
        );
      }
    }
    if (label) {
      // The lettering follows the rake of the seats, above the step noses.
      const f = gate(m);
      const corner = (t: number, end: number) =>
        roadside(
          m,
          s,
          o + t * depth,
          y + t * rise + rise / 16 + 0.1,
        ).addScaledVector(
          new T.Vector3(-f.nz, 0, f.nx),
          end * sign(s) * l * 0.35,
        );
      words.add(
        [corner(0.13, -1), corner(0.13, 1), corner(0.88, 1), corner(0.88, -1)],
        wordUv(seatSpans[seatIndex++]),
        bright,
      );
    }
    if (fascia) {
      put(depth / 2 - 0.3, y + rise / 2 + 0.35, 0, 0.65, 1.55, l, fascia);
      put(depth, y + rise + 1.4, 0, 0.35, 1.6, l, fascia);
    }
    if (roof === 3) {
      // Circular canopies on single masts, with a folded rim.
      const bays = Math.max(1, Math.round(l / 36));
      const diameter = l / bays;
      const h = y + rise + 7;
      const f = gate(m);
      for (let i = 0; i < bays; i++) {
        const z = (i + 0.5) * diameter - l / 2;
        const x = depth * 0.62;
        const base = roadside(m, s, o + x).add(
          new T.Vector3(-f.nz * z, 0, f.nx * z),
        );
        put(x, h / 2, z, 1.15, h, 1.15, "steel");
        put(x, h + 4, z, 0.18, 9, 0.18, "steel");
        const band = rings(f, base, diameter, diameter, 0, h - 3.4);
        band(0.17, h - 3.2, "steel");
        band(1, h, "#edf3fa");
        band(1, h + 0.56, "steel");
        band(0, h + 1.6, "pearl");
      }
    } else if (roof === 5) {
      // Open gables leave the sky visible above the rear row.
      const eave = y + rise + 2;
      const f = gate(m);
      const along = new T.Vector3(-f.nz, 0, f.nx);
      const back = (p: T.Vector3) =>
        p
          .clone()
          .addScaledVector(new T.Vector3(f.nx, 0, f.nz), sign(s) * (depth + 2));
      const peak = roadside(m, s, o - 1, eave + 4);
      const down = new T.Vector3(0, -0.36, 0);
      for (const end of [-l / 2, l / 2]) {
        for (const x of [0, depth])
          put(x, eave / 2, end, 0.24, eave, 0.24, "pearl");
        const rim = roadside(m, s, o - 1, eave).addScaledVector(along, end);
        face(rim, peak, back(peak), back(rim), "pearl");
        face(rim, peak, peak.clone().add(down), rim.clone().add(down), "steel");
      }
    } else if (roof === 2) {
      canopy(m, s, o, l, depth, y + rise + 4);
    } else if (roof === 6) {
      // A temporary stand: sheeting on slim trusses, open on every side.
      const h = y + rise + 3.4;
      const bays = Math.max(1, Math.round(l / 6.5));
      const f = gate(m);
      const along = new T.Vector3(-f.nz, 0, f.nx);
      const at = (x: number, up: number, z: number) =>
        roadside(m, s, o + x, h + up + (depth - x) * 0.05).addScaledVector(
          along,
          z,
        );
      const beam = (a: T.Vector3, b: T.Vector3, tall = 0.12) => {
        const drop = new T.Vector3(0, -tall, 0);
        face(a, b, b.clone().add(drop), a.clone().add(drop), "pearl");
      };
      for (let i = 0; i <= bays; i++) {
        const z = l * (i / bays - 0.5);
        for (const x of [-0.8, depth])
          put(x, (h + 0.7) / 2, z, 0.14, h + 0.7, 0.14, "pearl");
        beam(at(-2, -0.9, z), at(depth, -0.9, z));
        beam(at(-2, -0.05, z), at(depth, -0.05, z));
        for (let k = 0; k < 6; k++) {
          const [a, b] = [k, k + 1].map((j) => -2 + ((depth + 2) * j) / 6);
          const up = k % 2 ? -0.9 : -0.05;
          beam(at(a, up, z), at(b, -0.95 - up, z), 0.08);
        }
      }
      for (let k = 0; k <= 4; k++) {
        const x = -2 + ((depth + 2) * k) / 4;
        beam(at(x, -0.05, -l / 2), at(x, -0.05, l / 2), k ? 0.16 : 0.3);
      }
      face(
        at(-2, 0, -l / 2),
        at(-2, 0, l / 2),
        at(depth, 0, l / 2),
        at(depth, 0, -l / 2),
        "#cfd2d6",
      );
    } else if (roof) {
      const low = roof === 4;
      const h = y + rise + (low ? 3.4 : 6);
      const ink = roofPaint ?? (low ? "pearl" : "steel");
      for (let z = -l / 2 + 3; z < l / 2; z += 13) {
        put(depth - 0.9, h / 2, z, 0.49, h, 0.56, "steel");
        put(0.42 * depth, h - 0.53, z, depth * 1.22, 0.55, 0.44, "steel");
      }
      put(depth * 0.43, h, 0, depth * 1.27, 0.41, l + 1.8, ink);
      for (const x of [0, 0.45, 0.9])
        put(x * depth, h - 0.31, 0, 0.26, 0.23, l, "#53595e");
      put(-depth * 0.2, h - 0.31, 0, 0.24, 0.14, l + 2, "carbon");
      put(-depth * 0.2, h, 0, 0.32, low ? 1.15 : 0.5, l + 2, ink);
      if (light.lamps)
        for (let z = 2.5 - l / 2; z < l / 2; z += 5)
          put(-depth * 0.16, h - (low ? 0.7 : 0.4), z, 0.6, 0.2, 1.7, "glow");
    }
  }
  // Keep the tower flag and the Wing’s high tip facing the same way on both laps.
  const forward = layout.endsWith("-reverse") ? -1 : 1;
  // The wheel is placed from the pit straight, far below the infield.
  // Rest the ring on the same bank as the bronze shapes it surrounds.
  const statue =
    location === "spielberg"
      ? detail.buildings.find((row) => row[6] === "dome" && row[7] !== "grass")
      : undefined;
  const stepped = new Set(["pit", "garage", "terrace"]);
  for (const [m, s, o, l, w, h, kind, tint] of detail.buildings.flatMap(
    (row) => (stepped.has(row[6]) ? terraced(row) : [row]),
  )) {
    const put = local(m, s, o);
    if (statue && kind === "dome" && tint === statue[7]) continue;
    if (kind === "yacht") {
      // The quay hides the hull. Each glazed deck steps back from the bow.
      put(w / 2, -1.5, l * 0.08, w, 5, l * 0.84, "pearl");
      const along = new T.Vector3(-gate(m).nz, 0, gate(m).nx);
      const hull = (x: number, y: number, z: number) =>
        roadside(m, s, o + x, y).addScaledVector(along, z * l);
      const tip = hull(w / 2, 1, -0.5),
        keel = hull(w / 2, -3, -0.36);
      for (const x of [0, w])
        face(hull(x, 1, -0.34), tip, keel, hull(x, -3, -0.34), "pearl");
      const deck = (h - 1) / 3;
      for (let i = 0; i < 3; i++) {
        const length = l * (0.82 - 0.22 * i);
        const z = i * l * 0.09;
        const beam = w * (1 - 0.13 * i);
        const top = 1 + (i + 1) * deck;
        put(w / 2, top - deck / 2, z, beam * 0.78, deck, length - 2, "glass");
        put(w / 2, top, z, beam, 0.65, length, "pearl");
      }
      put(w / 2, h + 1.8, 0, 0.24, 4, 0.25, "white");
      put(w / 2, h + 2.4, 0, 1.6, 0.26, 0.45, "ice");
      continue;
    }
    // Very thin office entries are hoardings. Tall ones keep their lit storeys.
    if (
      kind === "hall" ||
      kind === "block" ||
      kind === "garage" ||
      (kind === "office" && h <= 10 && w >= 2 && l >= 3 && h >= 2.1)
    ) {
      building(put, l, w, h, kind, tint);
      continue;
    }
    if (kind === "office") {
      put(w / 2, h, 0, w + 0.18, 0.22, l + 0.2, "steel");
      // Many are hoardings or sheds: only tall, grey ones have storeys.
      const { s: vivid } = new T.Color(paint[tint ?? "glass"] ?? tint).getHSL({
        h: 0,
        s: 0,
        l: 0,
      });
      const glazed = h > 9 && vivid < 0.3;
      put(
        w / 2,
        h / 2 - 2,
        0,
        w,
        h + 4,
        l,
        tint ?? "glass",
        glazed ? "office" : undefined,
      );
      // A few occupied offices break up the silhouette at night. Batch
      // just the window faces, including those on the far side of the block.
      if (light.lamps) {
        const pane = (x: number, y: number, z: number) =>
          roadside(m, s, o + x, y).addScaledVector(along, z);
        const along = new T.Vector3(-gate(m).nz, 0, gate(m).nx);
        for (let y = 3; y < h - 2; y += 3.8) {
          for (const side of [-1, 1]) {
            const x = w / 2 + side * (w / 2 + 0.08);
            const z = side * (l / 2 + 0.08);
            for (let a = 1; a < Math.max(l, w) - 2; a += 3) {
              const room = Math.sin(m + side * a * 17 + y * 31) * 43758;
              const lit = room - Math.floor(room);
              if (lit > 0.19) continue;
              const ink = lit < 0.12 ? "#879ca2" : "#ada584";
              const t = a - l / 2;
              if (a < l - 2)
                face(
                  pane(x, y, t),
                  pane(x, y, t + 1.9),
                  pane(x, y + 1.45, t + 1.9),
                  pane(x, y + 1.45, t),
                  ink,
                  KIND.glow,
                );
              if (a < w - 2)
                face(
                  pane(a, y, z),
                  pane(a + 1.9, y, z),
                  pane(a + 1.9, y + 1.45, z),
                  pane(a, y + 1.45, z),
                  ink,
                  KIND.glow,
                );
            }
          }
        }
      }
      continue;
    }
    if (kind === "villa" || kind === "marquee") {
      // A hipped tile roof over eaves, or a row of peaked white tents with
      // their fronts open to the track.
      const tent = kind === "marquee";
      const eave = tent ? h * 0.62 : h * 0.72;
      const along = new T.Vector3(-gate(m).nz, 0, gate(m).nx);
      const point = (x: number, y: number, z: number) =>
        roadside(m, s, o + x, y).addScaledVector(along, z);
      const wall = tint ?? "pearl";
      if (tent) {
        put(w / 2, 0.1 - 2, 0, w, 4, l, "#4a4c4e");
        put(w - 0.1, eave / 2, 0, 0.2, eave, l, wall);
        for (const end of [-1, 1])
          put(w / 2, eave / 2, (end * l) / 2, w, eave, 0.2, wall);
        put(w * 0.62, eave / 2, 0, 0.1, eave, l, "#5c5e60");
      } else {
        put(w / 2, eave / 2 - 2, 0, w, eave + 4, l, wall);
        for (let y = eave - 1.5; y > 0; y -= 2.9)
          for (let z = 1.8 - l / 2; z < l / 2 - 1; z += 3)
            for (const x of [-0.02, w + 0.02])
              put(x, y, z, 0.08, 1.4, 1, "#4a4a48");
      }
      const bays = tent ? Math.max(1, Math.round(l / Math.max(5, w))) : 1;
      if (tent) marquee(put, l, w, eave, bays);
      const brim = tent ? 0.15 : 0.7;
      for (let i = 0; i < bays; i++) {
        const a = l * (i / bays - 0.5) - (tent ? 0 : brim),
          b = l * ((i + 1) / bays - 0.5) + (tent ? 0 : brim);
        const ridge = tent ? 0 : Math.max(0, (l - w) / 2);
        const mid = (a + b) / 2;
        const peaks = [mid - ridge, mid + ridge].map((z) => point(w / 2, h, z));
        const rim = [
          point(-brim, eave, a),
          point(-brim, eave, b),
          point(w + brim, eave, b),
          point(w + brim, eave, a),
        ];
        const [near, far] = peaks;
        const roof = tent ? "pearl" : "#8a4f3c";
        for (const [p, q, u, v] of [
          [rim[0], rim[1], far, near],
          [rim[1], rim[2], far, far],
          [rim[2], rim[3], near, far],
          [rim[3], rim[0], near, near],
        ])
          face(p, q, u, v, roof);
      }
      continue;
    }
    if (kind === "bleachers") {
      // From behind the seats, the stepped deck and exposed steel frame
      // silhouette the stadium entrance. Leave daylight under the deck.
      const frame = tint ?? "steel";
      const bays = Math.ceil(l / 6);
      for (let i = 0; i < 12; i++) {
        const x = ((i + 0.5) * w) / 12;
        const y = h * (0.25 + (0.75 * i) / 11);
        put(x, y, 0, w / 12, 0.48, l, frame);
        if (i % 3 === 2) {
          for (let j = 0; j <= bays; j++) {
            const z = (j / bays - 0.5) * (l - 0.5);
            put(x, y / 2 - 1, z, 0.4, y + 2, 0.4, frame);
            put(x - w / 12, y - 2, z, w / 5, 0.22, 0.35, frame);
          }
          for (let level = 3; level < y; level += 4)
            put(x, level, 0, 0.2, 0.2, l, frame);
        }
      }
      continue;
    }
    if (kind === "limestone") {
      // A street corner exposes the ends of the building as well as its front.
      const stone = tint ?? (h > 22 ? "#beb6a5" : "#aca69b");
      const bays = Math.ceil(l / 3.6),
        ends = Math.ceil(w / 3.6);
      put(
        w / 2,
        h / 2 - 3,
        0,
        w - 0.8,
        h + 6,
        l - 0.8,
        tint && light.lamps ? "#766551" : "#53575b",
        tint ? "glow" : "plain",
      );
      for (let y = h; y > -2; y -= 4) {
        put(w / 2, y - 0.6, 0, w - 0.3, 1.25, l - 0.3, stone);
        put(w / 2, y, 0, w, 0.28, l, "pearl");
      }
      put(w / 2, h + 0.6, 0, w - 3, 1, l - 3, stone);
      const mid = h / 2 - 2;
      for (const side of [-1, 1]) {
        const x = w / 2 + side * (w / 2 - 0.33),
          z = side * (l / 2 - 0.33);
        for (let j = 0; j <= bays; j++) {
          const pier = j % 4 === 0;
          put(
            x,
            mid,
            (l - 1.6) * (j / bays - 0.5),
            pier ? 0.62 : 0.44,
            h + 4,
            pier ? 1.6 : 1.35,
            stone,
          );
        }
        for (let j = 1; j < ends; j++)
          put((w * j) / ends, mid, z, 1.28, h + 4, 0.55, stone);
      }
      continue;
    }
    if (kind === "bastion" || kind === "turret") {
      const stone = ["#99856e", "#a58f77", "#8d7a64", "#9e886e"];
      const round = kind === "turret";
      if (round) {
        const base = roadside(m, s, o + w / 2);
        const band = rings(gate(m), base, w, l, 0.98, -5);
        band(0.98, h - 1.1, stone[0]);
        band(1, h - 0.8, stone[2]);
        band(0, h - 0.8, stone[0]);
      } else {
        put(w / 2, h / 2 - 3.5, 0, w - 0.1, h + 5.4, l, "#75604d");
        // Break up the joints without changing the seed for the surrounding trees.
        for (let row = 0; row * 0.36 < h + 2; row++) {
          const y = h - 1 - row * 0.36;
          for (let z = -l / 2, i = row; z < l / 2; i++) {
            const k = (i * 13 + row * 7) % 17;
            const size = Math.min(l / 2 - z, 0.43 + k * 0.03);
            const tint = stone[(k + i) % stone.length];
            if (size > 0.03)
              put(0.06, y, z + size / 2, 0.12, 0.34, size - 0.02, tint);
            z += size;
          }
        }
      }
      const bays = Math.ceil(((round ? Math.PI : 1) * l) / 1.4);
      for (let i = 0; i < bays; i++) {
        const a = (i * 2 * Math.PI) / bays;
        const x = round ? w / 2 + (w / 2 - 0.65) * Math.cos(a) : 0.46;
        const z = round
          ? (l / 2 - 0.65) * Math.sin(a)
          : l * ((i + 0.5) / bays - 0.5);
        put(x, h - 0.41, z, 0.84, 0.84, 0.8, stone[i % 4]);
      }
      continue;
    }
    if (kind === "spire" || kind === "flame") {
      const base = roadside(m, s, o + w / 2);
      const band = rings(gate(m), base, w, l, 0.78, -5);
      const pointed = kind === "flame";
      for (let i = 0; i <= 20; i++) {
        const t = i / 20;
        const radius =
          Math.sqrt(1 - t ** (pointed ? 2 : 6)) *
          (0.78 + 0.22 * Math.sin(t * Math.PI));
        band(radius, h * t, pointed ? "#adb8c0" : "#547591", "glass");
      }
      continue;
    }
    if (kind === "ribbon") {
      // The stair flights wrap the core. The deck roof curls down its back
      // and fans out over the stage below.
      const f = gate(m);
      const along = new T.Vector3(-f.nz, 0, f.nx);
      const point = (x: number, y: number, z: number) =>
        roadside(m, s, o + x, y).addScaledVector(along, z);
      const core = 0.13 * w;
      put(core, h * 0.45 - 2, 0, 7, h * 0.9 + 4, 7, "glass");
      for (const x of [-4, 4])
        for (const z of [-4, 4])
          put(core + x, h * 0.46 - 1, z, 0.6, h * 0.92 + 2, 0.6, "pearl");
      const rise = (h * 0.9) / 32;
      for (let i = 0; i < 16; i++) {
        const y = 2 * rise * i;
        for (const side of [-1, 1]) {
          const flight = (x: number, z: number, dy: number) =>
            point(core + side * x, y + dy, side * z);
          for (const [x, z, u, v, dy] of [
            [-4, -4, 4, -4, 0],
            [4, -4, 4, 4, rise],
          ])
            face(
              flight(x, z, dy),
              flight(u, v, dy + rise),
              flight(u, v, dy + rise + 1.6),
              flight(x, z, dy + 1.6),
              "pearl",
            );
        }
      }
      put(core, h * 0.91, 0, 15, 2, 14, "pearl");
      put(core, h * 0.94, 0, 12, 3, 12, "glass");
      const curve = [
        [0, 0.98, 9],
        [0.16, 1, 8],
        [0.2, 0.99, 7],
        [0.22, 0.96, 7],
        [0.28, 0.34, 7],
        [0.3, 0.27, 8],
        [0.33, 0.235, 9],
        [0.39, 0.22, 11],
        [1, 0.23, l / 2],
      ];
      for (let i = 1; i < curve.length; i++) {
        const end = (j: number, t: number) => {
          const [x, y, r] = curve[j];
          return point(x * w, y * h, r * t);
        };
        for (let k = -8; k <= 8; k++) {
          const a = (k - 0.46) / 8.5,
            b = (k + 0.46) / 8.5;
          face(
            end(i - 1, a),
            end(i - 1, b),
            end(i, b),
            end(i, a),
            tint ?? "red",
          );
        }
      }
      for (const x of [0.43, 0.86])
        for (const z of [-1, 1])
          put(
            w * x,
            h * 0.1125 - 1,
            z * l * x * 0.44,
            0.65,
            h * 0.225 + 2,
            0.65,
            "steel",
          );
      continue;
    }
    if (kind === "crane") {
      crane(put, w, l, h, tint);
      continue;
    }
    if (kind === "pylon") {
      // Cross braces on two planes keep the lattice open from either approach.
      const base = roadside(m, s, o + w / 2);
      for (const axis of [new T.Vector3(1, 0, 0), new T.Vector3(0, 0, 1)]) {
        const point = (side: number, t: number, offset = 0) =>
          base
            .clone()
            .addScaledVector(
              axis,
              (side * (1 - 0.78 * t) * Math.min(l, w)) / 2 + offset,
            )
            .setY(base.y + h * t);
        for (const side of [-1, 1]) {
          face(
            point(side, 0),
            point(side, 1),
            point(side, 1, 0.35),
            point(side, 0, 0.35),
            "steel",
          );
          for (let i = 0; i < 6; i++) {
            const a = i / 6,
              b = (i + 1) / 6;
            face(
              point(side, a),
              point(-side, b),
              point(-side, b, 0.24),
              point(side, a, 0.24),
              "steel",
            );
          }
        }
      }
      for (const t of [0.65, 0.81, 0.97]) {
        put(w / 2, h * t, 0, w, 0.55, 0.6, "steel");
        put(w / 2, h * t, 0, 0.6, 0.55, l, "steel");
      }
      continue;
    }
    if (kind === "lattice" || kind === "lantern") {
      const tower = kind === "lantern";
      const f = gate(m);
      const base = roadside(m, s, o + w / 2);
      const band = rings(f, base, w, l, tower ? 0.46 : 0.76, -5);
      if (tower) {
        band(0.46, 0, "concrete");
        band(0.8, h * 0.62, "glass");
        band(1, h * 0.84, "carbon");
        band(1, h * 0.86, "steel");
        band(0, h, "glass");
      } else {
        for (let y = 0; y < h * 0.83; y += 3.5) {
          band(0.76, y, "glass");
          band(0.77, y + 1.18, "pearl");
        }
        band(0, h * 0.9, "steel");
      }
      // Stagger the facets by half a bay on alternate rows. The tower
      // flares from its foot, the shell curves back over the glass.
      const bays = tower ? 18 : Math.ceil((Math.PI * (l + w)) / 5);
      const rows = tower ? 10 : 14;
      const lights = tower
        ? ["#742839", "#225748", "#6a7071", "#494c4b", "#727477", "#464b4f"]
        : ["#b8bdc6", "#97102b", "#570f2c", "#361327", "#13161d", "#1a1e22"];
      const point = (i: number, j: number) => {
        const a = (i * Math.PI) / bays;
        const t = j / rows;
        const r = tower ? 0.47 + 0.34 * t : 0.79 + 0.21 * Math.sin(Math.PI * t);
        const x = (w * r * Math.cos(a)) / 2;
        const z = (l * r * Math.sin(a)) / 2;
        const y = h * (tower ? t * 0.62 : 0.36 + 0.64 * t);
        return new T.Vector3(
          base.x + f.nx * x - f.nz * z,
          base.y + y,
          base.z + f.nz * x + f.nx * z,
        );
      };
      for (let j = 1; j < rows; j++)
        for (let i = j % 2; i < bays * 2; i += 2) {
          // Painted shells vary from panel to panel; bare glass ones are mostly dark.
          const ink = tint
            ? "#" +
              new T.Color(tint)
                .multiplyScalar(0.55 + 0.9 * random())
                .getHexString()
            : !tower && random() < 0.6
              ? "#10161c"
              : lights[Math.floor(random() * lights.length)];
          const left = point(i - 1, j),
            right = point(i + 1, j);
          face(left, point(i, j + 1), right, point(i, j - 1), ink, KIND.glow);
        }
      continue;
    }
    if (kind === "sphere") {
      // The display continues below its widest point to a recessed base.
      const base = roadside(m, s, o + w / 2);
      const band = rings(gate(m), base, w, l, 0.68, -4);
      band(0.68, 0.035 * h, "carbon");
      for (let i = 0; i <= 24; i++) {
        const angle = -Math.PI / 4 + (i * Math.PI) / 32;
        const y = (Math.sin(angle) + Math.SQRT1_2) / (1 + Math.SQRT1_2);
        const stripe = i === 2 || i === 9;
        const ink = i < 2 || i > 9 ? "#b43b1d" : (tint ?? "glow");
        band(
          Math.cos(angle),
          h * (0.035 + 0.965 * y),
          stripe ? "ink" : ink,
          stripe ? "plain" : "glow",
        );
      }
      continue;
    }
    if (kind === "woven") {
      // Two sets of light strips wind in opposite directions over an oval hall.
      const f = gate(m);
      const base = roadside(m, s, o + w / 2);
      const band = rings(f, base, w, l, 0.83, -5);
      const radius = (t: number) => Math.sqrt(1 - (0.53 - 1.53 * t) ** 2);
      for (let j = 0; j <= 24; j++) {
        const t = j / 24;
        band(0.98 * radius(t), h * t, "#321c36");
      }
      for (const twist of [-1, 1]) {
        for (let i = 0; i < 16; i++) {
          const point = (t: number, edge: number) => {
            const a = (i * Math.PI) / 8 + twist * t + edge;
            const x = (w * radius(t) * Math.cos(a)) / 2;
            const z = (l * radius(t) * Math.sin(a)) / 2;
            return new T.Vector3(
              base.x + f.nx * x - f.nz * z,
              base.y + h * t,
              base.z + f.nz * x + f.nx * z,
            );
          };
          for (let j = 0; j < 24; j++) {
            const a = j / 24,
              b = (j + 1) / 24;
            face(
              point(a, -0.012),
              point(a, 0.012),
              point(b, 0.012),
              point(b, -0.012),
              "#de8ada",
              KIND.glow,
            );
          }
        }
      }
      continue;
    }
    if (kind === "waterTower") {
      const base = roadside(m, s, o + w / 2);
      const band = rings(gate(m), base, w, l, 0.18, -5);
      band(0.18, h * 0.6, "concrete");
      band(1, h - 0.6, "pearl");
      band(1, h, "concrete");
      band(0, h, "pearl");
      continue;
    }
    if (kind === "rotunda") {
      // Recess the glass behind the balcony rims and the overhanging roof.
      const base = roadside(m, s, o + w / 2);
      const band = rings(gate(m), base, w, l, 0.84, -5);
      const floors = Math.max(1, Math.round(h / 4.5));
      for (let i = 1; i <= floors; i++) {
        const top = (h * i) / floors;
        const rim = i === floors ? 1 : 0.96;
        band(0.84, top - 0.7, "glass");
        band(rim, top - 0.7, "concrete");
        band(rim, top, tint ?? "steel");
        band(i === floors ? 0 : 0.84, top, "concrete");
      }
      continue;
    }
    if (kind === "tower" || kind === "dome" || kind === "drum") {
      // Join rings in the static scenery batch. Keep the whole silhouette
      // inside the same footprint the clearance check uses for a box.
      const base = roadside(m, s, o + w / 2);
      const band = rings(gate(m), base, w, l, kind === "tower" ? 0.63 : 1, -5);
      if (kind === "drum") {
        for (let y = 0; y < h; y += 3.5) {
          band(1, Math.min(h, y + 3.2), "#32616c", "glass");
          band(1, Math.min(h, y + 3.5), "steel");
        }
        band(0, h, "steel");
        continue;
      }
      if (kind === "dome") {
        for (let i = 0; i <= 10; i++) {
          const a = (i * Math.PI) / 20;
          band(Math.cos(a), h * Math.sin(a), tint ?? "pearl");
        }
      } else {
        band(0.63, h * 0.18, "concrete");
        for (let i = 1; i <= 7; i++) {
          const r = 0.79 + i * 0.03;
          const y = h * (0.18 + i * 0.11);
          band(r - 0.06, y - 0.55, "glass");
          band(r, y - 0.4, "steel");
          band(r, y, "red", "glow");
          band(r - 0.06, y + 0.16, "pearl");
        }
        band(0, h, "pearl");
        put(w / 2, h + 3, 0, 0.16, 7, 0.16, "steel");
        put(w / 2, h + 5.5, forward * 1.8, 0.06, 2, 3.6, "red");
      }
      continue;
    }
    const house = kind === "house" || kind === "brick";
    const facade = kind === "brick" ? "#884638" : "plaster";
    if (kind === "terrace") {
      for (let z = 1 - l / 2; z < l / 2; z += 5)
        // Walls between the balconies.
        for (const x of [-0.6, w + 0.6])
          put(x, h / 2 - 2, z, 1.5, h + 4, 0.2, tint ?? "#8f8b83");
      // The rooms sit in the shade behind their parapets.
      put(w / 2, h / 2 - 2, 0, w, h + 4, l, "#3a4046");
      for (let y = h; y > 0; y -= 3.7) {
        put(w / 2, y, 0, w + 3, tint ? 1.15 : 0.85, l + 2, tint ?? "pearl");
        if (tint && light.lamps)
          for (let z = 3.5 - l / 2; z < l / 2 - 1.5; z += 5)
            if (Math.sin(m + z * 23 + y * 31) > 0.6)
              put(-0.02, y - 1.85, z, 0.09, 1.9, 2.8, "litWindow");
      }
      continue;
    }
    if (kind === "pavilion") canopy(m, s, o, l, w, h + 1);
    const paleBody = kind === "stadium" || kind === "pavilion";
    put(
      w / 2,
      h / 2 - 3,
      0,
      w,
      h + 6,
      l,
      house ? facade : paleBody ? "pearl" : "concrete",
    );
    if (kind === "folded") {
      // The leading tip rises above a run of shallow sawtooth roof bays.
      const f = gate(m);
      const along = new T.Vector3(-f.nz, 0, f.nx);
      const bays = Math.max(1, Math.round(l / 70));
      const point = (z: number, x: number, rise: number) =>
        roadside(m, s, o + x, h + rise).addScaledVector(along, forward * z);
      for (let i = 0; i < bays; i++) {
        const a = l * (i / bays - 0.5);
        const b = a + l / bays;
        const tip = i === 0 ? 9 : 4;
        const end = i === 0 ? a - 13 : a;
        const high = point(end, -5, tip);
        const low = point(b, -5, 1);
        const back = point(a, w, 1);
        face(high, low, point(b, w, 1), back, "steel");
        const upper = point(end, -5, tip - 0.55);
        const lower = point(b, -5, 0.45);
        face(upper, lower, point(b, -5, 0), point(a, -5, 0), "carbon");
        face(high, back, point(a, w, 0), point(a, -5, 0), "glass");
        face(high, low, lower, upper, "pearl");
      }
      // The approach on the other side of the pits looks straight at the rear.
      for (let y = h; y > 3; y -= 3.7) {
        put(w, y - 1.6, 0, 0.5, 2.8, l, "glass");
        put(w, y, 0, 2, 0.35, l + 2, "steel");
      }
    }
    if (kind === "pit" && tint) put(-0.88, h - 3.1, 0, 0.6, 0.85, l, tint);
    const roof = kind === "brick" ? "#782c40" : "tile";
    if (kind === "tent" || house)
      put(w / 2, h + 0.3, 0, w + 1, 0.6, l + 1, house ? roof : "pearl");
    if (kind === "tent") continue;
    if (kind === "stadium") {
      put(w / 2, h + 2, 0, w + 35, 1.5, l + 35, "pearl");
      for (const z of [-1, 1])
        for (const x of [0, w])
          put(x, h + 35, (z * l) / 2, 1.65, 72, 1.5, "white");
    }
    // Garage doors take a pit building's ground floor.
    for (let y = h; y > (kind === "pit" ? 3.6 : 1); y -= 3.7) {
      put(-0.2, y - 1.6, 0, 0.55, house ? 1.3 : 2.2, l * 0.96, "glass");
      if (!house)
        put(
          -0.55,
          y,
          0,
          1.38,
          0.22,
          l + 1,
          kind === "pit" && y < 5 ? "glow" : "pearl",
        );
    }
    for (let z = -l / 2; z <= l / 2; z += house ? 3 : 5)
      put(
        -0.55,
        h / 2,
        z,
        0.27,
        h,
        house ? 1.4 : 0.24,
        house ? facade : "steel",
      );
  }
  for (const [
    m,
    side,
    setback,
    radius,
    angle,
    accent,
    cabins = 24,
    spokes,
  ] of detail.ferrisWheels ?? []) {
    const f = gate(m);
    const hub = roadside(m, side, setback, radius + 4);
    if (statue)
      hub.y = roadside(statue[0], statue[1], statue[2]).y + radius - 1.6;
    const axis = angle ?? Math.atan2(f.nx, -f.nz);
    const point = (x: number, y: number, z = 0) =>
      new T.Vector3(
        hub.x + Math.cos(axis) * x - Math.sin(axis) * z,
        hub.y + y,
        hub.z + Math.sin(axis) * x + Math.cos(axis) * z,
      );
    if (statue) monument(point, face, radius);
    else
      ferrisWheel(
        point,
        face,
        radius,
        cabins,
        accent ?? "pearl",
        spokes ?? "rail",
      );
  }
  for (const [s, a, b, o, h] of detail.cableways ?? []) {
    const start = roadside(a, s, o, h),
      end = roadside(b, s, o).setY(start.y);
    const yaw = Math.atan2(end.x - start.x, end.z - start.z);
    const length = start.distanceTo(end);
    for (const p of [start, end])
      block(p.clone().setY(p.y / 2 - 1), yaw, 0.7, p.y + 2, 0.7, "steel");
    block(start.clone().lerp(end, 0.5), yaw, 0.08, 0.08, length, "ink");
    for (let d = 20; d < length; d += 48) {
      const cab = start.clone().lerp(end, d / length);
      block(cab, yaw, 0.1, 2, 0.1, "steel");
      cab.y -= 1.7;
      block(cab, yaw, 1.8, 1.6, 2, "navy");
      block(cab, yaw, 1.85, 0.8, 2.1, "glass");
    }
  }
  for (const [
    s,
    a,
    b,
    step,
    o,
    h,
    colors,
    w = 2.1,
    drop = 1.3,
  ] of detail.flags ?? [])
    for (let m = a, i = 0; m <= b; m += step, i++) {
      const put = local(m, s, o);
      flag(put, w, h, drop, colors[i % colors.length], i);
    }
  for (const [s, a, b, step, o, h, width = 3.5] of detail.poles)
    for (let m = a, i = 0; m <= b; m += step, i++) {
      const put = local(m, s, o);
      if (detail.style?.lightRail) {
        const rail = (atM: number, y: number) =>
          roadside(atM, s, o - 1.7, h + y);
        const end = Math.min(m + step, b);
        face(rail(m, 0), rail(end, 0), rail(end, 0.22), rail(m, 0.22), "steel");
        if (i % 3 === 0) {
          put(0, h / 2 - 2, 0, 0.16, h + 4, 0.16, "pearl");
          put(-0.88, h, 0, 1.92, 0.17, 0.16, "steel");
        }
        put(-1.7, h - 0.15, 0, width, 0.23, 0.65, "glow");
        continue;
      }
      mast(put, h, width, !!light.lamps);
    }
  if (detail.screens.length) {
    const screens = panels(scene, broadcast(title, detail, light));
    for (const [m, s, o, w, h, y] of detail.screens) {
      const { corners, uv } = screen(local(m, s, o), w, h, y, sign(s));
      screens.add(corners, uv);
    }
    screens.finish();
  }
  const leaf = (
    wood === "conifer"
      ? ["#46583a", "#50623f", "#3d4f33", "#5d6b46"]
      : ["#5a7140", "#667c49", "#50663a", "#6f7c4c"]
  ).map((hex) => new T.Color(hex));
  const woods = forest(light, album, random);
  const palmLeaf = new T.Color(detail.style?.palmLeaf ?? "#627636");
  for (const [s, a, b, step, off, h] of palms)
    for (let m = a; m <= b; m += step) {
      const p = roadside(m, s, off);
      if (!nearRoad(p.x, p.z, 2))
        woods.add(p, h * (0.9 + random() * 0.2), false, palmLeaf, 0);
    }
  for (const [s, a, b, off, h, tint, mix, rows, spread] of detail.forest) {
    const foliage = tint ? new T.Color(tint) : null;
    for (let layer = 0; layer < (rows ?? 3); layer++)
      for (let m = a + random() * 5; m <= b; m += 2.6 + random() * 3.6) {
        const p = roadside(m, s, off + layer * 9 + random() * 5);
        // Crowns may lean over the road, but no trunk stands near it.
        if (nearRoad(p.x, p.z, 5)) continue;
        p.y = terrainHeight(p.x, p.z) - 0.4;
        const height =
          h *
          (0.62 + random() * 0.45 + Math.sin(m * 0.11) * 0.082 + layer * 0.095);
        // A few of the other kind keep either wood from looking planted.
        woods.add(
          p,
          height * (wood === "conifer" ? 1.2 : 1.35),
          palms.length > 0 || random() > (mix ?? 0.12),
          foliage ?? leaf[Math.floor(random() * leaf.length)],
          layer / 2,
          spread,
        );
      }
  }
  // Its own numbers, so the trees placed above stay where they are.
  const wild = seeded(detail.circuit + 71);
  const pick = () => leaf[Math.floor(wild() * leaf.length)];
  // Undergrowth closes the edge of a wood, where trunks alone let you see in.
  for (const [s, a, b, off, , tint] of detail.forest)
    for (let m = a; m <= b; m += 1.8 + wild() * 2.4) {
      const p = roadside(m, s, off - 1 + wild() * 3.5);
      if (nearRoad(p.x, p.z, 5)) continue;
      p.y = (terrainHeight(p.x, p.z) ?? p.y) - 0.3;
      woods.scatter(
        p,
        1.3 + 2 * wild(),
        tint ? new T.Color(tint) : pick(),
        true,
      );
    }
  woods.beyond();
  for (const p of wilds(detail, gates, wild)) {
    const y = terrainHeight(p.x, p.z);
    if (y === undefined) continue;
    const bush = wild() < 0.25;
    p.y = y - 0.4;
    woods.scatter(
      p,
      bush ? 2 + 2 * wild() : (wood === "conifer" ? 15 : 11) + 9 * wild(),
      pick(),
      bush,
    );
  }
  const grown = woods.finish(scene);
  standing.finish(scene);
  creases.finish(scene);
  words.finish();
  cloth.finish();
  mesh.finish();
  finish();
  const signs = new Map<string, T.MeshLambertMaterial>();
  for (const {
    m,
    side,
    distanceM,
    mounted: onFence = detail.style?.fenceBoards ?? false,
  } of detail.boards) {
    // Where the pit lane passes, it stands beyond that, on its barrier if any.
    const [past] = laneRuns.flatMap(({ half, ...lane }) => {
      const at = lane.points.find(
        (point) => Math.abs((((point.m % len) + len) % len) - m) < 1,
      );
      if (lane.side !== side || !at || Math.abs(at.out - 2.05) > half + 0.8)
        return [];
      const rail = lane.rails?.find(
        ([from, to, edge]) => edge !== "in" && at.m >= from && at.m <= to,
      );
      return [
        rail
          ? { out: at.out + half + railGap(rail, at.m) + 0.16, y: 1.5 }
          : { out: at.out + half + 1.5, y: 0.59 },
      ];
    });
    const mounted = onFence && !past;
    const key = `${distanceM}-${mounted}`;
    let mat = signs.get(key);
    if (!mat) {
      const canvas = document.createElement("canvas");
      canvas.width = mounted ? 192 : 512;
      canvas.height = mounted ? 480 : 320;
      const ctx = canvas.getContext("2d")!;
      const board = detail.style?.boardColors?.[distanceM];
      const dark = board || detail.style?.darkBoards;
      ctx.fillStyle = board ?? (dark ? "#15171a" : "#e6e5df");
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.strokeStyle = ctx.fillStyle = dark ? "#e6e5df" : "#15171a";
      ctx.lineWidth = 12;
      if (!dark) ctx.strokeRect(14, 14, canvas.width - 28, canvas.height - 28);
      ctx.font = '800 216px "Geist Variable", sans-serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      if (mounted) {
        ctx.font = '800 144px "Geist Variable", sans-serif';
        const digits = String(distanceM);
        for (let i = 0; i < digits.length; i++)
          ctx.fillText(
            digits[i],
            96,
            246 + (i - (digits.length - 1) / 2) * 138,
          );
      } else ctx.fillText(String(distanceM), 256, 165, 455);
      const map = new T.CanvasTexture(canvas);
      map.colorSpace = T.SRGBColorSpace;
      map.anisotropy = 8;
      mat = new T.MeshLambertMaterial({
        map,
        emissive: "#ffffff",
        emissiveMap: map,
        emissiveIntensity: 0.22,
      });
      signs.set(key, mat);
    }
    const signBoard = new T.Mesh(
      mounted
        ? new T.PlaneGeometry(0.5, 1.25)
        : new T.PlaneGeometry(1.38, 0.88),
      mat,
    );
    const f = gate(m);
    let offset = past?.out ?? 2.05;
    if (mounted) {
      const wall = detail.walls[side];
      const i = wall.findIndex(([at]) => at >= m);
      if (i > 0) {
        const [a, u] = wall[i - 1],
          [b, v] = wall[i];
        offset = u + ((v - u) * (m - a)) / (b - a) - 0.35;
      }
    }
    signBoard.position.copy(
      roadside(m, side, offset, mounted ? 2.85 : (past?.y ?? 0.59)),
    );
    signBoard.rotation.y = Math.atan2(f.nz, -f.nx);
    scene.add(signBoard);
  }
  return {
    free() {
      grown.free();
      album.dispose();
    },
    /** Puts a car in the pits on the lane as it is drawn. */
    settle: laneFloor(roads, len, roadside),
    /** 1 in the open, fading to 0 under a tunnel's roof. */
    open({
      x,
      z,
      passage,
    }: {
      x: number;
      z: number;
      passage?: { inside: number };
    }) {
      if (passage) return 1 - T.MathUtils.smoothstep(passage.inside, 0, 6);
      let best = 15 ** 2,
        open = 1;
      for (const [m, inside] of roofed) {
        const d = (gates[m].x - x) ** 2 + (gates[m].z - z) ** 2;
        if (d < best) {
          best = d;
          open = 1 - inside;
        }
      }
      return open;
    },
    /** Standing grass, and the woods too, for pictures that do without. */
    set grass(on: boolean) {
      standing.group.visible = on;
    },
    set trees(on: boolean) {
      grown.drawn = crests.visible = on;
    },
    /** Thicker grass and the woods beyond, or back to the usual. */
    set rich(on: boolean) {
      standing.thick = on;
      grown.wild = on;
    },
  };
}
