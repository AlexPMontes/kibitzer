import { evaluationFromUci } from "../../shared/classify.ts";
import type { PositionAnalysis } from "../../shared/protocol.ts";
import { PV_PLIES } from "../engine/evaluate.ts";
import type { EnginePool } from "../engine/pool.ts";
import { EngineAbortedError } from "../engine/uci.ts";
import { overPosition } from "./gameAnalysis.ts";

/** Positions remembered per game; a long session of exploring stays far below this. */
const MAX_CACHED = 500;

export interface ViewEvaluatorOptions {
  readonly pool: EnginePool;
  /** Same budget as the game analysis and evaluate_position, so the numbers agree. */
  readonly nodes: number;
  /** The game analysis's result, for positions of the game: those are never searched again. */
  readonly known: (fen: string) => PositionAnalysis | null;
  /** Called with each position evaluated. */
  readonly onEvaluated: (fen: string, position: PositionAnalysis) => void;
}

/**
 * Evaluates the positions the board shows outside the game (variations from Claude or from the
 * user's own moves), one at a time: showing another position cancels the search of the previous
 * one. Results are kept, so evaluate_position and the evaluation bar give the same answer.
 */
export class ViewEvaluator {
  readonly #options: ViewEvaluatorOptions;
  readonly #cache = new Map<string, PositionAnalysis>();
  #current: { fen: string; abort: AbortController } | null = null;

  constructor(options: ViewEvaluatorOptions) {
    this.#options = options;
  }

  /** A position this evaluator has evaluated. */
  lookup(fen: string): PositionAnalysis | null {
    return this.#cache.get(fen) ?? null;
  }

  /** Every position evaluated so far, for a tab that connects later. */
  entries(): { fen: string; position: PositionAnalysis }[] {
    return [...this.#cache].map(([fen, position]) => ({ fen, position }));
  }

  /** The board now shows `fen` (null: a position that needs no evaluation). */
  show(fen: string | null): void {
    if (fen !== null && this.#current?.fen === fen) return;
    this.#current?.abort.abort();
    this.#current = null;
    if (fen === null || this.#options.known(fen) || this.#cache.has(fen)) return;
    const over = overPosition(fen);
    if (over) {
      this.#remember(fen, over);
      return;
    }
    const abort = new AbortController();
    this.#current = { fen, abort };
    const { pool, nodes } = this.#options;
    pool
      .search(fen, { nodes, multiPv: 1, priority: "interactive", signal: abort.signal })
      .then((result) => {
        const line = result.lines[0];
        if (!line) throw new Error("Stockfish returned no line");
        this.#remember(fen, {
          eval: evaluationFromUci(line.score, fen.split(" ")[1] === "b" ? "black" : "white"),
          best: result.bestMove,
          pv: line.pv.slice(0, PV_PLIES),
        });
      })
      .catch((error: unknown) => {
        if (!(error instanceof EngineAbortedError)) console.error("could not evaluate the board position", error);
      })
      .finally(() => {
        if (this.#current?.abort === abort) this.#current = null;
      });
  }

  /** A one-line result found elsewhere (evaluate_position), for the bar to show too. */
  add(fen: string, position: PositionAnalysis): void {
    if (this.#options.known(fen) || this.#cache.has(fen)) return;
    this.#remember(fen, position);
  }

  /** Stops the search in progress (the game is being closed). */
  stop(): void {
    this.show(null);
  }

  #remember(fen: string, position: PositionAnalysis): void {
    this.#cache.set(fen, position);
    if (this.#cache.size > MAX_CACHED) this.#cache.delete(this.#cache.keys().next().value!);
    this.#options.onEvaluated(fen, position);
  }
}
