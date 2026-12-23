import { annotateGame } from "../../shared/annotate.ts";
import { biggestSwings } from "../../shared/brief.ts";
import { positionFacts } from "../../shared/boardFacts.ts";
import { JUDGEMENT_SYMBOL } from "../../shared/classify.ts";
import { formatSeconds, moveClocks } from "../../shared/clock.ts";
import { fenAtPly, moveLabel, playerName, uciToSan, type Color, type Game } from "../../shared/game.ts";
import type { PositionAnalysis } from "../../shared/protocol.ts";
import { errorCounts } from "../boardTools.ts";
import { describeEvaluation, formatEvaluation, gameOverIn, numberedLine, playMoves } from "../engine/evaluate.ts";

/** What Claude gets when the user clicks a suggested question, which is written in English. */
export function suggestionInstruction(question: string, language: string): string {
  return `${question}\n\n(The user clicked this suggested question. Answer in the language they write in or, if they have not written anything yet, in their browser's: "${language}".)`;
}

/** What the user sees in the chat when they ask for a summary. */
export const SUMMARY_REQUEST_TEXT = "Summarize this game";

/** Moments offered to Claude as candidates: it picks the 3 or 4 that decided the game. */
const MAX_CANDIDATES = 6;
/** How many of the user's slowest moves Claude gets. */
const SLOWEST_MOVES = 3;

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
  return biggestSwings(game, positions, MAX_CANDIDATES).map(({ move, swing, before, after, judgement }) => {
    const best = judgement ? positions[move.ply - 1]!.best : null;
    return {
      ply: move.ply,
      move: moveLabel(move),
      color: move.color,
      swing: Math.round(swing),
      before: Math.round(before),
      after: Math.round(after),
      evalBefore: formatEvaluation(positions[move.ply - 1]!.eval),
      evalAfter: formatEvaluation(positions[move.ply]!.eval),
      mark: judgement ? JUDGEMENT_SYMBOL[judgement] : "",
      best: best ? uciToSan(fenAtPly(game, move.ply - 1), best) : null,
    };
  });
}

/** Where the board goes with a summary: the user's costliest move or, without one, anybody's. */
export function costliestPly(
  game: Game,
  positions: readonly (PositionAnalysis | null)[],
  side: Color | null,
): number | null {
  const moments = decisiveMoments(game, positions);
  const own = moments.filter((moment) => moment.color === side);
  const [worst] = (own.length > 0 ? own : moments).sort((a, b) => b.swing - a.swing);
  return worst?.ply ?? null;
}

/** Stockfish's line from the position after `ply`, numbered ("11.Bxb5+ Nbd7 12.O-O-O"), or null. */
function lineFrom(game: Game, positions: readonly (PositionAnalysis | null)[], ply: number): string | null {
  const pv = positions[ply]?.pv ?? [];
  return pv.length > 0 ? numberedLine(fenAtPly(game, ply), pv) : null;
}

/** "pawn e5: attacked by Nf3; not defended", without the verdict, which also depends on whose turn it is. */
const exposureOf = (entry: string) => entry.split("; ").slice(0, 2).join("; ");

/**
 * What Claude would otherwise ask the tools before writing about a moment: what the move did, what
 * it left hanging or pinned, how Stockfish follows it up, and what was better and why.
 */
function momentDetails(game: Game, positions: readonly (PositionAnalysis | null)[], moment: SummaryMoment): string[] {
  const move = game.plies[moment.ply - 1]!;
  const fenBefore = fenAtPly(game, moment.ply - 1);
  const facts = positionFacts(fenAtPly(game, moment.ply), { fenBefore, move: move.uci, label: moment.move });
  const { attacked } = positionFacts(fenBefore);
  // Otherwise Claude tells what was already hanging as something the move caused.
  const already = new Set([...attacked.white, ...attacked.black].map(exposureOf));
  const details = [`What it did: ${facts.lastMove}`];
  const weak = [...facts.attacked.white, ...facts.attacked.black].filter(
    (entry) => entry.includes("hanging") || entry.includes("attacked by a cheaper piece"),
  );
  const after = [
    ...facts.pins,
    ...weak.map((entry) => (already.has(exposureOf(entry)) ? `${entry} (already so before the move).` : `${entry}.`)),
  ];
  details.push(`After it: ${after.length > 0 ? after.join(" ") : "nothing hanging, no pins."}`);
  const line = lineFrom(game, positions, moment.ply);
  if (line) details.push(`Stockfish's line after it (${moment.evalAfter}): ${line}`);
  const answer = positions[moment.ply]?.best;
  if (answer) {
    const fen = fenAtPly(game, moment.ply);
    const label = numberedLine(fen, [answer]);
    details.push(
      `The answer: ${positionFacts(playMoves(fen, [answer]), { fenBefore: fen, move: answer, label }).lastMove}`,
    );
  }
  const best = positions[moment.ply - 1]?.best;
  if (moment.best && best) {
    const label = numberedLine(fenBefore, [best]);
    const bestFacts = positionFacts(playMoves(fenBefore, [best]), { fenBefore, move: best, label });
    details.push(`Better: ${bestFacts.lastMove} (${moment.evalBefore})`);
    const bestLine = lineFrom(game, positions, moment.ply - 1);
    if (bestLine) details.push(`Stockfish's line with it: ${bestLine}`);
  }
  const clock = moveClocks(game)[moment.ply - 1];
  if (clock) {
    const spent = clock.spent === null ? "" : `the move took ${formatSeconds(clock.spent)}; `;
    details.push(`Clock: ${spent}${formatSeconds(clock.left)} left after it.`);
  }
  return details.map((detail) => `  ${detail}`);
}

/** Each player's last clock and the user's slowest moves; nothing when the PGN has no clocks. */
function clockLines(game: Game, side: Color | null): string[] {
  const moves = moveClocks(game).flatMap((clock, index) => (clock ? [{ move: game.plies[index]!, ...clock }] : []));
  const lastOf = (color: Color) => {
    const last = moves.findLast(({ move }) => move.color === color);
    const name = `${color === "white" ? "White" : "Black"}${color === side ? " (the user)" : ""}`;
    return last ? [`${name} ${formatSeconds(last.left)} after ${moveLabel(last.move)}`] : [];
  };
  const last = [...lastOf("white"), ...lastOf("black")];
  const lines = last.length > 0 ? [`Time left after each player's last move: ${last.join(", ")}.`] : [];
  const slowest = moves
    .flatMap(({ move, spent }) => (move.color === side && spent !== null ? [{ move, spent }] : []))
    .sort((a, b) => b.spent - a.spent)
    .slice(0, SLOWEST_MOVES)
    .map(({ move, spent }) => `ply ${move.ply} ${moveLabel(move)} (${formatSeconds(spent)})`);
  if (slowest.length > 0) lines.push(`The user's slowest moves: ${slowest.join(", ")}.`);
  return lines;
}

/** Who stood better when a game ended without a mate: it may have been lost on time while winning. */
function finalPosition(game: Game, positions: readonly (PositionAnalysis | null)[]): string[] {
  const last = game.plies.at(-1);
  const final = positions[game.plies.length];
  if (!last || !final || final.eval.kind === "over") return [];
  return [
    `Final position, after ${moveLabel(last)}: eval ${formatEvaluation(final.eval)} (${describeEvaluation(final.eval)}).`,
  ];
}

/** "Paul Morphy (White) vs Duke Karl (Black), 1-0, checkmate (17.Rd8#)." plus the final position, clocks and error counts. */
function gameHeader(game: Game, positions: readonly (PositionAnalysis | null)[], side: Color | null): string[] {
  const name = (color: Color) =>
    `${playerName(game, color)} (${color === "white" ? "White" : "Black"}${color === side ? ", the user" : ""})`;
  const last = game.plies.at(-1);
  const over = gameOverIn(fenAtPly(game, game.plies.length));
  const ending = over
    ? `${over.gameOver}${last ? ` (${moveLabel(last)})` : ""}`
    : (game.headers.Termination ?? "no checkmate on the board (resignation, time or agreement)");
  const result = game.headers.Result ?? "*";
  const annotations = annotateGame(game, positions);
  return [
    `${name("white")} vs ${name("black")}: ${result}, ${ending}.`,
    ...finalPosition(game, positions),
    ...clockLines(game, side),
    errorCounts(game, annotations, side, true),
  ];
}

/**
 * What Claude gets when the user presses "Summarize this game": the shape of the summary, the game's
 * result, and the candidate moments worked out from the analysis with their board facts and
 * Stockfish's lines, so it can start writing without calling tools first.
 */
export function summaryInstruction(
  game: Game,
  positions: readonly (PositionAnalysis | null)[],
  side: Color | null,
  language: string,
): string {
  const who = (color: Color) =>
    side === null ? (color === "white" ? "White" : "Black") : color === side ? "you" : "opp";
  const helped = (moment: SummaryMoment) => {
    const color = moment.color === "white" ? "black" : "white";
    const verdict = describeEvaluation(positions[moment.ply]!.eval);
    return `helped ${color === "white" ? "White" : "Black"}${color === side ? " (the user)" : ""}; after it: ${verdict}`;
  };
  const moments = decisiveMoments(game, positions).flatMap((moment) => {
    const player = who(moment.color);
    const mark = moment.mark ? ` ${moment.mark}` : "";
    const best = moment.best ? `; best was [[alt ${moment.ply}: ${moment.best}]]` : "";
    return [
      `- ply ${moment.ply}: ${moment.move}${mark} (${player}): eval ${moment.evalBefore} → ${moment.evalAfter} ` +
        `(the mover's winning chances ${moment.before}% → ${moment.after}%), ${helped(moment)}${best}`,
      ...momentDetails(game, positions, moment),
    ];
  });
  return [
    `The user pressed "${SUMMARY_REQUEST_TEXT}". Write a short summary of the game, in the user's language (their browser is set to "${language}"):`,
    "1. The result and how the game was decided, in one or two sentences. If the final position's eval contradicts the result (a player lost on time or resigned while better), say so here. Each candidate says which player it helped: keep that straight when you tell how the advantage changed hands, and when a player got back into the game because the other one missed something, say that it was missed, not that they fought back.",
    "2. The 3 or 4 decisive moments, one short paragraph each: the move as [[ply: SAN]], what happened, how much it changed the evaluation (quote the evals below exactly as written), and what was better, as [[alt ply: SAN]]. Write every move as it appears below, with the English piece letters (N, B, R, Q, K) in any language.",
    "3. One lesson for the user's next games, in one or two sentences: a check they can do at the board. If the user's mistakes below share a cause (a capture not looked at, a piece left undefended), name it and build the lesson on it; if they do not, take the lesson from the costliest one.",
    'A weakness marked "already so before the move" was not caused by that move: do not tell it as its consequence.',
    ...(game.clocks.some((clock) => clock !== null)
      ? [
          "The clock times below are from the game. Use them where they explain something: a mistake played in a few seconds with plenty of time left, time trouble, a long think that left them short later. Quote them as written, and do not mention the clock where it explains nothing.",
        ]
      : []),
    "Everything you need is below: the result, the error counts, and for each candidate the board facts and Stockfish's lines, from the app and the engine. For this summary, skip get_game_context, describe_position and evaluate_position (use them only for a moment you add yourself), and start writing right away. The app takes the board to the costliest moment itself: do not move it, and draw nothing (the user can ask). If you do call a tool, call it before you start writing: the user only sees what comes after your last tool call.",
    "",
    "The game:",
    ...gameHeader(game, positions, side),
    "",
    moments.length > 0
      ? "Candidate moments, worked out from Stockfish's analysis (largest losses of winning chances; pick the 3 or 4 that decided the game, and you may add one the list misses, such as a missed win). Under each: the board facts of the move, of Stockfish's answer and of the better move, and Stockfish's lines:"
      : "Stockfish found no large swings in this game: say so, and pick the moments that mattered most from the analysis (call get_game_context for it).",
    ...moments,
  ].join("\n");
}
