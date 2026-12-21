import { judgeMove, type Evaluation, type Judgement } from "./classify.ts";
import type { Game } from "./game.ts";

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
        ? judgeMove({
            mover: move.color,
            before: before.eval,
            after: after.eval,
            playedBest: top === true,
          })
        : null;
    return {
      eval: after?.eval ?? null,
      top,
      judgement,
      best: judgement ? (before?.best ?? null) : null,
    };
  });
}
