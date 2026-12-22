import { describe, expect, it } from "vitest";
import { parsePgn } from "../../shared/game.ts";
import type { PositionAnalysis } from "../../shared/protocol.ts";
import { SAMPLE_PGN } from "../../shared/samplePgn.ts";
import { decisiveMoments, summaryInstruction } from "./summary.ts";

const game = parsePgn(SAMPLE_PGN);
const level = (cp: number, best: string | null = null): PositionAnalysis => ({
  eval: { kind: "cp", cp },
  best,
  pv: [],
});

/** Equal until 12...Rd8 (ply 24) throws it away; 13.Rxd7 (ply 25) then gives most of it back. */
function positions(): PositionAnalysis[] {
  return Array.from({ length: game.plies.length + 1 }, (_, ply) => {
    if (ply === 24) return level(600, "d1d7");
    if (ply >= 25) return level(100);
    return level(0, "e2e4");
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

  it("asks for the summary in the user's language, naming whose moves they were", () => {
    const text = summaryInstruction(game, positions(), "black", "es-ES");
    expect(text).toContain('their browser is set to "es-ES"');
    expect(text).toMatch(
      /- ply 24: 12\.\.\.Rd8 \?\? \(you\): eval \+0\.00 → \+6\.00 \(the mover's winning chances 50% → \d+%\)/,
    );
    expect(text).toMatch(/- ply 25: 13\.Rxd7 [^\n]*\(opp\)/);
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
