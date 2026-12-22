import { describe, expect, it } from "vitest";
import { parsePgn } from "../shared/game.ts";
import type { BoardState } from "../shared/protocol.ts";
import { SAMPLE_PGN } from "../shared/samplePgn.ts";
import { playVariation } from "../shared/variation.ts";
import {
  applyLocalMove,
  applyLocalNavigate,
  applyLocalVariation,
  applyServerState,
  INITIAL_LOCAL_BOARD,
  localFen,
} from "./sync.ts";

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

describe("moves played on the board", () => {
  const game = parsePgn(SAMPLE_PGN);
  const atPly = (ply: number) => applyServerState(INITIAL_LOCAL_BOARD, board(ply), null, ME);

  it("follows the game, branches off it and steps through its own variation at once", () => {
    let local = applyLocalMove(atPly(22), game, "e1c1")!;
    expect(local).toMatchObject({ ply: 23, variationIndex: null, sentSeq: 1 });
    local = applyLocalMove(local, game, "e7e6")!;
    expect(local).toMatchObject({ ply: 23, variation: { id: 1, fromPly: 23, moves: ["Qe6"] }, variationIndex: 1 });
    expect(localFen(game, local)).toBe(playVariation(game, 23, ["Qe6"])[0]!.fen);
    expect(applyLocalMove(local, game, "e2e5")).toBeNull();
  });

  it("keeps the variation it is playing while its moves are in flight", () => {
    let local = applyLocalMove(atPly(23), game, "e7e6")!;
    local = applyLocalMove(local, game, "b5d7")!;
    expect(local).toMatchObject({ variation: { moves: ["Qe6", "Bxd7+"] }, variationIndex: 2, sentSeq: 2 });
    // The echo of the first move arrives: its one-move variation must not replace the two-move one.
    const first = { ...board(23), variation: { id: 1, fromPly: 23, moves: ["Qe6"] }, variationIndex: 1 };
    local = applyServerState(local, first, { clientId: ME, seq: 1 }, ME);
    expect(local).toMatchObject({ variation: { moves: ["Qe6", "Bxd7+"] }, variationIndex: 2, ackedSeq: 1 });
    const second = { ...first, variation: { id: 2, fromPly: 23, moves: ["Qe6", "Bxd7+"] }, variationIndex: 2 };
    local = applyServerState(local, second, { clientId: ME, seq: 2 }, ME);
    expect(local).toMatchObject({ variation: { id: 2 }, variationIndex: 2, ackedSeq: 2 });
  });
});
