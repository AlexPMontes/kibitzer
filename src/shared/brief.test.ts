import { describe, expect, it } from "vitest";
import type { AnalysedPosition } from "./annotate.ts";
import { biggestSwings, resultText } from "./brief.ts";
import { parsePgn } from "./game.ts";

const end = (result: string, termination?: string) =>
  parsePgn(
    `[Result "${result}"]\n${termination ? `[Termination "${termination}"]\n` : ""}\n1. e4 e5 2. Nf3 Nc6 ${result}`,
  );

describe("the result in words", () => {
  it("tells it from the user's side, with how the game ended", () => {
    expect(resultText(end("1-0", "Ann won by resignation"), "white")).toBe("You won by resignation");
    expect(resultText(end("1-0", "Ann won on time"), "black")).toBe("You lost on time");
    expect(resultText(end("1/2-1/2", "Game drawn by repetition"), "black")).toBe("Draw by repetition");
    expect(resultText(end("0-1", "Normal"), null)).toBe("Black won");
    expect(resultText(end("*"), "white")).toBe("This game has no result");
  });

  it("sees a mate that the PGN does not mention", () => {
    const mate = parsePgn('[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1');
    expect(resultText(mate, "white")).toBe("You lost by checkmate");
  });
});

describe("the moves that decided the game", () => {
  it("keeps the largest losses for whoever moved, in game order", () => {
    const evals = [0, 0, 300, 0, 500];
    const positions = evals.map((cp): AnalysedPosition => ({ eval: { kind: "cp", cp }, best: "a2a3" }));
    const game = end("1-0");
    expect(biggestSwings(game, positions, 3).map(({ move, judgement }) => [move.san, judgement])).toEqual([
      ["e5", "blunder"],
      ["Nf3", "blunder"],
      ["Nc6", "blunder"],
    ]);
    expect(biggestSwings(game, positions, 1).map(({ move }) => move.san)).toEqual(["Nc6"]);
    expect(biggestSwings(game, [], 3)).toEqual([]);
  });
});
