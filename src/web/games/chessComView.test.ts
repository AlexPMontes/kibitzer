import { describe, expect, it } from "vitest";
import type { ChessComGame } from "../../shared/protocol.ts";
import { endingText, timeControlLabel, userView } from "./chessComView.ts";

describe("chess.com games in the list", () => {
  it("writes time controls the way players say them", () => {
    const labels = ["600", "180+2", "30", "1/86400", "1/604800", "odd"].map(timeControlLabel);
    expect(labels).toEqual(["10 min", "3+2", "30 s", "1 day per move", "7 days per move", "odd"]);
  });

  it("tells the opponent and the outcome from the user's side", () => {
    const game: ChessComGame = {
      id: "a",
      white: { name: "Alice", rating: 1200 },
      black: { name: "Bob", rating: null },
      side: "black",
      winner: "white",
      endedAt: 0,
      timeClass: "rapid",
      timeControl: "600",
      ending: "timeout",
      finalFen: null,
    };
    expect(userView(game)).toEqual({ opponent: game.white, outcome: "loss" });
    expect(endingText(game)).toBe("on time");
    expect(endingText({ ...game, ending: "new-rule" })).toBe("");
    expect(userView({ ...game, side: "white" }).outcome).toBe("win");
    expect(userView({ ...game, winner: null }).outcome).toBe("draw");
  });
});
