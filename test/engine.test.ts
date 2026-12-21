import { afterAll, describe, expect, it } from "vitest";
import { evaluatePosition } from "../src/server/engine/evaluate.ts";
import { EnginePool } from "../src/server/engine/pool.ts";
import { parsePgn } from "../src/shared/game.ts";
import { SAMPLE_PGN } from "../src/shared/samplePgn.ts";

// The real vendored Stockfish, with small node budgets so the tests stay fast.
const pool = new EnginePool({ size: 2, hashMb: 16 });
const game = parsePgn(SAMPLE_PGN);
const fenAfter = (ply: number) => game.plies[ply - 1]!.fen;

afterAll(() => pool.close());

describe("Stockfish (vendored lite build)", () => {
  it("finds the Opera Game's mate in two", async () => {
    const evaluation = await evaluatePosition(pool, fenAfter(30), { nodes: 50_000 });
    expect(evaluation).toMatchObject({
      sideToMove: "white",
      note: expect.stringContaining("best first for White"),
      lines: [{ eval: "#2", verdict: "White mates in 2" }],
    });
    if (!("lines" in evaluation)) throw new Error("expected lines");
    expect(evaluation.lines[0]!.moves).toMatch(/^16\.Qb8\+ Nxb8 17\.Rd8#/);
  });

  it("gives the same result for the same position, whatever was searched before", async () => {
    const options = { nodes: 100_000, lines: 2 } as const;
    const first = await evaluatePosition(pool, fenAfter(17), options);
    await evaluatePosition(pool, fenAfter(5), options);
    const again = await evaluatePosition(pool, fenAfter(17), options);
    expect(again).toEqual(first);
  });

  it("reports a finished game instead of searching", async () => {
    expect(await evaluatePosition(pool, fenAfter(33))).toEqual({
      fen: fenAfter(33),
      gameOver: "checkmate",
      result: "1-0",
    });
  });

  it("runs interactive searches before queued background ones", async () => {
    const finished: string[] = [];
    const search = (label: string, priority: "interactive" | "background") =>
      pool
        .search(fenAfter(10), { nodes: 30_000, multiPv: 1, priority })
        .then(() => finished.push(label));
    // Both engines get busy with background work, and more waits in the queue.
    const background = Array.from({ length: 6 }, (_, index) => search(`bg${index}`, "background"));
    const interactive = search("claude", "interactive");
    await Promise.all([...background, interactive]);
    // Two background searches were already running; the interactive one starts next. Under load
    // the other engine may finish one more background search while it runs.
    expect(finished.indexOf("claude")).toBeLessThanOrEqual(3);
  });

  it("drops a queued search that is cancelled before it starts", async () => {
    const busy = [0, 1, 2].map(() => pool.search(fenAfter(10), { nodes: 50_000, multiPv: 1, priority: "background" }));
    const controller = new AbortController();
    const cancelled = pool.search(fenAfter(12), {
      nodes: 50_000,
      multiPv: 1,
      priority: "background",
      signal: controller.signal,
    });
    controller.abort();
    await expect(cancelled).rejects.toThrow(/cancelled/);
    await Promise.all(busy);
  });
});
