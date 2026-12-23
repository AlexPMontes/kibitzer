import { randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer, type WebSocket } from "ws";
import {
  ChessComUsername,
  ClientMessage,
  DEFAULT_CHAT_MODEL,
  type Avatars,
  type ChatModel,
  type ChessComGame,
  type OpenGame,
  type Orientation,
  type ServerMessage,
} from "../shared/protocol.ts";
import { reviewGame } from "../shared/annotate.ts";
import type { Color } from "../shared/game.ts";
import { BoardStore } from "./boardStore.ts";
import { createBoardToolHandlers } from "./boardTools.ts";
import { GameAnalysis, loadPositions } from "./analysis/gameAnalysis.ts";
import { QuickReviews } from "./analysis/quickReviews.ts";
import { ChessComClient, ChessComError, type ApiGame } from "./chesscom/client.ts";
import { ViewEvaluator } from "./analysis/viewEvaluator.ts";
import { SUMMARY_REQUEST_TEXT, costliestPly, suggestionInstruction, summaryInstruction } from "./claude/summary.ts";
import { EVALUATE_NODES } from "./engine/evaluate.ts";
import { DEFAULT_HASH_MB, DEFAULT_POOL_SIZE, EnginePool } from "./engine/pool.ts";
import { ChatLog } from "./chatLog.ts";
import { ChatRoom } from "./chatRoom.ts";
import { GameLibrary, SAMPLE_GAME_ID, type LoadedGame } from "./gameLibrary.ts";
import { PgnImportError } from "./pgnImport.ts";
import { SettingsStore } from "./settings.ts";
import { ClaudeChat } from "./claude/chat.ts";
import type { runClaudeTurn } from "./claude/runTurn.ts";
import { SessionStore } from "./claude/sessionStore.ts";
import { COACH_SYSTEM_PROMPT } from "./claude/systemPrompt.ts";
import { createMcpRequestHandler } from "./mcp/http.ts";
import { createChessMcpServer } from "./mcp/tools.ts";
import { claudeWorkingDirectory, kibitzerHome, kibitzerVersion } from "./paths.ts";
import { loadWebApp } from "./webApp.ts";

export interface ServerOptions {
  readonly host: string;
  /** 0 picks a free port. */
  readonly port: number;
  /**
   * Extra browser origins allowed to open the WebSocket (e.g. the Vite dev server). The server's
   * own origin is always allowed. Any other website open in the user's browser is rejected.
   */
  readonly extraAllowedOrigins?: readonly string[];
  /** Folder of the built web app, to serve it too. In development Vite serves it instead. */
  readonly webRoot?: string;
  /** Environment for the `claude` process (default: this process's). */
  readonly claudeEnv?: NodeJS.ProcessEnv;
  /** Model to start with when the user has not picked one yet (default: Sonnet). */
  readonly model?: ChatModel;
  /** Node budget for evaluate_position and the game analysis (tests use a small one). */
  readonly engineNodes?: number;
  /** Analyse every position of the open game in the background (default: true). */
  readonly analyseGames?: boolean;
  /** Closes Kibitzer, when a browser asks for it. Without it, browsers do not offer it. */
  readonly onQuit?: () => void;
  /** Also calls onQuit after this long without any tab open. */
  readonly quitWhenUnusedMs?: number;
  /** Replaces the network (chess.com) in tests. */
  readonly fetch?: typeof fetch;
  /** Replaces the real `claude` process in tests. */
  readonly runClaudeTurn?: typeof runClaudeTurn;
}

export interface RunningServer {
  readonly port: number;
  /** Random id that /health answers with, to tell this server from any other. */
  readonly instance: string;
  /** Board of the open game (changes when another game is opened). */
  readonly board: BoardStore;
  readonly chat: ClaudeChat;
  /** Chat of the open game. */
  readonly room: ChatRoom;
  /** Stockfish's analysis of the open game. */
  readonly analysis: GameAnalysis;
  readonly library: GameLibrary;
  close(): Promise<void>;
}

/** The game every tab is showing. Only one is open at a time. */
interface ActiveGame {
  readonly id: string;
  readonly pgn: string;
  orientation: Orientation;
  /** The side the user played, if known (shown to Claude as "you"). */
  side: Color | null;
  readonly board: BoardStore;
  readonly log: ChatLog;
  readonly room: ChatRoom;
  readonly analysis: GameAnalysis;
  avatars: Avatars;
  /** Evaluates the variation positions the board shows. */
  readonly evaluator: ViewEvaluator;
  readonly unsubscribe: () => void;
}

const MAX_MESSAGE_BYTES = 64 * 1024;

function send(socket: WebSocket, message: ServerMessage): void {
  if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
}

function listedGame(game: ApiGame, username: string): ChessComGame {
  const player = ({ username: name, rating }: ApiGame["white"]) => ({ name, rating: rating ?? null });
  return {
    id: game.uuid,
    white: player(game.white),
    black: player(game.black),
    side: game.white.username.toLowerCase() === username.toLowerCase() ? "white" : "black",
    winner: game.white.result === "win" ? "white" : game.black.result === "win" ? "black" : null,
    endedAt: game.end_time * 1000,
    timeClass: game.time_class,
    timeControl: game.time_control,
    ending: game.white.result === "win" ? game.black.result : game.white.result,
    finalFen: /^\[CurrentPosition "([^"]+)"\]/m.exec(game.pgn ?? "")?.[1] ?? null,
  };
}

const analysisFile = (id: string) => join(kibitzerHome(), "analysis", `${id}.json`);

/** Games saved before the list showed all it does of their analysis: looks at what was analysed, once. */
async function reviewSavedGames(library: GameLibrary, nodes: number): Promise<void> {
  for (const { id, review, plies } of library.list()) {
    if (review !== null && (review.accuracy !== null || review.done <= plies)) continue;
    try {
      const game = await library.read(id);
      const positions = await loadPositions({ game, nodes, file: analysisFile(id) });
      await library.setReview(id, reviewGame(game, positions));
    } catch (error) {
      console.warn(`could not look up the analysis of game ${id}`, error);
    }
  }
}

/** The game opened last, or the sample if that game's file is gone or unreadable. */
async function openLastGame(library: GameLibrary): Promise<LoadedGame> {
  try {
    return await library.open(library.lastOpenedId);
  } catch (error) {
    console.warn(`could not reopen game ${library.lastOpenedId}, opening the sample game`, error);
    return library.open(SAMPLE_GAME_ID);
  }
}

export async function startServer(options: ServerOptions): Promise<RunningServer> {
  const instance = randomUUID();
  const webApp = options.webRoot === undefined ? null : await loadWebApp(options.webRoot);
  const settings = await SettingsStore.load(join(kibitzerHome(), "settings.json"), {
    model: options.model ?? DEFAULT_CHAT_MODEL,
    chessComUser: null,
  });
  const library = await GameLibrary.load(join(kibitzerHome(), "games"));
  library.setUsername(settings.current.chessComUser);
  const chessCom = new ChessComClient({
    dir: join(kibitzerHome(), "chesscom"),
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
  });
  /** PGNs of the chess.com games listed since the server started, by id. */
  const listedPgns = new Map<string, string>();

  const engineNodes = options.engineNodes ?? EVALUATE_NODES;
  await reviewSavedGames(library, engineNodes);
  // Engines start on first use (the analysis of the open game, or Claude's first question).
  const engines = new EnginePool({ size: DEFAULT_POOL_SIZE, hashMb: DEFAULT_HASH_MB });

  // Only the Claude process we launch gets this token (through its --mcp-config file).
  const mcpToken = randomBytes(32).toString("base64url");
  const handleMcp = createMcpRequestHandler({
    token: mcpToken,
    createServer: () =>
      createChessMcpServer(
        createBoardToolHandlers(
          active.board,
          {
            pool: engines,
            nodes: engineNodes,
            known: (fen) => active.analysis.lookup(fen) ?? active.evaluator.lookup(fen),
            remember: (fen, position) => active.evaluator.add(fen, position),
          },
          {
            side: () => active.side,
            analysis: () => active.analysis.state.positions,
            nodes: engineNodes,
          },
        ),
      ),
  });

  const http = createServer((req, res) => {
    if (req.url === "/mcp") {
      handleMcp(req, res).catch((error: unknown) => {
        console.error("MCP request failed", error);
        if (!res.headersSent) res.writeHead(500).end();
      });
      return;
    }
    if (req.method === "GET" && req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, instance, version: kibitzerVersion() }));
      return;
    }
    if (webApp?.(req, res)) return;
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("Not found");
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });
  const clients = new Set<WebSocket>();
  const broadcast = (message: ServerMessage) => {
    for (const client of clients) send(client, message);
  };

  // Set before the WebSocket accepts connections (Claude needs the port, for the MCP URL).
  let chat!: ClaudeChat;
  let active!: ActiveGame;

  async function activate(loaded: LoadedGame): Promise<ActiveGame> {
    const board = new BoardStore(loaded.id, loaded.game);
    const log = new ChatLog(join(kibitzerHome(), "chats", `${loaded.id}.jsonl`));
    const room = new ChatRoom({
      chat,
      board,
      log,
      initialState: await log.load(),
      model: () => settings.current.model,
      broadcast,
    });
    const analysis = await GameAnalysis.load({
      game: loaded.game,
      pool: engines,
      nodes: engineNodes,
      file: analysisFile(loaded.id),
      onPosition: (ply, position) => {
        broadcast({ type: "analysis.position", gameId: loaded.id, ply, position });
        if (analysis.done) void saveReview(loaded.id, analysis).then(broadcastGames);
      },
      onFailed: (reason) => broadcast({ type: "analysis.failed", gameId: loaded.id, reason }),
    });
    // Variations (Claude's or the user's own moves) are evaluated as the board shows them.
    const evaluator = new ViewEvaluator({
      pool: engines,
      nodes: engineNodes,
      known: (fen) => analysis.lookup(fen),
      onEvaluated: (fen, position) => broadcast({ type: "position.eval", gameId: loaded.id, fen, position }),
    });
    const unsubscribe = board.subscribe((state, origin) => {
      broadcast({ type: "board.state", board: state, origin });
      evaluator.show(state.variationIndex === null ? null : board.view.fen);
    });
    return {
      id: loaded.id,
      pgn: loaded.pgn,
      orientation: loaded.orientation,
      side: loaded.side,
      board,
      log,
      room,
      analysis,
      avatars: { white: null, black: null },
      evaluator,
      unsubscribe,
    };
  }

  const openGameMessage = (): OpenGame => ({
    game: { id: active.id, pgn: active.pgn, orientation: active.orientation },
    board: active.board.state,
    chat: active.room.state,
    analysis: active.analysis.state,
    avatars: active.avatars,
    evaluations: active.evaluator.entries(),
  });

  const broadcastGames = () => broadcast({ type: "games.list", games: library.list() });

  async function saveReview(id: string, analysis: GameAnalysis): Promise<void> {
    try {
      await library.setReview(id, reviewGame(analysis.game, analysis.state.positions));
    } catch (error) {
      console.error("could not save how the analysis is going", error);
    }
  }

  /**
   * Asks for the pictures of the open game's players, without holding anything up. Only for games
   * known to be in the user's chess.com list: opening any other one contacts nobody.
   */
  async function loadAvatars(): Promise<void> {
    const opened = active;
    if (library.list().every((game) => game.id !== opened.id || game.chessComId === null)) return;
    const { headers } = opened.board.game;
    const avatarOf = async (name: string | undefined) => {
      const username = ChessComUsername.safeParse(name);
      return username.success ? chessCom.avatar(username.data) : null;
    };
    try {
      const avatars = { white: await avatarOf(headers.White), black: await avatarOf(headers.Black) };
      opened.avatars = avatars;
      if (active === opened) broadcast({ type: "game.avatars", gameId: opened.id, avatars });
    } catch (error) {
      console.warn("could not get the players' pictures", error);
    }
  }

  const startAnalysis = () => {
    if (options.analyseGames ?? true) active.analysis.start();
  };

  const quickReviews = await QuickReviews.load({
    file: join(kibitzerHome(), "quick-reviews.json"),
    paused: () =>
      clients.size === 0 || chat.isBusy(active.id) || (!active.analysis.done && active.analysis.state.failed === null),
    onReview: (id, review) => broadcast({ type: "chesscom.reviews", reviews: { [id]: review } }),
  });

  // Opening games one after another keeps a single game open at any time.
  let switching: Promise<void> = Promise.resolve();

  /** Opens a saved game in every tab, stopping any reply about the previous one. */
  function openGame(socket: WebSocket, id: () => Promise<string>): void {
    switching = switching.then(async () => {
      try {
        const gameId = await id();
        if (gameId === active.id) {
          send(socket, { type: "game.opened", ...openGameMessage() });
          return;
        }
        const loaded = await library.open(gameId);
        const previous = active;
        // The previous game's last chat events reach the tabs before the switch.
        await previous.room.close();
        await previous.analysis.stop();
        await saveReview(previous.id, previous.analysis);
        previous.evaluator.stop();
        previous.unsubscribe();
        await previous.log.flush();
        active = await activate(loaded);
        broadcast({ type: "game.opened", ...openGameMessage() });
        broadcastGames();
        void loadAvatars();
        // Started after the tabs know the game, so its positions never arrive before it.
        startAnalysis();
      } catch (error) {
        if (!(error instanceof PgnImportError)) console.error("could not open a game", error);
        const reason = error instanceof PgnImportError ? error.message : "Could not open that game.";
        send(socket, { type: "game.rejected", reason });
      }
    });
  }

  async function listChessComGames(socket: WebSocket, username: string, count: number): Promise<void> {
    try {
      const { games, ...rest } = await chessCom.games(username, count);
      for (const game of games) listedPgns.set(game.uuid, game.pgn!);
      if (settings.current.chessComUser?.toLowerCase() !== username.toLowerCase()) {
        broadcast({ type: "settings.state", settings: await settings.update({ chessComUser: username }) });
        library.setUsername(username);
        recogniseSide();
      }
      send(socket, {
        type: "chesscom.games",
        username,
        games: games.map((game) => listedGame(game, username)),
        ...rest,
      });
      const saved = await library.recogniseChessCom(
        games.map(({ uuid, white, black, pgn }) => ({
          id: uuid,
          white: white.username,
          black: black.username,
          pgn: pgn!,
        })),
      );
      if (saved) broadcastGames();
      send(socket, { type: "chesscom.reviews", reviews: quickReviews.of(games.map((game) => game.uuid)) });
      if (options.analyseGames ?? true) {
        const analysed = new Set(
          library.list().flatMap(({ chessComId, review }) => (review?.accuracy ? [chessComId] : [])),
        );
        quickReviews.request(
          games.filter((game) => !analysed.has(game.uuid)).map((game) => ({ id: game.uuid, pgn: game.pgn! })),
        );
      }
      send(socket, { type: "chesscom.avatar", username, avatar: await chessCom.avatar(username) });
      if (saved) void loadAvatars();
    } catch (error) {
      if (!(error instanceof ChessComError)) console.error("could not list the chess.com games", error);
      const reason = error instanceof ChessComError ? error.message : "Could not list your chess.com games.";
      send(socket, { type: "chesscom.failed", reason });
    }
  }

  /** The open game's side may be known now that the user's name is. */
  function recogniseSide(): void {
    switching = switching.then(async () => {
      if (active.side !== null || active.id === SAMPLE_GAME_ID) return;
      try {
        const { side, orientation } = await library.open(active.id);
        if (side === null) return;
        active.side = side;
        active.orientation = orientation;
        broadcast({ type: "game.orientation", gameId: active.id, orientation });
      } catch (error) {
        console.warn("could not look up the user's side in the open game", error);
      }
    });
  }

  let closed = false;
  let unusedTimer: NodeJS.Timeout | undefined;
  function watchUnused(): void {
    clearTimeout(unusedTimer);
    if (options.quitWhenUnusedMs === undefined || clients.size > 0 || closed) return;
    unusedTimer = setTimeout(() => options.onQuit?.(), options.quitWhenUnusedMs);
  }

  wss.on("connection", (socket) => {
    const clientId = randomUUID();
    clients.add(socket);
    watchUnused();
    socket.on("close", () => {
      clients.delete(socket);
      watchUnused();
    });
    socket.on("message", (data) => {
      let json: unknown;
      try {
        json = JSON.parse(String(data));
      } catch {
        return;
      }
      const parsed = ClientMessage.safeParse(json);
      if (!parsed.success) {
        console.warn("ignored invalid client message", parsed.error.issues[0]?.message);
        return;
      }
      const message = parsed.data;
      switch (message.type) {
        case "board.navigate":
          // A navigation sent just before another game was opened is meant for the old one.
          if (message.gameId === active.id) active.board.navigate(message.ply, { clientId, seq: message.seq });
          break;
        case "board.viewVariation":
          if (message.gameId === active.id) {
            active.board.viewVariation(message.variationId, message.index, { clientId, seq: message.seq });
          }
          break;
        case "board.playMove":
          if (message.gameId === active.id) {
            active.board.playMove(message.uci, message.fen, { clientId, seq: message.seq });
          }
          break;
        case "board.showVariation":
          if (message.gameId !== active.id) break;
          try {
            active.board.showVariation(message.fromPly, message.moves, null, message.index);
          } catch (error) {
            console.warn("ignored an invalid variation from a browser", (error as Error).message);
          }
          break;
        case "chat.send": {
          const { text, language } = message;
          const rejection = active.room.send(
            text,
            language === undefined ? undefined : suggestionInstruction(text, language),
          );
          if (rejection) send(socket, { type: "chat.rejected", reason: rejection });
          break;
        }
        case "chat.summarize": {
          const { analysis, board } = active;
          const rejection = !analysis.done
            ? "The summary is available once Stockfish has analysed the whole game."
            : active.room.send(
                SUMMARY_REQUEST_TEXT,
                summaryInstruction(board.game, analysis.state.positions, active.side, message.language),
              );
          if (rejection) {
            send(socket, { type: "chat.rejected", reason: rejection });
            break;
          }
          // Not Claude's job: what it writes before a tool call does not reach the user.
          const ply = costliestPly(board.game, analysis.state.positions, active.side);
          if (ply !== null) board.navigate(ply, null);
          break;
        }
        case "chat.cancel":
          active.room.cancel();
          break;
        case "chat.new":
          void active.room.newConversation().then((rejection) => {
            if (rejection) send(socket, { type: "chat.rejected", reason: rejection });
          });
          break;
        case "settings.setModel":
          void settings.update({ model: message.model }).then((current) => {
            broadcast({ type: "settings.state", settings: current });
          });
          break;
        case "game.import":
          openGame(socket, () => library.import(message.pgn));
          break;
        case "game.open":
          openGame(socket, () => {
            if (!library.has(message.id)) throw new PgnImportError("That game is not saved anymore.");
            return Promise.resolve(message.id);
          });
          break;
        case "chesscom.list":
          void listChessComGames(socket, message.username, message.count);
          break;
        case "chesscom.open":
          openGame(socket, async () => {
            const saved = library.findChessCom(message.id);
            if (saved !== null) return saved;
            const pgn = listedPgns.get(message.id);
            if (pgn === undefined) throw new PgnImportError("Refresh your chess.com games and open it again.");
            return library.importChessCom(message.id, pgn);
          });
          break;
        case "game.setOrientation": {
          if (message.gameId !== active.id) break;
          active.orientation = message.orientation;
          // Flipping the board says which side the user played (the sample game is not theirs).
          active.side = message.gameId === SAMPLE_GAME_ID ? null : message.orientation;
          void library
            .setOrientation(message.gameId, message.orientation)
            .catch((error: unknown) => console.error("could not save the board orientation", error))
            // The list counts the errors of the side the user played.
            .then(broadcastGames);
          broadcast({ type: "game.orientation", gameId: message.gameId, orientation: message.orientation });
          break;
        }
        case "app.quit":
          options.onQuit?.();
          break;
      }
    });
    send(socket, {
      type: "hello",
      clientId,
      ...openGameMessage(),
      settings: settings.current,
      games: library.list(),
      canQuit: options.onQuit !== undefined,
      version: kibitzerVersion(),
    });
  });

  await new Promise<void>((resolve, reject) => {
    http.once("error", reject);
    http.listen(options.port, options.host, () => {
      http.off("error", reject);
      resolve();
    });
  });
  const { port } = http.address() as AddressInfo;

  chat = new ClaudeChat({
    sessions: new SessionStore(join(kibitzerHome(), "sessions.json")),
    cwd: claudeWorkingDirectory(),
    mcp: { url: `http://${options.host}:${port}/mcp`, token: mcpToken },
    systemPrompt: COACH_SYSTEM_PROMPT,
    ...(options.claudeEnv === undefined ? {} : { env: options.claudeEnv }),
    ...(options.runClaudeTurn === undefined ? {} : { runTurn: options.runClaudeTurn }),
  });
  active = await activate(await openLastGame(library));
  void loadAvatars();
  startAnalysis();

  const allowedOrigins = new Set([
    `http://127.0.0.1:${port}`,
    `http://localhost:${port}`,
    ...(options.extraAllowedOrigins ?? []),
  ]);

  http.on("upgrade", (req, socket, head) => {
    const origin = req.headers.origin;
    // Browsers always send Origin; a missing one means a local non-browser client.
    const originAllowed = origin === undefined || allowedOrigins.has(origin);
    if (req.url !== "/ws" || !originAllowed) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  });

  watchUnused();

  return {
    port,
    instance,
    get board() {
      return active.board;
    },
    chat,
    get room() {
      return active.room;
    },
    get analysis() {
      return active.analysis;
    },
    library,
    close: async () => {
      closed = true;
      clearTimeout(unusedTimer);
      const closing = JSON.stringify({ type: "app.closing" } satisfies ServerMessage);
      const told = [...clients].map((client) => new Promise<void>((resolve) => client.send(closing, () => resolve())));
      await Promise.all(told);
      await switching;
      await active.room.close();
      active.evaluator.stop();
      await quickReviews.stop();
      await active.analysis.stop();
      await saveReview(active.id, active.analysis);
      for (const client of clients) client.terminate();
      wss.close();
      await new Promise<void>((resolve) => http.close(() => resolve()));
      await active.log.flush();
      engines.close();
    },
  };
}
