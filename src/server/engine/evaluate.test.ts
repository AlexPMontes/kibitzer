import { describe, expect, it } from "vitest";
import { describeScore, formatScore, numberedLine, playMoves } from "./evaluate.ts";
import { parseInfoLine } from "./uci.ts";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

describe("UCI info lines", () => {
  it("reads rank, depth, score, nodes and pv", () => {
    const info = parseInfoLine(
      "info depth 18 seldepth 25 multipv 2 score cp -34 nodes 812345 nps 900000 time 900 pv e7e5 g1f3 b8c6",
    );
    expect(info).toEqual({ rank: 2, depth: 18, score: { type: "cp", value: -34 }, nodes: 812345, pv: ["e7e5", "g1f3", "b8c6"] });
  });

  it("ignores bounds, strings and lines without a pv", () => {
    expect(parseInfoLine("info depth 10 score cp 20 lowerbound nodes 1 pv e2e4")).toBeNull();
    expect(parseInfoLine("info string NNUE evaluation using nn-61e7af4bb97d.nnue")).toBeNull();
    expect(parseInfoLine("info depth 0 score mate 0")).toBeNull();
  });
});

describe("formatting for Claude", () => {
  it("shows scores from White's point of view", () => {
    expect(formatScore({ type: "cp", value: 45 }, "w")).toBe("+0.45");
    expect(formatScore({ type: "cp", value: 45 }, "b")).toBe("-0.45");
    expect(formatScore({ type: "cp", value: 0 }, "b")).toBe("+0.00");
    expect(formatScore({ type: "mate", value: 2 }, "w")).toBe("#2");
    expect(formatScore({ type: "mate", value: 2 }, "b")).toBe("#-2");
  });

  it("says in words who is better, so a negative number cannot be misread", () => {
    expect(describeScore({ type: "cp", value: 169 }, "b")).toBe("Black is better by 1.69");
    expect(describeScore({ type: "cp", value: 32 }, "w")).toBe("White is better by 0.32");
    expect(describeScore({ type: "cp", value: -5 }, "w")).toBe("Black is better by 0.05");
    expect(describeScore({ type: "cp", value: 0 }, "b")).toBe("Equal");
    expect(describeScore({ type: "mate", value: 2 }, "w")).toBe("White mates in 2");
    expect(describeScore({ type: "mate", value: 3 }, "b")).toBe("Black mates in 3");
    expect(describeScore({ type: "mate", value: -1 }, "b")).toBe("White mates in 1");
  });

  it("numbers lines that start with either colour, from UCI or SAN", () => {
    expect(numberedLine(START, ["e2e4", "e7e5", "g1f3"])).toBe("1.e4 e5 2.Nf3");
    const afterE4 = playMoves(START, ["e4"]);
    expect(numberedLine(afterE4, ["e5", "Nf3"])).toBe("1...e5 2.Nf3");
  });

  it("names the first illegal move and lists the legal ones", () => {
    expect(() => playMoves(START, ["e4", "e4"])).toThrow(/"e4" is not legal .*Black to move.*Legal moves: .*e5/);
  });
});
