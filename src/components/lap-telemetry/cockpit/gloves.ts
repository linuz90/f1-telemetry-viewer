import * as T from "three";

// Cross-sections in wheel space (mm), running from cuff to fingertips.
// The last component tilts the section as the cloth bends over the grip.
type Section = [
  x: number,
  y: number,
  z: number,
  rx: number,
  ry: number,
  tilt: number,
];

const SLICES = 40;

function gloveShape(sections: Section[]) {
  const pos: number[] = [],
    uv: number[] = [],
    indices: number[] = [];
  const rows = (sections.length - 1) * 3;
  for (let i = 0; i <= SLICES; i++) {
    const a = 2 * Math.PI * (i / SLICES - 0.25);
    const line = new T.CatmullRomCurve3(
      sections.map(([x, y, z, rx, ry, tilt]) =>
        new T.Vector3(
          x + rx * Math.cos(a),
          y + ry * Math.sin(a),
          z + tilt * Math.sin(a),
        ).multiplyScalar(0.001),
      ),
    );
    line.getPoints(rows).forEach((p, j) => {
      const k = pos.length / 3,
        prev = k - (rows + 1);
      pos.push(p.x, p.y, p.z);
      uv.push(i / SLICES, j / rows);
      if (i && j) indices.push(prev - 1, prev, k, prev - 1, k, k - 1);
    });
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
  geo.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  // UVs wrap at the little finger. The two sides of the seam share a normal.
  const normals = geo.attributes.normal;
  const n = new T.Vector3(),
    other = new T.Vector3();
  for (let i = 0; i <= rows; i++) {
    const end = i + SLICES * (rows + 1);
    n.fromBufferAttribute(normals, i)
      .add(other.fromBufferAttribute(normals, end))
      .normalize();
    normals.setXYZ(i, n.x, n.y, n.z);
    normals.setXYZ(end, n.x, n.y, n.z);
  }
  return geo;
}

function gloveCloth(red: string) {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 384;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#202126";
  ctx.fillRect(0, 0, 512, 384);
  // Light fabric arches over the knuckles, with dark suede towards the palm.
  const panel = new Path2D(
    "M64 0 H374 Q378 93 333 142 L257 211 Q206 239 138 226 Q87 192 64 0 Z",
  );
  ctx.fillStyle = "#a4a4ab";
  ctx.fill(panel);
  ctx.strokeStyle = "#070709";
  ctx.lineWidth = 10;
  ctx.stroke(panel);
  ctx.strokeStyle = "#87878b";
  ctx.lineWidth = 2;
  ctx.setLineDash([5, 4]);
  ctx.stroke(panel);
  ctx.setLineDash([]);
  // Curved padding channels follow the fingers across the knuckle panel.
  ctx.strokeStyle = "#686870";
  ctx.lineWidth = 3;
  for (let i = 0; i < 3; i++) {
    const x = 188 + 39 * i;
    ctx.beginPath();
    ctx.moveTo(x, 64);
    ctx.quadraticCurveTo(x - 14, 126, x + 8, 173);
    ctx.stroke();
  }
  ctx.fillStyle = red;
  ctx.fill(new Path2D("M117 159 L302 109 L293 131 L121 177 Z"));
  ctx.fillStyle = "#33343a";
  ctx.fillRect(0, 246, 512, 83);
  ctx.fillStyle = "#121214";
  ctx.fillRect(0, 250, 512, 74);
  ctx.fillStyle = red;
  ctx.fillRect(0, 326, 512, 7);
  ctx.fillStyle = "#d7d7da";
  ctx.fillRect(0, 340, 512, 3);
  // An understated knit on the fabric, filtered out at a distance.
  ctx.fillStyle = "rgba(8,8,11,0.14)";
  for (let y = 0; y < 384; y += 3) {
    for (let x = 0; x < 512; x += 4) ctx.fillRect(x + (y % 4), y, 2, 1);
  }
  const texture = new T.CanvasTexture(c);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  return new T.MeshStandardMaterial({
    map: texture,
    roughness: 0.88,
  });
}

export function addGloves(car: T.Group, rim: T.Group, red: string) {
  const suit = new T.MeshStandardMaterial({
    color: "#24252b",
    roughness: 0.88,
  });
  const hand = new T.Group();
  const cloth = gloveCloth(red);
  const palm = gloveShape([
    [156, -45, 115, 28, 26, 13],
    [156, -47, 120, 40, 38, 19],
    [156, -46, 117, 41, 39, 19],
    [156, -39, 102, 39, 37, 18],
    [156, -33, 90, 35, 34, 16],
    [157, -30, 84, 36, 35, 16],
    [157, -23, 67, 33, 32, 14],
    [162, -13, 49, 33, 39, 12],
    [166, -3, 32, 32, 47, 10],
    [171, 0, 17, 28, 47, 6],
    [174, 2, 2, 22, 47, 3],
    [169, 2, -10, 19, 43, 0],
    [163, 3, -17, 13, 35, 0],
    [162, 3, -19, 0, 0, 0],
  ]);
  // The thumb hooks into the gap below the switch cluster. The four fingers
  // curl the other way, behind the rim, leaving their tips inside the grip.
  const thumb = gloveShape([
    [154, -19, 60, 8, 12, 5],
    [143, -9, 52, 17, 19, 5],
    [133, -2, 44, 16, 20, 3],
    [122, 6, 37, 14, 17, 3],
    [118, 15, 31, 12, 15, 2],
    [118, 21, 26, 11, 12, 0],
    [118, 23, 23, 8, 9, 0],
    [118, 24, 20, 0, 0, 0],
  ]);
  const suede: number[] = [];
  const color = new T.Color();
  for (let i = 0; i < thumb.attributes.uv.count; i++) {
    const t = thumb.attributes.uv.getY(i);
    const ink = t < 0.44 ? 0x34343b : t < 0.78 ? 0x898990 : 0x4b4b52;
    color.set(ink).toArray(suede, suede.length);
  }
  thumb.setAttribute("color", new T.Float32BufferAttribute(suede, 3));
  hand.add(
    new T.Mesh(
      thumb,
      new T.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.88,
      }),
    ),
  );
  for (let i = 0; i < 4; i++) {
    const y = 0.034 - 0.021 * i;
    const finger = new T.CatmullRomCurve3([
      new T.Vector3(0.176, y, 0.008),
      new T.Vector3(0.17, y, -0.016),
      new T.Vector3(0.149, y, -0.026),
      new T.Vector3(0.13, y, -0.016),
      new T.Vector3(0.147, y, 0.002),
    ]);
    hand.add(new T.Mesh(new T.TubeGeometry(finger, 16, 0.0105, 10), suit));
  }
  const sleeves = [-1, 1].map((side) => {
    const glove = hand.clone();
    const skin = palm.clone();
    const mitt = new T.Mesh(skin, cloth);
    mitt.userData.moves = true;
    glove.add(mitt);
    glove.scale.x = side;
    rim.add(glove);
    const sleeve = new T.Mesh(
      new T.CylinderGeometry(0.034, 0.055, 1, 24),
      suit,
    );
    sleeve.userData.moves = true;
    car.add(sleeve);
    return {
      side,
      sleeve,
      skin,
      elbow: new T.Vector3(side * 0.145, 0.44, -0.457),
    };
  });
  const down = new T.Vector3(0, -1, 0),
    wrist = new T.Vector3();
  const pivot = new T.Vector3(0.157, -0.015, 0.05);
  const rest = new T.Vector3(0, -0.45, 1).normalize();
  const axis = new T.Vector3(),
    point = new T.Vector3(),
    normal = new T.Vector3();
  const bend = new T.Quaternion(),
    inverse = new T.Quaternion(),
    rotation = new T.Quaternion();
  const { position, normal: normals, uv } = palm.attributes;
  const rows = position.count / (SLICES + 1);
  let lastSteer: number | undefined;
  return (steer: number) => {
    if (steer === lastSteer) return;
    lastSteer = steer;
    // At full lock the outside arm comes up as the hands cross.
    const lift = 0.14 * T.MathUtils.smoothstep(Math.abs(steer), 0.68, 1);
    inverse.copy(rim.quaternion).invert();
    for (const { side, sleeve, skin, elbow } of sleeves) {
      elbow.y = 0.44 - side * Math.sign(steer) * lift;
      wrist.copy(pivot);
      wrist.x *= side;
      wrist.applyQuaternion(rim.quaternion).add(rim.position);
      axis.subVectors(elbow, wrist).normalize();
      wrist.addScaledVector(axis, 0.04);
      sleeve.position.lerpVectors(elbow, wrist, 0.5);
      sleeve.scale.y = wrist.distanceTo(elbow);
      sleeve.quaternion.setFromUnitVectors(down, axis);

      // Bend the cuff towards the elbow in the mirrored wheel coordinates.
      // Blend into a fixed palm, keeping fingers and thumbs on the grips.
      axis.applyQuaternion(inverse);
      axis.x *= side;
      bend.setFromUnitVectors(rest, axis);
      const dst = skin.attributes;
      // Rotate each cross-section as a unit. Interpolating individual
      // vertices would narrow the wrist when the wheel reaches full lock.
      for (let row = 0; row < rows; row++) {
        const grip = T.MathUtils.smoothstep(uv.getY(row), 0.3, 0.59);
        if (grip === 1) break;
        rotation.identity().slerp(bend, 1 - grip);
        for (let i = row; i < position.count; i += rows) {
          point
            .fromBufferAttribute(position, i)
            .sub(pivot)
            .applyQuaternion(rotation)
            .add(pivot);
          dst.position.setXYZ(i, point.x, point.y, point.z);
          normal.fromBufferAttribute(normals, i).applyQuaternion(rotation);
          dst.normal.setXYZ(i, normal.x, normal.y, normal.z);
        }
      }
      dst.position.needsUpdate = dst.normal.needsUpdate = true;
    }
  };
}
