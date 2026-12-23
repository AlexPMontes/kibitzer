import type { ReactNode } from "react";
import type { ChessComGame } from "../../shared/protocol.ts";
import type { Color } from "../../shared/game.ts";
import { MiniBoard } from "../board/MiniBoard.tsx";
import { useAppStore } from "../store.ts";
import { endingText, timeControlLabel, userView } from "./chessComView.ts";
import { Rating, ReviewMark, useChessComReview } from "./ReviewMark.tsx";
import { letItGo } from "./reviewView.ts";
import styles from "./GamesScreen.module.css";

/** The end of Morphy's opera game, the most watched game there is. */
const OPERA_MATE = "1n1Rkb1r/p4ppp/4q3/4p1B1/4P3/8/PPP2PPP/2K5 b k - 1 17";
/** How many games the recent form counts. */
const FORM_GAMES = 10;

const HEADLINE = { win: "You won", loss: "You lost", draw: "You drew" } as const;
const LETTER = { win: "W", loss: "L", draw: "D" } as const;

function Hero({ fen, side, children }: { fen: string | null; side: Color; children: ReactNode }) {
  return (
    <section className={styles.hero}>
      {fen !== null && <MiniBoard fen={fen} side={side} className={styles.heroBoard} />}
      <div className={styles.heroText}>{children}</div>
    </section>
  );
}

/** What a newcomer sees: what a kibitzer is. */
export function Welcome() {
  return (
    <Hero fen={OPERA_MATE} side="white">
      <h2 className={styles.heroTitle}>Someone was watching.</h2>
      <p className={styles.definition}>
        <em>Kibitzer</em>, noun. The one who watches your game over your shoulder and cannot keep quiet.
      </p>
    </Hero>
  );
}

/** The game the user has just played, as it was left on the board. */
export function LastGame({ games }: { readonly games: readonly [ChessComGame, ...ChessComGame[]] }) {
  const [game] = games;
  const offline = useAppStore((state) => state.status !== "open");
  const opening = useAppStore((state) => state.opening);
  const openGame = useAppStore((state) => state.openChessComGame);
  const showScreen = useAppStore((state) => state.showScreen);
  const { saved, quick, review, isQuick } = useChessComReview(game.id);
  const current = useAppStore((state) => saved !== undefined && state.gameId === saved.id);
  const { opponent, outcome } = userView(game);
  const form = games.slice(0, FORM_GAMES).map((other) => ({ id: other.id, outcome: userView(other).outcome }));
  const won = form.filter((other) => other.outcome === "win").length;
  return (
    <Hero fen={game.finalFen} side={game.side}>
      <p className={styles.eyebrow}>Your last game</p>
      <h2 className={styles.heroTitle}>
        <span className={styles[outcome]}>{HEADLINE[outcome]}</span> {outcome === "loss" ? "to" : "against"}{" "}
        {opponent.name}
      </h2>
      <p className={styles.heroDetails}>
        <Rating review={review} side={game.side} quick={isQuick} />
        <span>
          {[endingText(game), timeControlLabel(game.timeControl)].filter(Boolean).join(" · ")}
          {letItGo(review, game.side, outcome) && <span className={styles.letGo}> · you were winning</span>}
        </span>
        <ReviewMark game={saved} quick={quick?.[game.side]} />
      </p>
      <button
        type="button"
        className={styles.analyse}
        disabled={offline || opening}
        onClick={() => (current ? showScreen("analysis") : openGame(game.id))}
      >
        {opening ? "Opening…" : outcome === "loss" ? "See where it went wrong" : "Go through it"}
      </button>
      {form.length > 1 && (
        <p className={styles.form} role="img" aria-label={`${won} wins in the last ${form.length} games`}>
          {form.toReversed().map((other) => (
            <span key={other.id} className={`${styles.formGame} ${styles[other.outcome]}`}>
              {LETTER[other.outcome]}
            </span>
          ))}
        </p>
      )}
    </Hero>
  );
}
