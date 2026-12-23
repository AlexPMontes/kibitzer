import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";
import { reviewGame } from "../../shared/annotate.ts";
import { evaluationFromUci } from "../../shared/classify.ts";
import { fenAtPly, parsePgn, type Game } from "../../shared/game.ts";
import { GameReview, type PositionAnalysis } from "../../shared/protocol.ts";
import { ENGINE_ID } from "../engine/evaluate.ts";
import { EnginePool } from "../engine/pool.ts";
import { overPosition } from "./gameAnalysis.ts";

/**
 * A tenth of the full analysis. On real games the accuracy came out within 4 points (of 100) of
 * the full one: enough to compare games, and a game takes seconds.
 */
export const QUICK_NODES = 100_000;
const PAUSE_CHECK_MS = 500;

const SavedReviews = z.object({
  engine: z.string(),
  nodes: z.number().int(),
  reviews: z.record(z.string(), GameReview),
});

export interface QuickReviewsOptions {
  /** Where the reviews are kept, so a game is looked at only once. */
  readonly file: string;
  /** While this says so, it leaves the processor to whatever the user is waiting for. */
  readonly paused: () => boolean;
  readonly onReview: (id: string, review: GameReview) => void;
  readonly nodes?: number;
}

/**
 * A quick look by Stockfish at the games the user has not opened, for the list to say how each one
 * went. One game at a time, on one engine that is only open while there is something to look at.
 */
export class QuickReviews {
  readonly #options: QuickReviewsOptions;
  readonly #nodes: number;
  readonly #reviews: Map<string, GameReview>;
  #queue: { readonly id: string; readonly pgn: string }[] = [];
  #running: Promise<void> | null = null;
  readonly #abort = new AbortController();

  private constructor(options: QuickReviewsOptions, reviews: Map<string, GameReview>) {
    this.#options = options;
    this.#nodes = options.nodes ?? QUICK_NODES;
    this.#reviews = reviews;
  }

  static async load(options: QuickReviewsOptions): Promise<QuickReviews> {
    let reviews = new Map<string, GameReview>();
    try {
      const saved = SavedReviews.safeParse(JSON.parse(await readFile(options.file, "utf8")));
      if (saved.success && saved.data.engine === ENGINE_ID && saved.data.nodes === (options.nodes ?? QUICK_NODES)) {
        reviews = new Map(Object.entries(saved.data.reviews));
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.warn(`ignoring ${options.file}`, error);
    }
    return new QuickReviews(options, reviews);
  }

  /** The reviews there are of these games. */
  of(ids: readonly string[]): Record<string, GameReview> {
    return Object.fromEntries(
      ids.flatMap((id) => {
        const review = this.#reviews.get(id);
        return review ? [[id, review]] : [];
      }),
    );
  }

  /** Looks at these games, in this order, instead of the ones still waiting. */
  request(games: readonly { readonly id: string; readonly pgn: string }[]): void {
    this.#queue = games.filter(({ id }) => !this.#reviews.has(id));
    if (this.#queue.length === 0 || this.#abort.signal.aborted) return;
    this.#running ??= this.#run().finally(() => (this.#running = null));
  }

  async stop(): Promise<void> {
    this.#abort.abort();
    await this.#running;
  }

  /** Resolves once every requested game has been looked at (for tests). */
  async finished(): Promise<void> {
    await this.#running;
  }

  async #run(): Promise<void> {
    const pool = new EnginePool({ size: 1, hashMb: 16 });
    try {
      for (let next = this.#queue.shift(); next; next = this.#queue.shift()) {
        const { id, pgn } = next;
        if (this.#reviews.has(id)) continue;
        let game: Game;
        try {
          game = parsePgn(pgn);
        } catch {
          continue; // Opening it will say what is wrong with it.
        }
        const positions: PositionAnalysis[] = [];
        for (let ply = 0; ply <= game.plies.length; ply++) {
          await this.#turn();
          if (this.#abort.signal.aborted) return;
          positions.push(await this.#look(pool, fenAtPly(game, ply)));
        }
        const review = reviewGame(game, positions);
        this.#reviews.set(id, review);
        await this.#save();
        this.#options.onReview(id, review);
      }
    } catch (error) {
      if (!this.#abort.signal.aborted) console.warn("stopped looking at the listed games", error);
    } finally {
      pool.close();
    }
  }

  async #turn(): Promise<void> {
    while (this.#options.paused() && !this.#abort.signal.aborted) {
      await new Promise((resolve) => setTimeout(resolve, PAUSE_CHECK_MS));
    }
  }

  async #look(pool: EnginePool, fen: string): Promise<PositionAnalysis> {
    const over = overPosition(fen);
    if (over) return over;
    const { signal } = this.#abort;
    const result = await pool.search(fen, { nodes: this.#nodes, multiPv: 1, priority: "background", signal });
    const line = result.lines[0];
    if (!line) throw new Error(`Stockfish returned no line for ${fen}`);
    const side = fen.split(" ")[1] === "b" ? "black" : "white";
    return { eval: evaluationFromUci(line.score, side), best: result.bestMove, pv: [] };
  }

  async #save(): Promise<void> {
    const { file } = this.#options;
    try {
      await mkdir(dirname(file), { recursive: true, mode: 0o700 });
      const temp = `${file}.${process.pid}.tmp`;
      const saved = { engine: ENGINE_ID, nodes: this.#nodes, reviews: Object.fromEntries(this.#reviews) };
      await writeFile(temp, `${JSON.stringify(saved)}\n`, { mode: 0o600 });
      await rename(temp, file);
    } catch (error) {
      console.error(`could not save ${file}`, error);
    }
  }
}
