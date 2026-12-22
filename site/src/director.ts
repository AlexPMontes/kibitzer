import { sample, type Track } from "./timeline.ts";

/**
 * Where the camera is along the story. It turns around a point (x, y, z): angles in degrees.
 * `side` is how far right of the middle the board sits, and `down` how far below on a phone, in
 * fractions of the screen: the text goes in the space left.
 */
const SHOTS = [
  { at: 0, turn: 0, height: 12, distance: 15.6, x: 0, y: 1.9, z: 0, side: 0, down: 0 }, // The title
  { at: 1.3, turn: 24, height: 33, distance: 18, x: 0, y: 0.9, z: 0, side: 0.17, down: 0.09 }, // The game
  { at: 4.1, turn: 14, height: 40, distance: 17.5, x: 0, y: 0.7, z: 0, side: 0.17, down: 0.09 },
  { at: 4.7, turn: -14, height: 23, distance: 11.5, x: -1.2, y: 1.9, z: -2.6, side: 0.17, down: 0.09 }, // The mistake
  { at: 5.1, turn: -14, height: 23, distance: 11.5, x: -1.2, y: 1.9, z: -2.6, side: 0.17, down: 0.09 },
  { at: 5.8, turn: -10, height: 46, distance: 17, x: 0, y: 0.3, z: 0, side: 0.17, down: 0.19 }, // The chat
  { at: 9, turn: -4, height: 46, distance: 17, x: 0, y: 0.3, z: 0, side: 0.17, down: 0.19 },
  { at: 11.5, turn: -20, height: 25, distance: 15, x: 0, y: 0.7, z: -0.8, side: 0.17, down: 0.09 }, // The mate
  { at: 12.3, turn: -10, height: 42, distance: 16.5, x: 0, y: 0.4, z: -0.4, side: 0.17, down: 0.19 }, // The lesson
  { at: 13.3, turn: -8, height: 42, distance: 16.5, x: 0, y: 0.4, z: -0.4, side: 0.17, down: 0.19 },
  { at: 14, turn: 0, height: 62, distance: 15, x: 0, y: 0, z: 0, side: 0, down: 0 }, // The app
  { at: 14.7, turn: 0, height: 62, distance: 15, x: 0, y: 0, z: 0, side: 0, down: 0 },
  { at: 15.6, turn: -24, height: 13, distance: 16.5, x: 0, y: 1.9, z: -1, side: 0, down: 0 }, // The end
] as const;

type Shot = Record<Exclude<keyof (typeof SHOTS)[number], "at">, number>;

const track = (key: keyof Shot): Track => SHOTS.map((shot) => [shot.at, shot[key]] as const);
const TRACKS = Object.fromEntries(
  (["turn", "height", "distance", "x", "y", "z", "side", "down"] as const).map((key) => [key, track(key)]),
) as Record<keyof Shot, Track>;

export function shotAt(at: number): Shot {
  return Object.fromEntries(Object.entries(TRACKS).map(([key, points]) => [key, sample(points, at)])) as Shot;
}

/** How far up the watcher is, in squares. */
export const RISE: Track = [
  [0, 0],
  [1.3, -1.2],
  [4, -1.6],
  [4.7, 0.25],
  [5.1, 0.25],
  [5.8, -0.6],
  [15, -0.6],
  [15.5, 0],
];

/** On a phone the text is above the board: the watcher ducks to leave it room. */
export const DUCK: Track = [
  [5.1, 0],
  [5.6, -4.4],
  [9, -4.4],
  [9.6, 0.3],
  [11.6, 0.3],
  [12, -4.4],
  [13.3, -4.4],
  [15.4, 0],
];

/** How closed its eye is: 0 is open, 1 the look of the logo. */
export const LID: Track = [
  [4.55, 0],
  [4.85, 1],
];

/** What Claude draws on the board while it answers: arrows between squares, and squares in red. */
export const ARROWS = [
  { from: "c3", to: "b5", color: "#f0605d", show: 6.15, hide: 6.85 },
  { from: "c4", to: "b5", color: "#f0605d", show: 6.25, hide: 6.85 },
  { from: "b8", to: "a6", color: "#4ade80", show: 7.25, hide: 7.7 },
] as const;
export const LESSON = { squares: ["e8", "f8", "h8"], show: 12.75, hide: 13.6 } as const;

/** The parts of the story: where each one has been told, and what the next button calls it. */
export const PARTS = [
  { at: 0, name: "Start" },
  { at: 3.95, name: "The game" },
  { at: 5, name: "The mistake" },
  { at: 6.75, name: "Ask why" },
  { at: 8.65, name: "The better move" },
  { at: 11.7, name: "The end of the game" },
  { at: 13.2, name: "The lesson" },
  { at: 14.5, name: "The app" },
  { at: 15.8, name: "Your turn" },
] as const;
