import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";

/** A score from the point of view of the side to move, as UCI reports it. */
export type UciScore = { readonly type: "cp" | "mate"; readonly value: number };

export interface UciLine {
  /** 1 for the best line, 2 for the second best, and so on. */
  readonly rank: number;
  readonly depth: number;
  readonly score: UciScore;
  /** Principal variation in UCI notation (e.g. "e2e4"). */
  readonly pv: readonly string[];
}

export interface UciSearchResult {
  /** Null when the side to move has no legal move. */
  readonly bestMove: string | null;
  /** Best lines, best first. Empty when there is no legal move. */
  readonly lines: readonly UciLine[];
  readonly nodes: number;
}

export interface UciSearchOptions {
  readonly nodes: number;
  readonly multiPv: number;
  readonly signal?: AbortSignal;
}

export class EngineAbortedError extends Error {
  constructor() {
    super("Engine search cancelled");
    this.name = "AbortError";
  }
}

/** Parses one `info` line with a score and a pv; other lines yield null. */
export function parseInfoLine(line: string): (UciLine & { readonly nodes: number }) | null {
  if (!line.startsWith("info ") || line.includes(" lowerbound") || line.includes(" upperbound")) return null;
  const tokens = line.split(" ");
  const value = (name: string) => {
    const index = tokens.indexOf(name);
    return index < 0 ? undefined : tokens[index + 1];
  };
  const pvIndex = tokens.indexOf("pv");
  const scoreIndex = tokens.indexOf("score");
  if (pvIndex < 0 || scoreIndex < 0) return null;
  const scoreType = tokens[scoreIndex + 1];
  const scoreValue = Number(tokens[scoreIndex + 2]);
  if ((scoreType !== "cp" && scoreType !== "mate") || !Number.isFinite(scoreValue)) return null;
  return {
    rank: Number(value("multipv") ?? 1),
    depth: Number(value("depth") ?? 0),
    score: { type: scoreType, value: scoreValue },
    pv: tokens.slice(pvIndex + 1),
    nodes: Number(value("nodes") ?? 0),
  };
}

/**
 * One Stockfish process speaking UCI. Searches run one at a time, always with a fixed node limit
 * on one thread and a cleared hash, so the same position gives the same result every time.
 */
export class UciEngine {
  readonly #process: ChildProcessWithoutNullStreams;
  #waiters: { test: (line: string) => boolean; resolve: (line: string) => void }[] = [];
  #infoListener: ((line: string) => void) | null = null;
  #exited = false;
  readonly #exitListeners = new Set<(error: Error) => void>();

  private constructor(child: ChildProcessWithoutNullStreams) {
    this.#process = child;
    createInterface({ input: child.stdout }).on("line", (line) => {
      if (line.startsWith("info ")) this.#infoListener?.(line);
      const index = this.#waiters.findIndex((waiter) => waiter.test(line));
      if (index >= 0) this.#waiters.splice(index, 1)[0]!.resolve(line);
    });
    child.stderr.resume();
    const onExit = (reason: string) => {
      if (this.#exited) return;
      this.#exited = true;
      const error = new Error(`Stockfish stopped: ${reason}`);
      for (const listener of this.#exitListeners) listener(error);
    };
    child.on("exit", (code, signal) => onExit(`exit code ${code ?? signal}`));
    child.on("error", (error) => onExit(error.message));
  }

  /** Starts an engine. `path` is a stockfish.js file (run with Node) or a native binary. */
  static async start(path: string, options: { readonly hashMb: number }): Promise<UciEngine> {
    const child = path.endsWith(".js")
      ? spawn(process.execPath, [path], { stdio: "pipe", windowsHide: true })
      : spawn(path, [], { stdio: "pipe", windowsHide: true });
    const engine = new UciEngine(child);
    engine.#send("uci");
    await engine.#waitFor((line) => line === "uciok");
    engine.#send("setoption name Threads value 1");
    engine.#send(`setoption name Hash value ${options.hashMb}`);
    await engine.#ready();
    return engine;
  }

  get alive(): boolean {
    return !this.#exited;
  }

  async search(fen: string, options: UciSearchOptions): Promise<UciSearchResult> {
    const { signal } = options;
    if (signal?.aborted) throw new EngineAbortedError();
    // A cleared hash makes the result depend only on this position, not on earlier searches.
    this.#send("ucinewgame");
    this.#send(`setoption name MultiPV value ${options.multiPv}`);
    await this.#ready();

    const lines = new Map<number, UciLine>();
    let nodes = 0;
    this.#infoListener = (line) => {
      const info = parseInfoLine(line);
      if (!info) return;
      const { nodes: infoNodes, ...uciLine } = info;
      lines.set(info.rank, uciLine);
      nodes = Math.max(nodes, infoNodes);
    };
    const onAbort = () => this.#send("stop");
    signal?.addEventListener("abort", onAbort);
    try {
      this.#send(`position fen ${fen}`);
      this.#send(`go nodes ${options.nodes}`);
      const best = await this.#waitFor((line) => line.startsWith("bestmove"));
      if (signal?.aborted) throw new EngineAbortedError();
      const move = best.split(" ")[1];
      return {
        bestMove: move && move !== "(none)" ? move : null,
        lines: [...lines.values()].filter((line) => line.pv.length > 0).sort((a, b) => a.rank - b.rank),
        nodes,
      };
    } finally {
      signal?.removeEventListener("abort", onAbort);
      this.#infoListener = null;
    }
  }

  close(): void {
    if (this.#exited) return;
    this.#send("quit");
    const timer = setTimeout(() => this.#process.kill("SIGKILL"), 1_000);
    timer.unref();
  }

  #send(command: string): void {
    if (!this.#exited) this.#process.stdin.write(`${command}\n`);
  }

  #ready(): Promise<string> {
    this.#send("isready");
    return this.#waitFor((line) => line === "readyok");
  }

  #waitFor(test: (line: string) => boolean): Promise<string> {
    return new Promise((resolve, reject) => {
      if (this.#exited) {
        reject(new Error("Stockfish is not running"));
        return;
      }
      const onExit = (error: Error) => {
        this.#waiters = this.#waiters.filter((waiter) => waiter.resolve !== done);
        reject(error);
      };
      const done = (line: string) => {
        this.#exitListeners.delete(onExit);
        resolve(line);
      };
      this.#exitListeners.add(onExit);
      this.#waiters.push({ test, resolve: done });
    });
  }
}
