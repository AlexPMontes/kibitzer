import type { Color } from "./game.ts";

/**
 * Move classification from the engine's evaluations, following lichess's rules (lila,
 * modules/analyse Advice.scala): the loss in winning chances for the player who moved, with
 * separate rules when a forced mate appears or disappears.
 */

/** An evaluation from White's point of view. */
export type Evaluation =
  /** Centipawns: positive is good for White. */
  | { readonly kind: "cp"; readonly cp: number }
  /** Forced mate in `moves`: positive if White mates, negative if Black mates. Never 0. */
  | { readonly kind: "mate"; readonly moves: number }
  /** The game is over in this position: checkmate (with its winner) or a draw (winner null). */
  | { readonly kind: "over"; readonly winner: Color | null };

export type Judgement = "inaccuracy" | "mistake" | "blunder";

export const JUDGEMENT_SYMBOL: Record<Judgement, string> = { inaccuracy: "?!", mistake: "?", blunder: "??" };

/** UCI scores are from the side to move; this turns one into an Evaluation. */
export function evaluationFromUci(score: { type: "cp" | "mate"; value: number }, sideToMove: Color): Evaluation {
  const sign = sideToMove === "white" ? 1 : -1;
  if (score.type === "mate" && score.value !== 0) return { kind: "mate", moves: sign * score.value };
  // "mate 0" means the side to move is mated; the analysis reports that as "over" instead.
  return { kind: "cp", cp: sign * score.value };
}

const MULTIPLIER = -0.00368208;

/** Winning chances in [-1, 1] from White's point of view (lichess's formula). */
export function winningChances(evaluation: Evaluation): number {
  switch (evaluation.kind) {
    case "cp": {
      const cp = Math.min(Math.max(evaluation.cp, -1000), 1000);
      return 2 / (1 + Math.exp(MULTIPLIER * cp)) - 1;
    }
    case "mate": {
      // As lichess: a mate counts as a huge advantage, slightly larger the shorter it is.
      const cp = (21 - Math.min(10, Math.abs(evaluation.moves))) * 100 * Math.sign(evaluation.moves);
      return 2 / (1 + Math.exp(MULTIPLIER * cp)) - 1;
    }
    case "over":
      return evaluation.winner === null ? 0 : evaluation.winner === "white" ? 1 : -1;
  }
}

/** Win percentage (0–100) for White, as shown on evaluation bars and graphs. */
export function winPercent(evaluation: Evaluation): number {
  return 50 + 50 * winningChances(evaluation);
}

const pov = (color: Color) => (color === "white" ? 1 : -1);

/** Mate in n for `color` (positive: `color` mates; negative: it gets mated), or null. */
function mateFor(evaluation: Evaluation, color: Color): number | null {
  return evaluation.kind === "mate" ? evaluation.moves * pov(color) : null;
}

/** Centipawns for `color`; 0 when the evaluation is not in centipawns (as lichess does). */
function cpFor(evaluation: Evaluation, color: Color): number {
  if (evaluation.kind === "cp") return evaluation.cp * pov(color);
  return 0;
}

export interface MoveToJudge {
  readonly mover: Color;
  /** Evaluation of the position before the move. */
  readonly before: Evaluation;
  /** Evaluation of the position after the move. */
  readonly after: Evaluation;
  /** Whether the move played is the engine's best move in the position before. */
  readonly playedBest: boolean;
}

/** Classifies one move; null if it is not an inaccuracy, mistake or blunder. */
export function judgeMove({ mover, before, after, playedBest }: MoveToJudge): Judgement | null {
  if (playedBest) return null;
  // Delivering mate is never a mistake; stalemate is a draw and judged like a 0.00 position.
  if (after.kind === "over" && after.winner !== null) return null;
  // The position before can only be "over" if there was no move, which never reaches here.
  if (before.kind === "over") return null;

  const prevMate = mateFor(before, mover);
  const nextMate = mateFor(after, mover);
  if (prevMate !== null || nextMate !== null) {
    // Allowed the opponent a forced mate: worse the better the position was before.
    if (prevMate === null && nextMate !== null && nextMate < 0) {
      const prevCp = cpFor(before, mover);
      return prevCp < -999 ? "inaccuracy" : prevCp < -700 ? "mistake" : "blunder";
    }
    // Had a forced mate and lost it: worse the less advantage is left.
    if (prevMate !== null && prevMate > 0 && (nextMate === null || nextMate < 0)) {
      const nextCp = cpFor(after, mover);
      return nextCp > 999 ? "inaccuracy" : nextCp > 700 ? "mistake" : "blunder";
    }
    // Mate kept, delayed, or still getting mated: no judgement.
    return null;
  }

  const loss = (winningChances(before) - winningChances(after)) * pov(mover);
  if (loss >= 0.3) return "blunder";
  if (loss >= 0.2) return "mistake";
  if (loss >= 0.1) return "inaccuracy";
  return null;
}
