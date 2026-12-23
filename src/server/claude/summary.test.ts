import { describe, expect, it } from "vitest";
import { parsePgn } from "../../shared/game.ts";
import type { PositionAnalysis } from "../../shared/protocol.ts";
import { SAMPLE_PGN } from "../../shared/samplePgn.ts";
import { costliestPly, decisiveMoments, summaryInstruction } from "./summary.ts";

const game = parsePgn(SAMPLE_PGN);
const level = (cp: number, pv: string[] = []): PositionAnalysis => ({
  eval: { kind: "cp", cp },
  best: pv[0] ?? null,
  pv,
});

/** Equal until 12...Rd8 (ply 24) throws it away; 13.Rxd7 (ply 25) then gives most of it back. */
function positions(): PositionAnalysis[] {
  return Array.from({ length: game.plies.length + 1 }, (_, ply) => {
    if (ply === 23) return level(0, ["h7h6", "d1d7"]);
    if (ply === 24) return level(600, ["d1d7", "d8d7"]);
    if (ply >= 25) return level(100);
    return level(0);
  });
}

describe("game summary", () => {
  it("finds the moves that cost the most winning chances, with the engine's move instead", () => {
    const moments = decisiveMoments(game, positions());
    expect(moments.map((moment) => moment.ply)).toEqual([24, 25]);
    expect(moments[0]).toMatchObject({ move: "12...Rd8", color: "black", before: 50, mark: "??" });
    expect(moments[0]!.after).toBeLessThan(15);
    expect(moments[1]).toMatchObject({ move: "13.Rxd7", color: "white" });
  });

  it("takes the board to the user's costliest move, or to anybody's if they made none", () => {
    expect(costliestPly(game, positions(), "black")).toBe(24);
    expect(costliestPly(game, positions(), "white")).toBe(25);
    expect(costliestPly(game, positions(), null)).toBe(24);
    const level0 = positions().map(() => level(0));
    expect(costliestPly(game, level0, "white")).toBeNull();
  });

  it("gives each moment its board facts and Stockfish's lines, so Claude need not call tools first", () => {
    const text = summaryInstruction(game, positions(), null, "en");
    const rd8 = text.slice(text.indexOf("- ply 24:"), text.indexOf("- ply 25:"));
    expect(rd8).toContain("What it did: 12...Rd8: rook a8 to d8");
    expect(rd8).toContain("After it: Black's Nd7 is pinned to its king on e8 by White's Bb5");
    expect(rd8).toContain("Stockfish's line after it (+6.00): 13.Rxd7 Rxd7");
    expect(rd8).toContain("The answer: 13.Rxd7: rook d1 to d7; captures the knight on d7");
    expect(rd8).toContain("Better: 12...h6: pawn h7 to h6");
    expect(rd8).toContain("Stockfish's line with it: 12...h6 13.Rxd7");
    // An unmarked move has no "Better".
    const rxd7 = text.slice(text.indexOf("- ply 25:"));
    expect(rxd7).toContain("What it did: 13.Rxd7");
    expect(rxd7).not.toContain("Better:");
  });

  it("asks for the summary in the user's language, naming whose moves they were", () => {
    const text = summaryInstruction(game, positions(), "black", "es-ES");
    expect(text).toContain('their browser is set to "es-ES"');
    expect(text).toMatch(
      /- ply 24: 12\.\.\.Rd8 \?\? \(you\): eval \+0\.00 → \+6\.00 \(the mover's winning chances 50% → \d+%\), helped White; after it: White is better by 6\.00; best was \[\[alt 24: h6\]\]/,
    );
    expect(text).toMatch(
      /- ply 25: 13\.Rxd7 [^\n]*\(opp\)[^\n]*helped Black \(the user\); after it: White is better by 1\.00/,
    );
    expect(text).toContain(
      "Paul Morphy (White) vs Duke Karl / Count Isouard (Black, the user): 1-0, checkmate (17.Rd8#).",
    );
    expect(text).toContain("Errors: you (Black)");
    expect(
      summaryInstruction(
        game,
        positions().map(() => level(0)),
        null,
        "en",
      ),
    ).toContain("no large swings");
  });

  it("tells what a move left hanging apart from what was hanging before it", () => {
    // 3.Bb5 can be taken by the pawn on a6; e5 was attacked by the knight already.
    const italian = parsePgn("1. e4 e5 2. Nf3 a6 3. Bb5 h6 *");
    const at = (ply: number) =>
      Array.from({ length: 7 }, (_, index) => level(index >= ply ? (ply % 2 ? -400 : 400) : 0));
    const afterBb5 = summaryInstruction(italian, at(5), "white", "en");
    expect(afterBb5).toMatch(/After it: [^\n]*Bb5[^\n]*pawn a6[^\n]*\./);
    expect(afterBb5).toMatch(/pawn e5[^\n]*\(already so before the move\)/);
    expect(afterBb5).not.toMatch(/Bb5 is[^.]*\(already/);
  });

  it("tells who stood better when the time ran out, and gives the clocks when the PGN has them", () => {
    const timed = parsePgn(
      '[White "Ann"]\n[Black "Ben"]\n[Result "1-0"]\n[TimeControl "60"]\n[Termination "Ann won on time"]\n\n' +
        "1. e4 {[%clk 0:00:59]} 1... e5 {[%clk 0:00:58]} 2. Qh5 {[%clk 0:00:50]} 2... Nc6 {[%clk 0:00:03.5]} " +
        "3. Qxf7+ {[%clk 0:00:48.2]} 1-0",
    );
    const text = summaryInstruction(
      timed,
      [0, 0, 0, 0, 0, -900].map((cp) => level(cp)),
      "black",
      "en",
    );
    expect(text).toContain("Final position, after 3.Qxf7+: eval -9.00 (Black is better by 9.00).");
    expect(text).toContain(
      "Time left after each player's last move: White 48s after 3.Qxf7+, Black (the user) 3.5s after 2...Nc6.",
    );
    expect(text).toContain("The user's slowest moves: ply 4 2...Nc6 (54s).");
    expect(text).toContain("  Clock: the move took 1.8s; 48s left after it.");
    // The sample game has no clocks and ends in mate.
    const plain = summaryInstruction(game, positions(), "black", "en");
    expect(plain).not.toMatch(/clock|Time left|slowest/i);
  });
});
