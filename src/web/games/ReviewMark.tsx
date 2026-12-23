import type { GameReview, GameSummary } from "../../shared/protocol.ts";
import type { Color } from "../../shared/game.ts";
import { useAppStore } from "../store.ts";
import { ratingView, reviewView } from "./reviewView.ts";
import styles from "./GamesScreen.module.css";

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

const ratingFormat = new Intl.NumberFormat(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
/** "8.3" (or "8,3"), and a plain "10". */
const ratingText = (rating: number) => (rating === 10 ? "10" : ratingFormat.format(rating));

/** The user's rating in a game, out of 10. An empty place while Stockfish has not looked at it. */
export function Rating({ review, side, quick = false }: RatingProps) {
  const rating = ratingView(review, side);
  if (!rating) return <span className={styles.rating} />;
  const [mine, theirs] = [ratingText(rating.mine), ratingText(rating.theirs)];
  const title = `You played this game at ${mine} out of 10, your opponent at ${theirs}.${
    quick ? " From a quick look: open the game for the whole analysis." : ""
  }`;
  return (
    <span className={`${styles.rating} ${styles[rating.level]}`} title={title} aria-label={title} role="img">
      {mine}
    </span>
  );
}

interface RatingProps {
  readonly review: GameReview | null | undefined;
  readonly side: Color | null;
  readonly quick?: boolean;
}

interface ReviewMarkProps {
  readonly game: GameSummary | undefined;
  /** The user's errors in Stockfish's quick look, shown while there is no whole analysis. */
  readonly quick?: GameReview["white"] | undefined;
}

/** The user's errors in a game: "✓ 2 ?? · 1 ?" once analysed, or how far its analysis got. */
export function ReviewMark({ game, quick }: ReviewMarkProps) {
  // The open game's analysis is followed live; the saved ones do not change.
  const live = useAppStore((state) =>
    game !== undefined && state.gameId === game.id
      ? (state.analysis?.positions.filter((position) => position !== null).length ?? null)
      : null,
  );
  const review = reviewView(game);
  if (review?.kind === "done") {
    const { blunders, mistakes } = review;
    if (blunders === null || mistakes === null) return <span className={styles.review}>✓ analysed</span>;
    return <Errors blunders={blunders} mistakes={mistakes} analysed />;
  }
  const done = live ?? (review?.kind === "partial" ? review.done : 0);
  if (live === null && quick) return <Errors blunders={quick.blunder} mistakes={quick.mistake} />;
  if (!game || done <= 1) return null;
  return (
    <span className={styles.review} title="Open the game to finish its analysis">
      {done}/{game.plies + 1} analysed
    </span>
  );
}

/** What is known of a chess.com game: its whole analysis or, until then, Stockfish's quick look. */
export function useChessComReview(id: string) {
  const saved = useAppStore((state) => state.games.find((game) => game.chessComId === id));
  const quick = useAppStore((state) => state.chessComReviews[id]);
  const whole = saved?.review?.accuracy ? saved.review : null;
  return { saved, quick, review: whole ?? quick, isQuick: whole === null };
}

function Errors({ blunders, mistakes, analysed = false }: ErrorsProps) {
  const check = analysed ? "✓ " : "";
  if (blunders + mistakes === 0) return <span className={styles.review}>{check}no mistakes</span>;
  const title = `${analysed ? "Analysed. " : ""}Your moves: ${plural(blunders, "blunder")}, ${plural(mistakes, "mistake")}`;
  return (
    <span className={styles.review} title={title} aria-label={title} role="img">
      {check}
      {blunders > 0 && <span className={styles.blunder}>{blunders} ??</span>}
      {blunders > 0 && mistakes > 0 && " · "}
      {mistakes > 0 && <span className={styles.mistake}>{mistakes} ?</span>}
    </span>
  );
}

interface ErrorsProps {
  readonly blunders: number;
  readonly mistakes: number;
  readonly analysed?: boolean;
}
