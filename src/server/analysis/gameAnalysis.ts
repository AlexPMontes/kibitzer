import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";
import { evaluationFromUci, type Evaluation } from "../../shared/classify.ts";
import { fenAtPly, type Game } from "../../shared/game.ts";
import { AnalysisState, PositionAnalysis } from "../../shared/protocol.ts";
import { ENGINE_ID, gameOverIn, PV_PLIES } from "../engine/evaluate.ts";
import type { EnginePool } from "../engine/pool.ts";
import { EngineAbortedError } from "../engine/uci.ts";

const SavedAnalysis = z.object({
  engine: z.string(),
  nodes: z.number().int(),
  positions: z.array(PositionAnalysis.nullable()),
});

export interface GameAnalysisOptions {
  readonly game: Game;
  readonly pool: EnginePool;
  readonly nodes: number;
  /** Where the analysis is saved, so a game is analysed only once. */
  readonly file: string;
  /** Called for each position analysed after start(). */
  readonly onPosition: (ply: number, position: PositionAnalysis) => void;
  readonly onFailed: (reason: string) => void;
}

/** What a game-over position counts as: its result, with no move to play. */
export function overPosition(fen: string): PositionAnalysis | null {
  const over = gameOverIn(fen);
  if (!over) return null;
  const winner = over.gameOver === "checkmate" ? (over.result === "1-0" ? "white" : "black") : null;
  const evaluation: Evaluation = { kind: "over", winner };
  return { eval: evaluation, best: null, pv: [] };
}

/** The positions of `game` analysed so far, from its file (if it matches this engine and budget). */
export async function loadPositions(
  options: Pick<GameAnalysisOptions, "game" | "nodes" | "file">,
): Promise<(PositionAnalysis | null)[]> {
  const count = options.game.plies.length + 1;
  let positions: (PositionAnalysis | null)[] = Array.from({ length: count }, () => null);
  try {
    const saved = SavedAnalysis.safeParse(JSON.parse(await readFile(options.file, "utf8")));
    if (
      saved.success &&
      saved.data.engine === ENGINE_ID &&
      saved.data.nodes === options.nodes &&
      saved.data.positions.length === count
    ) {
      positions = saved.data.positions;
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.warn(`ignoring ${options.file}`, error);
  }
  // Game-over positions need no engine.
  for (let ply = 0; ply < count; ply++) positions[ply] ??= overPosition(fenAtPly(options.game, ply));
  return positions;
}

/**
 * Stockfish's analysis of every position of one game, at the same node budget as
 * evaluate_position, so the evaluation bar, the move classifications and what Claude is told all
 * agree. Runs in the background (Claude's own searches go first), saves each position as it
 * finishes, and resumes from the saved file when the game is opened again.
 */
export class GameAnalysis {
  readonly #options: GameAnalysisOptions;
  readonly #positions: (PositionAnalysis | null)[];
  /** Position index by FEN, to answer evaluate_position from the analysis. */
  readonly #plyByFen = new Map<string, number>();
  readonly #abort = new AbortController();
  #failed: string | null = null;
  #running: Promise<void> = Promise.resolve();
  #writes: Promise<void> = Promise.resolve();
  #writeQueued = false;

  private constructor(options: GameAnalysisOptions, positions: (PositionAnalysis | null)[]) {
    this.#options = options;
    this.#positions = positions;
    for (let ply = 0; ply < positions.length; ply++) {
      const fen = fenAtPly(options.game, ply);
      if (!this.#plyByFen.has(fen)) this.#plyByFen.set(fen, ply);
    }
  }

  /** Loads the saved analysis (if it matches this engine and budget). Call start() to go on. */
  static async load(options: GameAnalysisOptions): Promise<GameAnalysis> {
    return new GameAnalysis(options, await loadPositions(options));
  }

  get game(): Game {
    return this.#options.game;
  }

  get state(): AnalysisState {
    return { nodes: this.#options.nodes, positions: [...this.#positions], failed: this.#failed };
  }

  get done(): boolean {
    return this.#positions.every((position) => position !== null);
  }

  /** The analysed position with this FEN, if it is a position of the game already analysed. */
  lookup(fen: string): PositionAnalysis | null {
    const ply = this.#plyByFen.get(fen);
    return ply === undefined ? null : (this.#positions[ply] ?? null);
  }

  /** Queues every position not analysed yet, in game order. */
  start(): void {
    const { game, pool, nodes } = this.#options;
    const missing = this.#positions.flatMap((position, ply) => (position === null ? [ply] : []));
    if (missing.length === 0) return;
    const signal = this.#abort.signal;
    const searches = missing.map(async (ply) => {
      const fen = fenAtPly(game, ply);
      const result = await pool.search(fen, { nodes, multiPv: 1, priority: "background", signal });
      const line = result.lines[0];
      if (!line) throw new Error(`Stockfish returned no line for ply ${ply}`);
      const position: PositionAnalysis = {
        eval: evaluationFromUci(line.score, fen.split(" ")[1] === "b" ? "black" : "white"),
        best: result.bestMove,
        pv: line.pv.slice(0, PV_PLIES),
      };
      this.#positions[ply] = position;
      this.#save();
      this.#options.onPosition(ply, position);
    });
    this.#running = Promise.allSettled(searches).then((results) => {
      const failure = results.find(
        (result): result is PromiseRejectedResult =>
          result.status === "rejected" && !(result.reason instanceof EngineAbortedError),
      );
      if (failure && !signal.aborted) {
        console.error("game analysis failed", failure.reason);
        this.#failed = `Stockfish stopped: ${String((failure.reason as Error)?.message ?? failure.reason)}`;
        this.#abort.abort();
        this.#options.onFailed(this.#failed);
      }
    });
  }

  /** Stops analysing (what is done stays saved) and waits for the last write. */
  async stop(): Promise<void> {
    this.#abort.abort();
    await this.#running;
    await this.#writes;
  }

  /** Resolves once the queued positions have finished (for tests and scripts). */
  async finished(): Promise<void> {
    await this.#running;
    await this.#writes;
  }

  /** Writes the file, coalescing positions that finish while a write is in progress. */
  #save(): void {
    if (this.#writeQueued) return;
    this.#writeQueued = true;
    this.#writes = this.#writes.then(async () => {
      this.#writeQueued = false;
      const { file, nodes } = this.#options;
      try {
        await mkdir(dirname(file), { recursive: true, mode: 0o700 });
        const temp = `${file}.${process.pid}.tmp`;
        const saved = { engine: ENGINE_ID, nodes, positions: this.#positions };
        await writeFile(temp, `${JSON.stringify(saved)}\n`, { mode: 0o600 });
        await rename(temp, file);
      } catch (error) {
        console.error(`could not save ${file}`, error);
      }
    });
  }
}
