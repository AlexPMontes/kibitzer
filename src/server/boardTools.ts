import { Chess } from "chess.js";
import { clampPly, fenAtPly, moveLabel } from "../shared/game.ts";
import type { BoardStore } from "./boardStore.ts";
import type { PositionAnalysis } from "../shared/protocol.ts";
import { EVALUATE_NODES, evaluatePosition, numberedLine, playMoves, presentLines } from "./engine/evaluate.ts";
import type { EnginePool } from "./engine/pool.ts";
import type { ChessToolHandlers, PositionInfo, PositionInput } from "./mcp/tools.ts";

const STANDARD_START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

/** Headers worth showing to Claude, in this order. */
const CONTEXT_HEADERS = [
  "White",
  "Black",
  "WhiteElo",
  "BlackElo",
  "Result",
  "Event",
  "Site",
  "Date",
  "TimeControl",
  "ECO",
  "Opening",
  "Termination",
];

export function positionInfo(board: BoardStore): PositionInfo {
  const { ply, arrows } = board.state;
  const move = board.game.plies[ply - 1];
  const fen = fenAtPly(board.game, ply);
  return {
    ply,
    move: move ? moveLabel(move) : null,
    fen,
    sideToMove: fen.split(" ")[1] === "b" ? "black" : "white",
    arrows,
    lastPly: board.game.plies.length,
  };
}

/** Text form of the game for Claude: one header per line, then "ply N: <move>" per move. */
export function gameContextText(board: BoardStore): string {
  const { headers, plies, startFen } = board.game;
  const lines = CONTEXT_HEADERS.flatMap((key) => {
    const value = headers[key];
    return value && value !== "?" && value !== "????.??.??" ? [`${key}: ${value}`] : [];
  });
  if (startFen !== STANDARD_START_FEN) lines.push(`Start position (ply 0): ${startFen}`);
  lines.push(`Moves (${plies.length} plies; ply 0 is the start position):`);
  for (const move of plies) lines.push(`ply ${move.ply}: ${moveLabel(move)}`);
  return lines.join("\n");
}

export interface EngineAccess {
  readonly pool: EnginePool;
  /** Overrides the node budget (tests use a small one). */
  readonly nodes?: number;
  /**
   * The game analysis's result for a position, if it has one. It was searched exactly as
   * evaluate_position would (same budget, one line), so it is reused instead of searching again.
   */
  readonly known?: (fen: string) => PositionAnalysis | null;
}

interface ResolvedPosition {
  /** Where the position comes from, in words: "after 9.Bg5 (ply 17), then 9...Qb4". */
  readonly description: string;
  /** Position before `moves`. */
  readonly startFen: string;
  /** Position to look at, after `moves`. */
  readonly fen: string;
}

function resolvePosition(board: BoardStore, input: PositionInput): ResolvedPosition {
  if (input.fen !== undefined && input.ply !== undefined) throw new Error("Give either ply or fen, not both.");
  let startFen: string;
  let description: string;
  if (input.fen !== undefined) {
    try {
      startFen = new Chess(input.fen).fen();
    } catch (error) {
      throw new Error(`Invalid FEN: ${(error as Error).message}`);
    }
    description = "the given FEN";
  } else {
    const ply = clampPly(board.game, input.ply ?? board.state.ply);
    const move = board.game.plies[ply - 1];
    startFen = fenAtPly(board.game, ply);
    description = move ? `after ${moveLabel(move)} (ply ${ply})` : "the starting position (ply 0)";
    if (input.ply === undefined) description += ", the position the user is viewing";
  }
  const moves = input.moves ?? [];
  const fen = playMoves(startFen, moves);
  if (moves.length > 0) description += `, then ${numberedLine(startFen, moves)}`;
  return { description, startFen, fen };
}

/** MCP tool handlers that read and drive the server-side board and query Stockfish. */
export function createBoardToolHandlers(board: BoardStore, engine: EngineAccess): ChessToolHandlers {
  return {
    async evaluatePosition(input) {
      const position = resolvePosition(board, input);
      const known = (input.lines ?? 1) === 1 ? engine.known?.(position.fen) : null;
      if (known && known.eval.kind !== "over") {
        const lines = [{ evaluation: known.eval, pv: known.pv }];
        return { position: position.description, ...presentLines(position.fen, lines, engine.nodes ?? EVALUATE_NODES) };
      }
      const evaluation = await evaluatePosition(engine.pool, position.fen, {
        lines: input.lines ?? 1,
        ...(engine.nodes === undefined ? {} : { nodes: engine.nodes }),
      });
      return { position: position.description, ...evaluation };
    },
    isLegalMove(input) {
      const position = resolvePosition(board, input);
      const chess = new Chess(position.fen);
      try {
        const move = chess.move(input.move);
        return { legal: true, position: position.description, san: move.san, fenAfter: chess.fen() };
      } catch {
        return { legal: false, position: position.description, legalMoves: chess.moves() };
      }
    },
    goToMove(ply) {
      board.navigate(ply, null);
      return positionInfo(board);
    },
    drawArrows(arrows) {
      board.setArrows(arrows);
      return positionInfo(board);
    },
    clearArrows() {
      board.setArrows([]);
      return positionInfo(board);
    },
    getCurrentPosition: () => positionInfo(board),
    getGameContext: () => gameContextText(board),
  };
}
