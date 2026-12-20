import { useEffect, useRef, useState } from "react";

/** Slow motion first: an incident is a second or two of contact. */
const REPLAY_SPEEDS = [0.25, 0.5, 1] as const;
type ReplaySpeed = (typeof REPLAY_SPEEDS)[number];
/** A background tab, where frames stop, resumes where it was. */
const MAX_FRAME_S = 0.1;

/**
 * The replay head in race seconds, between `fromS` and `toS`, opening on
 * `startS` (the incident). Its controls match `PlaybackControls`.
 */
export function useReplayClock(fromS: number, toS: number, startS: number) {
  const [atS, setAtSState] = useState(startS);
  // The frame loop reads the head between renders.
  const head = useRef(startS);
  const setAtS = (next: number) => {
    head.current = next;
    setAtSState(next);
  };
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<ReplaySpeed>(1);

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    let last: number | null = null;
    const tick = (now: number) => {
      const dt = last === null ? 0 : Math.min((now - last) / 1000, MAX_FRAME_S);
      last = now;
      const next = Math.min(toS, head.current + dt * speed);
      head.current = next;
      setAtSState(next);
      if (next >= toS) {
        setPlaying(false);
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, speed, toS]);

  return {
    atS,
    seek(next: number) {
      setPlaying(false);
      setAtS(Math.min(toS, Math.max(fromS, next)));
    },
    playing,
    speed,
    toggle() {
      if (playing) {
        setPlaying(false);
        return;
      }
      if (head.current >= toS) setAtS(fromS);
      setPlaying(true);
    },
    /** From the start of the run-up. */
    restart() {
      setAtS(fromS);
      setPlaying(true);
    },
    cycleSpeed() {
      const index = REPLAY_SPEEDS.indexOf(speed);
      setSpeed(REPLAY_SPEEDS[(index + 1) % REPLAY_SPEEDS.length]);
    },
  };
}
