import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { GameAnalysis, type GameAnalysisOptions } from "../src/server/analysis/gameAnalysis.ts";
import { startServer } from "../src/server/app.ts";
import { BoardStore } from "../src/server/boardStore.ts";
import { createBoardToolHandlers } from "../src/server/boardTools.ts";
import { evaluatePosition } from "../src/server/engine/evaluate.ts";
import { EnginePool } from "../src/server/engine/pool.ts";
import { reviewGame } from "../src/shared/annotate.ts";
import { fenAtPly, parsePgn } from "../src/shared/game.ts";
import type { PositionAnalysis, ServerMessage } from "../src/shared/protocol.ts";
import { SAMPLE_PGN } from "../src/shared/samplePgn.ts";
import { TestClient } from "./wsClient.ts";

const NODES = 20_000;
const game = parsePgn(SAMPLE_PGN);
const pool = new EnginePool({ size: 2, hashMb: 16 });
afterAll(() => pool.close());

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "kibitzer-analysis-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function options(overrides: Partial<GameAnalysisOptions> = {}): GameAnalysisOptions {
  return {
    game,
    pool,
    nodes: NODES,
    file: join(dir, "sample.json"),
    onPosition: () => {},
    onFailed: (reason) => {
      throw new Error(reason);
    },
    ...overrides,
  };
}

// These run the real Stockfish, which takes longer on a busy computer.
describe("GameAnalysis", { timeout: 30_000 }, () => {
  it("analyses every position, reports each one and saves them", async () => {
    const seen: number[] = [];
    const analysis = await GameAnalysis.load(options({ onPosition: (ply) => seen.push(ply) }));
    // The final position is mate: known without the engine.
    expect(analysis.state.positions[33]).toEqual({ eval: { kind: "over", winner: "white" }, best: null, pv: [] });
    analysis.start();
    await analysis.finished();

    expect(analysis.done).toBe(true);
    expect(seen.sort((a, b) => a - b)).toEqual(Array.from({ length: 33 }, (_, ply) => ply));
    // After 15...Nxd7 White mates in 2 (16.Qb8+ Nxb8 17.Rd8#).
    expect(analysis.state.positions[30]).toMatchObject({ eval: { kind: "mate", moves: 2 }, best: "b3b8" });
    const saved = JSON.parse(await readFile(join(dir, "sample.json"), "utf8"));
    expect(saved).toMatchObject({ engine: "stockfish-19.0.2-lite-single", nodes: NODES });
    expect(saved.positions).toEqual(analysis.state.positions);
  });

  it("reopens a saved analysis without running the engine again", async () => {
    const first = await GameAnalysis.load(options());
    first.start();
    await first.finished();

    const closed = new EnginePool({ size: 1, hashMb: 16 });
    closed.close();
    const again = await GameAnalysis.load(options({ pool: closed }));
    expect(again.done).toBe(true);
    again.start();
    await again.finished();
    expect(again.state).toEqual(first.state);
  });

  it("analyses again when the node budget changed", async () => {
    const first = await GameAnalysis.load(options());
    first.start();
    await first.finished();
    const other = await GameAnalysis.load(options({ nodes: NODES * 2 }));
    expect(other.state.positions.filter((p) => p !== null)).toHaveLength(1);
  });

  it("stops when asked, keeps what it did, and resumes from there", async () => {
    let count = 0;
    const someDone = Promise.withResolvers<void>();
    const onPosition = () => void (++count === 2 && someDone.resolve());
    const analysis = await GameAnalysis.load(options({ nodes: 200_000, onPosition }));
    analysis.start();
    await someDone.promise;
    await analysis.stop();
    const partial = analysis.state.positions.filter((p) => p !== null).length;
    expect(partial).toBeGreaterThan(1);
    expect(partial).toBeLessThan(34);

    const resumed = await GameAnalysis.load(options({ nodes: 200_000 }));
    expect(resumed.state.positions.filter((p) => p !== null)).toHaveLength(partial);
    resumed.start();
    await resumed.finished();
    expect(resumed.done).toBe(true);
  }, 30_000);

  it("gives Claude exactly what a fresh search gives (one source of truth)", async () => {
    const analysis = await GameAnalysis.load(options());
    analysis.start();
    await analysis.finished();
    const board = new BoardStore("sample", game);
    const fromAnalysis = createBoardToolHandlers(board, {
      pool,
      nodes: NODES,
      known: (fen) => analysis.lookup(fen),
    });
    for (const ply of [0, 9, 17, 30]) {
      const reused = await fromAnalysis.evaluatePosition({ ply });
      const fresh = await evaluatePosition(pool, fenAtPly(game, ply), { nodes: NODES });
      expect(reused).toEqual({ position: expect.any(String), ...fresh, boardFacts: expect.any(Object) });
    }
  });

  it("answers evaluate_position from the analysis without searching, unless more lines are asked", async () => {
    const board = new BoardStore("sample", game);
    const known: PositionAnalysis = { eval: { kind: "cp", cp: -169 }, best: "e2e4", pv: ["e2e4", "e7e5"] };
    const closed = new EnginePool({ size: 1, hashMb: 16 });
    closed.close();
    const handlers = createBoardToolHandlers(board, { pool: closed, nodes: NODES, known: () => known });
    expect(await handlers.evaluatePosition({ ply: 0 })).toMatchObject({
      lines: [{ eval: "-1.69", verdict: "Black is better by 1.69", moves: "1.e4 e5" }],
    });
    await expect(handlers.evaluatePosition({ ply: 0, lines: 2 })).rejects.toThrow(/closed/);
  });

  it("keeps the one-line evaluation (the bar's) as the first line when more lines are asked", async () => {
    const board = new BoardStore("sample", game);
    const known: PositionAnalysis = { eval: { kind: "cp", cp: -169 }, best: "e2e4", pv: ["e2e4", "e7e5"] };
    const remembered: string[] = [];
    const handlers = createBoardToolHandlers(board, {
      pool,
      nodes: NODES,
      known: (fen) => (fen === game.startFen ? known : null),
      remember: (fen) => remembered.push(fen),
    });
    const result = (await handlers.evaluatePosition({ ply: 0, lines: 3 })) as {
      lines: { eval: string; moves: string }[];
    };
    expect(result.lines[0]).toMatchObject({ eval: "-1.69", moves: "1.e4 e5" });
    expect(result.lines).toHaveLength(3);
    expect(result.lines.slice(1).every((line) => !line.moves.startsWith("1.e4 "))).toBe(true);
    expect(remembered).toEqual([]);

    // A position nobody has evaluated: its one-line result is kept for the bar.
    await handlers.evaluatePosition({ ply: 1, lines: 2 });
    expect(remembered).toEqual([fenAtPly(game, 1)]);
  });
});

describe("analysis over WebSocket", () => {
  it("sends the analysis with the game and streams each position to every tab", async () => {
    const server = await startServer({ host: "127.0.0.1", port: 0, engineNodes: NODES });
    try {
      const client = new TestClient(`ws://127.0.0.1:${server.port}/ws`);
      const hello = await client.next();
      if (hello.type !== "hello") throw new Error("expected hello");
      expect(hello.analysis).toMatchObject({ nodes: NODES, failed: null });
      expect(hello.analysis.positions).toHaveLength(34);

      const positions = [...hello.analysis.positions];
      while (positions.some((p) => p === null)) {
        const message: ServerMessage = await client.next();
        if (message.type === "analysis.position" && message.gameId === "sample")
          positions[message.ply] = message.position;
      }
      await server.analysis.finished();
      expect(positions).toEqual(server.analysis.state.positions);

      // The games list learns how it went.
      const sample = (await client.nextOf("games.list")).games.find((saved) => saved.id === "sample");
      expect(sample?.review).toEqual(reviewGame(game, positions));
      expect(sample?.review?.done).toBe(34);
    } finally {
      await server.close();
    }
  }, 30_000);
});
