export const cameras = [
  { value: "chase", label: "Chase" },
  { value: "onboard", label: "Onboard" },
  { value: "overhead", label: "Overhead" },
  { value: "rear", label: "Rear" },
] as const;

export type ReplayCamera = (typeof cameras)[number]["value"];

/** Offsets from a preset in degrees, plus magnification. Local to the car
 * so a steward can keep the same angle while switching drivers. */
export interface ReplayView {
  camera: ReplayCamera;
  pan: number;
  tilt: number;
  zoom: number;
}

export function preset(camera: ReplayCamera): ReplayView {
  return { camera, pan: 0, tilt: 0, zoom: 1 };
}

const clamp = (x: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, x));

/** Keep a low camera above the asphalt and a close one outside the body. */
export function adjustView(
  view: ReplayView,
  turn: number,
  rise: number,
  magnify: number,
): ReplayView {
  const { camera } = view;
  if (camera === "onboard") return view;
  const overhead = camera === "overhead";
  const rear = camera === "rear";
  const pan = view.pan + turn;
  return {
    camera,
    pan: pan - 360 * Math.round(pan / 360),
    // Overhead starts at the zenith. Crossing it inverts the horizon.
    tilt: clamp(
      view.tilt + rise,
      overhead ? -80 : rear ? -55 : -13,
      overhead ? 0 : rear ? 65 : 73,
    ),
    zoom: clamp(
      view.zoom * magnify,
      overhead ? 0.5 : rear ? 0.65 : 0.28,
      overhead ? 3.75 : rear ? 3 : 1.85,
    ),
  };
}

export function initialView(params: URLSearchParams) {
  const view = preset(
    cameras.find((c) => c.value === params.get("camera"))?.value ?? "chase",
  );
  const parts = params.get("orbit")?.split(",").map(Number);
  if (
    !parts ||
    parts.length !== 3 ||
    !parts.every(Number.isFinite) ||
    parts[2] <= 0
  )
    return view;
  return adjustView(view, parts[0], parts[1], parts[2]);
}

export function orbitParam({ pan, tilt, zoom }: ReplayView) {
  if (!pan && !tilt && zoom === 1) return null;
  return [pan, tilt, zoom].map((n) => Number(n.toFixed(3))).join(",");
}
