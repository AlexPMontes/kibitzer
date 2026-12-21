/**
 * Phase 1, step 1 spike: which Stockfish build and which search limit to use in the server.
 *
 * For each engine given on the command line (a stockfish.js file run with Node, or a native
 * binary), measures start-up time, time per position over the sample game under several limits,
 * whether two fresh runs give identical results, and memory. Engines are run as child processes
 * speaking UCI over stdin/stdout, the same way the server will run them.
 *
 *   npm run spike:stockfish -- /path/to/stockfish-19-lite-single.js [/path/to/other-engine]
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { execFileSync } from "node:child_process";
import { basename } from "node:path";
import { createInterface } from "node:readline";
import { parsePgn } from "../src/shared/game.ts";
import { SAMPLE_PGN } from "../src/shared/samplePgn.ts";

interface SearchResult {
  readonly score: string;
  readonly bestMove: string;
  readonly pv: string;
  readonly depth: number;
  readonly nodes: number;
  readonly ms: number;
}

class Engine {
  readonly #process: ChildProcessWithoutNullStreams;
  readonly #waiters: { test: (line: string) => boolean; resolve: (line: string) => void }[] = [];
  #lastInfo = "";

  constructor(path: string) {
    this.#process = path.endsWith(".js")
      ? spawn(process.execPath, [path], { stdio: "pipe" })
      : spawn(path, [], { stdio: "pipe" });
    const lines = createInterface({ input: this.#process.stdout });
    lines.on("line", (line) => {
      if (line.startsWith("info") && line.includes(" pv ")) this.#lastInfo = line;
      const index = this.#waiters.findIndex((waiter) => waiter.test(line));
      if (index >= 0) this.#waiters.splice(index, 1)[0]!.resolve(line);
    });
  }

  get pid(): number {
    return this.#process.pid ?? -1;
  }

  send(command: string): void {
    this.#process.stdin.write(`${command}\n`);
  }

  waitFor(test: (line: string) => boolean): Promise<string> {
    return new Promise((resolve) => this.#waiters.push({ test, resolve }));
  }

  async start(options: Record<string, string>): Promise<void> {
    this.send("uci");
    await this.waitFor((line) => line === "uciok");
    for (const [name, value] of Object.entries(options)) this.send(`setoption name ${name} value ${value}`);
    await this.ready();
  }

  async ready(): Promise<void> {
    this.send("isready");
    await this.waitFor((line) => line === "readyok");
  }

  async search(fen: string, limit: string): Promise<SearchResult> {
    this.#lastInfo = "";
    const started = performance.now();
    this.send(`position fen ${fen}`);
    this.send(`go ${limit}`);
    const bestLine = await this.waitFor((line) => line.startsWith("bestmove"));
    const ms = performance.now() - started;
    const info = this.#lastInfo;
    const field = (name: string) => new RegExp(` ${name} (\\S+)`).exec(info)?.[1] ?? "";
    const score = / score (cp|mate) (-?\d+)/.exec(info);
    return {
      score: score ? `${score[1]} ${score[2]}` : "none",
      bestMove: bestLine.split(" ")[1] ?? "",
      pv: / pv (.*)$/.exec(info)?.[1]?.split(" ").slice(0, 6).join(" ") ?? "",
      depth: Number(field("depth")),
      nodes: Number(field("nodes")),
      ms,
    };
  }

  quit(): void {
    this.send("quit");
    setTimeout(() => this.#process.kill(), 500);
  }
}

function rssMb(pid: number): number {
  try {
    return Number(execFileSync("ps", ["-o", "rss=", "-p", String(pid)]).toString().trim()) / 1024;
  } catch {
    return Number.NaN;
  }
}

const game = parsePgn(SAMPLE_PGN);
// Every position of the game, before the first move up to the final mate.
const positions = [game.startFen, ...game.plies.map((ply) => ply.fen)];

const LIMITS = ["nodes 200000", "nodes 1000000", "depth 16", "movetime 200"];

interface RunSummary {
  readonly results: SearchResult[];
  readonly totalMs: number;
  readonly peakRss: number;
}

/** Analyses every position on a fresh engine process, as a game analysis would. */
async function analyseGame(path: string, limit: string, clearHashEachPosition: boolean): Promise<RunSummary> {
  const engine = new Engine(path);
  await engine.start({ Threads: "1", Hash: "64" });
  engine.send("ucinewgame");
  await engine.ready();
  const results: SearchResult[] = [];
  let peakRss = 0;
  const started = performance.now();
  for (const fen of positions) {
    if (clearHashEachPosition) {
      engine.send("ucinewgame");
      await engine.ready();
    }
    results.push(await engine.search(fen, limit));
    peakRss = Math.max(peakRss, rssMb(engine.pid));
  }
  const totalMs = performance.now() - started;
  engine.quit();
  return { results, totalMs, peakRss };
}

function sameResults(a: readonly SearchResult[], b: readonly SearchResult[]): number {
  return a.filter((result, index) => {
    const other = b[index];
    return other && result.score === other.score && result.bestMove === other.bestMove && result.pv === other.pv;
  }).length;
}

const engines = process.argv.slice(2);
if (engines.length === 0) {
  console.error("Usage: npm run spike:stockfish -- <engine.js | native binary> [...]");
  process.exit(2);
}

const baseline = new Map<string, SearchResult[]>();
for (const path of engines) {
  const name = basename(path);
  const loadStarted = performance.now();
  const probe = new Engine(path);
  await probe.start({ Threads: "1", Hash: "64" });
  const loadMs = performance.now() - loadStarted;
  const loadRss = rssMb(probe.pid);
  probe.quit();
  console.log(`\n### ${name}\nStart-up to readyok: ${(loadMs / 1000).toFixed(2)} s, memory after load: ${loadRss.toFixed(0)} MB`);
  console.log(`${positions.length} positions per run, Threads=1, Hash=64 MB.\n`);
  console.log("| Limit | Hash between positions | Game total | Per position (avg / max) | Avg depth | Same result on a 2nd run | Peak RSS |");
  console.log("|---|---|---|---|---|---|---|");
  for (const limit of LIMITS) {
    for (const clear of [false, true]) {
      if (limit.startsWith("movetime") && clear) continue;
      const first = await analyseGame(path, limit, clear);
      const second = await analyseGame(path, limit, clear);
      const times = first.results.map((result) => result.ms);
      const avgDepth = first.results.reduce((sum, result) => sum + result.depth, 0) / first.results.length;
      console.log(
        `| ${limit} | ${clear ? "cleared" : "kept"} | ${(first.totalMs / 1000).toFixed(1)} s | ` +
          `${(times.reduce((a, b) => a + b, 0) / times.length).toFixed(0)} / ${Math.max(...times).toFixed(0)} ms | ` +
          `${avgDepth.toFixed(1)} | ${sameResults(first.results, second.results)}/${positions.length} | ${first.peakRss.toFixed(0)} MB |`,
      );
      if (limit === "nodes 1000000" && clear) baseline.set(name, first.results);
    }
  }
}

// How much do the builds disagree at the same node budget?
const names = [...baseline.keys()];
for (let i = 0; i < names.length; i++) {
  for (let j = i + 1; j < names.length; j++) {
    const a = baseline.get(names[i]!)!;
    const b = baseline.get(names[j]!)!;
    const sameBest = a.filter((result, index) => result.bestMove === b[index]?.bestMove).length;
    console.log(`\n${names[i]} vs ${names[j]} at nodes 1000000: same best move in ${sameBest}/${positions.length} positions`);
    for (const [index, result] of a.entries()) {
      const other = b[index]!;
      console.log(`  ply ${index}: ${result.score} ${result.bestMove} | ${other.score} ${other.bestMove}`);
    }
  }
}
