import { z } from "zod";

/** Messages exchanged over the WebSocket between the local server and the browser. */

export const BoardState = z.object({
  gameId: z.string(),
  /** Ply shown on the board: 0 is the start position, 1 is White's first move. */
  ply: z.number().int().min(0),
  /** Increases on every change, so clients can tell states apart. */
  version: z.number().int().min(0),
});
export type BoardState = z.infer<typeof BoardState>;

/** Which client caused a board change, and its sequence number for that request. */
export const BoardOrigin = z.object({ clientId: z.string(), seq: z.number().int() });
export type BoardOrigin = z.infer<typeof BoardOrigin>;

export const ClientMessage = z.discriminatedUnion("type", [
  z.object({ type: z.literal("board.navigate"), ply: z.number().int(), seq: z.number().int() }),
]);
export type ClientMessage = z.infer<typeof ClientMessage>;

export const ServerMessage = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("hello"),
    clientId: z.string(),
    game: z.object({ id: z.string(), pgn: z.string() }),
    board: BoardState,
  }),
  z.object({
    type: z.literal("board.state"),
    board: BoardState,
    /** Null when the change did not come from a browser (e.g. from Claude). */
    origin: BoardOrigin.nullable(),
  }),
]);
export type ServerMessage = z.infer<typeof ServerMessage>;
