import type { GameSummary } from "../../shared/protocol.ts";
import { useAppStore } from "../store.ts";
import { reviewView } from "./reviewView.ts";
import styles from "./GamesScreen.module.css";

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** How a game's analysis went for the user: "✓ 2 ?? · 1 ?", or how far it got. */
export function ReviewMark({ game }: { readonly game: GameSummary | undefined }) {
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
    if (blunders + mistakes === 0) return <span className={styles.review}>✓ no mistakes</span>;
    const title = `Analysed. Your moves: ${plural(blunders, "blunder")}, ${plural(mistakes, "mistake")}`;
    return (
      <span className={styles.review} title={title} aria-label={title} role="img">
        ✓ {blunders > 0 && <span className={styles.blunder}>{blunders} ??</span>}
        {blunders > 0 && mistakes > 0 && " · "}
        {mistakes > 0 && <span className={styles.mistake}>{mistakes} ?</span>}
      </span>
    );
  }
  const done = live ?? (review?.kind === "partial" ? review.done : 0);
  if (!game || done <= 1) return null;
  return (
    <span className={styles.review} title="Open the game to finish its analysis">
      {done}/{game.plies + 1} analysed
    </span>
  );
}
