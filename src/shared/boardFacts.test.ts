import { describe, expect, it } from "vitest";
import { positionFacts } from "./boardFacts.ts";
import { fenAtPly, moveLabel, parsePgn } from "./game.ts";
import { SAMPLE_PGN } from "./samplePgn.ts";

const opera = parsePgn(SAMPLE_PGN);
const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

/** Facts after the game move at `ply` of the Opera Game. */
function afterPly(ply: number) {
  const move = opera.plies[ply - 1]!;
  return positionFacts(move.fen, { fenBefore: fenAtPly(opera, ply - 1), move: move.uci, label: moveLabel(move) });
}

/** Facts after playing `moves` from the start. */
function afterMoves(moves: readonly string[], fen = START) {
  const game = parsePgn(`[FEN "${fen}"]\n[SetUp "1"]\n\n${moves.join(" ")}`);
  return positionFacts(game.plies.at(-1)!.fen, {
    fenBefore: fenAtPly(game, game.plies.length - 1),
    move: game.plies.at(-1)!.san,
    label: moveLabel(game.plies.at(-1)!),
  });
}

describe("positionFacts", () => {
  it("names a pawn fork and the hanging piece it attacks", () => {
    const facts = afterMoves(["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "c3", "Na5", "b4"]);
    expect(facts.lastMove).toBe(
      "5.b4: pawn b2 to b4; the pawn now attacks Na5 (not defended) and Bc5 (not defended); " +
        "so it is a fork: it attacks two targets at once.",
    );
    expect(facts.attacked.black).toContain(
      "Na5: attacked by pawn b4; not defended; hanging, but Black is to move and can still save it",
    );
    expect(facts.attacked.black.some((fact) => fact.startsWith("Bc5: attacked by pawn b4;"))).toBe(true);
    expect(facts.material).toBe("White Q 2R 2B 2N 8P (39), Black Q 2R 2B 2N 8P (39). Material is equal.");
  });

  it("does not attack what a move does not attack", () => {
    // 4...Na5 hits the bishop on c4, not anything else.
    const facts = afterMoves(["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "c3", "Na5"]);
    expect(facts.lastMove).toBe("4...Na5: knight c6 to a5; the knight now attacks Bc4 (not defended).");
    expect(facts.attacked.white).toEqual([
      "Bc4: attacked by Na5; not defended; hanging, but White is to move and can still save it",
    ]);
  });

  it("finds pins against the queen and the king", () => {
    expect(afterPly(6).pins).toContain(
      "White's Nf3 is pinned to its queen on d1 by Black's Bg4: if it moves, the queen can be taken.",
    );
    expect(afterPly(17).pins).toContain(
      "Black's Nf6 is pinned to its queen on e7 by White's Bg5: if it moves, the queen can be taken.",
    );
    const check = afterPly(21);
    expect(check.check).toBe("Black is in check from Bb5.");
    expect(afterPly(22).pins).toContain(
      "Black's Nd7 is pinned to its king on e8 by White's Bb5: it cannot move off that line.",
    );
  });

  it("knows a moved piece that keeps its target, material and checkmate", () => {
    expect(afterPly(8).lastMove).toBe(
      "4...Bxf3: bishop g4 to f3; captures the knight on f3; the bishop now attacks pawn e4 (not defended) and Qd1 (worth more than the bishop).",
    );
    const mate = afterPly(33);
    expect(mate.check).toBe("Black is in check from Rd8. It is checkmate.");
    expect(mate.lastMove).toBe(
      "17.Rd8#: rook d1 to d8; gives check; the rook now attacks Nb8 (not defended); checkmate.",
    );
    expect(mate.material).toBe(
      "White R B 7P (15), Black Q R B N 5P (25). Black is ahead by 10 points (White has 2 extra pawns; Black has an extra queen and an extra knight).",
    );
  });

  it("does not call a check with a piece that can just be taken a fork", () => {
    const facts = afterMoves(["Rxg1+"], "6k1/6r1/8/8/8/8/8/2R3RK b - - 0 1");
    expect(facts.lastMove).toBe(
      "1...Rxg1+: rook g7 to g1; captures the rook on g1; gives check; the rook now attacks Rc1 (not defended).",
    );
    expect(facts.attacked.black).toEqual([
      "Rg1: attacked by Rc1, Kh1; not defended; hanging: it can be taken for free",
    ]);
  });

  it("does not call a check that also hits a loose pawn a fork", () => {
    const facts = afterMoves(["Qd5+"], "6k1/1p6/8/8/8/8/8/3Q2K1 w - - 0 1");
    expect(facts.lastMove).toBe("1.Qd5+: queen d1 to d5; gives check; the queen now attacks pawn b7 (not defended).");
  });

  it("finds discovered checks and attacks", () => {
    const facts = afterMoves(["Nc3+"], "4k3/8/8/8/8/8/4N3/4R1K1 w - - 0 1");
    expect(facts.lastMove).toBe(
      "1.Nc3+: knight e2 to c3; from c3 the knight attacks no enemy piece and no undefended pawn; " +
        "it opens a discovered check by Re1.",
    );
    expect(facts.check).toBe("Black is in check from Re1.");
    expect(positionFacts(START).lastMove).toBeNull();
  });
});
