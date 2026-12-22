import { Chess } from "chess.js";
import { evaluationFromUci, type Evaluation } from "../../shared/classify.ts";
import type { EnginePool, SearchPriority } from "./pool.ts";
import type { UciScore } from "./uci.ts";

/** Node budget for one position Claude asks about (precision matters more than speed here). */
export const EVALUATE_NODES = 1_000_000;
export const MAX_LINES = 3;
/** Plies of each line shown to Claude (and kept by the game analysis). */
export const PV_PLIES = 8;
/** Identifies the engine build in saved analyses: a different engine means analysing again. */
export const ENGINE_ID = "stockfish-19.0.2-lite-single";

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

const colorOf = (sideToMove: "w" | "b") => (sideToMove === "w" ? "white" : "black");

/** An evaluation as text from White's point of view: "+0.45", "#3", "#-2". */
export function formatEvaluation(evaluation: Evaluation): string {
  switch (evaluation.kind) {
    case "mate":
      return `#${evaluation.moves}`;
    case "cp": {
      const pawns = evaluation.cp / 100;
      return `${pawns >= 0 ? "+" : ""}${pawns.toFixed(2)}`;
    }
    case "over":
      return evaluation.winner === null ? "1/2-1/2" : evaluation.winner === "white" ? "1-0" : "0-1";
  }
}

/** Who is better, in words: "Black is better by 1.69", "White mates in 3", "Equal". */
export function describeEvaluation(evaluation: Evaluation): string {
  switch (evaluation.kind) {
    case "mate":
      return `${evaluation.moves > 0 ? "White" : "Black"} mates in ${Math.abs(evaluation.moves)}`;
    case "cp":
      if (evaluation.cp === 0) return "Equal";
      return `${evaluation.cp > 0 ? "White" : "Black"} is better by ${(Math.abs(evaluation.cp) / 100).toFixed(2)}`;
    case "over":
      return evaluation.winner === null ? "Draw" : `${evaluation.winner === "white" ? "White" : "Black"} has won`;
  }
}

/** Score from the side to move → text from White's point of view. */
export function formatScore(score: UciScore, sideToMove: "w" | "b"): string {
  return formatEvaluation(evaluationFromUci(score, colorOf(sideToMove)));
}

/** Score from the side to move → who is better, in words ("Black is better by 1.69"). */
export function describeScore(score: UciScore, sideToMove: "w" | "b"): string {
  return describeEvaluation(evaluationFromUci(score, colorOf(sideToMove)));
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
      throw new Error(
        `"${move}" is not legal in ${chess.fen()} (${chess.turn() === "w" ? "White" : "Black"} to move). Legal moves: ${legal}`,
      );
    }
  }
  return chess.fen();
}

/** How the game is over in `fen`, or null if it is not. */
export function gameOverIn(fen: string): Extract<PositionEvaluation, { gameOver: string }> | null {
  const chess = new Chess(fen);
  if (chess.isCheckmate()) return { fen, gameOver: "checkmate", result: chess.turn() === "w" ? "0-1" : "1-0" };
  if (chess.isStalemate()) return { fen, gameOver: "stalemate", result: "1/2-1/2" };
  if (chess.isInsufficientMaterial()) return { fen, gameOver: "draw", result: "1/2-1/2" };
  return null;
}

/** One engine line: its evaluation and its moves in UCI. */
export interface EngineLine {
  readonly evaluation: Evaluation;
  readonly pv: readonly string[];
}

/** What Claude gets for a position that is not over: lines sorted best first, with verdicts. */
export function presentLines(fen: string, lines: readonly EngineLine[], nodes: number): PositionEvaluation {
  const turn = fen.split(" ")[1] === "b" ? "b" : "w";
  const side = turn === "w" ? "White" : "Black";
  return {
    fen,
    sideToMove: colorOf(turn),
    note:
      `Lines are sorted best first for ${side}, the side to move. ` +
      "eval is from White's point of view: positive is good for White, negative is good for Black.",
    lines: lines.map((line) => ({
      eval: formatEvaluation(line.evaluation),
      verdict: describeEvaluation(line.evaluation),
      moves: numberedLine(fen, line.pv.slice(0, PV_PLIES)),
    })),
    engine: `Stockfish 19 lite, ${nodes.toLocaleString("en-US")} nodes`,
  };
}

export interface EvaluateOptions {
  readonly lines?: number;
  readonly nodes?: number;
  readonly priority?: SearchPriority;
  readonly signal?: AbortSignal;
}

/** Stockfish's best lines for `fen` (not a finished game), best first. */
export async function searchLines(pool: EnginePool, fen: string, options: EvaluateOptions = {}): Promise<EngineLine[]> {
  const result = await pool.search(fen, {
    nodes: options.nodes ?? EVALUATE_NODES,
    multiPv: Math.min(Math.max(1, options.lines ?? 1), MAX_LINES),
    priority: options.priority ?? "interactive",
    ...(options.signal ? { signal: options.signal } : {}),
  });
  const color = fen.split(" ")[1] === "b" ? "black" : "white";
  return result.lines.map((line) => ({ evaluation: evaluationFromUci(line.score, color), pv: line.pv }));
}

/** Evaluates `fen` with Stockfish, or reports why the game is over there. */
export async function evaluatePosition(
  pool: EnginePool,
  fen: string,
  options: EvaluateOptions = {},
): Promise<PositionEvaluation> {
  const over = gameOverIn(fen);
  if (over) return over;
  return presentLines(fen, await searchLines(pool, fen, options), options.nodes ?? EVALUATE_NODES);
}
