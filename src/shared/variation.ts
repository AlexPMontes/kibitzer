import { Chess } from "chess.js";
import { fenAtPly, moveLabel, type Game, type GamePly } from "./game.ts";

/** Longest variation that can be shown on the board, in plies. */
export const MAX_VARIATION_PLIES = 16;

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
