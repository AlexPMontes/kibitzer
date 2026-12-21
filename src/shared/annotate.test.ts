import { describe, expect, it } from "vitest";
import { annotateGame, type AnalysedPosition } from "./annotate.ts";
import type { Evaluation } from "./classify.ts";
import { parsePgn } from "./game.ts";

const cp = (value: number): Evaluation => ({ kind: "cp", cp: value });
const at = (value: number, best: string | null): AnalysedPosition => ({ eval: cp(value), best });

describe("annotateGame", () => {
  const game = parsePgn("1. e4 e5 2. Qh5 Nc6");

  it("marks the engine's first choice and judges the rest from the drop in winning chances", () => {
    const notes = annotateGame(game, [at(30, "e2e4"), at(30, "c7c5"), at(180, "g1f3"), at(-20, "b8c6"), at(-30, null)]);
    expect(notes.map((note) => note.top)).toEqual([true, false, false, true]);
    // 1...e5 lets White go from +0.30 to +1.80: a mistake by Black, who should have played 1...c5.
    expect(notes[1]).toEqual({ eval: cp(180), top: false, judgement: "mistake", best: "c7c5" });
    // 2.Qh5 throws that away: a blunder; the engine's move is given.
    expect(notes[2]).toMatchObject({ judgement: "blunder", best: "g1f3" });
    expect(notes[3]).toEqual({ eval: cp(-30), top: true, judgement: null, best: null });
  });

  it("leaves what is not analysed yet unknown", () => {
    const notes = annotateGame(game, [at(30, "e2e4"), null, at(250, "g1f3")]);
    expect(notes[0]).toEqual({ eval: null, top: true, judgement: null, best: null });
    expect(notes[1]).toEqual({ eval: cp(250), top: null, judgement: null, best: null });
    expect(notes[2]).toEqual({ eval: null, top: false, judgement: null, best: null });
    expect(notes[3]).toEqual({ eval: null, top: null, judgement: null, best: null });
  });

  it("compares promotions with the promotion piece", () => {
    const promotion = parsePgn('[SetUp "1"]\n[FEN "8/4P1k1/8/8/8/8/8/4K3 w - - 0 1"]\n\n1. e8=N');
    expect(promotion.plies[0]?.uci).toBe("e7e8n");
    const [queen] = annotateGame(promotion, [at(900, "e7e8q"), at(0, null)]);
    expect(queen).toMatchObject({ top: false, judgement: "blunder", best: "e7e8q" });
  });
});
