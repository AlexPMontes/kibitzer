import { describe, expect, it } from "vitest";
import type { PositionAnalysis } from "../shared/protocol.ts";
import { parsePgn } from "../shared/game.ts";
import { BoardStore } from "./boardStore.ts";
import { gameContextText } from "./boardTools.ts";

const board = new BoardStore("test", parsePgn('[White "Me"]\n[Black "Rival"]\n\n1. e4 e5 2. Qh5 Nc6 3. Qxf7+'));
const at = (cp: number, best: string | null): PositionAnalysis => ({ eval: { kind: "cp", cp }, best, pv: [] });
const analysis = [at(30, "e2e4"), at(30, "e7e5"), at(30, "g1f3"), at(-20, "b8c6"), at(-30, "f1c4"), at(-180, "e8f7")];

describe("get_game_context text", () => {
  it("annotates each move with who played it, Stockfish's eval and marks", () => {
    const text = gameContextText(board, { side: () => "white", analysis: () => analysis, nodes: 1000 });
    expect(text).toContain("White: Me (the user)\nBlack: Rival\n");
    expect(text).toContain("Stockfish 19 lite analysed every position (1,000 nodes each).");
    expect(text).toContain("Errors: you (White) 0 ?!, 1 ?, 0 ??; opponent (Black) 0 ?!, 0 ?, 0 ??.");
    expect(text).toContain(
      [
        "ply 1: 1.e4 you +0.30 top",
        "ply 2: 1...e5 opp +0.30 top",
        "ply 3: 2.Qh5 you -0.20",
        "ply 4: 2...Nc6 opp -0.30 top",
        "ply 5: 3.Qxf7+ you -1.80 ? best Bc4",
      ].join("\n"),
    );
  });

  it("says what is still pending, and does not guess the user's side", () => {
    const partial = [...analysis.slice(0, 3), null, null, null];
    const text = gameContextText(board, { side: () => null, analysis: () => partial });
    expect(text).toContain("White: Me\n");
    expect(text).toContain("3 of 6 positions done");
    expect(text).toContain("The app does not know which side the user played.");
    expect(text).toContain("Errors so far: White 0 ?!, 0 ?, 0 ??; Black 0 ?!, 0 ?, 0 ??.");
    expect(text).toContain("ply 2: 1...e5 +0.30 top\nply 3: 2.Qh5\nply 4: 2...Nc6\n");
  });

  it("adds each move's clock, explained, only when the PGN has them", () => {
    const moves = "1. e4 {[%clk 0:04:59.8]} 1... e5 {[%clk 0:04:50]} 2. Qh5 {[%clk 0:03:46.9]} 2... Nc6";
    const timed = new BoardStore("timed", parsePgn(`[TimeControl "300"]\n\n${moves}`));
    const text = gameContextText(timed);
    expect(text).toContain('"clock 3:46 (3.5s)"');
    expect(text).toContain(
      "ply 1: 1.e4 clock 4:59\nply 2: 1...e5 clock 4:50\nply 3: 2.Qh5 clock 3:46 (1:12)\nply 4: 2...Nc6",
    );
    expect(gameContextText(board)).not.toContain("clock");
  });
});
