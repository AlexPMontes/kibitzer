import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { shapesFrom } from "./shapes.ts";

/** Outline of a turned piece, as [radius, height] in squares, from the bottom up. */
type Profile = readonly (readonly [number, number])[];

const foot = (r: number): Profile => [
  [0, 0],
  [r, 0],
  [r, 0.07],
  [r * 0.93, 0.11],
  [r * 0.93, 0.15],
  [r * 0.7, 0.22],
];

function turned(profile: Profile): THREE.BufferGeometry {
  const curve = profile.map(([r, y]) => new THREE.Vector2(r, y));
  return new THREE.LatheGeometry(curve, 40).toNonIndexed();
}

/** Points of a ball of radius `r` centred at height `y`, to end a profile with. */
function ball(r: number, y: number, from = -0.9): Profile {
  return Array.from({ length: 13 }, (_, i) => {
    const angle = from + ((Math.PI / 2 - from) * i) / 12;
    return [Math.max(0, r * Math.cos(angle)), y + r * Math.sin(angle)] as const;
  });
}

function box(w: number, h: number, d: number, x: number, y: number, z: number, turn = 0): THREE.BufferGeometry {
  return new THREE.BoxGeometry(w, h, d).rotateY(turn).translate(x, y, z).toNonIndexed();
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  for (const part of parts) part.deleteAttribute("uv");
  const merged = mergeGeometries(parts);
  if (!merged) throw new Error("Could not merge a piece");
  return merged;
}

const pawn = () =>
  merge([turned([...foot(0.29), [0.12, 0.34], [0.09, 0.5], [0.17, 0.54], [0.17, 0.57], ...ball(0.165, 0.71)])]);

function rook(): THREE.BufferGeometry {
  const body = turned([
    ...foot(0.33),
    [0.2, 0.32],
    [0.18, 0.62],
    [0.26, 0.7],
    [0.27, 0.86],
    [0.19, 0.86],
    [0.19, 0.78],
    [0, 0.78],
  ]);
  const teeth = Array.from({ length: 6 }, (_, i) => {
    const angle = (i / 6) * Math.PI * 2;
    return box(0.08, 0.1, 0.15, Math.cos(angle) * 0.23, 0.9, Math.sin(angle) * 0.23, -angle);
  });
  return merge([body, ...teeth]);
}

const bishop = () =>
  merge([
    turned([
      ...foot(0.32),
      [0.14, 0.38],
      [0.1, 0.68],
      [0.2, 0.73],
      [0.2, 0.76],
      [0.12, 0.79],
      [0.18, 0.88],
      [0.18, 0.96],
      [0.12, 1.08],
      [0.045, 1.17],
      ...ball(0.055, 1.21),
    ]),
  ]);

function queen(): THREE.BufferGeometry {
  const body = turned([
    ...foot(0.36),
    [0.17, 0.42],
    [0.12, 0.84],
    [0.22, 0.9],
    [0.22, 0.94],
    [0.13, 0.97],
    [0.17, 1.12],
    [0.25, 1.26],
    [0.2, 1.27],
    [0.12, 1.3],
    ...ball(0.075, 1.36),
  ]);
  const crown = Array.from({ length: 8 }, (_, i) => {
    const angle = (i / 8) * Math.PI * 2;
    return new THREE.SphereGeometry(0.045, 12, 10)
      .translate(Math.cos(angle) * 0.23, 1.28, Math.sin(angle) * 0.23)
      .toNonIndexed();
  });
  return merge([body, ...crown]);
}

const king = () =>
  merge([
    turned([
      ...foot(0.37),
      [0.18, 0.44],
      [0.13, 0.92],
      [0.24, 0.98],
      [0.24, 1.02],
      [0.14, 1.05],
      [0.18, 1.22],
      [0.24, 1.36],
      [0.14, 1.42],
      [0, 1.45],
    ]),
    box(0.075, 0.27, 0.075, 0, 1.55, 0),
    box(0.21, 0.075, 0.075, 0, 1.57, 0),
  ]);

/** The knight is the one of the logo, cut out of a thick board. */
function knight(): THREE.BufferGeometry {
  const relief = (id: string, depth: number) => {
    const geometry = new THREE.ExtrudeGeometry(shapesFrom(id), {
      depth,
      bevelEnabled: true,
      bevelSize: 1.6,
      bevelThickness: 2.6,
      bevelOffset: -1.2,
      bevelSegments: 4,
      curveSegments: 16,
    });
    return geometry.translate(-31, 0, -depth / 2);
  };
  const scale = 0.0146;
  const head = [relief("head", 11), relief("mane", 14)].map((part) =>
    part.scale(scale, scale, scale).translate(0, 0.17, 0),
  );
  const eyes = [-1, 1].map((side) =>
    new THREE.SphereGeometry(0.035, 12, 10).translate(0.07, 0.74, side * 0.115).toNonIndexed(),
  );
  return merge([
    turned([...foot(0.33), [0, 0.22]]),
    ...head.map((part) => (part.index ? part.toNonIndexed() : part)),
    ...eyes,
  ]);
}

export function pieceGeometries(): Record<string, THREE.BufferGeometry> {
  return { p: pawn(), n: knight(), b: bishop(), r: rook(), q: queen(), k: king() };
}
