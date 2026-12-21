import type { CarState } from "./incidentReplay";

type Pose = Pick<CarState, "x" | "z" | "yaw" | "hasRecordedPose">;
type Body = { x: number; z: number; yaw: number };

function measured(pose: Pose | null): pose is Body & Pose {
  return (
    !!pose?.hasRecordedPose &&
    Number.isFinite(pose.x) &&
    Number.isFinite(pose.z) &&
    Number.isFinite(pose.yaw)
  );
}

/**
 * Horizontal clearance between two rectangular footprints in game metres.
 * A zero is overlap of the estimates, never evidence of a collision.
 */
export function estimatedClearance(
  a: Pose | null,
  b: Pose | null,
  size: { lengthM: number; widthM: number },
): number | null {
  if (!measured(a) || !measured(b)) return null;
  const halfLength = size.lengthM / 2;
  const halfWidth = size.widthM / 2;
  let gap = Infinity;
  let separated = false;

  // Express the other car in this car's forward/right axes. Game yaw zero
  // points along +Z. A separating axis can belong to either car.
  function compare(self: Body, other: Body) {
    const dx = other.x - self.x;
    const dz = other.z - self.z;
    const along = dx * Math.sin(self.yaw) + dz * Math.cos(self.yaw);
    const across = dx * Math.cos(self.yaw) - dz * Math.sin(self.yaw);
    const c = Math.cos(other.yaw - self.yaw);
    const s = Math.sin(other.yaw - self.yaw);
    if (
      Math.abs(along) >
        halfLength * (1 + Math.abs(c)) + halfWidth * Math.abs(s) ||
      Math.abs(across) >
        halfWidth * (1 + Math.abs(c)) + halfLength * Math.abs(s)
    )
      separated = true;

    // For disjoint rectangles the closest pair includes at least one
    // corner. A single projected gap would understate diagonal separation.
    for (const l of [-halfLength, halfLength]) {
      for (const w of [-halfWidth, halfWidth]) {
        const forward = Math.abs(along + l * c - w * s) - halfLength;
        const lateral = Math.abs(across + l * s + w * c) - halfWidth;
        gap = Math.min(
          gap,
          Math.hypot(Math.max(0, forward), Math.max(0, lateral)),
        );
      }
    }
  }
  compare(a, b);
  compare(b, a);
  return separated ? gap : 0;
}
