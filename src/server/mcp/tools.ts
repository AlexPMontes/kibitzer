import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ARROW_COLORS, ArrowColor, Square, type Arrow } from "../../shared/protocol.ts";
import type { PositionFacts } from "../../shared/boardFacts.ts";
import { MAX_VARIATION_PLIES } from "../../shared/variation.ts";
import { kibitzerVersion } from "../paths.ts";

/** Name of our MCP server as Claude sees it; tools are exposed as `mcp__chess__<tool>`. */
export const CHESS_MCP_SERVER_NAME = "chess";

export const MAX_ARROWS = 8;

/** What the user's board shows. */
export interface PositionInfo {
  readonly ply: number;
  /** The move that led here, like "12.O-O-O", or null at the start. */
  readonly move: string | null;
  /** The variation shown instead of the game, in words, or null when the board shows the game. */
  readonly variation: string | null;
  readonly fen: string;
  readonly sideToMove: "white" | "black";
  readonly arrows: readonly Arrow[];
  readonly lastPly: number;
}

/** Where a position comes from: the board (default), a ply of the game, or any FEN, plus moves. */
export interface PositionInput {
  readonly ply?: number | undefined;
  readonly fen?: string | undefined;
  readonly moves?: readonly string[] | undefined;
}

/** A position the board now shows, with its facts (describe_position's answer). */
export type PositionReport = PositionInfo & { readonly boardFacts: PositionFacts };

export interface ChessToolHandlers {
  goToMove(ply: number): PositionReport;
  /** Throws (naming the move) if a move is not legal. */
  showVariation(fromPly: number, moves: readonly string[]): PositionReport;
  drawArrows(arrows: readonly Arrow[]): PositionInfo;
  clearArrows(): PositionInfo;
  getCurrentPosition(): PositionReport;
  /** Plain text: game metadata and the numbered list of moves. */
  getGameContext(): string;
  evaluatePosition(input: PositionInput & { readonly lines?: number | undefined }): Promise<unknown>;
  isLegalMove(input: PositionInput & { readonly move: string }): unknown;
  /** Attacks, defences, pins, material and what the last move did, computed from the position. */
  describePosition(input: PositionInput): unknown;
}

/**
 * A whole number that also accepts its digits as a string: models sometimes send "26" for 26, and a
 * schema error there made Sonnet give up on the tools instead of retrying.
 */
function wholeNumber(min: number, max = Number.MAX_SAFE_INTEGER) {
  const digits = (value: unknown) => (typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value);
  return z.preprocess(digits, z.number().int().min(min).max(max));
}

const plyNumber = () => wholeNumber(0);

function jsonResult(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value) }] };
}

/** A fresh MCP server instance exposing the board tools, backed by `handlers`. */
export function createChessMcpServer(handlers: ChessToolHandlers): McpServer {
  const server = new McpServer({ name: CHESS_MCP_SERVER_NAME, version: kibitzerVersion() });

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
        "Get what the user's board shows right now: ply, the move that led there, the variation if one " +
        "is shown, FEN, side to move and the arrows drawn. The user can move the board at any time, so " +
        "check before relying on it. Includes the position's boardFacts (as describe_position).",
    },
    () => jsonResult(handlers.getCurrentPosition()),
  );

  server.registerTool(
    "go_to_move",
    {
      description:
        "Show the position after the given ply of the game on the user's board. " +
        "Ply 0 is the starting position, ply 1 is White's first move, ply 2 is Black's first move. " +
        "It leaves any variation being shown. Moving the board clears the arrows. Returns the position now " +
        "shown and its boardFacts (as describe_position).",
      inputSchema: { ply: plyNumber().describe("Half-move index (0 = start).") },
    },
    ({ ply }) => jsonResult(handlers.goToMove(ply)),
  );

  server.registerTool(
    "show_variation",
    {
      description:
        "Play a line of moves on the user's board, instead of the game's moves, and add it to their move " +
        "list: a better move and what follows, or how a mistake gets punished. from_ply works like ply in " +
        "evaluate_position: the line starts from the position after that ply. To show an alternative to " +
        "the move played at ply N, use from_ply N-1; to show what punishes the move at ply N, use from_ply N. " +
        "Its first move must differ from the game's move there: show game moves with go_to_move. " +
        "Pass the moves of a line evaluate_position gave you (move numbers are ignored). The board animates " +
        "the line and stops at its last move; arrows drawn next go on that position. The user can step " +
        "through it and go back to the game. Illegal moves are rejected and nothing is shown. Returns the " +
        "position shown and its boardFacts (as describe_position).",
      inputSchema: {
        from_ply: plyNumber().describe("The line starts from the position after this ply."),
        moves: z
          .array(z.string().max(12))
          .min(1)
          .max(MAX_VARIATION_PLIES)
          .describe('The moves in SAN, e.g. ["Kh7", "Rg1", "Rg8"].'),
      },
    },
    ({ from_ply, moves }) => jsonResult(handlers.showVariation(from_ply, moves)),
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

  const positionSchema = {
    ply: plyNumber().optional().describe("A position of the game: the position after this ply."),
    fen: z.string().max(100).optional().describe("Any position, as FEN. Do not combine with ply."),
    moves: z
      .array(z.string().max(10))
      .max(20)
      .optional()
      .describe('Moves in SAN to play first from that position, e.g. ["Qb4"] or ["Nbd7", "Bxf6"].'),
  };

  server.registerTool(
    "evaluate_position",
    {
      description:
        "Ask Stockfish to evaluate a position. Without ply or fen it evaluates the position the user is " +
        "viewing. Use ply for a position of the game, fen for any position, and moves to play moves first: " +
        'for example ply 17 with moves ["Qb4"] evaluates the alternative 9...Qb4 instead of the move played. ' +
        "Returns the best lines (up to `lines`) with evaluations from White's point of view in pawns " +
        '("+1.20" is good for White, "#3" means White mates in 3, "#-3" Black mates). ' +
        "Also returns the position's boardFacts (as describe_position). " +
        "Always use it before recommending, praising or criticising a move that was not played.",
      inputSchema: {
        ...positionSchema,
        lines: wholeNumber(1, 3).optional().describe("How many best lines (1 to 3). Default 1."),
      },
    },
    async (input) => jsonResult(await handlers.evaluatePosition(input)),
  );

  server.registerTool(
    "describe_position",
    {
      description:
        "Get the facts of a position, computed from the board (same position arguments as " +
        "evaluate_position; without them, the position the user is viewing): what the last move did " +
        "(what it attacks, check, fork, discovered attacks), each side's attacked pieces with their " +
        "attackers and defenders (hanging pieces), pins, and material. Instant. Call it before explaining " +
        "why a move is good or bad: say that a piece attacks, defends, pins, forks or hangs only if these " +
        "facts or a Stockfish line show it. go_to_move, show_variation, get_current_position and " +
        "evaluate_position include the same facts as boardFacts, so call it for other positions.",
      inputSchema: positionSchema,
    },
    (input) => jsonResult(handlers.describePosition(input)),
  );

  server.registerTool(
    "is_legal_move",
    {
      description:
        "Check whether a move is legal in a position (same position arguments as evaluate_position). " +
        "Returns its SAN and the resulting FEN, or the list of legal moves.",
      inputSchema: { ...positionSchema, move: z.string().max(10).describe("The move in SAN, e.g. Nf3 or O-O.") },
    },
    (input) => jsonResult(handlers.isLegalMove(input)),
  );

  server.registerTool("clear_arrows", { description: "Remove all arrows from the user's board." }, () =>
    jsonResult(handlers.clearArrows()),
  );

  return server;
}
