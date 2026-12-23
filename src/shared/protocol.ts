import { z } from "zod";
import { ChatEvent, ChatState } from "./chat.ts";
import { MAX_VARIATION_PLIES } from "./variation.ts";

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

/** A line of moves shown on the board instead of the game's, e.g. a better move and what follows. */
export const Variation = z.object({
  /** Increases with every variation shown, so a click on an older one can be told apart. */
  id: z.number().int(),
  /** The variation starts from the position after this ply: its first move replaces move fromPly + 1. */
  fromPly: z.number().int().min(0),
  /** The moves in SAN, checked to be legal. */
  moves: z.array(z.string()).min(1),
});
export type Variation = z.infer<typeof Variation>;

export const BoardState = z.object({
  gameId: z.string(),
  /**
   * Ply of the game shown on the board: 0 is the start position, 1 is White's first move.
   * While a variation is shown, it is the variation's fromPly.
   */
  ply: z.number().int().min(0),
  /** The last variation shown; it stays listed after the board goes back to the game. */
  variation: Variation.nullable(),
  /** How many moves of the variation the board shows (1 to all of them), or null if it shows the game. */
  variationIndex: z.number().int().min(1).nullable(),
  /** Arrows drawn by Claude on the current position. Cleared whenever the board moves. */
  arrows: z.array(Arrow),
  /** Increases on every change, so clients can tell states apart. */
  version: z.number().int().min(0),
});
export type BoardState = z.infer<typeof BoardState>;

/** Which client caused a board change, and its sequence number for that request. */
export const BoardOrigin = z.object({ clientId: z.string(), seq: z.number().int() });
export type BoardOrigin = z.infer<typeof BoardOrigin>;

/** Which side is at the bottom of the board. Remembered per game. */
export const Orientation = z.enum(["white", "black"]);
export type Orientation = z.infer<typeof Orientation>;

/** Game ids are hex hashes of the PGN (or "sample"); they also name files, so keep them plain. */
export const GameId = z.string().regex(/^[a-z0-9]{1,64}$/);

const ErrorCounts = z.object({
  inaccuracy: z.number().int(),
  mistake: z.number().int(),
  blunder: z.number().int(),
});

/** How far a game's analysis got, and each player's errors in what was analysed. */
export const GameReview = z.object({
  done: z.number().int(),
  white: ErrorCounts,
  black: ErrorCounts,
  /** See shared/annotate.ts. Null until the game is fully analysed, and in reviews saved up to 0.2.3. */
  accuracy: z.object({ white: z.number().nullable(), black: z.number().nullable() }).nullable().default(null),
  bestChances: z.object({ white: z.number(), black: z.number() }).nullable().default(null),
});
export type GameReview = z.infer<typeof GameReview>;

/** A saved game as shown on the games screen. */
export const GameSummary = z.object({
  id: GameId,
  white: z.string(),
  black: z.string(),
  result: z.string(),
  /** As in the PGN, e.g. "2024.03.15"; empty if unknown. */
  date: z.string(),
  event: z.string(),
  plies: z.number().int().min(0),
  /** Epoch ms of the last time the game was opened. */
  openedAt: z.number(),
  /** The side the user played, if known. */
  side: Orientation.nullable(),
  /** The same game in the user's chess.com list (ChessComGame.id), if it is known to be there. */
  chessComId: z.string().nullable(),
  /** The game is fully analysed when `done` is plies + 1. */
  review: GameReview.nullable(),
});
export type GameSummary = z.infer<typeof GameSummary>;

/** A chess.com username, as chess.com allows them. */
export const ChessComUsername = z.string().regex(/^[A-Za-z0-9_-]{2,30}$/);

/** Games listed at first, and added by each "Load more". */
export const CHESSCOM_PAGE_SIZE = 50;

const ChessComPlayer = z.object({ name: z.string(), rating: z.number().nullable() });

/** One of the user's games on chess.com. It joins the saved games when they open it. */
export const ChessComGame = z.object({
  id: z.string(),
  white: ChessComPlayer,
  black: ChessComPlayer,
  /** The side the user played. */
  side: Orientation,
  winner: Orientation.nullable(),
  /** Epoch ms. */
  endedAt: z.number(),
  /** "bullet", "blitz", "rapid" or "daily". */
  timeClass: z.string(),
  /** As chess.com writes it: "600", "180+2", "1/86400". */
  timeControl: z.string(),
  /** How it ended, in chess.com's words: "checkmated", "resigned", "timeout", "repetition"... */
  ending: z.string(),
  /** The position the game was left in, if chess.com says. */
  finalFen: z.string().nullable(),
});
export type ChessComGame = z.infer<typeof ChessComGame>;

export const ChessComGames = z.object({
  username: z.string(),
  /** Most recent first. */
  games: z.array(ChessComGame),
  /** How many games of other variants were left out. */
  hidden: z.number().int(),
  hasMore: z.boolean(),
  /** Why these are the games saved last time instead of chess.com's, or null if up to date. */
  stale: z.string().nullable(),
});
export type ChessComGames = z.infer<typeof ChessComGames>;

export const Settings = z.object({
  model: ChatModel,
  /** The user's chess.com name, once chess.com has recognised it. */
  chessComUser: ChessComUsername.nullable(),
});
export type Settings = z.infer<typeof Settings>;

/** An engine evaluation from White's point of view (see shared/classify.ts). */
export const Evaluation = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("cp"), cp: z.number().int() }),
  z.object({ kind: z.literal("mate"), moves: z.number().int() }),
  z.object({ kind: z.literal("over"), winner: z.enum(["white", "black"]).nullable() }),
]);

/** Stockfish's verdict on one position of the game. */
export const PositionAnalysis = z.object({
  eval: Evaluation,
  /** Best move in UCI ("e2e4"); null when the game is over in this position. */
  best: z.string().nullable(),
  /** Start of the best line in UCI, beginning with `best`. */
  pv: z.array(z.string()),
});
export type PositionAnalysis = z.infer<typeof PositionAnalysis>;

/** Stockfish's verdict on a position outside the game (a variation), by FEN. */
export const PositionEvaluation = z.object({ fen: z.string(), position: PositionAnalysis });
export type PositionEvaluation = z.infer<typeof PositionEvaluation>;

/** The whole-game analysis: one entry per ply (0 = start position), null until analysed. */
export const AnalysisState = z.object({
  nodes: z.number().int(),
  positions: z.array(PositionAnalysis.nullable()),
  /** Why the analysis stopped before the end, if it did. */
  failed: z.string().nullable(),
});
export type AnalysisState = z.infer<typeof AnalysisState>;

/** The players' chess.com pictures as data URLs, null for a player without one (or not known yet). */
export const Avatars = z.object({ white: z.string().nullable(), black: z.string().nullable() });
export type Avatars = z.infer<typeof Avatars>;

/** The game every tab is showing, with everything needed to display it. */
export const OpenGame = z.object({
  game: z.object({ id: GameId, pgn: z.string(), orientation: Orientation }),
  board: BoardState,
  chat: ChatState,
  analysis: AnalysisState,
  avatars: Avatars,
  /** Positions of variations evaluated so far. */
  evaluations: z.array(PositionEvaluation),
});
export type OpenGame = z.infer<typeof OpenGame>;

/** Longest PGN accepted: far above any real game, below the WebSocket message limit. */
export const MAX_PGN_MESSAGE_LENGTH = 60_000;

export const ClientMessage = z.discriminatedUnion("type", [
  /** `gameId` lets the server drop navigations meant for a game that is no longer open. */
  z.object({ type: z.literal("board.navigate"), gameId: GameId, ply: z.number().int(), seq: z.number().int() }),
  /** Show move `index` of the variation `variationId` (ignored if another variation replaced it). */
  z.object({
    type: z.literal("board.viewVariation"),
    gameId: GameId,
    variationId: z.number().int(),
    index: z.number().int(),
    seq: z.number().int(),
  }),
  /** Show a variation again (e.g. from the chat), checked by the server like Claude's. */
  z.object({
    type: z.literal("board.showVariation"),
    gameId: GameId,
    fromPly: z.number().int().min(0),
    moves: z.array(z.string().max(12)).min(1).max(MAX_VARIATION_PLIES),
    /** How many of its moves to show at first (default: all). */
    index: z.number().int().min(1).optional(),
  }),
  /**
   * The user played a move on the board, seeing `fen`. The server follows the game or the
   * variation, or starts one; a move on a position the board no longer shows is ignored.
   */
  z.object({
    type: z.literal("board.playMove"),
    gameId: GameId,
    uci: z.string().regex(/^[a-h][1-8][a-h][1-8][qrbn]?$/),
    fen: z.string().max(100),
    seq: z.number().int(),
  }),
  z.object({
    type: z.literal("chat.send"),
    text: z.string().trim().min(1).max(MAX_CHAT_MESSAGE_LENGTH),
    /** The browser's language, for a suggested question: its English words do not say the user's. */
    language: z.string().max(35).optional(),
  }),
  z.object({ type: z.literal("chat.cancel") }),
  /** Ask Claude for a summary of the game, in the browser's language (once the analysis is done). */
  z.object({ type: z.literal("chat.summarize"), language: z.string().max(35) }),
  /** Start a new conversation with Claude for this game. */
  z.object({ type: z.literal("chat.new") }),
  z.object({ type: z.literal("settings.setModel"), model: ChatModel }),
  /** Save a pasted game (if new) and open it in every tab. */
  z.object({ type: z.literal("game.import"), pgn: z.string() }),
  /** Open a saved game in every tab. */
  z.object({ type: z.literal("game.open"), id: GameId }),
  /** List the last `count` games of a chess.com player, who is the user from then on. */
  z.object({
    type: z.literal("chesscom.list"),
    username: ChessComUsername,
    count: z.number().int().min(1).max(10_000),
  }),
  /** Save a listed chess.com game (if new) and open it in every tab. */
  z.object({ type: z.literal("chesscom.open"), id: z.string().max(64) }),
  z.object({ type: z.literal("game.setOrientation"), gameId: GameId, orientation: Orientation }),
  /** Turn Kibitzer off. Ignored unless `hello` said that it can be. */
  z.object({ type: z.literal("app.quit") }),
]);
export type ClientMessage = z.infer<typeof ClientMessage>;

export const ServerMessage = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("hello"),
    clientId: z.string(),
    ...OpenGame.shape,
    settings: Settings,
    games: z.array(GameSummary),
    canQuit: z.boolean(),
    /** A tab left open from another version reloads itself. */
    version: z.string(),
  }),
  /** Kibitzer is closing, and not just out of reach. */
  z.object({ type: z.literal("app.closing") }),
  /** Another game was opened (by this tab or another one): every tab switches to it. */
  z.object({ type: z.literal("game.opened"), ...OpenGame.shape }),
  z.object({ type: z.literal("games.list"), games: z.array(GameSummary) }),
  z.object({ type: z.literal("game.orientation"), gameId: GameId, orientation: Orientation }),
  /** The pictures of the open game's players arrived. */
  z.object({ type: z.literal("game.avatars"), gameId: GameId, avatars: Avatars }),
  /** One more position of the open game was analysed. */
  z.object({
    type: z.literal("analysis.position"),
    gameId: GameId,
    ply: z.number().int().min(0),
    position: PositionAnalysis,
  }),
  /** Stockfish evaluated a position the board shows outside the game. */
  z.object({ type: z.literal("position.eval"), gameId: GameId, ...PositionEvaluation.shape }),
  z.object({ type: z.literal("analysis.failed"), gameId: GameId, reason: z.string() }),
  /** Sent only to the client that asked with chesscom.list. */
  z.object({ type: z.literal("chesscom.games"), ...ChessComGames.shape }),
  /** Stockfish's quick look at some of the listed games, by ChessComGame.id. */
  z.object({ type: z.literal("chesscom.reviews"), reviews: z.record(z.string(), GameReview) }),
  /** The player's picture as a data URL, or null if they have none. Follows chesscom.games. */
  z.object({ type: z.literal("chesscom.avatar"), username: z.string(), avatar: z.string().nullable() }),
  z.object({ type: z.literal("chesscom.failed"), reason: z.string() }),
  /** Sent only to the client whose game.import, game.open or chesscom.open failed. */
  z.object({ type: z.literal("game.rejected"), reason: z.string() }),
  z.object({ type: z.literal("settings.state"), settings: Settings }),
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
