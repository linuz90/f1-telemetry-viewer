import assert from "node:assert/strict";
import test from "node:test";
import {
  sunAzimuth,
  sunElevation,
} from "../src/components/lap-telemetry/cockpit/sun";

const FILMED = 16.3;
/** How far the sun turns between two hours, clockwise on the map. */
const turned = (layout: string, from: number, to: number) => {
  const by = sunAzimuth(layout, to) - sunAzimuth(layout, from);
  return Math.atan2(Math.sin(by), Math.cos(by));
};

test("the sun stands where the onboards show it at 16:18", () => {
  assert.ok(Math.abs(sunElevation("spa", FILMED) - 30) < 0.01);
  assert.ok(Math.abs(sunElevation("miami", FILMED) - 15) < 0.01);
  assert.ok(Math.abs(sunAzimuth("spa", FILMED) - 1.43) < 0.01);
});

test("it crosses the sky the other way south of the equator", () => {
  for (const layout of ["spa", "suzuka", "austin"])
    assert.ok(turned(layout, 14, 16) > 0, layout);
  for (const layout of ["melbourne", "interlagos"])
    assert.ok(turned(layout, 14, 16) < 0, layout);
});

test("it is highest around noon and gone after sunset, everywhere", () => {
  for (const layout of ["spa", "melbourne", "marina-bay", "mexico-city"]) {
    const [early, noon, late, night] = [9, 13, 17, 21.9].map((hour) =>
      sunElevation(layout, hour),
    );
    assert.ok(noon > early && noon > late, layout);
    assert.ok(early > 0 && late > 0 && night < 0, layout);
  }
});

test("a reverse layout has the sun of its circuit", () => {
  assert.equal(
    sunElevation("spielberg-reverse", 15),
    sunElevation("spielberg", 15),
  );
  assert.equal(
    sunAzimuth("zandvoort-reverse", 15),
    sunAzimuth("zandvoort", 15),
  );
});
