import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import type { CoachFrame } from "../../../analysis/lapCoach";

// The wheel is only visible on the onboard car. The small screen and rev
// lights share a texture so a shift doesn't need a mesh for each lamp.
export function addWheel(car: T.Group, accent: string) {
  const rim = new T.Group();
  rim.position.set(0, 0.721, -0.85);
  rim.rotation.x = -0.23;
  car.add(rim);
  const carbon = new T.MeshPhongMaterial({
    color: "#131922",
    specular: 0x4a535b,
  });
  const rubber = new T.MeshPhongMaterial({ color: "#222731", shininess: 12 });
  const fabric = new T.MeshPhongMaterial({
    color: "#272e3a",
    specular: 0x2d3740,
    shininess: 11,
  });
  const trim = new T.MeshPhongMaterial({ color: accent });
  const metal = new T.MeshPhongMaterial({ color: "#b1bdc8" });
  function part(
    geometry: T.BufferGeometry,
    mat: T.Material,
    x: number,
    y: number,
    z: number,
  ) {
    const mesh = new T.Mesh(geometry, mat);
    mesh.position.set(x, y, z);
    rim.add(mesh);
    return mesh;
  }
  part(new RoundedBoxGeometry(0.284, 0.158, 0.043, 3, 0.02), carbon, 0, 0, 0);
  part(
    new RoundedBoxGeometry(0.181, 0.137, 0.014, 3, 0.007),
    rubber,
    0,
    0.006,
    0.021,
  );
  const sleeves: { s: number; sleeve: T.Mesh; elbow: T.Vector3 }[] = [];
  for (const s of [-1, 1]) {
    const grip = new T.CatmullRomCurve3([
      new T.Vector3(s * 0.095, -0.062, 0),
      new T.Vector3(s * 0.151, -0.055, 0),
      new T.Vector3(s * 0.155, 0.057, 0),
      new T.Vector3(s * 0.13, 0.073, 0),
      new T.Vector3(s * 0.077, 0.066, 0),
    ]);
    part(new T.TubeGeometry(grip, 32, 0.015, 12), rubber, 0, 0, 0);
    // Knuckles around the outside of each grip, with a tucked thumb and cuff.
    const palm = part(
      new RoundedBoxGeometry(0.065, 0.103, 0.079, 5, 0.032),
      fabric,
      s * 0.169,
      0.003,
      0.008,
    );
    palm.rotation.z = -s * 0.14;
    const thumb = new T.CatmullRomCurve3([
      new T.Vector3(s * 0.162, -0.025, 0.044),
      new T.Vector3(s * 0.148, 0.01, 0.049),
      new T.Vector3(s * 0.144, 0.043, 0.032),
      new T.Vector3(s * 0.149, 0.055, 0.017),
    ]);
    part(new T.TubeGeometry(thumb, 16, 0.014, 10), fabric, 0, 0, 0);
    part(new T.SphereGeometry(0.014, 12, 10), fabric, s * 0.149, 0.055, 0.017);
    part(
      new RoundedBoxGeometry(0.07, 0.089, 0.086, 4, 0.031),
      fabric,
      s * 0.171,
      -0.027,
      0.055,
    ).rotation.x = 0.5;
    // Anchor the sleeves inside the cockpit while each wrist turns with the rim.
    const sleeve = new T.Mesh(
      new T.CylinderGeometry(0.037, 0.057, 1, 24),
      fabric,
    );
    const cuff = new T.Mesh(new T.TorusGeometry(0.04, 0.003, 6, 36), trim);
    cuff.rotation.x = Math.PI / 2;
    cuff.position.y = 0.39;
    sleeve.add(cuff);
    car.add(sleeve);
    sleeves.push({ s, sleeve, elbow: new T.Vector3(s * 0.147, 0.44, -0.457) });
    for (const [i, mat] of [trim, metal, carbon].entries()) {
      const x = s * (0.099 + i * 0.017),
        y = 0.049 - i * 0.01;
      part(
        new T.CylinderGeometry(0.009, 0.01, 0.005, 16),
        rubber,
        x,
        y,
        0.023,
      ).rotation.x = Math.PI / 2;
      part(
        new T.CylinderGeometry(0.006, 0.007, 0.004, 16),
        mat,
        x,
        y,
        0.027,
      ).rotation.x = Math.PI / 2;
    }
    part(
      new T.CylinderGeometry(0.018, 0.019, 0.014, 16),
      rubber,
      s * 0.111,
      -0.013,
      0.027,
    ).rotation.x = Math.PI / 2;
    part(
      new T.TorusGeometry(0.015, 0.002, 6, 24),
      trim,
      s * 0.111,
      -0.013,
      0.034,
    );
    part(
      new RoundedBoxGeometry(0.005, 0.012, 0.004, 1, 0.002),
      metal,
      s * 0.111,
      -0.007,
      0.036,
    );
  }

  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 176;
  const ctx = canvas.getContext("2d")!;
  const screen = new T.CanvasTexture(canvas);
  screen.colorSpace = T.SRGBColorSpace;
  part(
    new T.PlaneGeometry(0.166, 0.114),
    new T.MeshBasicMaterial({ map: screen }),
    0,
    0.006,
    0.029,
  );
  const up = new T.Vector3(0, 1, 0),
    wrist = new T.Vector3();
  let previousGear = -2,
    previousLights = -1;
  return ({ car, gear, rpm }: CoachFrame) => {
    rim.rotation.z = -car.steer * Math.PI;
    // When the hands cross at full lock the outside arm passes above the
    // inside one. Keep the whole steering range visible at hairpins.
    const lift = 0.14 * T.MathUtils.smoothstep(Math.abs(car.steer), 0.68, 1);
    for (const { s, sleeve, elbow } of sleeves) {
      elbow.y = 0.44 - s * Math.sign(car.steer) * lift;
      wrist
        .set(s * 0.171, -0.03, 0.06)
        .applyQuaternion(rim.quaternion)
        .add(rim.position);
      sleeve.position.lerpVectors(elbow, wrist, 0.5);
      sleeve.scale.y = wrist.distanceTo(elbow);
      sleeve.quaternion.setFromUnitVectors(up, wrist.sub(elbow).normalize());
    }
    // A visual 9–12k tachometer. Missing RPM samples leave all LEDs dark.
    const lights = T.MathUtils.clamp(Math.round((rpm - 9000) / 200), 0, 15);
    if (previousGear === gear && previousLights === lights) return;
    previousGear = gear;
    previousLights = lights;
    ctx.fillStyle = "#05080c";
    ctx.fillRect(0, 0, 256, 176);
    for (let i = 0; i < 15; i++) {
      ctx.fillStyle =
        i >= lights
          ? "#222a32"
          : i < 5
            ? "#52e99a"
            : i < 10
              ? "#ff5864"
              : "#86bcff";
      ctx.beginPath();
      ctx.arc(16 + i * 16, 13, 5, 0, 2 * Math.PI);
      ctx.fill();
    }
    ctx.fillStyle = accent;
    ctx.fillRect(8, 29, 240, 3);
    ctx.textAlign = "center";
    ctx.font = "bold 92px system-ui";
    ctx.fillStyle = "#e7f2ff";
    ctx.fillText(gear < 0 ? "R" : String(gear || "N"), 128, 121);
    screen.needsUpdate = true;
  };
}
