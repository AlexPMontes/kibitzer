import { describe, expect, it } from "vitest";
import { clampPly, fenAtPly, moveLabel, parsePgn } from "./game.ts";
import { SAMPLE_PGN } from "./samplePgn.ts";

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

describe("parsePgn", () => {
  const game = parsePgn(SAMPLE_PGN);

  it("reads the headers and the whole mainline", () => {
    expect(game.headers.White).toBe("Paul Morphy");
    expect(game.plies).toHaveLength(33);
    expect(game.startFen).toBe(START_FEN);
  });

  it("numbers plies and moves", () => {
    expect(game.plies[0]).toMatchObject({ ply: 1, moveNumber: 1, color: "white", san: "e4" });
    expect(game.plies[1]).toMatchObject({ ply: 2, moveNumber: 1, color: "black", san: "e5" });
    const last = game.plies.at(-1)!;
    expect(last).toMatchObject({ ply: 33, moveNumber: 17, color: "white", san: "Rd8#" });
    expect(moveLabel(last)).toBe("17.Rd8#");
    expect(moveLabel(game.plies[31]!)).toBe("16...Nxb8");
  });

  it("gives the position at any ply, clamped to the game", () => {
    expect(fenAtPly(game, 0)).toBe(START_FEN);
    expect(fenAtPly(game, 1)).toBe(game.plies[0]!.fen);
    expect(fenAtPly(game, 99)).toBe(game.plies[32]!.fen);
    expect(clampPly(game, -3)).toBe(0);
  });

  it("rejects invalid PGN", () => {
    expect(() => parsePgn("1. e4 e5 2. Ke3 Ke6 3. Qh8")).toThrow();
  });
});
