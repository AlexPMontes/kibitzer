import { describe, expect, it } from "vitest";
import game from "./game.json";
import {
  AT_BACK,
  AT_END,
  AT_LINE_END,
  AT_MISTAKE,
  LENGTH,
  readFen,
  recentMoves,
  sample,
  stepAt,
  STEPS,
  track,
} from "./timeline.ts";

describe("the landing page's story", () => {
  const placements = track(STEPS);

  it("shows every position exactly as its FEN says", () => {
    placements.forEach((placed, i) => {
      const types = new Map([...placed].map(([square, piece]) => [square, piece.type]));
      expect(types).toEqual(readFen(STEPS[i]!.fen));
    });
  });

  it("needs only the 32 pieces of a set, each in one place", () => {
    const all = new Set(placements.flatMap((placed) => [...placed.values()].map((piece) => piece.id)));
    expect(all.size).toBe(32);
    for (const placed of placements) expect(new Set([...placed.values()].map((p) => p.id)).size).toBe(placed.size);
  });

  it("moves one piece at a time, two when castling", () => {
    for (let i = 1; i < placements.length; i++) {
      const before = new Map([...placements[i - 1]!].map(([square, piece]) => [piece.id, square]));
      const moved = [...placements[i]!].filter(
        ([square, piece]) => before.has(piece.id) && before.get(piece.id) !== square,
      );
      const castling = [STEPS[i]!.label, STEPS[i - 1]!.label].some((label) => label?.includes("O-O"));
      expect(moved.length, `step ${i}`).toBeLessThanOrEqual(castling ? 2 : 1);
      expect(moved.length, `step ${i}`).toBeGreaterThan(0);
    }
  });

  it("goes back to the mistake after the better line, and ends in mate", () => {
    expect(STEPS[AT_MISTAKE]!.label).toBe("9...b5");
    expect(STEPS[AT_LINE_END]!.label).toBe("11...Qb4");
    expect(STEPS[AT_BACK]!.fen).toBe(STEPS[AT_MISTAKE]!.fen);
    expect(STEPS[AT_END]!.label).toBe("17.Rd8#");
    expect(stepAt(0)).toBe(0);
    expect(stepAt(LENGTH)).toBe(AT_END);
  });

  it("lists the moves on the board, also while the better line is taken back", () => {
    const labels = (index: number) => recentMoves(index).map((move) => move.label);
    expect(labels(0)).toEqual([]);
    expect(labels(AT_MISTAKE + 1)).toEqual(["7...Qe7", "8.Nc3", "8...c6", "9.Bg5"]);
    expect(labels(AT_MISTAKE + 2)).toEqual(["9...Na6"]);
    expect(labels(AT_LINE_END + 1)).toEqual(["9...Na6", "10.Bxa6", "10...bxa6", "11.O-O"]);
    expect(labels(AT_BACK)).toEqual(labels(AT_MISTAKE));
  });

  it("says about 9...b5 what the app says", () => {
    expect(game.moves[AT_MISTAKE - 1]!.mark).not.toBeNull();
  });

  it("samples a track between its points and holds it outside", () => {
    const points = [
      [1, 0],
      [2, 10],
    ] as const;
    expect([0, 1, 1.5, 2, 3].map((at) => sample(points, at))).toEqual([0, 0, 5, 10, 10]);
  });
});
