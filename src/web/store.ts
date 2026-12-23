import { create } from "zustand";
import { applyChatEvent, EMPTY_CHAT, type ChatState } from "../shared/chat.ts";
import { clampPly, parsePgn, type Game } from "../shared/game.ts";
import {
  DEFAULT_CHAT_MODEL,
  ServerMessage,
  type AnalysisState,
  type Avatars,
  type ChatModel,
  type ChessComGames,
  type ClientMessage,
  type GameReview,
  type GameSummary,
  type OpenGame,
  type Orientation,
  type PositionAnalysis,
  type Settings,
} from "../shared/protocol.ts";
import {
  applyLocalMove,
  applyLocalNavigate,
  applyLocalVariation,
  applyServerState,
  INITIAL_LOCAL_BOARD,
  localBoardFrom,
  localFen,
  type LocalBoard,
} from "./sync.ts";

export type ConnectionStatus = "connecting" | "open" | "closed";

/** What this tab shows: the analysis of the open game, or the screen to paste or pick a game. */
export type Screen = "analysis" | "games";

interface AppState {
  readonly status: ConnectionStatus;
  /** Kibitzer was turned off, here or anywhere else. The tab comes back if it is opened again. */
  readonly off: boolean;
  /** Whether this Kibitzer can be turned off from the browser. */
  readonly canQuit: boolean;
  readonly clientId: string | null;
  readonly screen: Screen;
  readonly gameId: string | null;
  readonly game: Game | null;
  readonly orientation: Orientation;
  /** Stockfish's analysis of the open game, filling in as it runs. */
  readonly analysis: AnalysisState | null;
  /** The players' chess.com pictures, when the game comes from there. */
  readonly avatars: Avatars;
  /** Stockfish's verdicts on variation positions, by FEN. */
  readonly evaluations: Readonly<Record<string, PositionAnalysis>>;
  /** Saved games, most recently opened first. */
  readonly games: readonly GameSummary[];
  /** This tab asked to open a game and is waiting for it. */
  readonly opening: boolean;
  /** Why the last import or open failed, shown on the games screen. */
  readonly gameNotice: string | null;
  /** The user's chess.com name, remembered by the server. */
  readonly chessComUser: string | null;
  readonly chessComAvatar: string | null;
  /** The user's games on chess.com, once listed. */
  readonly chessCom: ChessComGames | null;
  readonly chessComLoading: boolean;
  /** Stockfish's quick look at the listed games, by their id there. */
  readonly chessComReviews: Readonly<Record<string, GameReview>>;
  /** Why the last listing failed. */
  readonly chessComNotice: string | null;
  readonly board: LocalBoard;
  /**
   * A variation that just arrived is played move by move before the board settles on its last
   * move. While this is set, the board shows `index` moves of it (0 is the position it starts from).
   */
  readonly playback: { readonly id: number; readonly index: number } | null;
  readonly chat: ChatState;
  /** Last reason the server refused a chat message, shown until the next send. */
  readonly chatNotice: string | null;
  /** Model for the next message, shared by every tab and remembered by the server. */
  readonly model: ChatModel;
  /** Shows a ply of the game, leaving any variation. */
  navigate(ply: number): void;
  /** Shows the first `index` moves of the current variation; 0 goes back to the game where it starts. */
  viewVariation(index: number): void;
  /** Asks the server to show a variation again (from a chat tool chip). */
  showVariation(fromPly: number, moves: readonly string[]): void;
  /**
   * Shows `uci` instead of the game's move at `ply`. When it is Stockfish's choice there, the rest of
   * its line comes too, ready to step through.
   */
  showAlternative(ply: number, uci: string): void;
  /**
   * The user played `uci` (like "e2e4") on the board: shown at once, and sent to the server.
   * False if it cannot be played there, so the board puts the piece back.
   */
  playMove(uci: string): boolean;
  /** Advances the playback of a new variation by one move. */
  tickPlayback(): void;
  sendChat(text: string): boolean;
  /** Sends a suggested question, to be answered in the user's language. */
  askSuggested(question: string): void;
  cancelChat(): void;
  /** Asks Claude for a summary of the game (once the analysis is done), in the browser's language. */
  summarize(): void;
  newChat(): void;
  setModel(model: ChatModel): void;
  importGame(pgn: string): void;
  openGame(id: string): void;
  /** Lists the last `count` games of a chess.com player: the user's, from then on. */
  listChessCom(username: string, count: number): void;
  /** Forgets why the last listing failed. */
  clearChessComNotice(): void;
  openChessComGame(id: string): void;
  flipBoard(): void;
  showScreen(screen: Screen): void;
  /** Turns Kibitzer off, for every tab. */
  quit(): void;
}

const RECONNECT_DELAY_MS = 1_000;
let socket: WebSocket | null = null;
/** The version this tab was loaded from. */
let serverVersion: string | null = null;

function sendMessage(message: ClientMessage): void {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

const browserLanguage = () => navigator.language.slice(0, 35) || "en";

export const useAppStore = create<AppState>()((set, get) => ({
  status: "connecting",
  off: false,
  canQuit: false,
  clientId: null,
  screen: "analysis",
  gameId: null,
  game: null,
  orientation: "white",
  analysis: null,
  avatars: { white: null, black: null },
  evaluations: {},
  games: [],
  opening: false,
  gameNotice: null,
  chessComUser: null,
  chessComAvatar: null,
  chessCom: null,
  chessComLoading: false,
  chessComReviews: {},
  chessComNotice: null,
  board: INITIAL_LOCAL_BOARD,
  playback: null,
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
  listChessCom(username, count) {
    if (get().status !== "open" || get().chessComLoading) return;
    set({ chessComLoading: true, chessComNotice: null });
    sendMessage({ type: "chesscom.list", username, count });
  },
  clearChessComNotice() {
    set({ chessComNotice: null });
  },
  openChessComGame(id) {
    if (get().status !== "open") return;
    set({ opening: true, gameNotice: null });
    sendMessage({ type: "chesscom.open", id });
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
  askSuggested(question) {
    if (get().status !== "open") return;
    set({ chatNotice: null });
    sendMessage({ type: "chat.send", text: question, language: browserLanguage() });
  },
  summarize() {
    if (get().status !== "open") return;
    set({ chatNotice: null });
    sendMessage({ type: "chat.summarize", language: browserLanguage() });
  },
  cancelChat() {
    sendMessage({ type: "chat.cancel" });
  },
  navigate(ply) {
    const { game, gameId, board, status } = get();
    if (!game || gameId === null || status !== "open") return;
    const target = clampPly(game, ply);
    set({ playback: null });
    if (target === board.ply && board.variationIndex === null) return;
    const next = applyLocalNavigate(board, target);
    set({ board: next });
    sendMessage({ type: "board.navigate", gameId, ply: target, seq: next.sentSeq });
  },
  viewVariation(index) {
    const { gameId, board, status } = get();
    const variation = board.variation;
    if (!variation || gameId === null || status !== "open") return;
    if (index <= 0) {
      get().navigate(variation.fromPly);
      return;
    }
    const target = Math.min(index, variation.moves.length);
    set({ playback: null });
    if (target === board.variationIndex) return;
    const next = applyLocalVariation(board, target);
    set({ board: next });
    sendMessage({ type: "board.viewVariation", gameId, variationId: variation.id, index: target, seq: next.sentSeq });
  },
  showVariation(fromPly, moves) {
    const { gameId, status } = get();
    if (gameId === null || status !== "open") return;
    sendMessage({ type: "board.showVariation", gameId, fromPly, moves: [...moves] });
  },
  showAlternative(ply, uci) {
    const { gameId, status, analysis } = get();
    if (gameId === null || status !== "open") return;
    const line = analysis?.positions[ply - 1]?.pv ?? [];
    const moves = line[0] === uci ? [...line] : [uci];
    sendMessage({ type: "board.showVariation", gameId, fromPly: ply - 1, moves, index: 1 });
  },
  playMove(uci) {
    const { game, gameId, board, status } = get();
    if (!game || gameId === null || status !== "open") return false;
    const next = applyLocalMove(board, game, uci);
    if (!next) return false;
    set({ board: next, playback: null });
    sendMessage({ type: "board.playMove", gameId, uci, fen: localFen(game, board), seq: next.sentSeq });
    return true;
  },
  tickPlayback() {
    const { playback, board } = get();
    if (!playback) return;
    const length = board.variation?.id === playback.id ? board.variation.moves.length : 0;
    set({ playback: playback.index + 1 >= length ? null : { ...playback, index: playback.index + 1 } });
  },
  quit() {
    sendMessage({ type: "app.quit" });
  },
}));

/**
 * A variation that has just been shown (by Claude or from the chat) is played from its start;
 * anything else that moves the board away from it stops the playback.
 */
function nextPlayback(previous: LocalBoard, next: LocalBoard): AppState["playback"] {
  const variation = next.variation;
  const shownNow = variation !== null && next.variationIndex === variation.moves.length;
  if (shownNow && variation.id !== previous.variation?.id) return { id: variation.id, index: 0 };
  const playback = useAppStore.getState().playback;
  if (!playback || variation?.id !== playback.id || next.variationIndex === null) return null;
  return playback;
}

function openGameState(open: OpenGame) {
  return {
    gameId: open.game.id,
    game: parsePgn(open.game.pgn),
    orientation: open.game.orientation,
    board: localBoardFrom(open.board),
    playback: null,
    chat: open.chat,
    analysis: open.analysis,
    avatars: open.avatars,
    evaluations: Object.fromEntries(open.evaluations.map(({ fen, position }) => [fen, position])),
  };
}

function isSameUser(a: string | null, b: string | null): boolean {
  return a?.toLowerCase() === b?.toLowerCase();
}

function settingsState({ model, chessComUser }: Settings) {
  const same = isSameUser(chessComUser, useAppStore.getState().chessComUser);
  // Another tab may have changed the player: their games and picture have to be asked for again.
  return { model, chessComUser, ...(same ? {} : { chessComAvatar: null, chessCom: null }) };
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
      if (serverVersion !== null && serverVersion !== message.version) {
        location.reload();
        break;
      }
      serverVersion = message.version;
      const firstConnection = useAppStore.getState().game === null;
      const onlySample = message.games.length <= 1;
      useAppStore.setState({
        ...openGameState(message),
        off: false,
        canQuit: message.canQuit,
        clientId: message.clientId,
        ...settingsState(message.settings),
        // The server may have restarted: list again rather than wait for an answer or open old ids.
        chessCom: null,
        chessComLoading: false,
        games: message.games,
        opening: false,
        // Until the user has a game of their own, start where they can paste one.
        ...(firstConnection ? { screen: onlySample ? "games" : "analysis" } : {}),
      });
      break;
    }
    case "app.closing":
      useAppStore.setState({ off: true });
      break;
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
    case "position.eval": {
      const { evaluations, gameId } = useAppStore.getState();
      if (message.gameId === gameId)
        useAppStore.setState({ evaluations: { ...evaluations, [message.fen]: message.position } });
      break;
    }
    case "analysis.failed": {
      const { analysis, gameId } = useAppStore.getState();
      if (analysis && message.gameId === gameId)
        useAppStore.setState({ analysis: { ...analysis, failed: message.reason } });
      break;
    }
    case "games.list":
      useAppStore.setState({ games: message.games });
      break;
    case "chesscom.games": {
      const { type: _type, ...chessCom } = message;
      useAppStore.setState({ chessCom, chessComLoading: false });
      break;
    }
    case "chesscom.reviews":
      useAppStore.setState((state) => ({ chessComReviews: { ...state.chessComReviews, ...message.reviews } }));
      break;
    case "chesscom.avatar":
      if (isSameUser(message.username, useAppStore.getState().chessComUser)) {
        useAppStore.setState({ chessComAvatar: message.avatar });
      }
      break;
    case "chesscom.failed":
      useAppStore.setState({ chessComLoading: false, chessComNotice: message.reason });
      break;
    case "game.avatars":
      if (message.gameId === useAppStore.getState().gameId) useAppStore.setState({ avatars: message.avatars });
      break;
    case "game.orientation":
      if (message.gameId === useAppStore.getState().gameId) useAppStore.setState({ orientation: message.orientation });
      break;
    case "game.rejected":
      useAppStore.setState({ opening: false, gameNotice: message.reason });
      break;
    case "settings.state":
      useAppStore.setState(settingsState(message.settings));
      break;
    case "board.state": {
      const { board, clientId, gameId } = useAppStore.getState();
      // States of a game that is no longer open can still arrive just before game.opened.
      if (clientId === null || message.board.gameId !== gameId) return;
      const next = applyServerState(board, message.board, message.origin, clientId);
      useAppStore.setState({ board: next, playback: nextPlayback(board, next) });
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
