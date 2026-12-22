import { availableParallelism } from "node:os";
import { join } from "node:path";
import { packageRoot } from "../paths.ts";
import { EngineAbortedError, UciEngine, type UciSearchOptions, type UciSearchResult } from "./uci.ts";

/** The vendored Stockfish build (see vendor/stockfish/README.md). */
export const BUNDLED_ENGINE_PATH = join(packageRoot(), "vendor/stockfish/stockfish-19-lite-single.js");

/**
 * Two engines, so the game analysis goes twice as fast, but one on machines with two threads or
 * fewer, to leave the rest of the computer responsive. Claude's searches jump the queue.
 */
export const DEFAULT_POOL_SIZE = availableParallelism() > 2 ? 2 : 1;
export const DEFAULT_HASH_MB = 16;

/**
 * `interactive`: Claude or the user is waiting for this result.
 * `background`: whole-game analysis, which waits behind interactive work.
 */
export type SearchPriority = "interactive" | "background";

export interface PoolSearchOptions extends UciSearchOptions {
  readonly priority: SearchPriority;
}

export interface EnginePoolOptions {
  readonly enginePath?: string;
  /** Engines running at once. Each uses one thread, so results stay deterministic. */
  readonly size: number;
  /** Hash per engine. It is cleared before every position, so a small one is enough. */
  readonly hashMb: number;
}

interface Task {
  readonly fen: string;
  readonly options: PoolSearchOptions;
  readonly resolve: (result: UciSearchResult) => void;
  readonly reject: (error: unknown) => void;
}

/**
 * A few Stockfish processes and a two-level queue: interactive searches always start before
 * queued background ones. Engines start on first use and are replaced if they crash.
 */
export class EnginePool {
  readonly #options: EnginePoolOptions;
  readonly #idle: UciEngine[] = [];
  readonly #queues: Record<SearchPriority, Task[]> = { interactive: [], background: [] };
  #running = 0;
  #starting = 0;
  #closed = false;
  readonly #all = new Set<UciEngine>();

  constructor(options: EnginePoolOptions) {
    this.#options = options;
  }

  search(fen: string, options: PoolSearchOptions): Promise<UciSearchResult> {
    if (this.#closed) return Promise.reject(new Error("The engine pool is closed"));
    if (options.signal?.aborted) return Promise.reject(new EngineAbortedError());
    return new Promise((resolve, reject) => {
      const task: Task = { fen, options, resolve, reject };
      this.#queues[options.priority].push(task);
      // A cancelled task that has not started yet just leaves the queue.
      options.signal?.addEventListener(
        "abort",
        () => {
          const queue = this.#queues[options.priority];
          const index = queue.indexOf(task);
          if (index >= 0) {
            queue.splice(index, 1);
            reject(new EngineAbortedError());
          }
        },
        { once: true },
      );
      this.#dispatch();
    });
  }

  /** Searches waiting to start, per priority (for tests and progress reporting). */
  get queued(): Readonly<Record<SearchPriority, number>> {
    return { interactive: this.#queues.interactive.length, background: this.#queues.background.length };
  }

  close(): void {
    this.#closed = true;
    for (const task of [...this.#queues.interactive, ...this.#queues.background]) {
      task.reject(new Error("The engine pool is closed"));
    }
    this.#queues.interactive = [];
    this.#queues.background = [];
    for (const engine of this.#all) engine.close();
  }

  #nextTask(): Task | undefined {
    return this.#queues.interactive.shift() ?? this.#queues.background.shift();
  }

  #dispatch(): void {
    while (!this.#closed && this.#queues.interactive.length + this.#queues.background.length > 0) {
      const engine = this.#idle.pop();
      if (engine) {
        if (!engine.alive) {
          this.#all.delete(engine);
          continue;
        }
        const task = this.#nextTask()!;
        void this.#run(engine, task);
        continue;
      }
      if (this.#all.size + this.#starting < this.#options.size) {
        this.#startEngine();
        continue;
      }
      return;
    }
  }

  #startEngine(): void {
    this.#starting++;
    UciEngine.start(this.#options.enginePath ?? BUNDLED_ENGINE_PATH, { hashMb: this.#options.hashMb }).then(
      (engine) => {
        this.#starting--;
        if (this.#closed) {
          engine.close();
          return;
        }
        this.#all.add(engine);
        this.#idle.push(engine);
        this.#dispatch();
      },
      (error: unknown) => {
        this.#starting--;
        // Without an engine nothing can run: fail what is waiting instead of hanging.
        if (this.#all.size === 0 && this.#starting === 0) {
          for (const task of [...this.#queues.interactive, ...this.#queues.background]) task.reject(error);
          this.#queues.interactive = [];
          this.#queues.background = [];
        }
      },
    );
  }

  async #run(engine: UciEngine, task: Task): Promise<void> {
    this.#running++;
    try {
      task.resolve(await engine.search(task.fen, task.options));
    } catch (error) {
      task.reject(error);
    } finally {
      this.#running--;
      if (engine.alive && !this.#closed) this.#idle.push(engine);
      else {
        this.#all.delete(engine);
        engine.close();
      }
      this.#dispatch();
    }
  }
}
