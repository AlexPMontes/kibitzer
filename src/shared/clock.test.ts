import { describe, expect, it } from "vitest";
import { clocksAt, formatClock, formatSeconds, moveClocks, readClock } from "./clock.ts";
import { parsePgn } from "./game.ts";

const pgn = (timeControl: string | null, movetext: string) =>
  `[White "a"]\n${timeControl === null ? "" : `[TimeControl "${timeControl}"]\n`}\n${movetext} *`;

describe("clocks", () => {
  it("reads the clock from chess.com and lichess comments", () => {
    expect(readClock("[%clk 0:03:46.9]")).toBeCloseTo(226.9);
    expect(readClock("[%eval 0.17] [%clk 1:00:05]")).toBe(3605);
    expect(readClock("a good move")).toBeNull();
  });

  it("works out the time each move took, increment included, except each player's first", () => {
    const moves =
      "1. e4 {[%clk 0:02:59]} 1... e5 {[%clk 0:03:00]} 2. Nf3 {[%clk 0:02:51.5]} 2... Nc6 {[%clk 0:03:01.9]}";
    expect(moveClocks(parsePgn(pgn("180+2", moves)))).toEqual([
      { left: 179, spent: null },
      { left: 180, spent: null },
      { left: 171.5, spent: 9.5 },
      { left: 181.9, spent: 0.1 },
    ]);
  });

  it("does not guess: unknown time control, time given by hand, or moves without a clock", () => {
    const moves = "1. e4 {[%clk 0:01:00]} 1... e5 2. Nf3 {[%clk 0:00:50]} 2... Nc6 {[%clk 0:00:40]}";
    const spent = (timeControl: string | null, text = moves) =>
      moveClocks(parsePgn(pgn(timeControl, text))).map((clock) => clock && clock.spent);
    expect(spent("60")).toEqual([null, null, 10, null]);
    expect(spent(null)).toEqual([null, null, null, null]);
    expect(spent("40/7200:3600")).toEqual([null, null, null, null]);
    expect(spent("60", "1. e4 {[%clk 0:01:00]} 1... e5 2. Nf3 {[%clk 0:01:10]}")).toEqual([null, null, null]);
    expect(moveClocks(parsePgn("1. e4 e5"))).toEqual([null, null]);
  });

  it("writes times without rounding up", () => {
    expect([0.9, 3.5, 9.99, 50.6, 226.9, 3725].map(formatSeconds)).toEqual([
      "0.9s",
      "3.5s",
      "9.9s",
      "50s",
      "3:46",
      "1:02:05",
    ]);
  });

  it("gives both clocks at any move of the game", () => {
    const game = parsePgn(pgn("60", "1. e4 {[%clk 0:00:59]} 1... e5 {[%clk 0:00:57]} 2. Nf3 {[%clk 0:00:05.9]}"));
    expect(clocksAt(game, 0)).toEqual({ white: 60, black: 60 });
    expect(clocksAt(game, 1)).toEqual({ white: 59, black: 60 });
    expect(clocksAt(game, 3)).toEqual({ white: 5.9, black: 57 });
    expect(clocksAt(parsePgn(pgn("60", "1. e4 e5")), 1)).toEqual({ white: null, black: null });
    expect([5.9, 0, 19.96, 20.4, 226.9, 3725].map(formatClock)).toEqual([
      "0:05.9",
      "0:00.0",
      "0:19.9",
      "0:20",
      "3:46",
      "1:02:05",
    ]);
  });
});
