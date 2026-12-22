import game from "./game.json";

/** One position the board goes through. The page is a list of them, and scrolling walks it. */
export interface Step {
  readonly fen: string;
  /** "9...b5"; null at the start. */
  readonly label: string | null;
  readonly eval: string;
  /** White's winning chances, 0-100, as in the app's evaluation bar. */
  readonly white: number;
  /** Ply of the real game, or null while the board shows the move Claude recommends. */
  readonly ply: number | null;
}

export const MISTAKE = game.mistakePly;

export function label(ply: number, san: string): string {
  return `${Math.ceil(ply / 2)}${ply % 2 ? "." : "..."}${san}`;
}

const main: Step[] = [
  { ...game.start, label: null, ply: 0 },
  ...game.moves.map((move, i) => ({ ...move, label: label(i + 1, move.san), ply: i + 1 })),
];
const before = main[MISTAKE - 1]!;
const instead: Step[] = game.instead.map((move, i) => ({ ...move, label: label(MISTAKE + i, move.san), ply: null }));

/**
 * The game up to the mistake, the mistake taken back, the better line played and taken back too,
 * and the game to its end.
 */
export const STEPS: readonly Step[] = [
  ...main.slice(0, MISTAKE + 1),
  { ...before, ply: null },
  ...instead,
  ...instead.slice(0, -1).reverse(),
  { ...before, ply: null },
  ...main.slice(MISTAKE),
];

export const AT_MISTAKE = MISTAKE;
export const AT_LINE_START = MISTAKE + 1;
export const AT_LINE_END = AT_LINE_START + instead.length;
export const AT_BACK = AT_LINE_END + instead.length + 1;
export const AT_END = STEPS.length - 1;

export interface Piece {
  readonly id: number;
  /** FEN letter: "P" is a white pawn, "p" a black one. */
  readonly type: string;
}

/** Labels of the last moves that led to a step, oldest first; `idea` marks the better line. */
export function recentMoves(index: number, count = 4): { label: string; idea: boolean; mark: Mark | null }[] {
  const { ply, fen } = STEPS[index]!;
  // While a line is taken back, the moves still on the board are the ones up to this position.
  const line = instead.slice(0, instead.findIndex((step) => step.fen === fen) + 1);
  const played = ply !== null ? main.slice(1, ply + 1) : line.length > 0 ? line : main.slice(1, MISTAKE);
  return played.slice(-count).map((step) => ({
    label: step.label!,
    idea: step.ply === null,
    mark: step.ply === null ? null : markOf(step.ply),
  }));
}

/** Pieces by square: file + 8 * row, row 0 being the eighth rank as in FEN. */
export type Placement = ReadonlyMap<number, Piece>;

export function readFen(fen: string): Map<number, string> {
  const squares = new Map<number, string>();
  fen.split("/").forEach((rank, row) => {
    let file = 0;
    for (const char of rank) {
      if (char >= "1" && char <= "8") file += Number(char);
      else squares.set(row * 8 + file++, char);
    }
  });
  return squares;
}

const distance = (a: number, b: number) => Math.abs((a % 8) - (b % 8)) + Math.abs((a >> 3) - (b >> 3));

/**
 * Gives every piece the same id through all the steps, by comparing each position with the next: a
 * piece that left a square is the one of its type that turned up in another. It works backwards
 * too, so the board can take moves back. A piece that comes back from being captured gets its old id.
 */
export function track(steps: readonly Pick<Step, "fen">[]): Placement[] {
  let nextId = 0;
  const captured: Piece[] = [];
  const placements: Map<number, Piece>[] = [];
  for (const { fen } of steps) {
    const now = readFen(fen);
    const last = placements.at(-1);
    const placed = new Map<number, Piece>();
    const left = new Map<number, Piece>();
    last?.forEach((piece, square) => {
      if (now.get(square) === piece.type) placed.set(square, piece);
      else left.set(square, piece);
    });
    now.forEach((type, square) => {
      if (placed.has(square)) return;
      const from = [...left].filter(([, piece]) => piece.type === type);
      from.sort(([a], [b]) => distance(a, square) - distance(b, square));
      const moved = from[0];
      if (moved) {
        left.delete(moved[0]);
        placed.set(square, moved[1]);
        return;
      }
      const back = captured.findLastIndex((piece) => piece.type === type);
      placed.set(square, back >= 0 ? captured.splice(back, 1)[0]! : { id: nextId++, type });
    });
    captured.push(...left.values());
    placements.push(placed);
  }
  return placements;
}

/** [scroll, value] points; `scroll` is in screens. */
export type Track = readonly (readonly [number, number])[];

export const smooth = (t: number) => t * t * (3 - 2 * t);
export const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));

/** Value of a track at `at`: held outside its points, eased (or linear) between them. */
export function sample(points: Track, at: number, ease: (t: number) => number = smooth): number {
  let previous = points[0]!;
  for (const point of points) {
    if (at <= point[0]) {
      const span = point[0] - previous[0];
      return span <= 0 ? point[1] : previous[1] + (point[1] - previous[1]) * ease((at - previous[0]) / span);
    }
    previous = point;
  }
  return previous[1];
}

/** Length of the story, in screens of scroll. */
export const LENGTH = 15.8;

const STEP_TRACK: Track = [
  [0.8, 0],
  // It slows down at the moves Stockfish marks: 3...Bg4 and 6...Nf6.
  [1.75, 6],
  [2.15, 6.1],
  [2.95, 12],
  [3.35, 12.1],
  [3.9, AT_MISTAKE - 1],
  [4.2, AT_MISTAKE - 1],
  [4.5, AT_MISTAKE],
  [7.4, AT_MISTAKE],
  [7.65, AT_LINE_START],
  [8.55, AT_LINE_END],
  [8.75, AT_LINE_END],
  [9.15, AT_BACK],
  [9.3, AT_BACK],
  [11.6, AT_END],
];

/** Where the board is at `at` screens of scroll: 3.5 is halfway through the fourth step. */
export const stepAt = (at: number) => sample(STEP_TRACK, at, (t) => t);

/** 0-1 progress of `at` between two points. */
export const between = (at: number, from: number, to: number) => clamp((at - from) / (to - from));

/** "b8" as file + 8 * row. */
export const squareOf = (name: string) => name.charCodeAt(0) - 97 + 8 * (8 - Number(name[1]));

export type Mark = "inaccuracy" | "mistake" | "blunder";

/** The moves of the game that Stockfish marks: at which step, and on which square the piece is. */
export function marksOf(placements: readonly Placement[]): { step: number; square: number; mark: Mark }[] {
  return game.moves.flatMap(({ mark }, i) => {
    if (!mark) return [];
    const ply = i + 1;
    const step = ply <= MISTAKE ? ply : AT_BACK + ply - MISTAKE;
    const before = new Map([...placements[step - 1]!].map(([square, piece]) => [piece.id, square]));
    const moved = [...placements[step]!].find(([square, piece]) => before.get(piece.id) !== square);
    return moved ? [{ step, square: moved[0], mark: mark as Mark }] : [];
  });
}

/** White's winning chances after each ply of the game, for the graph. */
export const GRAPH: readonly number[] = main.map((step) => step.white);
export const markOf = (ply: number) => (game.moves[ply - 1]?.mark ?? null) as Mark | null;
