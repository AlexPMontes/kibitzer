import { Chess } from "chess.js";
import type { EnginePool, SearchPriority } from "./pool.ts";
import type { UciScore } from "./uci.ts";

/** Node budget for one position Claude asks about (precision matters more than speed here). */
export const EVALUATE_NODES = 1_000_000;
export const MAX_LINES = 3;
/** Plies of each line shown to Claude. */
const PV_PLIES = 8;

export interface EvaluatedLine {
  /** From White's point of view: "+0.45", "-1.20", "#3" (White mates in 3), "#-2" (Black mates). */
  readonly eval: string;
  /** The same in words, so the sign cannot be misread: "Black is better by 1.69". */
  readonly verdict: string;
  /** The line in SAN with move numbers, e.g. "9...Nbd7 10.Bxf6 Nxf6". */
  readonly moves: string;
}

export type PositionEvaluation =
  | {
      readonly fen: string;
      readonly sideToMove: "white" | "black";
      /** How to read the lines: their order and the sign convention. */
      readonly note: string;
      readonly lines: readonly EvaluatedLine[];
      readonly engine: string;
    }
  | { readonly fen: string; readonly gameOver: "checkmate" | "stalemate" | "draw"; readonly result: string };

/** Score from the side to move → text from White's point of view. */
export function formatScore(score: UciScore, sideToMove: "w" | "b"): string {
  const sign = sideToMove === "w" ? 1 : -1;
  if (score.type === "mate") return `#${sign * score.value}`;
  const pawns = (sign * score.value) / 100;
  return `${pawns >= 0 ? "+" : ""}${pawns.toFixed(2)}`;
}

/** Score from the side to move → who is better, in words ("Black is better by 1.69"). */
export function describeScore(score: UciScore, sideToMove: "w" | "b"): string {
  const whiteScore = sideToMove === "w" ? score.value : -score.value;
  const leader = whiteScore > 0 ? "White" : "Black";
  if (score.type === "mate") {
    // Mate 0 only happens in a mated position, which never reaches the engine.
    return `${leader} mates in ${Math.abs(whiteScore)}`;
  }
  if (whiteScore === 0) return "Equal";
  return `${leader} is better by ${(Math.abs(whiteScore) / 100).toFixed(2)}`;
}

/**
 * Moves from `fen` (SAN, or UCI like "e2e4") → "9...Nbd7 10.Bxf6 Nxf6", with move numbers.
 * Stops at the first move that is not legal.
 */
export function numberedLine(fen: string, moves: readonly string[]): string {
  const chess = new Chess(fen);
  const parts: string[] = [];
  for (const [index, move] of moves.entries()) {
    const color = chess.turn();
    const moveNumber = chess.moveNumber();
    let san: string;
    try {
      san = chess.move(toMoveInput(move)).san;
    } catch {
      break;
    }
    if (color === "w") parts.push(`${moveNumber}.${san}`);
    else parts.push(index === 0 ? `${moveNumber}...${san}` : san);
  }
  return parts.join(" ");
}

const UCI_MOVE = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/;

function toMoveInput(move: string): string | { from: string; to: string; promotion?: string } {
  const uci = UCI_MOVE.exec(move);
  if (!uci) return move;
  const [, from = "", to = "", promotion] = uci;
  return promotion ? { from, to, promotion } : { from, to };
}

/** Plays SAN moves from `fen`. Throws a readable error naming the first illegal move. */
export function playMoves(fen: string, moves: readonly string[]): string {
  const chess = new Chess(fen);
  for (const move of moves) {
    try {
      chess.move(move);
    } catch {
      const legal = chess.moves().join(", ");
      throw new Error(`"${move}" is not legal in ${chess.fen()} (${chess.turn() === "w" ? "White" : "Black"} to move). Legal moves: ${legal}`);
    }
  }
  return chess.fen();
}

export interface EvaluateOptions {
  readonly lines?: number;
  readonly nodes?: number;
  readonly priority?: SearchPriority;
  readonly signal?: AbortSignal;
}

/** Evaluates `fen` with Stockfish, or reports why the game is over there. */
export async function evaluatePosition(
  pool: EnginePool,
  fen: string,
  options: EvaluateOptions = {},
): Promise<PositionEvaluation> {
  const chess = new Chess(fen);
  if (chess.isCheckmate()) return { fen, gameOver: "checkmate", result: chess.turn() === "w" ? "0-1" : "1-0" };
  if (chess.isStalemate()) return { fen, gameOver: "stalemate", result: "1/2-1/2" };
  if (chess.isInsufficientMaterial()) return { fen, gameOver: "draw", result: "1/2-1/2" };

  const nodes = options.nodes ?? EVALUATE_NODES;
  const multiPv = Math.min(Math.max(1, options.lines ?? 1), MAX_LINES);
  const result = await pool.search(fen, {
    nodes,
    multiPv,
    priority: options.priority ?? "interactive",
    ...(options.signal ? { signal: options.signal } : {}),
  });
  const turn = chess.turn();
  const side = turn === "w" ? "White" : "Black";
  return {
    fen,
    sideToMove: turn === "w" ? "white" : "black",
    note:
      `Lines are sorted best first for ${side}, the side to move. ` +
      "eval is from White's point of view: positive is good for White, negative is good for Black.",
    lines: result.lines.map((line) => ({
      eval: formatScore(line.score, turn),
      verdict: describeScore(line.score, turn),
      moves: numberedLine(fen, line.pv.slice(0, PV_PLIES)),
    })),
    engine: `Stockfish 19 lite, ${nodes.toLocaleString("en-US")} nodes`,
  };
}
