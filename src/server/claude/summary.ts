import { annotateGame } from "../../shared/annotate.ts";
import { JUDGEMENT_SYMBOL, winPercent } from "../../shared/classify.ts";
import { fenAtPly, moveLabel, uciToSan, type Color, type Game } from "../../shared/game.ts";
import type { PositionAnalysis } from "../../shared/protocol.ts";
import { formatEvaluation } from "../engine/evaluate.ts";

/** What the user sees in the chat when they ask for a summary. */
export const SUMMARY_REQUEST_TEXT = "Summarize this game";

/** Moments offered to Claude as candidates: it picks the 3 or 4 that decided the game. */
const MAX_CANDIDATES = 6;
/** Smaller swings (in winning-chance points, 0-100) are not decisive moments. */
const MIN_SWING = 10;

export interface SummaryMoment {
  readonly ply: number;
  /** "15.Rad1", as the game context writes it. */
  readonly move: string;
  readonly color: Color;
  /** How many points (0-100) of winning chances the move cost the player who made it. */
  readonly swing: number;
  /** The mover's winning chances (0-100) before and after the move. */
  readonly before: number;
  readonly after: number;
  /** Stockfish's evaluation before and after the move, as get_game_context writes it ("-0.42"). */
  readonly evalBefore: string;
  readonly evalAfter: string;
  /** "??", "?", "?!" or "" for an unmarked move. */
  readonly mark: string;
  /** The engine's move instead, in SAN, for marked moves. */
  readonly best: string | null;
}

/**
 * The moves that changed the game the most: the largest losses of winning chances for the
 * player who made them, biggest first among the top ones, then listed in game order.
 */
export function decisiveMoments(game: Game, positions: readonly (PositionAnalysis | null)[]): SummaryMoment[] {
  const annotations = annotateGame(game, positions);
  const moments = game.plies.flatMap((move): SummaryMoment[] => {
    const before = positions[move.ply - 1];
    const after = positions[move.ply];
    if (!before || !after) return [];
    const forMover = (percent: number) => (move.color === "white" ? percent : 100 - percent);
    const chancesBefore = forMover(winPercent(before.eval));
    const chancesAfter = forMover(winPercent(after.eval));
    const swing = chancesBefore - chancesAfter;
    if (swing < MIN_SWING) return [];
    const note = annotations[move.ply - 1]!;
    return [
      {
        ply: move.ply,
        move: moveLabel(move),
        color: move.color,
        swing: Math.round(swing),
        before: Math.round(chancesBefore),
        after: Math.round(chancesAfter),
        evalBefore: formatEvaluation(before.eval),
        evalAfter: formatEvaluation(after.eval),
        mark: note.judgement ? JUDGEMENT_SYMBOL[note.judgement] : "",
        best: note.best ? uciToSan(fenAtPly(game, move.ply - 1), note.best) : null,
      },
    ];
  });
  return moments
    .sort((a, b) => b.swing - a.swing)
    .slice(0, MAX_CANDIDATES)
    .sort((a, b) => a.ply - b.ply);
}

/**
 * What Claude gets when the user presses "Summarize this game": the shape of the summary, the
 * candidate moments worked out from the analysis, and the user's language.
 */
export function summaryInstruction(
  game: Game,
  positions: readonly (PositionAnalysis | null)[],
  side: Color | null,
  language: string,
): string {
  const who = (color: Color) =>
    side === null ? (color === "white" ? "White" : "Black") : color === side ? "you" : "opp";
  const moments = decisiveMoments(game, positions).map((moment) => {
    const player = who(moment.color);
    const mark = moment.mark ? ` ${moment.mark}` : "";
    const best = moment.best ? `; best was ${moment.best}` : "";
    return (
      `- ply ${moment.ply}: ${moment.move}${mark} (${player}): eval ${moment.evalBefore} → ${moment.evalAfter} ` +
      `(the mover's winning chances ${moment.before}% → ${moment.after}%)${best}`
    );
  });
  return [
    `The user pressed "${SUMMARY_REQUEST_TEXT}". Write a short summary of the game, in the user's language (their browser is set to "${language}"):`,
    "1. The result and how the game was decided, in one or two sentences.",
    "2. The 3 or 4 decisive moments, one short paragraph each: the move as [[ply: SAN]], what happened, how much it changed the evaluation (quote the evals below exactly as written), and what was better.",
    "3. One or two lessons the user can apply in their next games.",
    "Base it on get_game_context and board facts; do not show a variation for every moment (the user can ask). Taking the board to the most important moment is enough.",
    moments.length > 0
      ? "Candidate moments, worked out from Stockfish's analysis (largest losses of winning chances; pick the 3 or 4 that decided the game, and you may add one the list misses, such as a missed win):"
      : "Stockfish found no large swings in this game: say so, and pick the moments that mattered most from the analysis.",
    ...moments,
  ].join("\n");
}
