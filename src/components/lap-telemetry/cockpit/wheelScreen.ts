import * as T from "three";
import type { CoachFrame } from "../../../analysis/lapCoach";
import { ersModeLabel, isBoost } from "../../../analysis/lapEnergy";
import { ERS_MODE_COLORS, SHIFT_LIGHT_COLORS } from "../../../constants/colors";

export type WheelFrame = Omit<CoachFrame, "ghost" | "marker" | "reference"> & {
  /** A session replay can lack a lap clock even while its rain is moving. */
  hideClock?: boolean;
};

/** What the screen says about the lap itself; the rest comes by frame. */
export interface ScreenLap {
  /** Lap number, blank without one. */
  number?: number;
  /** The tyres' initial and colour. */
  tyre?: { initial: string; color: string };
  is2026: boolean;
  recorded?: { speed: boolean; gear: boolean };
}

/** The lit area in wheel millimetres: shift lights over the screen. */
const SCREEN = { width: 120, top: 62, bottom: -20 };
const LIGHTS_MM = 13;
const PX = 6;
/** Seconds of lap between two repaints while it plays. */
const REFRESH_S = 0.03;
const W = SCREEN.width * PX,
  LIGHTS = LIGHTS_MM * PX,
  H = (SCREEN.top - SCREEN.bottom) * PX;
/** Lit shift lights are brighter than white paint, so the lens glows. */
const LIGHT_GAIN = 2.6;

/**
 * The game's squared numerals, as pen strokes on a grid 4 wide and 6 high.
 * Drawn rather than set in a font, so they look the same on every machine.
 */
const GLYPHS: Record<string, string> = {
  "0": "M1 0H3L4 1V5L3 6H1L0 5V1Z",
  "1": "M.6 .9L2.2 0V6M.6 6H3.8",
  "2": "M0 0H3L4 1V2L3 3H1L0 4V6H4",
  "3": "M0 0H3L4 1V2L3 3H1.2M3 3L4 4V5L3 6H0",
  "4": "M2 0L0 3.8V4.5H4M3 2.4V6",
  "5": "M4 0H0V2.6H3L4 3.6V5L3 6H0",
  "6": "M3.7 0H1L0 1V5L1 6H3L4 5V3.6L3 2.6H0",
  "7": "M0 0H4V1.2L1.6 6",
  "8": "M1 0H3L4 1V2L3 3L4 4V5L3 6H1L0 5V4L1 3L0 2V1ZM1 3H3",
  "9": "M.3 6H3L4 5V1L3 0H1L0 1V2.4L1 3.4H4",
  A: "M0 6V1L1 0H3L4 1V6M0 3.7H4",
  B: "M0 0H3L4 1V2L3 3L4 4V5L3 6H0ZM0 3H3",
  E: "M4 0H0V6H4M0 3H3.4",
  G: "M4 0H1L0 1V5L1 6H4V3H2.4",
  H: "M0 0V6M4 0V6M0 3H4",
  I: "M.5 0V6",
  K: "M0 0V6M4 0L.6 3L4 6M0 3H.6",
  L: "M0 0V6H4",
  M: "M0 6V0L2 2.8L4 0V6",
  N: "M0 6V0L4 6V0",
  O: "M1 0H3L4 1V5L3 6H1L0 5V1Z",
  P: "M0 6V0H3L4 1V2.4L3 3.4H0",
  R: "M0 6V0H3L4 1V2.4L3 3.4H0M2.2 3.4L4 6",
  S: "M4 0H1L0 1V2L1 3H3L4 4V5L3 6H0",
  T: "M0 0H4M2 0V6",
  V: "M0 0L2 6L4 0",
  W: "M0 0L1 6L2 2.6L3 6L4 0",
  "%": "M.4 0H1V1H.4ZM3 5H3.6V6H3ZM3.8 0L.2 6",
  "+": "M2 1.4V4.6M.4 3H3.6",
  "-": "M.4 3H3.6",
  ".": "M.4 5.9V6",
  ":": "M.4 1.6V1.7M.4 4.4V4.5",
};
const NARROW: Record<string, number> = { ".": 0.8, ":": 0.8, I: 1, " ": 2 };
const strokes = new Map<string, Path2D>();

/** Writes centred on x and y. `size` is the height of a capital. */
function write(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  size: number,
  color: string,
  weight = 0.95,
) {
  const gap = 0.9 + weight;
  const width =
    [...text].reduce((sum, c) => sum + (NARROW[c] ?? 4) + gap, 0) - gap;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 6, size / 6);
  ctx.translate(-width / 2, -3);
  ctx.strokeStyle = color;
  ctx.lineWidth = weight;
  ctx.lineCap = "square";
  ctx.lineJoin = "round";
  for (const c of text) {
    let path = strokes.get(c);
    if (!path) strokes.set(c, (path = new Path2D(GLYPHS[c] ?? "")));
    ctx.stroke(path);
    ctx.translate((NARROW[c] ?? 4) + gap, 0);
  }
  ctx.restore();
}

function sheet() {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  return canvas.getContext("2d")!;
}

const PAPER = "#eef1ee",
  CYAN = "#66d6d2",
  YELLOW = "#e9e27c",
  GREEN = "#5fdc5a",
  RED = "#f2463f";
/** Where the bars start and end across the screen, and the rows down it. */
const BAR = { from: 190, to: 530, y: 228, h: 28 };
const CHARGE = { left: 292, store: 322, end: 366 };

/** Everything that stays put: glass, cell borders and the bars' empty beds. */
function backdrop(screen: "xap" | "game") {
  const ctx = sheet();
  ctx.fillStyle = "#050607";
  ctx.fillRect(0, 0, W, H);
  ctx.translate(0, LIGHTS);
  const glass = ctx.createLinearGradient(0, 0, 0, H - LIGHTS);
  glass.addColorStop(0, "#242c30");
  glass.addColorStop(1, "#171d20");
  ctx.fillStyle = glass;
  ctx.fillRect(0, 0, W, H - LIGHTS);
  ctx.strokeStyle = "#56616580";
  ctx.lineWidth = 3;
  if (screen === "xap") {
    ctx.strokeStyle = "#91a2ae";
    ctx.lineWidth = 5;
    ctx.stroke(
      new Path2D("M0 271H720M225 0V271M495 0V271M0 137H225M495 137H720"),
    );
    write(ctx, "KPH", 112, 35, 22, CYAN);
    write(ctx, "RPM", 606, 35, 22, CYAN);
    write(ctx, "LAP", 112, 174, 22, CYAN);
    write(ctx, "GAP", 606, 174, 22, CYAN);
    return ctx.canvas;
  }
  for (const mirrored of [false, true]) {
    ctx.save();
    if (mirrored) ctx.transform(-1, 0, 0, 1, W, 0);
    ctx.stroke(
      new Path2D(
        "M0 104H142L162 84V0M0 188H142L162 208V292M176 262V276H360M0 292H360",
      ),
    );
    ctx.restore();
  }
  ctx.fillStyle = "#5c1c1c";
  ctx.fillRect(BAR.from, BAR.y, BAR.to - BAR.from, BAR.h);
  ctx.fillStyle = "#1f4a26";
  ctx.fillRect(0, CHARGE.left, W, CHARGE.store - CHARGE.left);
  ctx.fillStyle = "#55532a";
  ctx.fillRect(0, CHARGE.store, W, CHARGE.end - CHARGE.store);
  return ctx.canvas;
}

function clock(seconds: number) {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const m = Math.floor(ms / 60000);
  const s = ((ms % 60000) / 1000).toFixed(3);
  return m ? `${m}:${s.padStart(6, "0")}` : s;
}

/**
 * One texture for the shift lights and LCD. The XAP has eleven lamps in a
 * straight row. The game wheel has fifteen in a shallow arc and an ERS page.
 */
export function addScreen(
  panel: T.Group,
  z: number,
  lap: ScreenLap,
  screen: "xap" | "game",
) {
  const ctx = sheet(),
    still = backdrop(screen);
  const map = new T.CanvasTexture(ctx.canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 8;
  // Two panes of one picture, so the lights alone can outshine the paint.
  for (const [from, to, gain] of [
    [0, LIGHTS, LIGHT_GAIN],
    [LIGHTS, H, 1],
  ]) {
    const pane = new T.PlaneGeometry(SCREEN.width, (to - from) / PX);
    const { uv } = pane.attributes;
    for (let i = 0; i < uv.count; i++)
      uv.setY(i, 1 - T.MathUtils.lerp(to, from, uv.getY(i)) / H);
    const mesh = new T.Mesh(
      pane,
      new T.MeshBasicMaterial({
        map,
        color: new T.Color().setScalar(gain),
      }),
    );
    mesh.position.set(0, SCREEN.top - (from + to) / 2 / PX, z);
    panel.add(mesh);
  }

  const count = screen === "xap" ? 11 : 15;
  function light(i: number, lit: boolean) {
    const x = ((i + 0.5) * W) / count,
      y = screen === "xap" ? 38 : 34 + ((i - 7) / 7) ** 2 * 9,
      r = 12.5;
    const dome = ctx.createRadialGradient(x - 3, y - 5, 1, x, y, r);
    if (lit) {
      dome.addColorStop(0, "#fff");
      dome.addColorStop(1, SHIFT_LIGHT_COLORS[Math.floor((i * 3) / count)]);
    } else {
      dome.addColorStop(0, "#5d6166");
      dome.addColorStop(0.5, "#33363a");
      dome.addColorStop(1, "#131416");
    }
    ctx.fillStyle = dome;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 2 * Math.PI);
    ctx.fill();
  }

  let painted = "",
    paintedAt = -Infinity;
  /** `timing` repaints whatever happens, to time what driving costs. */
  return (frame: WheelFrame, moving: boolean, timing: boolean) => {
    // Sending the picture to the graphics card is dear, and the milliseconds
    // change every frame: while the lap plays, about 30 a second read the same.
    if (moving && !timing && Math.abs(frame.time - paintedAt) < REFRESH_S)
      return;
    const { gear, battery, energy, pedals, delta } = frame;
    const lights = frame.lights ?? 0;
    const speed = Number.isFinite(frame.car.speed)
      ? String(Math.round(frame.car.speed))
      : "---";
    const selected = !Number.isFinite(gear)
      ? "-"
      : gear < 0
        ? "R"
        : String(gear || "N");
    // Tiny digits stay readable by moving in hundreds.
    const revs = frame.rpm > 0 ? String(Math.round(frame.rpm / 100) * 100) : "";
    const time = frame.hideClock ? "" : clock(frame.time);
    const charge = battery === null ? null : Math.round(battery * 100);
    const recovered = Math.round((energy?.recovered ?? 0) * 100),
      left = Math.round((energy?.left ?? 0) * 100);
    const throttle = Math.round(pedals.throttle * 100),
      brake = Math.round(pedals.brake * 100);
    const gap =
      delta === null
        ? null
        : (delta < 0 ? "-" : "+") + Math.abs(delta).toFixed(2);
    const mode = frame.ersMode ?? 0;
    const boost = isBoost(mode);
    // A paused lap repaints nothing.
    const now = [
      [gear, lights, speed, revs, time, charge, recovered, left],
      [throttle, brake, gap, boost && mode],
    ].join();
    if (now === painted && !timing) return;
    painted = now;
    paintedAt = frame.time;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(still, 0, 0);
    const lit = Math.round((lights * count) / 15);
    for (let i = 0; i < count; i++) light(i, i < lit);
    ctx.translate(0, LIGHTS);

    if (screen === "xap") {
      write(
        ctx,
        lap.recorded?.gear === false ? "-" : selected,
        360,
        135,
        166,
        YELLOW,
        1.12,
      );
      write(
        ctx,
        lap.recorded?.speed === false ? "---" : speed,
        112,
        89,
        49,
        PAPER,
      );
      write(ctx, revs || "----", 606, 89, 41, PAPER);
      write(ctx, lap.number ? String(lap.number) : "--", 112, 226, 41, PAPER);
      write(
        ctx,
        gap ?? "--.--",
        606,
        226,
        30,
        delta === null ? PAPER : delta > 0 ? RED : GREEN,
      );
      write(ctx, time, 360, 341, 56, PAPER);
      map.needsUpdate = true;
      return;
    }
    write(ctx, speed, 78, 35, 28, PAPER);
    write(ctx, "KPH", 78, 72, 17, PAPER, 0.7);
    if (revs) {
      write(ctx, revs, W - 78, 35, 25, PAPER);
      write(ctx, "RPM", W - 78, 72, 17, PAPER, 0.7);
    }
    write(ctx, time, W / 2, 38, 30, PAPER);
    write(ctx, selected, W / 2, 143, 102, "#fff", 1.25);
    if (lap.number) write(ctx, `L${lap.number}`, 80, 146, 29, CYAN);
    if (lap.tyre) {
      ctx.strokeStyle = lap.tyre.color;
      ctx.lineWidth = 7;
      // The compound's ring, broken at the sides as on the tyre itself.
      for (const a of [-Math.PI / 2, Math.PI / 2]) {
        ctx.beginPath();
        ctx.arc(W - 80, 146, 27, a - 1.2, a + 1.2);
        ctx.stroke();
      }
      write(ctx, lap.tyre.initial, W - 80, 146, 24, PAPER);
    }
    write(
      ctx,
      Number.isFinite(throttle) ? `${throttle}%` : "--",
      78,
      224,
      24,
      throttle ? GREEN : YELLOW,
    );
    write(
      ctx,
      Number.isFinite(brake) ? `${brake}%` : "--",
      78,
      264,
      24,
      brake ? RED : YELLOW,
    );
    if (gap === null) {
      write(ctx, "--.--", W - 78, 224, 24, YELLOW);
      write(ctx, "--.--", W - 78, 264, 24, YELLOW);
    } else {
      write(ctx, gap, W - 78, 224, 26, delta! > 0 ? RED : GREEN);
      write(ctx, "GAP", W - 78, 264, 17, PAPER, 0.7);
    }

    ctx.fillStyle = RED;
    ctx.fillRect(
      BAR.from,
      BAR.y,
      ((BAR.to - BAR.from) * recovered) / 100,
      BAR.h,
    );
    ctx.fillStyle = GREEN;
    ctx.fillRect(0, CHARGE.left, (W * left) / 100, CHARGE.store - CHARGE.left);
    ctx.fillStyle = "#efe763";
    ctx.fillRect(
      0,
      CHARGE.store,
      (W * (charge ?? 0)) / 100,
      CHARGE.end - CHARGE.store,
    );
    ctx.fillStyle = "#10140e66";
    for (let i = 1; i < 10; i++)
      ctx.fillRect((W * i) / 10 - 1, CHARGE.left, 2, CHARGE.end - CHARGE.left);
    if (charge !== null) {
      // Dark over the charge and light past its end, wherever that falls.
      const end = (W * charge) / 100;
      for (const [from, to, ink] of [
        [0, end, "#14160c"],
        [end, W, PAPER],
      ] as const) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(from, CHARGE.store, to - from, CHARGE.end - CHARGE.store);
        ctx.clip();
        write(ctx, `${charge}%`, W / 2 + 14, 345, 25, ink);
        ctx.fillStyle = ink;
        ctx.fill(new Path2D("M306 330L292 348H301L296 361L311 342H302Z"));
        ctx.restore();
      }
    }
    if (boost) {
      ctx.fillStyle = ERS_MODE_COLORS[mode];
      ctx.fill(new Path2D("M118 372H602L566 414H154Z"));
      const label = ersModeLabel(mode, lap.is2026)!.toUpperCase();
      write(ctx, label, W / 2, 393, 26, "#14160c");
    }
    map.needsUpdate = true;
  };
}
