import { describe, expect, it } from "vitest";
import { evaluationFromUci, judgeMove, winningChances, winPercent, type Evaluation } from "./classify.ts";

const cp = (value: number): Evaluation => ({ kind: "cp", cp: value });
const mate = (moves: number): Evaluation => ({ kind: "mate", moves });

describe("winning chances", () => {
  it("follows lichess's curve and is symmetric", () => {
    expect(winningChances(cp(0))).toBe(0);
    expect(winPercent(cp(100))).toBeCloseTo(59.1, 1);
    expect(winPercent(cp(-300))).toBeCloseTo(24.9, 1);
    expect(winningChances(cp(5000))).toBe(winningChances(cp(1000)));
    expect(winningChances(mate(3))).toBeGreaterThan(winningChances(cp(1000)));
    expect(winningChances(mate(-3))).toBeCloseTo(-winningChances(mate(3)), 12);
    expect(winningChances({ kind: "over", winner: "black" })).toBe(-1);
  });

  it("converts UCI scores from the side to move to White's point of view", () => {
    expect(evaluationFromUci({ type: "cp", value: 45 }, "black")).toEqual(cp(-45));
    expect(evaluationFromUci({ type: "mate", value: 2 }, "black")).toEqual(mate(-2));
    expect(evaluationFromUci({ type: "mate", value: -1 }, "white")).toEqual(mate(-1));
  });
});

describe("judgeMove", () => {
  const white = (before: Evaluation, after: Evaluation, playedBest = false) =>
    judgeMove({ mover: "white", before, after, playedBest });
  const black = (before: Evaluation, after: Evaluation, playedBest = false) =>
    judgeMove({ mover: "black", before, after, playedBest });

  it("uses the drop in winning chances: 0.1, 0.2 and 0.3", () => {
    expect(white(cp(30), cp(0))).toBeNull();
    expect(white(cp(50), cp(-50))).toBe("inaccuracy");
    expect(white(cp(100), cp(-20))).toBe("mistake");
    expect(white(cp(100), cp(-100))).toBe("blunder");
    expect(white(cp(150), cp(-200))).toBe("blunder");
  });

  it("judges Black from Black's side: a more negative number is better for Black", () => {
    // The 24...Rg7 vs 24...Kh8 case: -1.69 is better for Black than -0.32.
    expect(black(cp(-169), cp(-32))).toBe("mistake");
    expect(black(cp(-169), cp(-169))).toBeNull();
    expect(black(cp(-100), cp(150))).toBe("blunder");
  });

  it("barely cares about pawns lost in an already won position", () => {
    expect(white(cp(900), cp(700))).toBeNull();
    expect(black(cp(-1200), cp(-800))).toBeNull();
  });

  it("never marks the engine's best move, or a mating move", () => {
    expect(white(cp(100), cp(-200), true)).toBeNull();
    expect(white(mate(1), { kind: "over", winner: "white" })).toBeNull();
  });

  it("judges stalemating a won position as throwing it away", () => {
    expect(white(cp(800), { kind: "over", winner: null })).toBe("blunder");
  });

  it("allowing a forced mate is worse the better you stood", () => {
    expect(white(cp(50), mate(-3))).toBe("blunder");
    expect(white(cp(-800), mate(-3))).toBe("mistake");
    expect(white(cp(-1200), mate(-3))).toBe("inaccuracy");
    expect(black(cp(-50), mate(4))).toBe("blunder");
  });

  it("losing a forced mate is worse the less is left", () => {
    expect(white(mate(2), cp(1200))).toBe("inaccuracy");
    expect(white(mate(2), cp(800))).toBe("mistake");
    expect(white(mate(2), cp(100))).toBe("blunder");
    expect(white(mate(2), mate(-5))).toBe("blunder");
    expect(black(mate(-2), cp(-300))).toBe("blunder");
  });

  it("does not judge a mate kept or delayed, or moves while getting mated", () => {
    expect(white(mate(2), mate(4))).toBeNull();
    expect(white(mate(-3), mate(-2))).toBeNull();
    expect(black(mate(5), mate(3))).toBeNull();
  });
});
