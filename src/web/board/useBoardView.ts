import { useEffect, useMemo } from "react";
import { fenAtPly, type Game, type GamePly } from "../../shared/game.ts";
import type { Arrow, Variation } from "../../shared/protocol.ts";
import { playVariation } from "../../shared/variation.ts";
import { useAppStore } from "../store.ts";

/** Time between moves when a new variation plays on the board. */
export const PLAYBACK_INTERVAL_MS = 700;

export interface ShownVariation {
  readonly variation: Variation;
  /** Its moves played out, numbered on from the game (the first one has ply fromPly + 1). */
  readonly moves: readonly GamePly[];
  /** How many of its moves the board shows; 0 while a playback shows the position it starts from. */
  readonly index: number;
}

export interface BoardView {
  /** Ply of the game: the one shown, or the one the variation starts from. */
  readonly ply: number;
  readonly fen: string;
  /** The move that led to the position shown, null at the start. */
  readonly move: GamePly | null;
  /** The last variation shown, with how far into it the board is; index null = the game is shown. */
  readonly variation: (Omit<ShownVariation, "index"> & { readonly index: number | null }) | null;
  /** True while the board shows a variation (including its playback). */
  readonly inVariation: boolean;
  readonly arrows: readonly Arrow[];
}

const NO_ARROWS: readonly Arrow[] = [];

/** Plays a newly shown variation move by move. Call it once, in the view that owns the board. */
export function useVariationPlayback(): void {
  const playback = useAppStore((state) => state.playback);
  useEffect(() => {
    if (!playback) return;
    const timer = setTimeout(() => useAppStore.getState().tickPlayback(), PLAYBACK_INTERVAL_MS);
    return () => clearTimeout(timer);
  }, [playback]);
}

/** What the board shows: a position of the game or of the variation. */
export function useBoardView(game: Game): BoardView {
  const ply = useAppStore((state) => state.board.ply);
  const variation = useAppStore((state) => state.board.variation);
  const variationIndex = useAppStore((state) => state.board.variationIndex);
  const arrows = useAppStore((state) => state.board.arrows);
  const playback = useAppStore((state) => state.playback);

  const moves = useMemo(() => {
    if (!variation) return null;
    try {
      return playVariation(game, variation.fromPly, variation.moves);
    } catch {
      // The server checked the moves; this only happens if the game changed under it.
      return null;
    }
  }, [game, variation]);

  const shownIndex = playback !== null && playback.id === variation?.id ? playback.index : variationIndex;
  const listed = variation && moves ? { variation, moves, index: shownIndex } : null;
  if (listed && shownIndex !== null && shownIndex > 0) {
    const move = moves![shownIndex - 1]!;
    // Claude's arrows belong to the line's last move: shown once the playback gets there.
    return { ply, fen: move.fen, move, variation: listed, inVariation: true, arrows: playback ? NO_ARROWS : arrows };
  }
  return {
    ply,
    fen: fenAtPly(game, ply),
    move: game.plies[ply - 1] ?? null,
    variation: listed,
    inVariation: listed !== null && shownIndex !== null,
    arrows: playback ? NO_ARROWS : arrows,
  };
}
