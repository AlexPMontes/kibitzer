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
