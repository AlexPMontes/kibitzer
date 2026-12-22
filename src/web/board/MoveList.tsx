import { Fragment, useEffect, useRef } from "react";
import type { Judgement } from "../../shared/classify.ts";
import { moveLabel, type GamePly } from "../../shared/game.ts";
import styles from "./MoveList.module.css";

/** Stockfish's mark on a move: "?!", "?" or "??", with what it means ("Mistake. Best was Kh7"). */
export interface MoveMark {
  readonly judgement: Judgement;
  readonly symbol: string;
  readonly title: string;
}

export interface MoveListProps {
  readonly plies: readonly GamePly[];
  /** Mark of each move (index = ply - 1); null for unmarked or not yet analysed moves. */
  readonly marks: readonly (MoveMark | null)[];
  /** The game move shown on the board; null while the board shows the variation. */
  readonly currentPly: number | null;
  readonly onSelect: (ply: number) => void;
  /** The last variation shown, listed under the move it replaces; index = its move on the board, if any. */
  readonly variation: { readonly moves: readonly GamePly[]; readonly index: number | null } | null;
  readonly onSelectVariation: (index: number) => void;
}

interface Row {
  readonly moveNumber: number;
  readonly white: GamePly | null;
  readonly black: GamePly | null;
}

function toRows(plies: readonly GamePly[]): Row[] {
  const rows: Row[] = [];
  for (const ply of plies) {
    const last = rows.at(-1);
    if (ply.color === "black" && last && last.moveNumber === ply.moveNumber && last.black === null) {
      rows[rows.length - 1] = { ...last, black: ply };
    } else if (ply.color === "white") {
      rows.push({ moveNumber: ply.moveNumber, white: ply, black: null });
    } else {
      // Game starting with Black to move (from a FEN): empty white cell.
      rows.push({ moveNumber: ply.moveNumber, white: null, black: ply });
    }
  }
  return rows;
}

export function MoveList({ plies, marks, currentPly, onSelect, variation, onSelectVariation }: MoveListProps) {
  const activeRef = useRef<HTMLButtonElement>(null);
  const variationIndex = variation?.index ?? null;

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [currentPly, variationIndex]);

  // The variation goes under the row of the move it replaces (or of the last move, after the game).
  const firstMove = variation?.moves[0];
  const branchPly = firstMove ? Math.min(firstMove.ply, plies.length) : null;
  const rows = toRows(plies);
  const hasBranch = (row: Row) => row.white?.ply === branchPly || row.black?.ply === branchPly;
  const variationRow = variation ? Math.max(0, rows.findIndex(hasBranch)) : -1;

  const cell = (ply: GamePly | null) => {
    if (!ply) return <span className={styles.empty}>…</span>;
    const active = ply.ply === currentPly;
    const mark = marks[ply.ply - 1] ?? null;
    return (
      <button
        type="button"
        ref={active ? activeRef : undefined}
        className={active ? `${styles.move} ${styles.active}` : styles.move}
        onClick={() => onSelect(ply.ply)}
        title={mark?.title}
      >
        {ply.san}
        {mark && <span className={`${styles.mark} ${styles[mark.judgement]}`}>{mark.symbol}</span>}
      </button>
    );
  };

  return (
    <ol className={styles.list}>
      {rows.map((row, index) => (
        <Fragment key={row.moveNumber}>
          <li className={styles.row}>
            <span className={styles.number}>{row.moveNumber}.</span>
            {cell(row.white)}
            {cell(row.black)}
          </li>
          {variation && index === variationRow && (
            <li className={styles.variation} aria-label="Variation">
              {variation.moves.map((move, moveIndex) => {
                const active = variationIndex === moveIndex + 1;
                const label = moveIndex === 0 || move.color === "white" ? moveLabel(move) : move.san;
                return (
                  <button
                    key={move.ply}
                    type="button"
                    ref={active ? activeRef : undefined}
                    className={active ? `${styles.variationMove} ${styles.active}` : styles.variationMove}
                    onClick={() => onSelectVariation(moveIndex + 1)}
                  >
                    {label}
                  </button>
                );
              })}
            </li>
          )}
        </Fragment>
      ))}
    </ol>
  );
}
