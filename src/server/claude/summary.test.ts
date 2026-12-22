import { describe, expect, it } from "vitest";
import { parsePgn } from "../../shared/game.ts";
import type { PositionAnalysis } from "../../shared/protocol.ts";
import { SAMPLE_PGN } from "../../shared/samplePgn.ts";
import { decisiveMoments, summaryInstruction } from "./summary.ts";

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
      /- ply 24: 12\.\.\.Rd8 \?\? \(you\): eval \+0\.00 → \+6\.00 \(the mover's winning chances 50% → \d+%\)/,
    );
    expect(text).toMatch(/- ply 25: 13\.Rxd7 [^\n]*\(opp\)/);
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
});
