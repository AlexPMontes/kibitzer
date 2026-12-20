import { create } from "zustand";
import { clampPly, parsePgn, type Game } from "../shared/game.ts";
import { ServerMessage, type ClientMessage } from "../shared/protocol.ts";
import { applyLocalNavigate, applyServerState, INITIAL_LOCAL_BOARD, type LocalBoard } from "./sync.ts";

export type ConnectionStatus = "connecting" | "open" | "closed";

interface AppState {
  readonly status: ConnectionStatus;
  readonly clientId: string | null;
  readonly game: Game | null;
  readonly board: LocalBoard;
  navigate(ply: number): void;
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
        board: { ...INITIAL_LOCAL_BOARD, ply: message.board.ply },
      });
      break;
    case "board.state": {
      const { board, clientId } = useAppStore.getState();
      if (clientId === null) return;
      useAppStore.setState({
        board: applyServerState(board, message.board, message.origin, clientId),
      });
      break;
    }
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
