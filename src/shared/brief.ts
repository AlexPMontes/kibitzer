import { Chess } from "chess.js";
import { annotateGame, type AnalysedPosition } from "./annotate.ts";
import { winPercent, type Judgement } from "./classify.ts";
import { fenAtPly, type Color, type Game, type GamePly } from "./game.ts";

/** Smaller swings (in winning-chance points, 0-100) are not decisive moments. */
const MIN_SWING = 10;

/** What a move cost the player who made it, in points of winning chances. */
export interface Swing {
  readonly move: GamePly;
  readonly swing: number;
  /** The mover's winning chances (0-100) before and after the move. */
  readonly before: number;
  readonly after: number;
  readonly judgement: Judgement | null;
}

/** The `max` moves that lost the most winning chances for the player who made them, in game order. */
export function biggestSwings(game: Game, positions: readonly (AnalysedPosition | null)[], max: number): Swing[] {
  const annotations = annotateGame(game, positions);
  return game.plies
    .flatMap((move): Swing[] => {
      const before = positions[move.ply - 1];
      const after = positions[move.ply];
      if (!before || !after) return [];
      const forMover = (percent: number) => (move.color === "white" ? percent : 100 - percent);
      const chances = { before: forMover(winPercent(before.eval)), after: forMover(winPercent(after.eval)) };
      const swing = chances.before - chances.after;
      return swing < MIN_SWING ? [] : [{ move, swing, ...chances, judgement: annotations[move.ply - 1]!.judgement }];
    })
    .sort((a, b) => b.swing - a.swing)
    .slice(0, max)
    .sort((a, b) => a.move.ply - b.move.ply);
}

export function winnerOf(game: Game): Color | "draw" | null {
  switch (game.headers.Result) {
    case "1-0":
      return "white";
    case "0-1":
      return "black";
    case "1/2-1/2":
      return "draw";
    default:
      return null;
  }
}

/** " by checkmate", " on time": from the PGN ("Ann won by resignation") or the final position. */
function howItEnded(game: Game): string {
  const written = /\b(?:won|drawn) ((?:by|on) .+?)\.?$/.exec(game.headers.Termination ?? "")?.[1];
  if (written) return ` ${written}`;
  return new Chess(fenAtPly(game, game.plies.length)).isCheckmate() ? " by checkmate" : "";
}

/** "You lost by checkmate", or "White won on time" when the user's side is not known. */
export function resultText(game: Game, side: Color | null): string {
  const winner = winnerOf(game);
  if (winner === null) return "This game has no result";
  if (winner === "draw") return `Draw${howItEnded(game)}`;
  const who =
    side === null ? `${winner === "white" ? "White" : "Black"} won` : winner === side ? "You won" : "You lost";
  return `${who}${howItEnded(game)}`;
}
