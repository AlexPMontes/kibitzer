import { describe, expect, it } from "vitest";
import type { BoardState } from "../shared/protocol.ts";
import { applyLocalNavigate, applyLocalVariation, applyServerState, INITIAL_LOCAL_BOARD } from "./sync.ts";

const ME = "me";
const OTHER = "other";
const board = (ply: number, version = 1): BoardState => ({
  gameId: "g",
  ply,
  variation: null,
  variationIndex: null,
  arrows: [],
  version,
});

describe("board sync", () => {
  it("applies local navigation immediately", () => {
    const local = applyLocalNavigate(INITIAL_LOCAL_BOARD, 5);
    expect(local).toEqual({ ...INITIAL_LOCAL_BOARD, ply: 5, sentSeq: 1 });
  });

  it("ignores stale echoes while a newer local navigation is in flight", () => {
    // Fast key presses: 1, 2, 3 sent; the server echoes 1 first.
    let local = INITIAL_LOCAL_BOARD;
    for (const ply of [1, 2, 3]) local = applyLocalNavigate(local, ply);
    local = applyServerState(local, board(1), { clientId: ME, seq: 1 }, ME);
    expect(local.ply).toBe(3);
    local = applyServerState(local, board(3), { clientId: ME, seq: 3 }, ME);
    expect(local).toEqual({ ...INITIAL_LOCAL_BOARD, ply: 3, sentSeq: 3, ackedSeq: 3 });
  });

  it("takes the server's clamped ply from the echo of the latest navigation", () => {
    let local = applyLocalNavigate(INITIAL_LOCAL_BOARD, 99);
    local = applyServerState(local, board(33), { clientId: ME, seq: 1 }, ME);
    expect(local.ply).toBe(33);
  });

  it("applies changes from other tabs and from Claude when idle", () => {
    let local = applyServerState(INITIAL_LOCAL_BOARD, board(7), { clientId: OTHER, seq: 4 }, ME);
    expect(local.ply).toBe(7);
    local = applyServerState(local, board(12), null, ME);
    expect(local.ply).toBe(12);
  });

  it("ignores other changes while its own navigation is in flight, then converges", () => {
    let local = applyLocalNavigate(INITIAL_LOCAL_BOARD, 5);
    // Claude's change reached the server before ours: ours will override it.
    local = applyServerState(local, board(12, 1), null, ME);
    expect(local.ply).toBe(5);
    local = applyServerState(local, board(5, 2), { clientId: ME, seq: 1 }, ME);
    expect(local.ply).toBe(5);
    // Now idle again: the next external change applies.
    local = applyServerState(local, board(20, 3), null, ME);
    expect(local.ply).toBe(20);
  });

  it("shows Claude's arrows and clears them as soon as the user moves", () => {
    const arrow = { from: "e2", to: "e4", color: "green" } as const;
    let local = applyServerState(INITIAL_LOCAL_BOARD, { ...board(12), arrows: [arrow] }, null, ME);
    expect(local.arrows).toEqual([arrow]);
    local = applyLocalNavigate(local, 13);
    expect(local.arrows).toEqual([]);
  });

  it("takes a variation from Claude even while its own navigation is in flight, and steps through it", () => {
    const variation = { id: 1, fromPly: 22, moves: ["Bxf6", "Qxf6"] };
    let local = applyLocalNavigate(INITIAL_LOCAL_BOARD, 5);
    local = applyServerState(local, { ...board(22), variation, variationIndex: 2 }, null, ME);
    expect(local).toMatchObject({ ply: 5, variationIndex: null, variation });
    local = applyServerState(local, { ...board(5, 2), variation }, { clientId: ME, seq: 1 }, ME);
    local = applyLocalVariation(local, 1);
    expect(local).toMatchObject({ ply: 22, variationIndex: 1, sentSeq: 2 });
    local = applyLocalNavigate(local, 23);
    expect(local).toMatchObject({ ply: 23, variationIndex: null, variation });
  });
});
