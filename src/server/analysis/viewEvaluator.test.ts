import { afterAll, describe, expect, it } from "vitest";
import type { PositionAnalysis } from "../../shared/protocol.ts";
import { EnginePool } from "../engine/pool.ts";
import { ViewEvaluator } from "./viewEvaluator.ts";

const pool = new EnginePool({ size: 1, hashMb: 16 });
afterAll(() => pool.close());

const AFTER_E4 = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
const AFTER_D4 = "rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1";
const MATED = "rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3";

describe("ViewEvaluator", () => {
  it("evaluates the position shown, cancelling the one it replaced, and remembers results", async () => {
    const evaluated: string[] = [];
    let done!: (position: PositionAnalysis) => void;
    const finished = new Promise<PositionAnalysis>((resolve) => (done = resolve));
    const evaluator = new ViewEvaluator({
      pool,
      nodes: 20_000,
      known: () => null,
      onEvaluated: (fen, position) => {
        evaluated.push(fen);
        if (fen === AFTER_D4) done(position);
      },
    });
    evaluator.show(AFTER_E4);
    evaluator.show(AFTER_D4);
    const position = await finished;
    expect(evaluated).toEqual([AFTER_D4]);
    expect(evaluator.lookup(AFTER_D4)).toEqual(position);
    expect(evaluator.lookup(AFTER_E4)).toBeNull();

    // Shown again: answered from what it remembers, without a new search.
    evaluator.show(null);
    evaluator.show(AFTER_D4);
    expect(evaluated).toEqual([AFTER_D4]);
    expect(evaluator.entries()).toEqual([{ fen: AFTER_D4, position }]);
  });

  it("knows game-over positions without searching, and leaves game positions to the analysis", () => {
    const evaluated: [string, PositionAnalysis][] = [];
    const evaluator = new ViewEvaluator({
      pool,
      nodes: 20_000,
      known: (fen) => (fen === AFTER_E4 ? { eval: { kind: "cp", cp: 30 }, best: "e7e5", pv: ["e7e5"] } : null),
      onEvaluated: (fen, position) => evaluated.push([fen, position]),
    });
    evaluator.show(MATED);
    expect(evaluated).toEqual([[MATED, { eval: { kind: "over", winner: "black" }, best: null, pv: [] }]]);
    evaluator.show(AFTER_E4);
    expect(evaluator.lookup(AFTER_E4)).toBeNull();
    evaluator.stop();
  });
});
