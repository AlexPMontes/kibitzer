import { create } from "zustand";
import { applyChatEvent, EMPTY_CHAT, type ChatState } from "../shared/chat.ts";
import { clampPly, parsePgn, type Game } from "../shared/game.ts";
import {
  DEFAULT_CHAT_MODEL,
  ServerMessage,
  type AnalysisState,
  type ChatModel,
  type ClientMessage,
  type GameSummary,
  type OpenGame,
  type Orientation,
} from "../shared/protocol.ts";
import { applyLocalNavigate, applyServerState, INITIAL_LOCAL_BOARD, type LocalBoard } from "./sync.ts";

export type ConnectionStatus = "connecting" | "open" | "closed";

/** What this tab shows: the analysis of the open game, or the screen to paste or pick a game. */
export type Screen = "analysis" | "games";

interface AppState {
  readonly status: ConnectionStatus;
  readonly clientId: string | null;
  readonly screen: Screen;
  readonly gameId: string | null;
  readonly game: Game | null;
  readonly orientation: Orientation;
  /** Stockfish's analysis of the open game, filling in as it runs. */
  readonly analysis: AnalysisState | null;
  /** Saved games, most recently opened first. */
  readonly games: readonly GameSummary[];
  /** This tab asked to open a game and is waiting for it. */
  readonly opening: boolean;
  /** Why the last import or open failed, shown on the games screen. */
  readonly gameNotice: string | null;
  readonly board: LocalBoard;
  readonly chat: ChatState;
  /** Last reason the server refused a chat message, shown until the next send. */
  readonly chatNotice: string | null;
  /** Model for the next message, shared by every tab and remembered by the server. */
  readonly model: ChatModel;
  navigate(ply: number): void;
  sendChat(text: string): boolean;
  cancelChat(): void;
  newChat(): void;
  setModel(model: ChatModel): void;
  importGame(pgn: string): void;
  openGame(id: string): void;
  flipBoard(): void;
  showScreen(screen: Screen): void;
}

const RECONNECT_DELAY_MS = 1_000;
let socket: WebSocket | null = null;

function sendMessage(message: ClientMessage): void {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

export const useAppStore = create<AppState>()((set, get) => ({
  status: "connecting",
  clientId: null,
  screen: "analysis",
  gameId: null,
  game: null,
  orientation: "white",
  analysis: null,
  games: [],
  opening: false,
  gameNotice: null,
  board: INITIAL_LOCAL_BOARD,
  chat: EMPTY_CHAT,
  chatNotice: null,
  model: DEFAULT_CHAT_MODEL,
  importGame(pgn) {
    if (get().status !== "open") return;
    set({ opening: true, gameNotice: null });
    sendMessage({ type: "game.import", pgn });
  },
  openGame(id) {
    if (get().status !== "open") return;
    set({ opening: true, gameNotice: null });
    sendMessage({ type: "game.open", id });
  },
  flipBoard() {
    const { gameId, orientation } = get();
    if (gameId === null) return;
    const next: Orientation = orientation === "white" ? "black" : "white";
    set({ orientation: next });
    sendMessage({ type: "game.setOrientation", gameId, orientation: next });
  },
  showScreen(screen) {
    set({ screen, gameNotice: null });
  },
  newChat() {
    set({ chatNotice: null });
    sendMessage({ type: "chat.new" });
  },
  setModel(model) {
    set({ model });
    sendMessage({ type: "settings.setModel", model });
  },
  sendChat(text) {
    const trimmed = text.trim();
    if (trimmed === "" || get().status !== "open") return false;
    set({ chatNotice: null });
    sendMessage({ type: "chat.send", text: trimmed });
    return true;
  },
  cancelChat() {
    sendMessage({ type: "chat.cancel" });
  },
  navigate(ply) {
    const { game, gameId, board, status } = get();
    if (!game || gameId === null || status !== "open") return;
    const target = clampPly(game, ply);
    if (target === board.ply) return;
    const next = applyLocalNavigate(board, target);
    set({ board: next });
    sendMessage({ type: "board.navigate", gameId, ply: target, seq: next.sentSeq });
  },
}));

function openGameState(open: OpenGame) {
  return {
    gameId: open.game.id,
    game: parsePgn(open.game.pgn),
    orientation: open.game.orientation,
    board: { ...INITIAL_LOCAL_BOARD, ply: open.board.ply, arrows: open.board.arrows },
    chat: open.chat,
    analysis: open.analysis,
  };
}

function handleMessage(data: unknown): void {
  let json: unknown;
  try {
    json = JSON.parse(String(data));
  } catch {
    return;
  }
  const parsed = ServerMessage.safeParse(json);
  if (!parsed.success) {
    console.warn("ignored invalid server message", parsed.error.issues[0]?.message);
    return;
  }
  const message = parsed.data;
  switch (message.type) {
    case "hello": {
      const firstConnection = useAppStore.getState().game === null;
      const onlySample = message.games.length <= 1;
      useAppStore.setState({
        ...openGameState(message),
        clientId: message.clientId,
        model: message.settings.model,
        games: message.games,
        opening: false,
        // Until the user has a game of their own, start where they can paste one.
        ...(firstConnection ? { screen: onlySample ? "games" : "analysis" } : {}),
      });
      break;
    }
    case "game.opened": {
      const { opening, screen } = useAppStore.getState();
      useAppStore.setState({
        ...openGameState(message),
        chatNotice: null,
        // The tab that opened the game shows it; other tabs keep their screen.
        screen: opening ? "analysis" : screen,
        opening: false,
      });
      break;
    }
    case "analysis.position": {
      const { analysis, gameId } = useAppStore.getState();
      if (!analysis || message.gameId !== gameId) break;
      const positions = [...analysis.positions];
      positions[message.ply] = message.position;
      useAppStore.setState({ analysis: { ...analysis, positions } });
      break;
    }
    case "analysis.failed": {
      const { analysis, gameId } = useAppStore.getState();
      if (analysis && message.gameId === gameId) useAppStore.setState({ analysis: { ...analysis, failed: message.reason } });
      break;
    }
    case "games.list":
      useAppStore.setState({ games: message.games });
      break;
    case "game.orientation":
      if (message.gameId === useAppStore.getState().gameId) useAppStore.setState({ orientation: message.orientation });
      break;
    case "game.rejected":
      useAppStore.setState({ opening: false, gameNotice: message.reason });
      break;
    case "settings.state":
      useAppStore.setState({ model: message.settings.model });
      break;
    case "board.state": {
      const { board, clientId, gameId } = useAppStore.getState();
      // States of a game that is no longer open can still arrive just before game.opened.
      if (clientId === null || message.board.gameId !== gameId) return;
      useAppStore.setState({
        board: applyServerState(board, message.board, message.origin, clientId),
      });
      break;
    }
    case "chat.rejected":
      useAppStore.setState({ chatNotice: message.reason });
      break;
    default:
      useAppStore.setState((state) => ({ chat: applyChatEvent(state.chat, message) }));
  }
}

/** Opens the WebSocket to the local server and keeps it open, reconnecting when it drops. */
export function connect(): void {
  const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
  useAppStore.setState({ status: "connecting" });
  const ws = new WebSocket(url);
  socket = ws;
  ws.addEventListener("open", () => useAppStore.setState({ status: "open" }));
  ws.addEventListener("message", (event) => handleMessage(event.data));
  ws.addEventListener("close", () => {
    if (socket !== ws) return;
    socket = null;
    useAppStore.setState({ status: "closed", clientId: null });
    setTimeout(connect, RECONNECT_DELAY_MS);
  });
}
