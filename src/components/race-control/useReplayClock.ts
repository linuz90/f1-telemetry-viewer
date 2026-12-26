import { useEffect, useEffectEvent, useState } from "react";

/** Slow motion first: an incident is a second or two of contact. */
const REPLAY_SPEEDS = [0.25, 0.5, 1] as const;
const SESSION_SPEEDS = [1, 0.5, 0.25, 2, 4] as const;
type ReplaySpeed = (typeof SESSION_SPEEDS)[number];
/** A background tab, where frames stop, resumes where it was. */
const MAX_FRAME_S = 0.1;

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
  const running = playing && !session?.buffering;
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

  return {
    atS,
    seek(next: number) {
      setPlaying(false);
      setAtS(Math.min(toS, Math.max(fromS, next)));
    },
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
