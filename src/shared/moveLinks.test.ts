import { describe, expect, it } from "vitest";
import { parsePgn } from "./game.ts";
import { findMoveMarkers, moveMarkersToMarkdown, parseAlternativeLink } from "./moveLinks.ts";
import { SAMPLE_PGN } from "./samplePgn.ts";

const game = parsePgn(SAMPLE_PGN);

describe("move markers", () => {
  it("verifies markers against the game and labels them with the move number", () => {
    const markers = findMoveMarkers("After [[23: O-O-O]] comes [[31: Qb8+]] and [[32: Nxb8]].", game);
    expect(markers.map((m) => [m.ply, m.verified, m.label])).toEqual([
      [23, true, "12.O-O-O"],
      [31, true, "16.Qb8+"],
      [32, true, "16...Nxb8"],
    ]);
  });

  it("accepts check signs, annotations and move numbers inside the marker", () => {
    const labels = ["[[31: Qb8]]", "[[31: Qb8+!!]]", "[[31: 16.Qb8+]]", "[[23: 0-0-0]]", "[[32: ...Nxb8]]", "[[32: 16...Nxb8]]"].map(
      (text) => findMoveMarkers(text, game)[0]?.verified,
    );
    expect(labels).toEqual([true, true, true, true, true, true]);
  });

  it("marks a wrong ply or an invented move as unverified", () => {
    const markers = findMoveMarkers("[[22: O-O-O]] [[31: Qh5]] [[0: e4]] [[99: Rd8#]]", game);
    expect(markers.map((m) => [m.verified, m.label])).toEqual([
      [false, "O-O-O"],
      [false, "Qh5"],
      [false, "e4"],
      [false, "Rd8#"],
    ]);
  });

  it("recognises legal alternatives, with or without the word, but not as moves of the game", () => {
    const text = "[[alt 32: Kd8]] 9...[[alt 18: Qb4+]] [[32: Kd8]] [[alt 31: Qb8+]] [[alt 31: Qh5]] [[alt 99: e4]]";
    expect(findMoveMarkers(text, game).map((m) => [m.verified, m.alternative?.uci ?? null, m.label])).toEqual([
      [false, null, "Kd8"],
      // The check sign was wrong: the label is the real move.
      [false, "e7b4", "9...Qb4"],
      [false, null, "Kd8"],
      [true, null, "16.Qb8+"],
      [false, null, "Qh5"],
      [false, null, "e4"],
    ]);
    const markdown = moveMarkersToMarkdown("Better 9...[[alt 18: Qb4+]].", game);
    expect(markdown).toBe("Better [9...Qb4](#alt-18-e7b4).");
    expect(parseAlternativeLink("#alt-18-e7b4")).toEqual({ ply: 18, uci: "e7b4" });
    expect(parseAlternativeLink("#alt-18-javascript")).toBeNull();
  });

  it("turns markers into links and swallows a move number written before them", () => {
    expect(moveMarkersToMarkdown("Then 16.[[31: Qb8+]]! and [[33: Rd8#]].", game)).toBe(
      "Then [16.Qb8+](#ply-31)! and [17.Rd8#](#ply-33).",
    );
    // A number that is not the move's own stays as text.
    expect(moveMarkersToMarkdown("Move 5. [[31: Qb8+]]", game)).toBe("Move 5. [16.Qb8+](#ply-31)");
  });

  it("links unverified moves to a non-navigating target and escapes their text", () => {
    expect(moveMarkersToMarkdown("[[5: Nf3*]]", game)).toBe("[Nf3\\*](#unverified-move)");
  });

  it("hides an unfinished marker while streaming", () => {
    expect(moveMarkersToMarkdown("Look at [[31: Qb", game, true)).toBe("Look at ");
    expect(moveMarkersToMarkdown("Look at [[31: Qb", game, false)).toBe("Look at [[31: Qb");
  });
});
