import { describe, expect, it } from "vitest";
import type { GameSummary } from "../../shared/protocol.ts";
import { letItGo, otherGames, ratingView, reviewView } from "./reviewView.ts";

const unrated = { accuracy: null, bestChances: null };
const none = { inaccuracy: 0, mistake: 0, blunder: 0 };
const saved = (change: Partial<GameSummary>): GameSummary => ({
  id: "a",
  white: "Alice",
  black: "Bob",
  result: "1-0",
  date: "",
  event: "",
  plies: 40,
  openedAt: 0,
  side: "black",
  chessComId: null,
  review: null,
  ...change,
});

describe("reviewView", () => {
  it("counts the user's own errors once the analysis is done", () => {
    const review = {
      ...unrated,
      done: 41,
      white: { ...none, blunder: 5 },
      black: { inaccuracy: 3, mistake: 2, blunder: 1 },
    };
    expect(reviewView(saved({ review }))).toEqual({ kind: "done", blunders: 1, mistakes: 2 });
    expect(reviewView(saved({ review, side: null }))).toEqual({ kind: "done", blunders: null, mistakes: null });
  });

  it("tells an unfinished analysis from one that never started", () => {
    const review = (done: number) => ({ ...unrated, done, white: none, black: none });
    expect(reviewView(saved({ review: review(12) }))).toEqual({ kind: "partial", done: 12, total: 41 });
    expect(reviewView(saved({ review: review(1) }))).toBeNull();
    expect(reviewView(saved({}))).toBeNull();
    expect(reviewView(undefined)).toBeNull();
  });
});

describe("ratings", () => {
  const review = {
    done: 41,
    white: none,
    black: none,
    accuracy: { white: 89.6, black: 59.4 },
    bestChances: { white: 60, black: 85 },
  };

  it("rates the user out of 10, with the colour of the number shown", () => {
    expect(ratingView(review, "white")).toEqual({ mine: 9, theirs: 5.9, level: "great" });
    expect(ratingView(review, "black")).toEqual({ mine: 5.9, theirs: 9, level: "poor" });
  });

  it("does not rate without a whole analysis, the user's side or enough moves", () => {
    expect(ratingView({ ...review, accuracy: null }, "white")).toBeNull();
    expect(ratingView(review, null)).toBeNull();
    expect(ratingView({ ...review, done: 7 }, "white")).toBeNull();
    expect(ratingView(undefined, "white")).toBeNull();
  });

  it("points out the won games that were not won", () => {
    expect(letItGo(review, "black", "loss")).toBe(true);
    expect(letItGo(review, "black", "draw")).toBe(true);
    expect(letItGo(review, "black", "win")).toBe(false);
    expect(letItGo(review, "white", "loss")).toBe(false);
  });
});

describe("otherGames", () => {
  const games = [
    saved({ id: "pasted" }),
    saved({ id: "recent", chessComId: "1" }),
    saved({ id: "old", chessComId: "2" }),
  ];
  const ids = (...args: Parameters<typeof otherGames>) => otherGames(...args).map((game) => game.id);

  it("leaves out the games already in the chess.com list", () => {
    expect(ids(games, "alice", [{ id: "1" }], false)).toEqual(["pasted", "old"]);
  });

  it("waits for the list, but shows every game if it cannot be had", () => {
    expect(ids(games, "alice", null, false)).toEqual(["pasted"]);
    expect(ids(games, "alice", null, true)).toEqual(["pasted", "recent", "old"]);
    expect(ids(games, null, null, false)).toEqual(["pasted", "recent", "old"]);
  });
});
