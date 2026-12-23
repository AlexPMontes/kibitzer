import type { Color } from "../../shared/game.ts";
import type { GameReview, GameSummary } from "../../shared/protocol.ts";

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

/** With fewer moves than these in the whole game, there is nothing to rate. */
const MIN_RATED_PLIES = 10;
/** Winning chances from which a player was winning: about 4 pawns ahead. */
const WINNING = 80;

export interface RatingView {
  /** Out of 10, as in football apps. */
  readonly mine: number;
  readonly theirs: number;
  readonly level: "great" | "good" | "fair" | "poor";
}

/** The user's rating in a game: their accuracy, out of 10. Null without a whole analysis. */
export function ratingView(review: GameReview | null | undefined, side: Color | null): RatingView | null {
  if (!review?.accuracy || side === null || review.done <= MIN_RATED_PLIES) return null;
  const mine = review.accuracy[side];
  const theirs = review.accuracy[side === "white" ? "black" : "white"];
  if (mine === null || theirs === null) return null;
  // As it will be read: 8.96 is shown as 9.0, so it gets the colour of a 9.
  const rating = Math.round(mine) / 10;
  const level = rating >= 9 ? "great" : rating >= 7.5 ? "good" : rating >= 6 ? "fair" : "poor";
  return { mine: rating, theirs: Math.round(theirs) / 10, level };
}

/** Whether the user let a won game go: the ones most worth going through. */
export function letItGo(review: GameReview | null | undefined, side: Color, outcome: "win" | "loss" | "draw"): boolean {
  return outcome !== "win" && (review?.bestChances?.[side] ?? 0) >= WINNING;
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
