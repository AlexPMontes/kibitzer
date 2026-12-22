import type { ChessComGame } from "../../shared/protocol.ts";

/** "600" → "10 min", "180+2" → "3+2", "30" → "30 s", "1/86400" → "1 day per move". */
export function timeControlLabel(timeControl: string): string {
  const daily = /^1\/(\d+)$/.exec(timeControl);
  if (daily) {
    const days = Number(daily[1]) / 86_400;
    return `${days} ${days === 1 ? "day" : "days"} per move`;
  }
  const live = /^(\d+)(?:\+(\d+))?$/.exec(timeControl);
  if (!live) return timeControl;
  const seconds = Number(live[1]);
  const increment = Number(live[2] ?? 0);
  if (seconds < 60) return increment ? `${seconds} s+${increment}` : `${seconds} s`;
  return increment ? `${seconds / 60}+${increment}` : `${seconds / 60} min`;
}

const ENDINGS: Record<string, string> = {
  checkmated: "by checkmate",
  resigned: "by resignation",
  timeout: "on time",
  abandoned: "by abandonment",
  agreed: "by agreement",
  repetition: "by repetition",
  stalemate: "by stalemate",
  insufficient: "neither side could mate",
  "50move": "by the 50-move rule",
  timevsinsufficient: "on time, without enough pieces to mate",
};

/** How the game ended; empty for endings chess.com adds that we do not know. */
export function endingText(game: ChessComGame): string {
  return ENDINGS[game.ending] ?? "";
}

/** The game as the user lived it: who they played and how it went. */
export function userView(game: ChessComGame) {
  const opponent = game.side === "white" ? game.black : game.white;
  const outcome = game.winner === null ? "draw" : game.winner === game.side ? "win" : "loss";
  return { opponent, outcome } as const;
}
