import { useEffect, useRef } from "react";
import { Chessground } from "@lichess-org/chessground";
import type { Api } from "@lichess-org/chessground/api";
import type { DrawShape } from "@lichess-org/chessground/draw";
import type { Key } from "@lichess-org/chessground/types";
import type { Color } from "../../shared/game.ts";
import type { Arrow } from "../../shared/protocol.ts";
import styles from "./Board.module.css";

export interface BoardProps {
  readonly fen: string;
  readonly lastMove: readonly [string, string] | null;
  readonly orientation: Color;
  readonly check: boolean;
  /** Arrows drawn by Claude; the user cannot draw on this board. */
  readonly arrows: readonly Arrow[];
}

/** Read-only chessground board driven by props. */
export function Board({ fen, lastMove, orientation, check, arrows }: BoardProps) {
  const elementRef = useRef<HTMLDivElement>(null);
  const apiRef = useRef<Api | null>(null);

  useEffect(() => {
    const element = elementRef.current;
    if (!element) return;
    const api = Chessground(element, {
      viewOnly: true,
      coordinates: true,
      animation: { enabled: true, duration: 150 },
      drawable: { enabled: false },
    });
    apiRef.current = api;
    return () => {
      api.destroy();
      apiRef.current = null;
    };
  }, []);

  useEffect(() => {
    const turnColor: Color = fen.split(" ")[1] === "b" ? "black" : "white";
    apiRef.current?.set({
      fen,
      orientation,
      turnColor,
      check: check ? turnColor : false,
      lastMove: lastMove ? (lastMove as unknown as Key[]) : [],
    });
  }, [fen, lastMove, orientation, check]);

  useEffect(() => {
    const shapes: DrawShape[] = arrows.map((arrow) => ({
      orig: arrow.from as Key,
      dest: arrow.to as Key,
      brush: arrow.color,
    }));
    apiRef.current?.setAutoShapes(shapes);
  }, [arrows]);

  return (
    <div className={styles.frame}>
      <div ref={elementRef} className={styles.board} />
    </div>
  );
}
