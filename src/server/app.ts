import { randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer, type WebSocket } from "ws";
import { parsePgn } from "../shared/game.ts";
import { ClientMessage, DEFAULT_CHAT_MODEL, type ChatModel, type ServerMessage } from "../shared/protocol.ts";
import { SAMPLE_PGN } from "../shared/samplePgn.ts";
import { BoardStore } from "./boardStore.ts";
import { createBoardToolHandlers } from "./boardTools.ts";
import { DEFAULT_HASH_MB, DEFAULT_POOL_SIZE, EnginePool } from "./engine/pool.ts";
import { ChatLog } from "./chatLog.ts";
import { ChatRoom } from "./chatRoom.ts";
import { SettingsStore } from "./settings.ts";
import { ClaudeChat } from "./claude/chat.ts";
import type { runClaudeTurn } from "./claude/runTurn.ts";
import { SessionStore } from "./claude/sessionStore.ts";
import { COACH_SYSTEM_PROMPT } from "./claude/systemPrompt.ts";
import { createMcpRequestHandler } from "./mcp/http.ts";
import { createChessMcpServer } from "./mcp/tools.ts";
import { claudeWorkingDirectory, kibitzerHome } from "./paths.ts";

export interface ServerOptions {
  readonly host: string;
  /** 0 picks a free port. */
  readonly port: number;
  /**
   * Extra browser origins allowed to open the WebSocket (e.g. the Vite dev server). The server's
   * own origin is always allowed. Any other website open in the user's browser is rejected.
   */
  readonly extraAllowedOrigins?: readonly string[];
  /** Model to start with when the user has not picked one yet (default: Sonnet). */
  readonly model?: ChatModel;
  /** Node budget for evaluate_position (tests use a small one). */
  readonly engineNodes?: number;
  /** Replaces the real `claude` process in tests. */
  readonly runClaudeTurn?: typeof runClaudeTurn;
}

export interface RunningServer {
  readonly port: number;
  readonly board: BoardStore;
  readonly chat: ClaudeChat;
  readonly room: ChatRoom;
  close(): Promise<void>;
}

const MAX_MESSAGE_BYTES = 64 * 1024;

function send(socket: WebSocket, message: ServerMessage): void {
  if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
}

export async function startServer(options: ServerOptions): Promise<RunningServer> {
  const pgn = SAMPLE_PGN;
  const board = new BoardStore("sample", parsePgn(pgn));
  const settings = await SettingsStore.load(join(kibitzerHome(), "settings.json"), {
    model: options.model ?? DEFAULT_CHAT_MODEL,
  });
  const chatLog = new ChatLog(join(kibitzerHome(), "chats", `${board.gameId}.jsonl`));
  const savedChat = await chatLog.load();

  // Engines start on first use, so a server nobody asks about never runs Stockfish.
  const engines = new EnginePool({ size: DEFAULT_POOL_SIZE, hashMb: DEFAULT_HASH_MB });

  // Only the Claude process we launch gets this token (through its --mcp-config file).
  const mcpToken = randomBytes(32).toString("base64url");
  const handleMcp = createMcpRequestHandler({
    token: mcpToken,
    createServer: () =>
      createChessMcpServer(
        createBoardToolHandlers(board, {
          pool: engines,
          ...(options.engineNodes === undefined ? {} : { nodes: options.engineNodes }),
        }),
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
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("Not found");
  });

  // Created once the port is known (Claude needs the MCP URL); no client connects before that.
  let room!: ChatRoom;

  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });
  const clients = new Set<WebSocket>();

  board.subscribe((state, origin) => {
    for (const client of clients) send(client, { type: "board.state", board: state, origin });
  });

  wss.on("connection", (socket) => {
    const clientId = randomUUID();
    clients.add(socket);
    socket.on("close", () => clients.delete(socket));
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
          board.navigate(message.ply, { clientId, seq: message.seq });
          break;
        case "chat.send": {
          const rejection = room.send(message.text);
          if (rejection) send(socket, { type: "chat.rejected", reason: rejection });
          break;
        }
        case "chat.cancel":
          room.cancel();
          break;
        case "chat.new":
          void room.newConversation().then((rejection) => {
            if (rejection) send(socket, { type: "chat.rejected", reason: rejection });
          });
          break;
        case "settings.setModel":
          void settings.update({ model: message.model }).then((current) => {
            for (const client of clients) send(client, { type: "settings.state", settings: current });
          });
          break;
      }
    });
    send(socket, {
      type: "hello",
      clientId,
      game: { id: board.gameId, pgn },
      board: board.state,
      chat: room.state,
      settings: settings.current,
    });
  });

  await new Promise<void>((resolve) => http.listen(options.port, options.host, resolve));
  const { port } = http.address() as AddressInfo;

  const chat = new ClaudeChat({
    sessions: new SessionStore(join(kibitzerHome(), "sessions.json")),
    cwd: claudeWorkingDirectory(),
    mcp: { url: `http://${options.host}:${port}/mcp`, token: mcpToken },
    systemPrompt: COACH_SYSTEM_PROMPT,
    ...(options.runClaudeTurn === undefined ? {} : { runTurn: options.runClaudeTurn }),
  });
  room = new ChatRoom({
    chat,
    board,
    log: chatLog,
    initialState: savedChat,
    model: () => settings.current.model,
    broadcast: (event) => {
      for (const client of clients) send(client, event);
    },
  });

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

  return {
    port,
    board,
    chat,
    room,
    close: async () => {
      await room.close();
      for (const client of clients) client.terminate();
      wss.close();
      await new Promise<void>((resolve) => http.close(() => resolve()));
      await chatLog.flush();
      engines.close();
    },
  };
}
