import type { Arrow, BoardOrigin, BoardState } from "../shared/protocol.ts";

/**
 * The browser's view of the board. Local navigation is applied immediately (optimistic) and sent
 * to the server with an increasing `seq`; the server's broadcasts then confirm or override it.
 */
export interface LocalBoard {
  readonly ply: number;
  /** Arrows on the shown position. Moving the board clears them, as on the server. */
  readonly arrows: readonly Arrow[];
  /** Seq of the last navigation this client sent. */
  readonly sentSeq: number;
  /** Highest seq of ours the server has echoed back. */
  readonly ackedSeq: number;
}

export const INITIAL_LOCAL_BOARD: LocalBoard = { ply: 0, arrows: [], sentSeq: 0, ackedSeq: 0 };

/** The user navigated in this tab: show it now, and remember the seq to send. */
export function applyLocalNavigate(local: LocalBoard, ply: number): LocalBoard {
  return { ...local, ply, arrows: [], sentSeq: local.sentSeq + 1 };
}

/**
 * A board state arrived from the server. The server processes messages in order, so:
 * - an echo of our latest navigation confirms it (and carries the clamped ply);
 * - an echo of an older navigation of ours is stale: a newer one is on its way;
 * - a change from someone else while ours is in flight is ignored, because ours reaches the
 *   server later and will win; otherwise it is applied.
 */
export function applyServerState(
  local: LocalBoard,
  board: BoardState,
  origin: BoardOrigin | null,
  clientId: string,
): LocalBoard {
  if (origin !== null && origin.clientId === clientId) {
    const ackedSeq = Math.max(local.ackedSeq, origin.seq);
    if (origin.seq < local.sentSeq) return { ...local, ackedSeq };
    return { ...local, ply: board.ply, arrows: board.arrows, ackedSeq };
  }
  if (local.ackedSeq < local.sentSeq) return local;
  return { ...local, ply: board.ply, arrows: board.arrows };
}
