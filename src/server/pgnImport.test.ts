import { describe, expect, it } from "vitest";
import { SAMPLE_PGN } from "../shared/samplePgn.ts";
import { importPgn, PgnImportError } from "./pgnImport.ts";

function errorOf(pgn: string): string {
  try {
    importPgn(pgn);
  } catch (error) {
    if (error instanceof PgnImportError) return error.message;
    throw error;
  }
  throw new Error("expected the import to fail");
}

const CHESS_COM_PGN = `[Event "Live Chess"]
[Site "Chess.com"]
[Date "2024.03.15"]
[White "me"]
[Black "you"]
[Result "1-0"]
[TimeControl "600"]

1. e4 {[%clk 0:09:58.9]} 1... e5 {[%clk 0:09:57]} 2. Bc4 {[%clk 0:09:55]} 2... Nc6
{[%clk 0:09:50]} 3. Qh5 {[%clk 0:09:50]} 3... Nf6 {[%clk 0:09:40]} 4. Qxf7# {[%clk 0:09:45]} 1-0`;

describe("importPgn", () => {
  it("reads a chess.com game with clock comments and keeps the PGN as pasted", () => {
    const imported = importPgn(`\n  ${CHESS_COM_PGN}  \n`);
    expect(imported.game.plies).toHaveLength(7);
    expect(imported.game.plies.at(-1)?.san).toBe("Qxf7#");
    expect(imported.pgn).toBe(CHESS_COM_PGN);
    expect(imported.id).toMatch(/^[0-9a-f]{16}$/);
  });

  it("gives the same id to the same game whatever the spacing", () => {
    const [headers = "", movetext = ""] = SAMPLE_PGN.split("\n\n");
    const reflowed = `${headers}\r\n\r\n\r\n${movetext.replace(/\s+/g, "   ")}`;
    expect(importPgn(reflowed).id).toBe(importPgn(SAMPLE_PGN).id);
    expect(importPgn(CHESS_COM_PGN).id).not.toBe(importPgn(SAMPLE_PGN).id);
  });

  it("accepts bare movetext without headers", () => {
    expect(importPgn("1. d4 d5 2. c4").game.plies).toHaveLength(3);
  });

  it("names the illegal move", () => {
    expect(errorOf("1. e4 e5 2. Nf3 Nc6 3. Ke3")).toBe("Move 3 for White, “Ke3”, is not legal (after 2...Nc6).");
    expect(errorOf("1. e4 e5 2. Nf3 Nf3")).toBe("Move 2 for Black, “Nf3”, is not legal (after 2.Nf3).");
    expect(errorOf("hello world")).toBe("Move 1 for White, “hello”, is not legal (it is the first move).");
  });

  it("ignores comments and variations when naming the illegal move", () => {
    expect(errorOf("1. e4 {Ke3 is bad} e5 (1... c5 2. Nf3) 2. Nf3 $1 Nc6!? ; Ke3?\n3. Ke3")).toBe(
      "Move 3 for White, “Ke3”, is not legal (after 2...Nc6).",
    );
  });

  it("points at a syntax error", () => {
    expect(errorOf("1. e4 e5\n2. Nf3 Nc6 3. Bb5 a6 4. Bxc6 Ke7 5. Qh5 Kf9")).toBe(
      "Could not read the PGN on line 2, near “Kf9”.",
    );
  });

  it("refuses empty input, games without moves and several games at once", () => {
    expect(errorOf("   ")).toBe("Paste a game in PGN format.");
    expect(errorOf('[Event "a"]\n[White "x"]\n\n*')).toBe("This PGN has no moves.");
    expect(errorOf(`${SAMPLE_PGN}\n${CHESS_COM_PGN}`)).toBe("This PGN has 2 games. Paste one game at a time.");
    expect(errorOf(`1. e4 ${"e5 ".repeat(30_000)}`)).toBe("That PGN is too long for a single game.");
  });
});
