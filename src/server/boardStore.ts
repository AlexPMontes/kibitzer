import { clampPly, type Game } from "../shared/game.ts";
import type { Arrow, BoardOrigin, BoardState } from "../shared/protocol.ts";

export type BoardListener = (state: BoardState, origin: BoardOrigin | null) => void;

/** The single source of truth for what the board shows. Browsers and Claude both go through it. */
export class BoardStore {
  readonly game: Game;
  readonly gameId: string;
  #state: BoardState;
  readonly #listeners = new Set<BoardListener>();

  constructor(gameId: string, game: Game) {
    this.game = game;
    this.gameId = gameId;
    this.#state = { gameId, ply: 0, arrows: [], version: 0 };
  }

  get state(): BoardState {
    return this.#state;
  }

  /**
   * Moves the board to `ply` (clamped to the game) and clears the arrows, which belonged to the
   * previous position. Always notifies, even if the ply is unchanged.
   */
  navigate(ply: number, origin: BoardOrigin | null): BoardState {
    return this.#update({ ply: clampPly(this.game, ply), arrows: [] }, origin);
  }

  /** Replaces the arrows on the current position (an empty list clears them). */
  setArrows(arrows: readonly Arrow[]): BoardState {
    return this.#update({ arrows: [...arrows] }, null);
  }

  subscribe(listener: BoardListener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #update(change: Partial<Pick<BoardState, "ply" | "arrows">>, origin: BoardOrigin | null): BoardState {
    this.#state = { ...this.#state, ...change, version: this.#state.version + 1 };
    for (const listener of this.#listeners) listener(this.#state, origin);
    return this.#state;
  }
}
