import { z } from "zod";
import { ChatEvent, ChatState } from "./chat.ts";

export const MAX_CHAT_MESSAGE_LENGTH = 4_000;

/** Models the user can pick, as Claude Code aliases. Sonnet is the default: cheaper on the plan. */
export const CHAT_MODELS = ["sonnet", "opus"] as const;
export const ChatModel = z.enum(CHAT_MODELS);
export type ChatModel = z.infer<typeof ChatModel>;
export const DEFAULT_CHAT_MODEL: ChatModel = "sonnet";

/** Messages exchanged over the WebSocket between the local server and the browser. */

export const Square = z.string().regex(/^[a-h][1-8]$/, "a square like e4");
export type Square = z.infer<typeof Square>;

/** Arrow colours, named after chessground's brushes. */
export const ARROW_COLORS = ["green", "red", "blue", "yellow"] as const;
export const ArrowColor = z.enum(ARROW_COLORS);
export type ArrowColor = z.infer<typeof ArrowColor>;

export const Arrow = z.object({ from: Square, to: Square, color: ArrowColor });
export type Arrow = z.infer<typeof Arrow>;

export const BoardState = z.object({
  gameId: z.string(),
  /** Ply shown on the board: 0 is the start position, 1 is White's first move. */
  ply: z.number().int().min(0),
  /** Arrows drawn by Claude on the current position. Cleared whenever the board moves. */
  arrows: z.array(Arrow),
  /** Increases on every change, so clients can tell states apart. */
  version: z.number().int().min(0),
});
export type BoardState = z.infer<typeof BoardState>;

/** Which client caused a board change, and its sequence number for that request. */
export const BoardOrigin = z.object({ clientId: z.string(), seq: z.number().int() });
export type BoardOrigin = z.infer<typeof BoardOrigin>;

export const ClientMessage = z.discriminatedUnion("type", [
  z.object({ type: z.literal("board.navigate"), ply: z.number().int(), seq: z.number().int() }),
  z.object({ type: z.literal("chat.send"), text: z.string().trim().min(1).max(MAX_CHAT_MESSAGE_LENGTH) }),
  z.object({ type: z.literal("chat.cancel") }),
  /** Start a new conversation with Claude for this game. */
  z.object({ type: z.literal("chat.new") }),
  z.object({ type: z.literal("settings.setModel"), model: ChatModel }),
]);
export type ClientMessage = z.infer<typeof ClientMessage>;

export const ServerMessage = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("hello"),
    clientId: z.string(),
    game: z.object({ id: z.string(), pgn: z.string() }),
    board: BoardState,
    chat: ChatState,
    settings: z.object({ model: ChatModel }),
  }),
  z.object({ type: z.literal("settings.state"), settings: z.object({ model: ChatModel }) }),
  z.object({
    type: z.literal("board.state"),
    board: BoardState,
    /** Null when the change did not come from a browser (e.g. from Claude). */
    origin: BoardOrigin.nullable(),
  }),
  /** Sent only to the client whose chat.send could not be accepted. */
  z.object({ type: z.literal("chat.rejected"), reason: z.string() }),
  ...ChatEvent.options,
]);
export type ServerMessage = z.infer<typeof ServerMessage>;
