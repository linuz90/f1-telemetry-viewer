import { f1Driver } from "./car";
import { f1Shell } from "./ghostBody";
import { dallaraDriver, dallaraShell, spokes, mirror } from "./dallara";
import { gameWheel, xapWheel } from "./wheel";

/** The coach selects one model for the entire replay, including the ghost. */
export const DESIGNS = {
  f1: {
    driver: f1Driver,
    cockpitOnly: false,
    shell: f1Shell,
    mirror: { x: 0.609, y: 0.693, z: -1.228, width: 0.253, height: 0.052 },
    spokes: () => [],
    wheel: gameWheel,
  },
  dallara: {
    driver: dallaraDriver,
    cockpitOnly: true,
    shell: dallaraShell,
    mirror,
    spokes,
    wheel: xapWheel,
  },
};
export type CarDesign = (typeof DESIGNS)[keyof typeof DESIGNS];
