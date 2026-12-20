import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

/** Name of our MCP server as Claude sees it; tools are exposed as `mcp__chess__<tool>`. */
export const CHESS_MCP_SERVER_NAME = "chess";

export interface GoToMoveResult {
  readonly ply: number;
  readonly san: string | null;
}

export interface ChessToolHandlers {
  goToMove(ply: number): GoToMoveResult;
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
    "go_to_move",
    {
      description:
        "Show the position after the given ply of the game on the user's board. " +
        "Ply 0 is the starting position, ply 1 is White's first move, ply 2 is Black's first move. " +
        "Returns the ply shown and the SAN of the move played at that ply.",
      inputSchema: { ply: z.number().int().min(0).describe("Half-move index (0 = start).") },
    },
    ({ ply }) => jsonResult(handlers.goToMove(ply)),
  );

  return server;
}
