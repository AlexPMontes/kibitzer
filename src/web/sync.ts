import type { Arrow, BoardOrigin, BoardState, Variation } from "../shared/protocol.ts";

/**
 * The browser's view of the board. Local navigation is applied immediately (optimistic) and sent
 * to the server with an increasing `seq`; the server's broadcasts then confirm or override it.
 */
export interface LocalBoard {
  /** Ply of the game shown (the variation's fromPly while a variation is shown). */
  readonly ply: number;
  /** The last variation shown. Only the server creates variations, so it always comes from there. */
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

function view(board: BoardState) {
  return { ply: board.ply, variation: board.variation, variationIndex: board.variationIndex, arrows: board.arrows };
}

/**
 * A board state arrived from the server. The server processes messages in order, so:
 * - an echo of our latest navigation confirms it (and carries the clamped ply);
 * - an echo of an older navigation of ours is stale: a newer one is on its way;
 * - a change from someone else while ours is in flight is ignored, because ours reaches the
 *   server later and will win; otherwise it is applied.
 * The variation itself is always taken, so a later echo can point into it.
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
    if (origin.seq < local.sentSeq) return { ...local, variation, ackedSeq };
    return { ...local, ...view(board), ackedSeq };
  }
  if (local.ackedSeq < local.sentSeq) return { ...local, variation };
  return { ...local, ...view(board) };
}
