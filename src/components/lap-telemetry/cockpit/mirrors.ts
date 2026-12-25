import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

// A single panorama of the circuit behind the car. The two glasses look
// outwards, with a little overlap straight back at the inner ends.
export function addMirrors(
  car: T.Group,
  {
    x: offset,
    y: heightM,
    z: depth,
    width,
    height,
  }: { x: number; y: number; z: number; width: number; height: number },
) {
  const view = new T.WebGLRenderTarget(640, 80, {
    samples: 4,
    type: T.HalfFloatType,
  });
  const camera = new T.PerspectiveCamera(
    14,
    view.width / view.height,
    0.3,
    9000,
  );
  camera.position.set(0, 0.84, 0);
  camera.rotation.set(-0.043, Math.PI, 0, "YXZ");
  car.add(camera);
  const glass = new T.MeshBasicMaterial({
    map: view.texture,
    color: "#c5d4de",
    fog: false,
  });
  // Painted as the nose is.
  const shell = new T.MeshStandardMaterial({
    color: "#c7c7cc",
    roughness: 0.2,
  });
  const trim = new T.MeshStandardMaterial({
    color: "#10141c",
    roughness: 0.4,
  });
  const r = 0.007;
  for (const side of [-1, 1]) {
    const pod = new T.Group();
    pod.scale.x = side;
    pod.position.set(side * offset, heightM, depth);
    pod.rotation.y = -side * 0.31;
    car.add(pod);
    // The painted fairing tapers down to the outside of the black bezel.
    const cap = new RoundedBoxGeometry(
      width + 0.018,
      height + 0.024,
      0.104,
      4,
      0.019,
    );
    const p = cap.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const t = p.getX(i) / width + 0.5;
      p.setY(i, p.getY(i) * (1.08 - 0.28 * t));
      p.setZ(i, p.getZ(i) * (1 - 0.37 * t) - 0.019 * t);
    }
    cap.computeVertexNormals();
    const fairing = new T.Mesh(cap, shell);
    fairing.position.z = -0.054;
    const bezel = new T.Mesh(
      new RoundedBoxGeometry(width + 0.014, height + 0.013, 0.052, 3, 0.009),
      trim,
    );
    bezel.position.z = -0.026;
    const shape = new T.Shape();
    const x = width / 2 - r,
      y = height / 2 - r;
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      shape.absarc(
        i === 0 || i === 3 ? x : -x,
        i < 2 ? y : -y,
        r,
        a,
        a + Math.PI / 2,
        false,
      );
    }
    const face = new T.ShapeGeometry(shape, 4);
    const uv = face.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      // +X in the rear camera points to the car's left. Each pod's local
      // X runs from the cockpit to the tip, even on the mirrored left pod.
      const outward = uv.getX(i) / width + 0.5;
      uv.setXY(
        i,
        0.5 - side * (outward * 0.56 - 0.06),
        uv.getY(i) / height + 0.5,
      );
    }
    const pane = new T.Mesh(face, glass);
    pane.position.z = 0.0007;
    pod.add(fairing, bezel, pane);
  }
  return {
    draw(renderer: T.WebGLRenderer, scene: T.Scene) {
      // Exclude the glass itself from the pass that supplies its texture.
      const previous = renderer.getRenderTarget();
      car.visible = false;
      try {
        renderer.setRenderTarget(view);
        renderer.render(scene, camera);
      } finally {
        renderer.setRenderTarget(previous);
        car.visible = true;
      }
    },
    dispose: () => view.dispose(),
  };
}
