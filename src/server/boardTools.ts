import { fenAtPly, moveLabel } from "../shared/game.ts";
import type { BoardStore } from "./boardStore.ts";
import type { ChessToolHandlers, PositionInfo } from "./mcp/tools.ts";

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

/** MCP tool handlers that read and drive the server-side board. */
export function createBoardToolHandlers(board: BoardStore): ChessToolHandlers {
  return {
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
