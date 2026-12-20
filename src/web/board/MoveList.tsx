import { useEffect, useRef } from "react";
import type { GamePly } from "../../shared/game.ts";
import styles from "./MoveList.module.css";

export interface MoveListProps {
  readonly plies: readonly GamePly[];
  readonly currentPly: number;
  readonly onSelect: (ply: number) => void;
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

export function MoveList({ plies, currentPly, onSelect }: MoveListProps) {
  const activeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [currentPly]);

  const cell = (ply: GamePly | null) => {
    if (!ply) return <span className={styles.empty}>…</span>;
    const active = ply.ply === currentPly;
    return (
      <button
        type="button"
        ref={active ? activeRef : undefined}
        className={active ? `${styles.move} ${styles.active}` : styles.move}
        onClick={() => onSelect(ply.ply)}
      >
        {ply.san}
      </button>
    );
  };

  return (
    <ol className={styles.list}>
      {toRows(plies).map((row) => (
        <li key={row.moveNumber} className={styles.row}>
          <span className={styles.number}>{row.moveNumber}.</span>
          {cell(row.white)}
          {cell(row.black)}
        </li>
      ))}
    </ol>
  );
}
