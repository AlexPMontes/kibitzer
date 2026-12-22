import { clampPly, fenAtPly, moveLabel, type Game, type GamePly } from "../shared/game.ts";
import type { Arrow, BoardOrigin, BoardState } from "../shared/protocol.ts";
import { boardMove, playVariation, VariationError } from "../shared/variation.ts";

export type BoardListener = (state: BoardState, origin: BoardOrigin | null) => void;

/** What the board shows right now: the position, the move that led to it and where it is. */
export interface BoardView {
  readonly fen: string;
  /** The move that led here (a game move, or a variation move); null at the start. */
  readonly move: GamePly | null;
  /** The variation on the board, if any, and how many of its moves are shown. */
  readonly variation: { readonly moves: readonly GamePly[]; readonly index: number } | null;
}

/** The single source of truth for what the board shows. Browsers and Claude both go through it. */
export class BoardStore {
  readonly game: Game;
  readonly gameId: string;
  #state: BoardState;
  /** The moves of `#state.variation`, played out. */
  #variationMoves: readonly GamePly[] = [];
  readonly #listeners = new Set<BoardListener>();

  constructor(gameId: string, game: Game) {
    this.game = game;
    this.gameId = gameId;
    this.#state = { gameId, ply: 0, variation: null, variationIndex: null, arrows: [], version: 0 };
  }

  get state(): BoardState {
    return this.#state;
  }

  get view(): BoardView {
    const { ply, variationIndex } = this.#state;
    if (variationIndex !== null) {
      const move = this.#variationMoves[variationIndex - 1]!;
      return { fen: move.fen, move, variation: { moves: this.#variationMoves, index: variationIndex } };
    }
    return { fen: fenAtPly(this.game, ply), move: this.game.plies[ply - 1] ?? null, variation: null };
  }

  /**
   * Moves the board to `ply` of the game (clamped), leaving any variation, and clears the arrows,
   * which belonged to the previous position. Always notifies, even if nothing changed.
   */
  navigate(ply: number, origin: BoardOrigin | null): BoardState {
    return this.#update({ ply: clampPly(this.game, ply), variationIndex: null, arrows: [] }, origin);
  }

  /**
   * Shows a variation from the position after `fromPly`, at its last move. Throws a
   * VariationError (and changes nothing) if a move is not legal.
   */
  showVariation(
    fromPly: number,
    moves: readonly string[],
    origin: BoardOrigin | null,
    index: number = moves.length,
  ): BoardState {
    if (!Number.isInteger(fromPly) || fromPly < 0 || fromPly > this.game.plies.length) {
      throw new RangeError(`from_ply must be between 0 and ${this.game.plies.length}.`);
    }
    const played = playVariation(this.game, fromPly, moves);
    const gameMove = this.game.plies[fromPly];
    if (gameMove && played[0]!.uci === gameMove.uci) {
      throw new VariationError(
        `${moveLabel(gameMove)} is the move played in the game (ply ${gameMove.ply}), not a variation. ` +
          "Show game moves with go_to_move; a variation must start with a move the game did not play " +
          `(start it later, from_ply ${gameMove.ply} or after, if it begins with game moves).`,
      );
    }
    this.#variationMoves = played;
    const id = (this.#state.variation?.id ?? 0) + 1;
    return this.#update(
      {
        ply: fromPly,
        variation: { id, fromPly, moves: played.map((move) => move.san) },
        variationIndex: Math.min(index, played.length),
        arrows: [],
      },
      origin,
    );
  }

  /**
   * Shows the first `index` moves of variation `id` (clamped to its length). A request for a
   * variation that has since been replaced changes nothing, but still notifies so the browser
   * that sent it hears back.
   */
  viewVariation(id: number, index: number, origin: BoardOrigin | null): BoardState {
    const variation = this.#state.variation;
    if (variation === null || variation.id !== id) return this.#update({}, origin);
    const shown = Math.min(Math.max(1, Math.trunc(index)), variation.moves.length);
    return this.#update({ ply: variation.fromPly, variationIndex: shown, arrows: [] }, origin);
  }

  /**
   * The user played `uci` on the board, seeing `fen`: it follows the game or the variation if it
   * is their next move, otherwise it starts a variation (or rewrites the current one from the
   * move shown). A move made on a position the board no longer shows, or an illegal one, changes
   * nothing, but still notifies so the browser that sent it puts its board back.
   */
  playMove(uci: string, fen: string, origin: BoardOrigin | null): BoardState {
    const { view } = this;
    if (view.fen !== fen) return this.#update({}, origin);
    let move;
    try {
      move = boardMove(
        this.game,
        {
          ply: this.#state.ply,
          variationMoves: this.#state.variation ? this.#variationMoves : null,
          variationIndex: this.#state.variationIndex,
        },
        uci,
      );
    } catch (error) {
      if (error instanceof VariationError) return this.#update({}, origin);
      throw error;
    }
    if (move.kind === "game") return this.navigate(move.ply, origin);
    if (move.kind === "step") return this.viewVariation(this.#state.variation!.id, move.index, origin);
    return this.showVariation(move.fromPly, move.moves, origin);
  }

  /** Replaces the arrows on the current position (an empty list clears them). */
  setArrows(arrows: readonly Arrow[]): BoardState {
    return this.#update({ arrows: [...arrows] }, null);
  }

  subscribe(listener: BoardListener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #update(change: Partial<Omit<BoardState, "gameId" | "version">>, origin: BoardOrigin | null): BoardState {
    this.#state = { ...this.#state, ...change, version: this.#state.version + 1 };
    for (const listener of this.#listeners) listener(this.#state, origin);
    return this.#state;
  }
}
