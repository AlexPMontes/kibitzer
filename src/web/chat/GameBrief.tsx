import { biggestSwings, resultText, winnerOf } from "../../shared/brief.ts";
import { JUDGEMENT_SYMBOL } from "../../shared/classify.ts";
import { moveLabel, type Color, type Game } from "../../shared/game.ts";
import { JUDGEMENT_COLOR } from "../analysis/evalView.ts";
import { useAppStore } from "../store.ts";
import styles from "./Chat.module.css";

/** How many decisive moves the brief shows. */
const DECISIVE_MOVES = 3;

/** The game in one line, as soon as Stockfish is done and without asking Claude. */
export function GameBrief({ game, side }: { readonly game: Game; readonly side: Color | null }) {
  const positions = useAppStore((state) => state.analysis?.positions ?? null);
  const navigate = useAppStore((state) => state.navigate);
  const done = positions !== null && positions.every((position) => position !== null);
  const moves = done ? biggestSwings(game, positions, DECISIVE_MOVES) : [];
  const winner = winnerOf(game);
  const decided = side !== null && winner !== null && winner !== "draw";
  const tone = !decided ? "" : winner === side ? styles.won : styles.lost;
  return (
    <div className={styles.brief}>
      <p className={`${styles.briefResult} ${tone}`}>{resultText(game, side)}</p>
      {!done ? (
        <p className={styles.briefMoves}>Stockfish is going through the game…</p>
      ) : moves.length === 0 ? (
        <p className={styles.briefMoves}>No single move decided it: there were no big swings.</p>
      ) : (
        <p className={styles.briefMoves}>
          What decided it:
          {moves.map(({ move, judgement }) => (
            <button key={move.ply} type="button" className={styles.briefMove} onClick={() => navigate(move.ply)}>
              {moveLabel(move)}
              {judgement && <span style={{ color: JUDGEMENT_COLOR[judgement] }}>{JUDGEMENT_SYMBOL[judgement]}</span>}
            </button>
          ))}
        </p>
      )}
    </div>
  );
}
