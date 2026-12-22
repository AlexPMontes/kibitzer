import { Chess } from "chess.js";
import { fenAtPly, moveLabel, type Game, type GamePly } from "./game.ts";

/** Longest variation that can be shown on the board, in plies: room to explore a line by hand. */
export const MAX_VARIATION_PLIES = 30;

const UCI_MOVE = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/;
/** A move number in front of a move, as engines and humans write lines: "10.", "9...", "9…". */
const MOVE_NUMBER = /^\d+\s*(?:\.{1,3}|…)\s*/;

/** Thrown when a variation cannot be played: names the first move that is not legal. */
export class VariationError extends Error {}

/**
 * Plays `moves` (SAN or UCI; move numbers like "10." are ignored) from the position after
 * `fromPly`. The moves come back as game plies numbered on from `fromPly`, so the first one is an
 * alternative to the game's move `fromPly + 1`. Throws a VariationError at the first illegal move.
 */
export function playVariation(game: Game, fromPly: number, moves: readonly string[]): GamePly[] {
  if (moves.length === 0) throw new VariationError("A variation needs at least one move.");
  if (moves.length > MAX_VARIATION_PLIES) {
    throw new VariationError(`A variation can have at most ${MAX_VARIATION_PLIES} moves (plies).`);
  }
  const chess = new Chess(fenAtPly(game, fromPly));
  return moves.map((raw, index): GamePly => {
    const text = raw.trim().replace(MOVE_NUMBER, "");
    const uci = UCI_MOVE.exec(text);
    const before = chess.fen();
    const moveNumber = chess.moveNumber();
    try {
      const move = uci
        ? chess.move({ from: uci[1]!, to: uci[2]!, ...(uci[3] ? { promotion: uci[3] } : {}) })
        : chess.move(text);
      return {
        ply: fromPly + index + 1,
        moveNumber,
        color: move.color === "w" ? "white" : "black",
        san: move.san,
        from: move.from,
        to: move.to,
        uci: move.lan,
        fen: move.after,
      };
    } catch {
      const side = before.split(" ")[1] === "b" ? "Black" : "White";
      throw new VariationError(
        `Move ${index + 1} of the variation, "${raw}", is not legal (${side} to move in ${before}). ` +
          `Legal moves: ${chess.moves().join(", ")}`,
      );
    }
  });
}

/** "23...Kh7 24.Rg1 Rg8": the variation in standard notation. */
export function variationText(moves: readonly GamePly[]): string {
  return moves.map((move, index) => (index === 0 || move.color === "white" ? moveLabel(move) : move.san)).join(" ");
}

/** Where the board is when the user plays a move on it. */
export interface BoardPosition {
  /** Ply of the game shown, or the one the variation starts from. */
  readonly ply: number;
  /** The variation listed, played out, if any. */
  readonly variationMoves: readonly GamePly[] | null;
  /** How many of its moves are shown; null when the board shows the game. */
  readonly variationIndex: number | null;
}

/** What a move played on the board does. */
export type BoardMove =
  /** It is the game's next move: the board just moves on in the game. */
  | { readonly kind: "game"; readonly ply: number }
  /** It is the variation's next move: the board steps on in it. */
  | { readonly kind: "step"; readonly index: number }
  /** Anything else: a new variation, or the shown part of the current one plus this move. */
  | { readonly kind: "variation"; readonly fromPly: number; readonly moves: readonly string[] };

/**
 * Works out what the move `uci` (like "e2e4", "e7e8q") does when played on the board at
 * `position`, as lichess does: follow the game or the variation if it is their next move,
 * otherwise branch off. Throws a VariationError if the move is not legal there or the variation
 * would grow too long.
 */
export function boardMove(game: Game, position: BoardPosition, uci: string): BoardMove {
  const { ply, variationMoves, variationIndex } = position;
  const inVariation = variationMoves !== null && variationIndex !== null;
  const shown = inVariation ? variationMoves.slice(0, variationIndex) : [];
  const fen = shown.at(-1)?.fen ?? fenAtPly(game, ply);
  const parsed = UCI_MOVE.exec(uci);
  let move;
  try {
    if (!parsed) throw new Error("not a move");
    move = new Chess(fen).move({ from: parsed[1]!, to: parsed[2]!, ...(parsed[3] ? { promotion: parsed[3] } : {}) });
  } catch {
    throw new VariationError(`${uci} is not a legal move in ${fen}.`);
  }
  if (!inVariation) {
    if (game.plies[ply]?.uci === move.lan) return { kind: "game", ply: ply + 1 };
    return { kind: "variation", fromPly: ply, moves: [move.san] };
  }
  if (variationMoves[variationIndex]?.uci === move.lan) return { kind: "step", index: variationIndex + 1 };
  if (shown.length + 1 > MAX_VARIATION_PLIES) {
    throw new VariationError(`A variation can have at most ${MAX_VARIATION_PLIES} moves (plies).`);
  }
  return { kind: "variation", fromPly: variationMoves[0]!.ply - 1, moves: [...shown.map((m) => m.san), move.san] };
}
