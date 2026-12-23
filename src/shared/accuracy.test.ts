import { expect, test } from "vitest";
import { gameAccuracy, moveAccuracy } from "./accuracy.ts";
import type { Evaluation } from "./classify.ts";

const cp = (value: number): Evaluation => ({ kind: "cp", cp: value });

test("a move that keeps the winning chances is perfect, and the more it loses the worse", () => {
  expect(moveAccuracy(50, 50)).toBe(100);
  expect(moveAccuracy(50, 60)).toBe(100);
  expect(moveAccuracy(50, 40)).toBeCloseTo(64.6, 0);
  expect(moveAccuracy(100, 0)).toBe(0);
});

test("rates each player by their own moves", () => {
  // Black throws the game away on move 2 and White does nothing wrong.
  const accuracy = gameAccuracy([cp(0), cp(0), cp(0), cp(0), cp(600), cp(600), cp(600)]);
  expect(accuracy.white).toBe(100);
  expect(accuracy.black).toBeLessThan(60);
  // The same evaluations when Black moves first.
  expect(gameAccuracy([cp(0), cp(0), cp(0), cp(0), cp(-600), cp(-600)], "black").white).toBeLessThan(60);
  expect(gameAccuracy([cp(0)])).toEqual({ white: null, black: null });
});
