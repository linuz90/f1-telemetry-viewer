import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { addGloves } from "./gloves";
import type { CoachFrame } from "../../../analysis/lapCoach";

function instrumentTexture(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  return { ctx, map };
}

// The upper shoulders carry the switches. Recesses below them leave room
// for the thumbs between the grips and the carbon faceplate.
function faceplate() {
  const outline = [
    [0, 80],
    [74, 80],
    [124, 73],
    [139, 68],
    [147, 56],
    [145, 47],
    [112, 41],
    [104, 31],
    [100, 4],
    [101, -31],
    [126, -51],
    [123, -66],
    [76, -76],
    [0, -76],
  ];
  const points = [
    ...outline.map(([x, y]) => new T.Vector2(x, y)),
    ...outline
      .slice(1, -1)
      .reverse()
      .map(([x, y]) => new T.Vector2(-x, y)),
  ];
  const body = new T.ExtrudeGeometry(new T.Shape(points), {
    depth: 32,
    bevelSegments: 4,
    bevelThickness: 5,
    bevelSize: 4,
  });
  const { ctx, map } = instrumentTexture(32, 32);
  ctx.fillStyle = "#26282c";
  ctx.fillRect(0, 0, 32, 32);
  ctx.fillStyle = "#35383e";
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 4; j++) {
      if ((i + j) % 4 < 2) ctx.fillRect(i * 8, j * 8, 8, 8);
    }
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.repeat.setScalar(1 / 7);
  return new T.Mesh(body, new T.MeshStandardMaterial({ map, roughness: 0.4 }));
}

function rotaryScale() {
  const { ctx, map } = instrumentTexture(128, 128);
  ctx.fillStyle = "#0d0e10";
  ctx.fillRect(0, 0, 128, 128);
  ctx.translate(64, 64);
  for (let i = 0; i < 24; i++) {
    ctx.fillStyle = i % 3 === 0 ? "#f5f5f6" : "#949497";
    ctx.fillRect(-2, -62, 4, i % 3 === 0 ? 13 : 7);
    ctx.rotate(Math.PI / 12);
  }
  return new T.MeshBasicMaterial({ map });
}

// Keep the instruments on one small texture. Pausing does not repaint it.
function addDisplay(panel: T.Group) {
  const { ctx, map } = instrumentTexture(288, 224);
  const display = new T.Mesh(
    new T.PlaneGeometry(144, 112),
    new T.MeshBasicMaterial({ map }),
  );
  display.position.set(0, 9, 24);
  panel.add(display);
  let lastGear = -2,
    lastRpm = -1,
    lastLights = -1,
    lastCharge: number | null = null;
  return ({ gear, rpm, battery }: CoachFrame) => {
    // Keep the tiny digits stable between hundreds, but let each shift
    // light switch at its own threshold on the 9–12k tachometer.
    const revs = Math.round(rpm / 100) * 100;
    const lights = T.MathUtils.clamp(Math.round((rpm - 9000) / 200), 0, 15);
    const charge = battery === null ? null : Math.round(battery * 20);
    if (
      gear === lastGear &&
      revs === lastRpm &&
      charge === lastCharge &&
      lights === lastLights
    )
      return;
    lastGear = gear;
    lastRpm = revs;
    lastCharge = charge;
    lastLights = lights;
    ctx.fillStyle = "#090a0d";
    ctx.fillRect(0, 0, 288, 224);
    for (let i = 0; i < 15; i++) {
      ctx.fillStyle =
        i >= lights
          ? "#2a2b30"
          : i < 5
            ? "#6ded9b"
            : i < 10
              ? "#ff5960"
              : "#988bff";
      ctx.beginPath();
      ctx.arc(32 + i * 16, 13, 5.3, 0, 2 * Math.PI);
      ctx.fill();
    }
    ctx.fillStyle = "#171c1f";
    ctx.fillRect(5, 32, 278, 186);
    ctx.textAlign = "center";
    ctx.fillStyle = "#f1f2eb";
    ctx.font = "bold 80px system-ui";
    ctx.fillText(gear < 0 ? "R" : String(gear || "N"), 144, 134);
    if (revs > 0) {
      ctx.fillStyle = "#b6c8c0";
      ctx.font = "bold 23px monospace";
      ctx.fillText(String(revs), 124, 64);
      ctx.fillStyle = "#859692";
      ctx.font = "bold 16px system-ui";
      ctx.fillText("RPM", 185, 63);
    }
    if (charge !== null) {
      ctx.fillStyle = "#a1aaa8";
      ctx.font = "bold 16px system-ui";
      ctx.fillText("ERS", 36, 184);
      for (let i = 0; i < 20; i++) {
        ctx.fillStyle = i < charge ? "#82d9af" : "#394246";
        ctx.fillRect(61 + i * 10.5, 174, 8.5, 10);
      }
    }
    map.needsUpdate = true;
  };
}

export function addWheel(car: T.Group, brand: string) {
  const rim = new T.Group();
  rim.userData.moves = true;
  rim.position.set(0, 0.738, -0.872);
  rim.rotation.x = -0.32;
  car.add(rim);
  // Fabrication dimensions below are in millimetres. Rotate everything about
  // the steering column, including the driver's contact points on each grip.
  const panel = new T.Group();
  panel.scale.setScalar(0.001);
  rim.add(panel);
  const plate = faceplate();
  plate.position.z = -19;
  panel.add(plate);
  const rubber = new T.MeshStandardMaterial({
    color: "#16171a",
    roughness: 0.78,
  });
  const black = new T.MeshStandardMaterial({
    color: "#0a0b0d",
    roughness: 0.45,
  });
  const metal = new T.MeshStandardMaterial({
    color: "#b8bdc2",
    metalness: 0.9,
    roughness: 0.32,
  });
  const red = new T.MeshStandardMaterial({
    color: brand,
    emissive: 0x260000,
    roughness: 0.35,
  });
  const gold = new T.MeshStandardMaterial({
    color: "#e6b645",
    emissive: 0x331c03,
    roughness: 0.35,
  });
  const dial = rotaryScale();
  function part(
    geometry: T.BufferGeometry,
    mat: T.Material,
    x: number,
    y: number,
    z: number,
  ) {
    const mesh = new T.Mesh(geometry, mat);
    mesh.position.set(x, y, z);
    panel.add(mesh);
    return mesh;
  }
  function disc(
    x: number,
    y: number,
    z: number,
    r: number,
    h: number,
    ink: T.Material,
  ) {
    const cap = new T.CylinderGeometry(r, r + 0.6, h, 24);
    part(cap, ink, x, y, z).rotation.x = Math.PI / 2;
  }
  part(new RoundedBoxGeometry(154, 123, 12, 3, 6), black, 0, 9, 17);
  for (const s of [-1, 1]) {
    // The shift paddle sits behind the fingers and the thumb opening.
    part(
      new RoundedBoxGeometry(53, 92, 7, 3, 3),
      rubber,
      s * 122,
      0,
      -38,
    ).rotation.z = -s * 0.08;
    const grip = new T.CatmullRomCurve3([
      new T.Vector3(s * 103, -58, 0),
      new T.Vector3(s * 145, -48, 0),
      new T.Vector3(s * 149, 8, 0),
      new T.Vector3(s * 140, 53, 0),
      new T.Vector3(s * 122, 57, 0),
    ]);
    part(new T.TubeGeometry(grip, 32, 15, 12), rubber, 0, 0, 0);
    for (const [x, y, mat] of [
      [92, 48, metal],
      [124, 57, s === 1 ? red : gold],
      [90, 21, s === 1 ? gold : red],
    ] as const) {
      disc(s * x, y, 20, 10, 5, black);
      disc(s * x, y, 24, 6.6, 5, mat);
      if (mat !== metal) continue;
      part(new RoundedBoxGeometry(7, 1.5, 1, 1, 0.4), black, s * x, y, 26.5);
      if (s > 0)
        part(new RoundedBoxGeometry(1.5, 7, 1, 1, 0.4), black, s * x, y, 26.5);
    }
    for (const y of [65, -51]) {
      disc(s * 81, y, 18, 3.3, 1.5, metal);
      disc(s * 81, y, 19, 1.6, 1, black);
    }
    part(new T.CircleGeometry(18, 36), dial, s * 86, -13, 19);
    disc(s * 86, -13, 24, 12, 10, rubber);
    part(
      new RoundedBoxGeometry(5, 14, 3, 2, 1.5),
      metal,
      s * 86,
      -10,
      30,
    ).rotation.z = s * 0.45;
  }
  const updateGloves = addGloves(car, rim, brand);
  // In place from the start: the car's shading is baked before any frame.
  updateGloves(0);
  const updateDisplay = addDisplay(panel);
  return (frame: CoachFrame) => {
    rim.rotation.z = -frame.car.steer * Math.PI;
    updateGloves(frame.car.steer);
    updateDisplay(frame);
  };
}
