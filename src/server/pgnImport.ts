import { createHash } from "node:crypto";
import { Chess } from "chess.js";
import { parsePgn, type Game } from "../shared/game.ts";
import { MAX_PGN_MESSAGE_LENGTH } from "../shared/protocol.ts";

/** Longest PGN accepted: far above any real game, well below the WebSocket message limit. */
export const MAX_PGN_LENGTH = MAX_PGN_MESSAGE_LENGTH;

export class PgnImportError extends Error {}

export interface ImportedPgn {
  /** Stable id derived from the game's content, so pasting the same game twice opens it again. */
  readonly id: string;
  /** The PGN as pasted (trimmed), so clock comments and the like are kept. */
  readonly pgn: string;
  readonly game: Game;
}

const HEADER_LINE = /^\s*\[[A-Za-z0-9_]+\s+"/;

/** Number of games in a PGN, counted by header blocks that start after some movetext. */
function countGames(text: string): number {
  let games = 1;
  let sawMovetext = false;
  for (const line of text.split(/\r?\n/)) {
    if (HEADER_LINE.test(line)) {
      if (sawMovetext) {
        games += 1;
        sawMovetext = false;
      }
    } else if (line.trim() !== "") {
      sawMovetext = true;
    }
  }
  return games;
}

/**
 * The mainline moves as written, without headers, comments, variations, annotations, move numbers
 * or the result. Only used to tell the user which move is wrong.
 */
function movetextTokens(text: string): string[] {
  const body = text
    .split(/\r?\n/)
    .filter((line) => !HEADER_LINE.test(line))
    .join("\n")
    .replace(/\{[^}]*\}/g, " ")
    .replace(/;[^\n]*/g, " ");
  let depth = 0;
  let mainline = "";
  for (const char of body) {
    if (char === "(") depth += 1;
    else if (char === ")") depth = Math.max(0, depth - 1);
    else if (depth === 0) mainline += char;
  }
  return mainline
    .split(/\s+/)
    .map((token) => token.replace(/^\d+\.+/, ""))
    .filter((token) => token !== "" && !/^\$\d+$/.test(token) && !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(token));
}

/** "Move 12 for Black, Kf9, is not legal (after 12.Qh5)." or null if it cannot tell. */
function describeIllegalMove(text: string): string | null {
  const fen = /\[FEN\s+"([^"]+)"\]/.exec(text)?.[1];
  let chess: Chess;
  try {
    chess = new Chess(fen);
  } catch {
    return null;
  }
  let previous: string | null = null;
  for (const token of movetextTokens(text)) {
    const moveNumber = chess.moveNumber();
    const side = chess.turn() === "w" ? "White" : "Black";
    try {
      const move = chess.move(token.replace(/[!?]+$/, ""));
      previous = `${moveNumber}${move.color === "w" ? "." : "..."}${move.san}`;
    } catch {
      const after = previous ? ` (after ${previous})` : " (it is the first move)";
      return `Move ${moveNumber} for ${side}, “${token}”, is not legal${after}.`;
    }
  }
  return null;
}

function nearText(text: string, offset: number): string {
  const start = text.lastIndexOf(" ", offset) + 1;
  const end = text.slice(offset).search(/\s/);
  return text.slice(start, end === -1 ? undefined : offset + end);
}

/** Reads one pasted game. Throws a PgnImportError with a message meant for the user. */
export function importPgn(input: string): ImportedPgn {
  const pgn = input.trim();
  if (pgn === "") throw new PgnImportError("Paste a game in PGN format.");
  if (pgn.length > MAX_PGN_LENGTH) throw new PgnImportError("That PGN is too long for a single game.");
  const games = countGames(pgn);
  if (games > 1) throw new PgnImportError(`This PGN has ${games} games. Paste one game at a time.`);

  const chess = new Chess();
  try {
    chess.loadPgn(pgn);
  } catch (error) {
    const location = (error as { location?: { start?: { offset?: number; line?: number } } }).location?.start;
    if (location?.offset !== undefined) {
      const near = nearText(pgn, location.offset);
      throw new PgnImportError(`Could not read the PGN on line ${location.line ?? "?"}, near “${near}”.`);
    }
    throw new PgnImportError(describeIllegalMove(pgn) ?? `Could not read the PGN: ${(error as Error).message}`);
  }
  if (chess.history().length === 0) throw new PgnImportError("This PGN has no moves.");

  // chess.js's own export normalizes spacing and line breaks, so the id ignores them.
  const id = createHash("sha256").update(chess.pgn()).digest("hex").slice(0, 16);
  return { id, pgn, game: parsePgn(pgn) };
}
