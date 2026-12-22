import type { Judgement } from "../../shared/classify.ts";
import type { Color } from "../../shared/game.ts";

export interface SuggestionContext {
  /** Nothing asked yet about this game. */
  readonly empty: boolean;
  /** What the user wrote so far: a question already asked is not offered again. */
  readonly asked?: readonly string[];
  readonly side: Color | null;
  readonly winner: Color | "draw" | null;
  /** The game move on the board, when Stockfish marked it. */
  readonly mistake: { readonly label: string; readonly color: Color; readonly judgement: Judgement } | null;
}

const A_MISTAKE: Record<Judgement, string> = {
  inaccuracy: "an inaccuracy",
  mistake: "a mistake",
  blunder: "a blunder",
};

/** Questions worth one click: about the mistake on the board first, then about the whole game. */
export function suggestedQuestions({ empty, asked = [], side, winner, mistake }: SuggestionContext): string[] {
  const questions: string[] = [];
  if (mistake) {
    questions.push(`Why is ${mistake.label} ${A_MISTAKE[mistake.judgement]}?`);
    // The opponent's mistake is a chance the user may not have seen.
    if (side !== null && mistake.color !== side) questions.push(`How could I have punished ${mistake.label}?`);
  }
  if (empty) {
    if (side !== null && winner !== null && winner !== "draw") {
      questions.push(winner === side ? "Where did I win the game?" : "Where did I lose the game?");
    } else {
      questions.push("What decided the game?");
    }
    if (side !== null) questions.push("What should I practise after this game?");
  }
  return questions.filter((question) => !asked.includes(question));
}
