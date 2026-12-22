import { describe, expect, it } from "vitest";
import { parsePgn } from "../shared/game.ts";
import { SAMPLE_PGN } from "../shared/samplePgn.ts";
import { BoardStore } from "./boardStore.ts";

const board = () => new BoardStore("sample", parsePgn(SAMPLE_PGN));

describe("BoardStore variations", () => {
  it("shows a variation at its end, steps through it and keeps it listed after leaving it", () => {
    const store = board();
    store.showVariation(22, ["Bxf6", "Qxf6", "Rd1"], null);
    expect(store.state).toMatchObject({ ply: 22, variationIndex: 3, variation: { id: 1, fromPly: 22 } });
    expect(store.view.move?.san).toBe("Rd1");

    store.setArrows([{ from: "d1", to: "d7", color: "red" }]);
    store.viewVariation(1, 1, null);
    expect(store.state).toMatchObject({ variationIndex: 1, arrows: [] });
    expect(store.view.move).toMatchObject({ san: "Bxf6", ply: 23, moveNumber: 12, color: "white" });
    store.viewVariation(1, 99, null);
    expect(store.state.variationIndex).toBe(3);

    store.navigate(22, null);
    expect(store.state).toMatchObject({ ply: 22, variationIndex: null, variation: { id: 1 } });
    expect(store.view.move?.san).toBe("Nbd7");
  });

  it("ignores (but answers) a request for a variation that was replaced", () => {
    const store = board();
    store.showVariation(22, ["Bxf6"], null);
    store.showVariation(0, ["d4", "d5"], null);
    const seen: (number | null)[] = [];
    store.subscribe((state, origin) => seen.push(origin?.seq ?? null));
    store.viewVariation(1, 1, { clientId: "tab", seq: 7 });
    expect(store.state).toMatchObject({ variation: { id: 2 }, variationIndex: 2 });
    expect(seen).toEqual([7]);
  });

  it("changes nothing when a move is illegal or the line is empty", () => {
    const store = board();
    expect(() => store.showVariation(0, ["e4", "e4"], null)).toThrow(/Move 2 of the variation, "e4"/);
    expect(() => store.showVariation(0, [], null)).toThrow(/at least one move/);
    expect(() => store.showVariation(-1, ["e4"], null)).toThrow(RangeError);
    expect(() => store.showVariation(0, ["e2e4", "d5"], null)).toThrow(
      /1\.e4 is the move played in the game \(ply 1\)/,
    );
    expect(store.state).toMatchObject({ variation: null, version: 0 });
  });

  it("accepts UCI moves", () => {
    const store = board();
    store.showVariation(0, ["d2d4", "d7d5"], null);
    expect(store.state.variation?.moves).toEqual(["d4", "d5"]);
    store.showVariation(32, ["c1b1"], null);
    expect(store.view.move).toMatchObject({ san: "Kb1", ply: 33, moveNumber: 17 });
  });
});

describe("boardContext", () => {
  it("tells Claude when the user is looking at a variation", async () => {
    const { boardContext } = await import("./chatRoom.ts");
    const store = board();
    store.navigate(23, null);
    expect(boardContext(store)).toMatch(/^\[Board: the user is viewing ply 23, after 12\.O-O-O\. FEN: /);
    store.showVariation(22, ["Bxf6", "Qxf6"], null);
    store.viewVariation(1, 1, null);
    expect(boardContext(store)).toMatch(
      /^\[Board: the user is viewing a variation: 12\.Bxf6 Qxf6, from ply 22 \(instead of 12\.O-O-O\); the board shows its move 1 of 2, 12\.Bxf6\. FEN: \S+ b /,
    );
  });
});

describe("BoardStore.playMove", () => {
  const at = (store: BoardStore) => store.view.fen;

  it("follows the game, branches off it, steps through the variation and rewrites it", () => {
    const store = board();
    store.navigate(22, null);
    store.playMove("e1c1", at(store), null); // 12.O-O-O, the game's move
    expect(store.state).toMatchObject({ ply: 23, variationIndex: null, variation: null });

    store.playMove("e7e6", at(store), null); // 12...Qe6 instead of 12...Rd8
    expect(store.state).toMatchObject({
      ply: 23,
      variation: { id: 1, fromPly: 23, moves: ["Qe6"] },
      variationIndex: 1,
    });
    store.playMove("b5d7", at(store), null);
    expect(store.state).toMatchObject({ variation: { id: 2, moves: ["Qe6", "Bxd7+"] }, variationIndex: 2 });

    // Back one move, then the variation's own next move only steps.
    store.viewVariation(2, 1, null);
    store.playMove("b5d7", at(store), null);
    expect(store.state).toMatchObject({ variation: { id: 2 }, variationIndex: 2 });

    // Back one move and something else: the line is rewritten from there.
    store.viewVariation(2, 1, null);
    store.playMove("d1d7", at(store), null);
    expect(store.state).toMatchObject({ variation: { id: 3, moves: ["Qe6", "Rxd7"] }, variationIndex: 2 });
  });

  it("ignores, but answers, illegal moves and moves on a position the board no longer shows", () => {
    const store = board();
    const seen: (number | null)[] = [];
    store.subscribe((_state, origin) => seen.push(origin?.seq ?? null));
    const before = store.state;
    store.playMove("e2e5", at(store), { clientId: "tab", seq: 1 });
    store.playMove("e2e4", "8/8/8/8/8/8/8/8 w - - 0 1", { clientId: "tab", seq: 2 });
    expect(store.state).toMatchObject({ ply: before.ply, variation: null, variationIndex: null });
    expect(seen).toEqual([1, 2]);
  });

  it("promotes", () => {
    const store = new BoardStore("promotion", parsePgn('[FEN "7k/P7/8/8/8/8/8/K7 w - - 0 1"]\n[SetUp "1"]\n\n1. Kb2'));
    store.playMove("a7a8q", at(store), null);
    expect(store.state.variation?.moves).toEqual(["a8=Q+"]);
  });

  it("stops a variation from growing past its limit", () => {
    const store = board();
    store.showVariation(
      0,
      Array.from({ length: 30 }, (_, i) => ["Nf3", "Nf6", "Ng1", "Ng8"][i % 4]!),
      null,
    );
    expect(store.state.variationIndex).toBe(30);
    store.playMove("g1f3", at(store), null);
    expect(store.state.variationIndex).toBe(30);
    expect(store.state.variation?.moves).toHaveLength(30);
  });
});
