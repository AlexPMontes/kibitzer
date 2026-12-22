import { describe, expect, it } from "vitest";
import { suggestedQuestions } from "./suggestions.ts";

const base = { empty: true, side: "black", winner: "white", mistake: null } as const;

describe("suggested questions", () => {
  it("starts from how the game went for the user", () => {
    expect(suggestedQuestions(base)[0]).toBe("Where did I lose the game?");
    expect(suggestedQuestions({ ...base, winner: "black" })[0]).toBe("Where did I win the game?");
    expect(suggestedQuestions({ ...base, side: null })).toEqual(["What decided the game?"]);
    expect(suggestedQuestions({ ...base, empty: false })).toEqual([]);
  });

  it("asks about the mistake on the board, also in the middle of a conversation", () => {
    const mine = { label: "8...Kg8", color: "black", judgement: "blunder" } as const;
    expect(suggestedQuestions({ ...base, empty: false, mistake: mine })).toEqual(["Why is 8...Kg8 a blunder?"]);
    const theirs = { label: "6.d3", color: "white", judgement: "inaccuracy" } as const;
    expect(suggestedQuestions({ ...base, empty: false, mistake: theirs })).toEqual([
      "Why is 6.d3 an inaccuracy?",
      "How could I have punished 6.d3?",
    ]);
  });

  it("does not offer again what was already asked", () => {
    const mine = { label: "8...Kg8", color: "black", judgement: "blunder" } as const;
    const asked = ["Why is 8...Kg8 a blunder?"];
    expect(suggestedQuestions({ ...base, empty: false, mistake: mine, asked })).toEqual([]);
  });
});
