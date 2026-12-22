import type { GameSummary } from "../../shared/protocol.ts";

/** What a row of the games screen says about the game's analysis. */
export type ReviewView =
  | { readonly kind: "done"; readonly blunders: number | null; readonly mistakes: number | null }
  | { readonly kind: "partial"; readonly done: number; readonly total: number };

/** Null when there is nothing to say: the game was never analysed. */
export function reviewView(game: GameSummary | undefined): ReviewView | null {
  if (!game?.review) return null;
  const { review, side } = game;
  const total = game.plies + 1;
  if (review.done >= total) {
    // Without knowing which side is the user's, whose errors to count is unknown too.
    const errors = side === null ? null : review[side];
    return { kind: "done", blunders: errors?.blunder ?? null, mistakes: errors?.mistake ?? null };
  }
  // One position alone is a final mate, known without the engine.
  return review.done > 1 ? { kind: "partial", done: review.done, total } : null;
}

/** The saved games that are not in the list of chess.com games shown above them. */
export function otherGames(
  games: readonly GameSummary[],
  user: string | null,
  listed: readonly { readonly id: string }[] | null,
  failed: boolean,
): GameSummary[] {
  // While the list is on its way, its games do not flash here first.
  if (user !== null && listed === null && !failed) return games.filter((game) => game.chessComId === null);
  const shown = new Set(listed?.map((game) => game.id));
  return games.filter((game) => game.chessComId === null || !shown.has(game.chessComId));
}
