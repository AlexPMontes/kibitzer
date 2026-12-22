import { Chess } from "chess.js";
import { readClock } from "./clock.ts";

export type Color = "white" | "black";

/** One half-move of the game's mainline. `ply` is 1-based: ply 1 is the first move. */
export interface GamePly {
  readonly ply: number;
  readonly moveNumber: number;
  readonly color: Color;
  readonly san: string;
  readonly from: string;
  readonly to: string;
  /** The move in UCI form, as engines write it: "e2e4", "e7e8q" (castling: "e1g1"). */
  readonly uci: string;
  /** Position after this move. */
  readonly fen: string;
}

export interface Game {
  readonly headers: Readonly<Record<string, string>>;
  /** Position before the first move (ply 0). */
  readonly startFen: string;
  readonly plies: readonly GamePly[];
  /** Seconds left to the player after each move (index 0 is ply 1), null where the PGN has no clock. */
  readonly clocks: readonly (number | null)[];
}

/** Parses a PGN's mainline. Throws if the PGN is invalid. */
export function parsePgn(pgn: string): Game {
  const chess = new Chess();
  chess.loadPgn(pgn);
  const history = chess.history({ verbose: true });
  const startFen = history[0]?.before ?? chess.fen();
  const plies = history.map((move, index): GamePly => ({
    ply: index + 1,
    moveNumber: Number(move.before.split(" ")[5]),
    color: move.color === "w" ? "white" : "black",
    san: move.san,
    from: move.from,
    to: move.to,
    uci: move.lan,
    fen: move.after,
  }));
  const comments = new Map(chess.getComments().map(({ fen, comment }) => [fen, comment]));
  const clocks = plies.map(({ fen }) => readClock(comments.get(fen) ?? ""));
  return { headers: chess.getHeaders(), startFen, plies, clocks };
}

/** Clamps `ply` to the game's range: 0 (start) to the last ply. */
export function clampPly(game: Game, ply: number): number {
  return Math.min(Math.max(0, Math.trunc(ply)), game.plies.length);
}

/** Position after `ply` (ply 0 is the start position). */
export function fenAtPly(game: Game, ply: number): string {
  const clamped = clampPly(game, ply);
  return clamped === 0 ? game.startFen : game.plies[clamped - 1]!.fen;
}

/** Move label in standard notation: "17.Rd8#" for White, "16...Qb8+" for Black. */
export function moveLabel(move: GamePly): string {
  return `${move.moveNumber}${move.color === "white" ? "." : "..."}${move.san}`;
}

/** A player's name from the headers, or "White"/"Black" when the PGN leaves it unknown ("?"). */
export function playerName(game: Game, color: Color): string {
  const name = game.headers[color === "white" ? "White" : "Black"]?.trim();
  return name && name !== "?" ? name : color === "white" ? "White" : "Black";
}

/** A UCI move ("e7e8q") in SAN, in the position `fen`; the UCI itself if it is not legal there. */
export function uciToSan(fen: string, uci: string): string {
  try {
    const promotion = uci.slice(4);
    const move = { from: uci.slice(0, 2), to: uci.slice(2, 4), ...(promotion ? { promotion } : {}) };
    return new Chess(fen).move(move).san;
  } catch {
    return uci;
  }
}
