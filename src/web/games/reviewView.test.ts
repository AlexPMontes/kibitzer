import { describe, expect, it } from "vitest";
import type { GameSummary } from "../../shared/protocol.ts";
import { otherGames, reviewView } from "./reviewView.ts";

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
    const review = { done: 41, white: { ...none, blunder: 5 }, black: { inaccuracy: 3, mistake: 2, blunder: 1 } };
    expect(reviewView(saved({ review }))).toEqual({ kind: "done", blunders: 1, mistakes: 2 });
    expect(reviewView(saved({ review, side: null }))).toEqual({ kind: "done", blunders: null, mistakes: null });
  });

  it("tells an unfinished analysis from one that never started", () => {
    const review = (done: number) => ({ done, white: none, black: none });
    expect(reviewView(saved({ review: review(12) }))).toEqual({ kind: "partial", done: 12, total: 41 });
    expect(reviewView(saved({ review: review(1) }))).toBeNull();
    expect(reviewView(saved({}))).toBeNull();
    expect(reviewView(undefined)).toBeNull();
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
