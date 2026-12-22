import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { pieceGeometries } from "./pieces.ts";
import {
  AT_LINE_START,
  AT_MISTAKE,
  between,
  clamp,
  sample,
  smooth,
  stepAt,
  STEPS,
  track,
  type Track,
} from "./timeline.ts";
import { createWatcher } from "./watcher.ts";

const WHITE_PIECES = "#e6d9bf";
const BLACK_PIECES = "#2f4660";
const LIGHT = "#a9b3c4";
const DARK = "#4d5b74";
const FRAME = "#171c24";

/** Camera around a point: angles in degrees, `side` how far right the board sits (of the screen). */
const CAMERA: Record<"turn" | "height" | "distance" | "x" | "y" | "z" | "side", Track> = {
  turn: [
    [0, 0],
    [1.1, 24],
    [3.7, 14],
    [4.3, -14],
    [5.4, -10],
    [8.3, -4],
    [10.5, 16],
    [11.6, -24],
  ],
  height: [
    [0, 12],
    [1.1, 33],
    [3.7, 40],
    [4.3, 23],
    [5.4, 46],
    [8.3, 46],
    [10.4, 26],
    [11.6, 13],
  ],
  distance: [
    [0, 15.6],
    [1.1, 18],
    [3.7, 17.5],
    [4.3, 11.5],
    [5.4, 17],
    [8.3, 17],
    [10.7, 15.5],
    [11.6, 16.5],
  ],
  x: [
    [0, 0],
    [3.7, 0],
    [4.3, -1.2],
    [5.4, 0],
    [11.6, 0],
  ],
  y: [
    [0, 1.9],
    [1.1, 0.9],
    [3.7, 0.7],
    [4.3, 1.9],
    [5.4, 0.3],
    [10, 0.6],
    [11.6, 1.9],
  ],
  z: [
    [0, 0],
    [3.7, 0],
    [4.3, -2.6],
    [5.4, 0],
    [10.4, -0.8],
    [11.6, -1],
  ],
  side: [
    [0, 0],
    [1.1, 0.17],
    [10.7, 0.17],
    [11.4, 0],
  ],
};

/** Where the camera stays through the game when the visitor asked for no motion. */
const STILL_VIEW = 8.3;

/** The watcher: how far up it is, and how closed its eye. */
const RISE: Track = [
  [0, 0],
  [1.1, -1.2],
  [3.6, -1.6],
  [4.2, 0.25],
  [5.2, -0.6],
  [10.4, -0.6],
  [11.3, 0],
];
/** On a phone the text is above the board: the watcher ducks to leave it room. */
const DUCK: Track = [
  [5.1, 0],
  [5.4, -3.6],
  [8.3, -3.6],
  [8.7, -1],
  [10.6, -1],
  [11.3, 0],
];
const LID: Track = [
  [0, 0],
  [4.15, 0],
  [4.45, 1],
  [10.6, 1],
  [11, 1],
];

const place = (square: number) => new THREE.Vector3((square % 8) - 3.5, 0, (square >> 3) - 3.5);

function boardTexture(): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d")!;
  for (let i = 0; i < 64; i++) {
    context.fillStyle = ((i % 8) + (i >> 3)) % 2 ? DARK : LIGHT;
    context.fillRect(((i % 8) * size) / 8, ((i >> 3) * size) / 8, size / 8, size / 8);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** A flat arrow lying on the board, along +x from 0 to `length`. */
function arrowShape(length: number): THREE.Shape {
  const shape = new THREE.Shape();
  const [w, head, neck] = [0.11, 0.3, length - 0.5];
  shape
    .moveTo(0, w)
    .lineTo(neck, w)
    .lineTo(neck, head)
    .lineTo(length, 0)
    .lineTo(neck, -head)
    .lineTo(neck, -w)
    .lineTo(0, -w);
  return shape;
}

export interface Scene {
  /** Draws the story at `at` screens of scroll. `still`: whole moves only, and the camera does not travel. */
  render(at: number, still: boolean): void;
  resize(width: number, height: number): void;
  /** Where the middle of a square is on screen, in CSS pixels, `up` squares above the board. */
  project(square: number, up: number): { x: number; y: number };
}

export function createScene(canvas: HTMLCanvasElement): Scene {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: "high-performance",
  });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  const scene = new THREE.Scene();
  const environment = new THREE.PMREMGenerator(renderer);
  scene.environment = environment.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.24;
  environment.dispose();

  // One warm lamp over the board, as in a café, and a cold rim from behind.
  const lamp = new THREE.SpotLight("#ffdca4", 560, 40, 0.5, 0.95);
  lamp.position.set(-5, 12, 6);
  lamp.target.position.set(0, 0, -0.6);
  lamp.castShadow = true;
  lamp.shadow.mapSize.set(2048, 2048);
  lamp.shadow.bias = -0.0004;
  lamp.shadow.normalBias = 0.02;
  lamp.shadow.radius = 5;
  lamp.shadow.camera.near = 4;
  lamp.shadow.camera.far = 26;
  const rim = new THREE.DirectionalLight("#7fa2d8", 1.9);
  rim.position.set(6, 5, -9);
  scene.add(lamp, lamp.target, rim);

  const frame = new THREE.Mesh(
    new THREE.BoxGeometry(8.7, 0.42, 8.7),
    new THREE.MeshStandardMaterial({ color: FRAME, roughness: 0.5 }),
  );
  frame.position.y = -0.225;
  const top = new THREE.Mesh(
    new THREE.PlaneGeometry(8, 8).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ map: boardTexture(), roughness: 0.55 }),
  );
  frame.receiveShadow = top.receiveShadow = true;
  scene.add(frame, top);

  const marks = [0, 1].map(() => {
    const mark = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: "#d9ac66", transparent: true, opacity: 0, depthWrite: false }),
    );
    mark.position.y = 0.006;
    scene.add(mark);
    return mark;
  });

  // The better move, b8-a6, as the app draws it.
  const from = place(1);
  const to = place(16);
  const arrow = new THREE.Mesh(
    new THREE.ShapeGeometry(arrowShape(from.distanceTo(to))).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: "#4ade80", transparent: true, opacity: 0, depthWrite: false }),
  );
  arrow.position.set(from.x, 0.02, from.z);
  arrow.rotation.y = -Math.atan2(to.z - from.z, to.x - from.x);
  scene.add(arrow);

  const watcher = createWatcher();
  watcher.group.position.set(-3.1, 0, -6);
  watcher.group.rotation.y = 0.12;
  scene.add(watcher.group);

  const geometries = pieceGeometries();
  const white = new THREE.MeshStandardMaterial({ color: WHITE_PIECES, roughness: 0.42 });
  const black = new THREE.MeshStandardMaterial({ color: BLACK_PIECES, roughness: 0.36 });
  const placements = track(STEPS);
  const squares = placements.map((placed) => new Map([...placed].map(([square, piece]) => [piece.id, square])));
  const meshes = new Map<number, THREE.Mesh>();
  const knights = new Set<number>();
  for (const placed of placements) {
    for (const { id, type } of placed.values()) {
      if (meshes.has(id)) continue;
      const kind = type.toLowerCase();
      const isWhite = type !== kind;
      const mesh = new THREE.Mesh(geometries[kind], isWhite ? white : black);
      if (kind === "n") {
        knights.add(id);
        mesh.rotation.y = isWhite ? 0.75 : -0.55;
      }
      mesh.castShadow = mesh.receiveShadow = true;
      meshes.set(id, mesh);
      scene.add(mesh);
    }
  }

  const camera = new THREE.PerspectiveCamera(34, 1, 0.5, 60);
  const target = new THREE.Vector3();
  let width = 1;
  let height = 1;
  let portrait = false;

  function posePieces(step: number): void {
    const index = Math.min(Math.floor(step), STEPS.length - 2);
    // Each move takes most of its step, then rests a moment.
    const t = smooth(between(step - index, 0.05, 0.8));
    const a = squares[index]!;
    const b = squares[index + 1]!;
    const changed: number[] = [];
    let moving = 0;
    meshes.forEach((mesh, id) => {
      const start = a.get(id);
      const end = b.get(id);
      mesh.visible = start !== undefined || end !== undefined;
      if (!mesh.visible) return;
      mesh.position.copy(place(start ?? end!));
      let size = 1;
      if (start !== undefined && end !== undefined && start !== end) {
        const goal = place(end);
        const hop = knights.has(id) ? 1.25 : 0.28;
        mesh.position.lerp(goal, t).y = Math.sin(Math.PI * t) * hop;
        moving = mesh.position.x;
        changed.push(start, end);
      } else if (end === undefined) size = 1 - between(t, 0.55, 0.95);
      else if (start === undefined) size = between(t, 0.05, 0.45);
      mesh.scale.setScalar(Math.max(size, 0.001));
    });
    marks.forEach((mark, i) => {
      const square = changed[i];
      mark.visible = square !== undefined;
      if (square === undefined) return;
      mark.position.copy(place(square)).y = 0.006;
      mark.material.opacity = 0.5 * clamp(t * 3);
    });
    watcher.pose(sample(LID, current), clamp(moving / 4, -1, 1));
  }

  let current = 0;

  return {
    render(at, still) {
      current = at;
      const step = still ? Math.floor(stepAt(at)) : stepAt(at);
      posePieces(step);

      arrow.material.opacity = 0.85 * between(at, 6.0, 6.25) * (1 - between(at, 6.75, 6.9));
      arrow.visible = arrow.material.opacity > 0 && step >= AT_MISTAKE && step < AT_LINE_START + 1;
      watcher.group.position.y = -0.9 + sample(RISE, at) + (portrait ? sample(DUCK, at) : 0);

      if (still) at = at < 1 ? 0 : at < 11 ? STILL_VIEW : 11.6;
      const turn = THREE.MathUtils.degToRad(sample(CAMERA.turn, at));
      const rise = THREE.MathUtils.degToRad(sample(CAMERA.height, at));
      const distance = sample(CAMERA.distance, at) * (portrait ? 1.7 : Math.max(1, 1.45 / (width / height)));
      target.set(sample(CAMERA.x, at), sample(CAMERA.y, at), sample(CAMERA.z, at));
      camera.position.setFromSphericalCoords(distance, Math.PI / 2 - rise, turn).add(target);
      camera.lookAt(target);
      // Move the picture, not the camera, so the board keeps its perspective beside the text.
      const side = sample(CAMERA.side, at);
      camera.setViewOffset(
        width,
        height,
        portrait ? 0 : -side * width,
        portrait ? -side * 0.55 * height : 0,
        width,
        height,
      );
      renderer.render(scene, camera);
    },
    resize(w, h) {
      width = w;
      height = h;
      portrait = w / h < 0.9;
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    },
    project(square, up) {
      const point = place(square).setY(up).project(camera);
      return { x: ((point.x + 1) / 2) * width, y: ((1 - point.y) / 2) * height };
    },
  };
}
