import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ARROW_COLORS, ArrowColor, Square, type Arrow } from "../../shared/protocol.ts";

/** Name of our MCP server as Claude sees it; tools are exposed as `mcp__chess__<tool>`. */
export const CHESS_MCP_SERVER_NAME = "chess";

export const MAX_ARROWS = 8;

/** What the user's board shows. */
export interface PositionInfo {
  readonly ply: number;
  /** The move that led here, like "12.O-O-O", or null at the start. */
  readonly move: string | null;
  readonly fen: string;
  readonly sideToMove: "white" | "black";
  readonly arrows: readonly Arrow[];
  readonly lastPly: number;
}

export interface ChessToolHandlers {
  goToMove(ply: number): PositionInfo;
  drawArrows(arrows: readonly Arrow[]): PositionInfo;
  clearArrows(): PositionInfo;
  getCurrentPosition(): PositionInfo;
  /** Plain text: game metadata and the numbered list of moves. */
  getGameContext(): string;
}

function jsonResult(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value) }] };
}

/** A fresh MCP server instance exposing the board tools, backed by `handlers`. */
export function createChessMcpServer(handlers: ChessToolHandlers): McpServer {
  const server = new McpServer({ name: CHESS_MCP_SERVER_NAME, version: "0.0.0" });

  server.registerTool(
    "ping",
    { description: "Check that the chess board is connected. Returns 'pong'." },
    () => ({ content: [{ type: "text", text: "pong" }] }),
  );

  server.registerTool(
    "get_game_context",
    {
      description:
        "Get the game being reviewed: players, event, result and every move with its ply number. " +
        "Call it before discussing the game; do not rely on memory for its moves.",
    },
    () => ({ content: [{ type: "text", text: handlers.getGameContext() }] }),
  );

  server.registerTool(
    "get_current_position",
    {
      description:
        "Get what the user's board shows right now: ply, the move that led there, FEN, side to move " +
        "and the arrows drawn. The user can move the board at any time, so check before relying on it.",
    },
    () => jsonResult(handlers.getCurrentPosition()),
  );

  server.registerTool(
    "go_to_move",
    {
      description:
        "Show the position after the given ply of the game on the user's board. " +
        "Ply 0 is the starting position, ply 1 is White's first move, ply 2 is Black's first move. " +
        "Moving the board clears the arrows. Returns the position now shown.",
      inputSchema: { ply: z.number().int().min(0).describe("Half-move index (0 = start).") },
    },
    ({ ply }) => jsonResult(handlers.goToMove(ply)),
  );

  server.registerTool(
    "draw_arrows",
    {
      description:
        "Draw arrows on the position the user is viewing, replacing any arrows already drawn. " +
        "Use them to show moves, threats and plans. Colours: green for good or best moves, red for " +
        "threats and mistakes, blue for alternatives, yellow for ideas and plans. " +
        "Call go_to_move first if the arrows belong to another position.",
      inputSchema: {
        arrows: z
          .array(
            z.object({
              from: Square.describe("Start square, like e2."),
              to: Square.describe("End square, like e4."),
              color: ArrowColor.default("green").describe(`One of ${ARROW_COLORS.join(", ")}.`),
            }),
          )
          .min(1)
          .max(MAX_ARROWS)
          .refine((arrows) => arrows.every((arrow) => arrow.from !== arrow.to), "from and to must differ"),
      },
    },
    ({ arrows }) => jsonResult(handlers.drawArrows(arrows)),
  );

  server.registerTool(
    "clear_arrows",
    { description: "Remove all arrows from the user's board." },
    () => jsonResult(handlers.clearArrows()),
  );

  return server;
}
