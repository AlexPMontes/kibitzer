import { useMemo } from "react";
import { annotateGame, type MoveAnnotation } from "../../shared/annotate.ts";
import { JUDGEMENT_SYMBOL, type Evaluation } from "../../shared/classify.ts";
import { fenAtPly, uciToSan, type Game } from "../../shared/game.ts";
import type { MoveMark } from "../board/MoveList.tsx";
import { useAppStore } from "../store.ts";
import { JUDGEMENT_NAME } from "./evalView.ts";

export interface GameAnnotations {
  /** Evaluation of each position (index = ply; 0 is the start), null until analysed. */
  readonly evaluations: readonly (Evaluation | null)[];
  /** Stockfish's verdict on each move (index = ply - 1), the same Claude is given. */
  readonly moves: readonly MoveAnnotation[];
  /** The move list's marks (index = ply - 1). */
  readonly marks: readonly (MoveMark | null)[];
  readonly done: number;
  readonly total: number;
}

/** The open game's analysis so far, recomputed as positions arrive. */
export function useAnnotations(game: Game): GameAnnotations {
  const positions = useAppStore((state) => state.analysis?.positions ?? null);
  return useMemo(() => {
    const list = positions ?? [];
    const moves = annotateGame(game, list);
    return {
      evaluations: Array.from({ length: game.plies.length + 1 }, (_, ply) => list[ply]?.eval ?? null),
      moves,
      marks: moves.map((note, index): MoveMark | null => {
        if (!note.judgement) return null;
        const best = note.best ? ` Best was ${uciToSan(fenAtPly(game, index), note.best)}.` : "";
        return {
          judgement: note.judgement,
          symbol: JUDGEMENT_SYMBOL[note.judgement],
          title: `${JUDGEMENT_NAME[note.judgement]}.${best}`,
        };
      }),
      done: list.filter((position) => position !== null).length,
      total: game.plies.length + 1,
    };
  }, [game, positions]);
}
