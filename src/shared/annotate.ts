import { gameAccuracy } from "./accuracy.ts";
import { judgeMove, winPercent, type Evaluation, type Judgement } from "./classify.ts";
import type { Color, Game } from "./game.ts";

/** What the analysis has for one position: its evaluation and the engine's move (UCI). */
export interface AnalysedPosition {
  readonly eval: Evaluation;
  readonly best: string | null;
}

/** What Stockfish says about one move of the game. */
export interface MoveAnnotation {
  /** Evaluation after the move, from White's point of view; null until that position is analysed. */
  readonly eval: Evaluation | null;
  /** Whether the move is the engine's first choice; null until the position before is analysed. */
  readonly top: boolean | null;
  /** Inaccuracy, mistake or blunder; null if none or if either position is not analysed yet. */
  readonly judgement: Judgement | null;
  /** The engine's first choice (UCI) in the position before, given only for judged moves. */
  readonly best: string | null;
}

/**
 * Annotates every move from the positions analysed so far (`positions[ply]` is the position
 * after `ply`; index 0 is the start). Index i of the result is ply i + 1.
 */
export function annotateGame(game: Game, positions: readonly (AnalysedPosition | null)[]): MoveAnnotation[] {
  return game.plies.map((move) => {
    const before = positions[move.ply - 1] ?? null;
    const after = positions[move.ply] ?? null;
    const top = before && before.best !== null ? before.best === move.uci : null;
    const judgement =
      before && after
        ? judgeMove({ mover: move.color, before: before.eval, after: after.eval, playedBest: top === true })
        : null;
    return { eval: after?.eval ?? null, top, judgement, best: judgement ? (before?.best ?? null) : null };
  });
}

/** How many of a player's moves got each mark. */
export type ErrorCounts = Readonly<Record<Judgement, number>>;

export function countErrors(game: Game, annotations: readonly MoveAnnotation[], color: Color): ErrorCounts {
  const counts = { inaccuracy: 0, mistake: 0, blunder: 0 };
  annotations.forEach((note, index) => {
    if (note.judgement && game.plies[index]!.color === color) counts[note.judgement] += 1;
  });
  return counts;
}

/** What the games list shows of a game's analysis. */
export interface GameReview {
  /** Positions analysed, out of the game's plies plus the start. */
  readonly done: number;
  readonly white: ErrorCounts;
  readonly black: ErrorCounts;
  /** Each player's accuracy (0-100), once every position is analysed. */
  readonly accuracy: Readonly<Record<Color, number | null>> | null;
  /** The best winning chances (0-100) each player held for a while, once every position is analysed. */
  readonly bestChances: Readonly<Record<Color, number>> | null;
}

/** Two moves of each player: an advantage gone on the next move was hardly one. */
const HELD_POSITIONS = 4;

function bestHeld(chances: readonly number[]): number {
  let best = 0;
  for (let end = HELD_POSITIONS; end <= chances.length; end++) {
    best = Math.max(best, Math.min(...chances.slice(end - HELD_POSITIONS, end)));
  }
  return best;
}

export function reviewGame(game: Game, positions: readonly (AnalysedPosition | null)[]): GameReview {
  const annotations = annotateGame(game, positions);
  const analysed = positions.filter((position) => position !== null);
  const evaluations = analysed.length === positions.length ? analysed.map((position) => position.eval) : null;
  const white = evaluations?.map(winPercent);
  return {
    done: analysed.length,
    white: countErrors(game, annotations, "white"),
    black: countErrors(game, annotations, "black"),
    accuracy: evaluations && gameAccuracy(evaluations, game.plies[0]?.color),
    bestChances: white ? { white: bestHeld(white), black: bestHeld(white.map((chances) => 100 - chances)) } : null,
  };
}
