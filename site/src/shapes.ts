import * as THREE from "three";
import { SVGLoader } from "three/addons/loaders/SVGLoader.js";
import logo from "../../assets/logo.svg?raw";

/** The logo's shapes in the order they are drawn. The page's knights and the watcher come from it. */
const ORDER = ["farCollar", "head", "mane", "nostril", "coat", "collar", "eyeWhite", "pupil", "lid"] as const;
type ShapeId = (typeof ORDER)[number];

const paths = new SVGLoader().parse(logo).paths;
if (paths.length !== ORDER.length) throw new Error("assets/logo.svg changed: update ORDER in shapes.ts");

/** SVG is 64 units wide with y down; this puts the base of the drawing at y = 0 and y up. */
function flip(shape: THREE.Shape): THREE.Shape {
  const points = shape.getPoints(24).map(({ x, y }) => new THREE.Vector2(x, 62 - y));
  return new THREE.Shape(points);
}

export function shapesFrom(id: string): THREE.Shape[] {
  const path = paths[ORDER.indexOf(id as ShapeId)];
  if (!path) throw new Error(`No shape ${id} in the logo`);
  return path.toShapes().map(flip);
}

export function colorOf(id: ShapeId): THREE.Color {
  return paths[ORDER.indexOf(id)]!.color;
}
