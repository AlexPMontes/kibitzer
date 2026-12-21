import { winPercent, type Evaluation } from "../../shared/classify.ts";
import type { Color } from "../../shared/game.ts";
import { evalBarLabel, evalText } from "./evalView.ts";
import styles from "./EvalBar.module.css";

export interface EvalBarProps {
  /** Evaluation of the position on the board; null while it is not analysed. */
  readonly evaluation: Evaluation | null;
  /** The side at the bottom of the board, which is also the bottom of the bar. */
  readonly orientation: Color;
}

/** Vertical bar next to the board: White's share is White's winning chances. */
export function EvalBar({ evaluation, orientation }: EvalBarProps) {
  const white = evaluation ? winPercent(evaluation) : 50;
  const label = evaluation ? evalBarLabel(evaluation) : null;
  const flipped = orientation === "black";
  return (
    <div
      className={`${styles.bar} ${flipped ? styles.flipped : ""} ${evaluation ? "" : styles.pending}`}
      role="img"
      aria-label={evaluation ? `Evaluation ${evalText(evaluation)}` : "Evaluation pending"}
      title={evaluation ? evalText(evaluation) : "Stockfish has not analysed this position yet"}
    >
      <div className={styles.white} style={{ height: `${white}%` }} />
      {label && (
        <span className={`${styles.label} ${label.side === "white" ? styles.onWhite : styles.onBlack}`}>
          {label.text}
        </span>
      )}
    </div>
  );
}
