import * as THREE from "three";
import { colorOf, shapesFrom } from "./shapes.ts";
import { clamp } from "./timeline.ts";

export interface Watcher {
  readonly group: THREE.Group;
  /** `closed`: 0 is an open eye, 1 the logo's look. `look`: where the pupil points, -1 to 1. */
  pose(closed: number, look: number): void;
}

const LID_RADIUS = 7.9;
const EYE = new THREE.Vector2(36.4, 38.2);

/** The kibitzer of the logo as a cut-out in layers, big enough to look over the board. */
export function createWatcher(): Watcher {
  const group = new THREE.Group();
  const material = (color: THREE.Color | string) => new THREE.MeshStandardMaterial({ color, roughness: 0.72 });

  const layer = (id: Parameters<typeof colorOf>[0], back: number, front: number, bevelOffset = -0.5) => {
    const geometry = new THREE.ExtrudeGeometry(shapesFrom(id), {
      depth: front - back,
      bevelEnabled: true,
      bevelSize: 0.5,
      bevelThickness: 0.7,
      bevelOffset,
      bevelSegments: 3,
    });
    const mesh = new THREE.Mesh(geometry, material(colorOf(id)));
    mesh.position.z = back;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  layer("farCollar", -11, -7);
  const head = layer("head", -6, 5);
  layer("mane", -7, 6, -0.2);
  layer("nostril", 5, 5.3);
  layer("coat", -12, 9);
  layer("collar", -9, 12);

  // The eye is built in full, so that it can open: the logo only draws what is left of it.
  const flat = (
    geometry: THREE.BufferGeometry,
    color: THREE.Color | string,
    z: number,
    parent: THREE.Object3D = group,
  ) => {
    const mesh = new THREE.Mesh(geometry, material(color));
    mesh.position.z = z;
    parent.add(mesh);
    return mesh;
  };
  const eye = new THREE.Group();
  eye.position.set(EYE.x, EYE.y, 0);
  eye.rotation.z = -0.27;
  group.add(eye);
  flat(new THREE.CircleGeometry(7.4, 48), colorOf("eyeWhite"), 5.9, eye);
  const pupil = flat(new THREE.CircleGeometry(3.9, 40), colorOf("pupil"), 6.0, eye);
  const glint = flat(new THREE.CircleGeometry(1.1, 24), colorOf("eyeWhite"), 6.1, eye);

  // The lid is a piece of head that slides down behind its own edge.
  const lid = new THREE.Group();
  eye.add(lid);
  const cover = new THREE.Mesh(new THREE.CircleGeometry(LID_RADIUS, 48, 0, Math.PI), head.material);
  cover.position.z = 6.2;
  lid.add(cover);
  const edge = new THREE.Mesh(new THREE.CapsuleGeometry(1.25, 15.2, 6, 16), material(colorOf("mane")));
  edge.rotation.z = Math.PI / 2;
  edge.position.z = 6.2;
  lid.add(edge);

  const scale = 0.088;
  group.scale.setScalar(scale);

  return {
    group,
    pose(closed, look) {
      // Open, the lid rests above the eye like a brow; closed, it cuts it in half.
      const y = 8.6 * (1 - closed) + 0.6 * closed;
      lid.position.y = y;
      // Only as tall as the part of the eye it hides, or it would show over the forehead.
      cover.scale.set(1, clamp((LID_RADIUS - y) / LID_RADIUS, 0.001), 1);
      const x = 1.4 + look * 1.8;
      pupil.position.set(x, -1.2 + closed * 0.6, 6.0);
      glint.position.set(x + 1.3, 0.4 - closed * 4, 6.1);
      glint.visible = closed < 0.5;
    },
  };
}
