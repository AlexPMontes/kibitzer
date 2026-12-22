import { fenAtPly, type Game } from "../shared/game.ts";
import type { Arrow, BoardOrigin, BoardState, Variation } from "../shared/protocol.ts";
import { boardMove, playVariation, VariationError } from "../shared/variation.ts";

/**
 * The browser's view of the board. Local navigation is applied immediately (optimistic) and sent
 * to the server with an increasing `seq`; the server's broadcasts then confirm or override it.
 */
export interface LocalBoard {
  /** Ply of the game shown (the variation's fromPly while a variation is shown). */
  readonly ply: number;
  /**
   * The last variation shown. The server creates them; a move the user plays here shows its
   * variation at once, and the server's echo then confirms it (with the same moves).
   */
  readonly variation: Variation | null;
  /** How many moves of the variation are shown, or null when the board shows the game. */
  readonly variationIndex: number | null;
  /** Arrows on the shown position. Moving the board clears them, as on the server. */
  readonly arrows: readonly Arrow[];
  /** Seq of the last navigation this client sent. */
  readonly sentSeq: number;
  /** Highest seq of ours the server has echoed back. */
  readonly ackedSeq: number;
}

export const INITIAL_LOCAL_BOARD: LocalBoard = {
  ply: 0,
  variation: null,
  variationIndex: null,
  arrows: [],
  sentSeq: 0,
  ackedSeq: 0,
};

/** The board as the server sent it (e.g. when a game opens). */
export function localBoardFrom(board: BoardState): LocalBoard {
  return { ...INITIAL_LOCAL_BOARD, ...view(board) };
}

/** The user navigated in this tab to a ply of the game: show it now, and remember the seq to send. */
export function applyLocalNavigate(local: LocalBoard, ply: number): LocalBoard {
  return { ...local, ply, variationIndex: null, arrows: [], sentSeq: local.sentSeq + 1 };
}

/** The user stepped to move `index` of the variation in this tab. */
export function applyLocalVariation(local: LocalBoard, index: number): LocalBoard {
  if (!local.variation) return local;
  return { ...local, ply: local.variation.fromPly, variationIndex: index, arrows: [], sentSeq: local.sentSeq + 1 };
}

/** The variation's moves played out, or null if there is none (or it does not fit the game). */
function variationMoves(game: Game, variation: Variation | null) {
  if (!variation) return null;
  try {
    return playVariation(game, variation.fromPly, variation.moves);
  } catch {
    return null;
  }
}

/** The position this board shows (the variation move it is on, or the game ply). */
export function localFen(game: Game, local: LocalBoard): string {
  const moves = local.variationIndex === null ? null : variationMoves(game, local.variation);
  return moves?.[local.variationIndex! - 1]?.fen ?? fenAtPly(game, local.ply);
}

/**
 * The user played `uci` on this tab's board: follow the game or the variation, or branch off, as
 * the server will. Null if the move cannot be played there (the board then puts the piece back).
 */
export function applyLocalMove(local: LocalBoard, game: Game, uci: string): LocalBoard | null {
  let move;
  try {
    move = boardMove(
      game,
      { ply: local.ply, variationMoves: variationMoves(game, local.variation), variationIndex: local.variationIndex },
      uci,
    );
  } catch (error) {
    if (error instanceof VariationError) return null;
    throw error;
  }
  if (move.kind === "game") return applyLocalNavigate(local, move.ply);
  if (move.kind === "step") return applyLocalVariation(local, move.index);
  const variation: Variation = { id: (local.variation?.id ?? 0) + 1, fromPly: move.fromPly, moves: [...move.moves] };
  return {
    ...local,
    ply: move.fromPly,
    variation,
    variationIndex: variation.moves.length,
    arrows: [],
    sentSeq: local.sentSeq + 1,
  };
}

function view(board: BoardState) {
  return { ply: board.ply, variation: board.variation, variationIndex: board.variationIndex, arrows: board.arrows };
}

/**
 * A board state arrived from the server. The server processes messages in order, so:
 * - an echo of our latest navigation confirms it (and carries the clamped ply);
 * - an echo of an older navigation of ours is stale: a newer one is on its way;
 * - a change from someone else while ours is in flight is ignored, because ours reaches the
 *   server later and will win; otherwise it is applied.
 * While ours are in flight the variation is taken only if this board shows the game, so a later
 * echo can point into it: a variation shown here (perhaps one the user is still playing) stays
 * until the echo of the user's last request settles it.
 */
export function applyServerState(
  local: LocalBoard,
  board: BoardState,
  origin: BoardOrigin | null,
  clientId: string,
): LocalBoard {
  const variation = board.variation;
  if (origin !== null && origin.clientId === clientId) {
    const ackedSeq = Math.max(local.ackedSeq, origin.seq);
    if (origin.seq < local.sentSeq) return { ...local, ...keepShown(local, variation), ackedSeq };
    return { ...local, ...view(board), ackedSeq };
  }
  if (local.ackedSeq < local.sentSeq) return { ...local, ...keepShown(local, variation) };
  return { ...local, ...view(board) };
}

function keepShown(local: LocalBoard, variation: Variation | null) {
  return local.variationIndex === null ? { variation } : {};
}
