import { create } from "zustand";
import { applyChatEvent, EMPTY_CHAT, type ChatState } from "../shared/chat.ts";
import { clampPly, parsePgn, type Game } from "../shared/game.ts";
import { DEFAULT_CHAT_MODEL, ServerMessage, type ChatModel, type ClientMessage } from "../shared/protocol.ts";
import { applyLocalNavigate, applyServerState, INITIAL_LOCAL_BOARD, type LocalBoard } from "./sync.ts";

export type ConnectionStatus = "connecting" | "open" | "closed";

interface AppState {
  readonly status: ConnectionStatus;
  readonly clientId: string | null;
  readonly game: Game | null;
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
}

const RECONNECT_DELAY_MS = 1_000;
let socket: WebSocket | null = null;

function sendMessage(message: ClientMessage): void {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

export const useAppStore = create<AppState>()((set, get) => ({
  status: "connecting",
  clientId: null,
  game: null,
  board: INITIAL_LOCAL_BOARD,
  chat: EMPTY_CHAT,
  chatNotice: null,
  model: DEFAULT_CHAT_MODEL,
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
    const { game, board, status } = get();
    if (!game || status !== "open") return;
    const target = clampPly(game, ply);
    if (target === board.ply) return;
    const next = applyLocalNavigate(board, target);
    set({ board: next });
    sendMessage({ type: "board.navigate", ply: target, seq: next.sentSeq });
  },
}));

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
    case "hello":
      useAppStore.setState({
        clientId: message.clientId,
        game: parsePgn(message.game.pgn),
        board: { ...INITIAL_LOCAL_BOARD, ply: message.board.ply, arrows: message.board.arrows },
        chat: message.chat,
        model: message.settings.model,
      });
      break;
    case "settings.state":
      useAppStore.setState({ model: message.settings.model });
      break;
    case "board.state": {
      const { board, clientId } = useAppStore.getState();
      if (clientId === null) return;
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
