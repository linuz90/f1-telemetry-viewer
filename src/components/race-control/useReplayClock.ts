import { useEffect, useEffectEvent, useRef, useState } from "react";

/** Slow motion first: an incident is a second or two of contact. */
const REPLAY_SPEEDS = [0.25, 0.5, 1] as const;
const SESSION_SPEEDS = [1, 0.5, 0.25, 2, 4] as const;
type ReplaySpeed = (typeof SESSION_SPEEDS)[number];
/** A background tab, where frames stop, resumes where it was. */
const MAX_FRAME_S = 0.1;

/** A press shorter than this is a single step. */
const HOLD_MS = 220;
/** Held, the replay glides at twice real time and doubles every second, up to
 * a lap in some five seconds. */
const glideRate = (heldS: number) => Math.min(16, 2 * 2 ** heldS);

/** Which way the replay is held, and how many times the usual rate. */
interface Glide {
  way: -1 | 1;
  boost: number;
}

export function useReplayClock(fromS: number, toS: number, startS: number) {
  const [atS, setAtS] = useState(startS);
  return useReplayTransport(atS, setAtS, fromS, toS);
}

/** A session can buffer the next laps without running the clock behind
 * the loading screen. An incident already has all its laps. */
export function useReplayTransport(
  atS: number,
  setAtS: (atS: number) => void,
  fromS: number,
  toS: number,
  session?: { buffering: boolean; loop: boolean; restartS?: number },
) {
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<ReplaySpeed>(1);
  const rates: readonly ReplaySpeed[] = session
    ? SESSION_SPEEDS
    : REPLAY_SPEEDS;
  const [glide, setGlide] = useState<Glide | null>(null);
  const pressed = useRef<{
    way: -1 | 1;
    timer: number;
    /** Long enough to be gliding. */
    held: boolean;
    /** It was playing before. */
    resume: boolean;
  }>(undefined);
  const running = playing && !glide && !session?.buffering;
  const advance = useEffectEvent((dt: number) => {
    const next = atS + dt * speed;
    if (next >= toS) {
      setAtS(session?.loop ? (session.restartS ?? fromS) : toS);
      if (!session?.loop) setPlaying(false);
    } else setAtS(next);
  });
  useEffect(() => {
    if (!running) return;
    let frame = 0;
    let last: number | null = null;
    const tick = (now: number) => {
      if (last !== null) advance(Math.min((now - last) / 1000, MAX_FRAME_S));
      last = now;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [running]);

  const move = (byS: number) =>
    setAtS(Math.min(toS, Math.max(fromS, atS + byS)));
  const drift = useEffectEvent(move);
  const gliding = glide && !session?.buffering ? glide : null;
  useEffect(() => {
    if (!gliding) return;
    const { way, boost } = gliding;
    let frame = 0;
    let last: number | null = null;
    let heldS = 0;
    const tick = (now: number) => {
      if (last !== null) {
        const dt = Math.min((now - last) / 1000, MAX_FRAME_S);
        drift(way * boost * glideRate(heldS) * dt);
        heldS += dt;
      }
      last = now;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [gliding]);
  /** Lets go of the direction pressed last, or only of `way`. */
  function release(way?: -1 | 1) {
    const press = pressed.current;
    if (!press || (way && way !== press.way)) return;
    clearTimeout(press.timer);
    pressed.current = undefined;
    if (!press.held) return;
    setGlide(null);
    // A glide is a detour: playback carries on from where it ends. A single
    // step is to look at something, so it stays there.
    if (press.resume) setPlaying(true);
  }
  // The key's release goes elsewhere if the window loses focus meanwhile.
  const letGo = useEffectEvent(() => release());
  useEffect(() => {
    const blurred = () => letGo();
    window.addEventListener("blur", blurred);
    return () => {
      window.removeEventListener("blur", blurred);
      clearTimeout(pressed.current?.timer);
    };
  }, []);

  return {
    atS,
    seek(next: number) {
      setPlaying(false);
      setAtS(Math.min(toS, Math.max(fromS, next)));
    },
    /** One step now, then a glide for as long as it is held. */
    press(way: -1 | 1, stepS: number, boost: number) {
      const resume = pressed.current?.resume ?? playing;
      clearTimeout(pressed.current?.timer);
      setGlide(null);
      setPlaying(false);
      move(way * stepS);
      const press = { way, resume, held: false, timer: 0 };
      press.timer = window.setTimeout(() => {
        press.held = true;
        setGlide({ way, boost });
      }, HOLD_MS);
      pressed.current = press;
    },
    release,
    gliding: !!glide,
    playing,
    speed,
    rates,
    setSpeed,
    pause: () => setPlaying(false),
    toggle() {
      if (!playing && atS >= toS) setAtS(session?.restartS ?? fromS);
      setPlaying(!playing);
    },
    restart() {
      setAtS(session?.restartS ?? fromS);
      setPlaying(true);
    },
    cycleSpeed() {
      setSpeed(rates[(rates.indexOf(speed) + 1) % rates.length]);
    },
  };
}
