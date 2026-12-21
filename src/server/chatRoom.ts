import { randomUUID } from "node:crypto";
import { applyChatEvent, EMPTY_CHAT, type ChatEvent, type ChatState } from "../shared/chat.ts";
import { fenAtPly, moveLabel } from "../shared/game.ts";
import type { BoardStore } from "./boardStore.ts";
import type { ClaudeChat } from "./claude/chat.ts";
import type { ClaudeStreamEvent } from "./claude/stream.ts";
import { CHESS_MCP_SERVER_NAME } from "./mcp/tools.ts";

const TOOL_PREFIX = `mcp__${CHESS_MCP_SERVER_NAME}__`;

/** What the user is looking at, prepended to each message so Claude knows without a tool call. */
export function boardContext(board: BoardStore): string {
  const { ply } = board.state;
  const move = board.game.plies[ply - 1];
  const where = move ? `ply ${ply}, after ${moveLabel(move)}` : "ply 0, the starting position";
  return `[Board: the user is viewing ${where}. FEN: ${fenAtPly(board.game, ply)}]`;
}

/**
 * Sent with every message. A long conversation tends to keep the style of its earlier replies
 * over the system prompt, so the marker rule is repeated where Claude cannot miss it.
 */
export const MOVE_MARKER_REMINDER = "[Reminder: write every game move you mention as [[ply: SAN]].]";

/**
 * The chat of one game: forwards the user's messages to Claude, turns Claude's stream into chat
 * events, keeps the transcript (in memory for now) and broadcasts every event to all tabs.
 */
export class ChatRoom {
  readonly #chat: ClaudeChat;
  readonly #board: BoardStore;
  readonly #broadcast: (event: ChatEvent) => void;
  #state: ChatState = EMPTY_CHAT;

  constructor(chat: ClaudeChat, board: BoardStore, broadcast: (event: ChatEvent) => void) {
    this.#chat = chat;
    this.#board = board;
    this.#broadcast = broadcast;
  }

  get state(): ChatState {
    return this.#state;
  }

  /** Starts a turn. Returns a reason if the message cannot be sent now. */
  send(text: string): string | null {
    const gameId = this.#board.gameId;
    if (this.#chat.isBusy(gameId)) return "Claude is still answering. Wait or stop it first.";

    const prompt = `${boardContext(this.#board)}\n${MOVE_MARKER_REMINDER}\n\n${text}`;
    const turnId = randomUUID();
    this.#emit({ type: "chat.user", id: randomUUID(), text });
    this.#emit({ type: "chat.turnStarted", id: turnId });

    this.#chat
      .send(gameId, prompt, (event) => this.#onClaudeEvent(turnId, event))
      .then(
        (outcome) => this.#emit({ type: "chat.turnEnded", id: turnId, status: outcome.status, error: outcome.error }),
        (error: unknown) =>
          this.#emit({ type: "chat.turnEnded", id: turnId, status: "failed", error: String(error) }),
      );
    return null;
  }

  cancel(): void {
    this.#chat.cancel(this.#board.gameId);
  }

  #onClaudeEvent(turnId: string, event: ClaudeStreamEvent): void {
    switch (event.kind) {
      case "init":
        if (event.model !== this.#state.model) this.#emit({ type: "chat.model", model: event.model });
        break;
      case "text_delta":
        this.#emit({ type: "chat.delta", id: turnId, text: event.text });
        break;
      case "tool_use":
        this.#emit({
          type: "chat.tool",
          id: turnId,
          toolUseId: event.id,
          name: event.name.startsWith(TOOL_PREFIX) ? event.name.slice(TOOL_PREFIX.length) : event.name,
          input: event.input,
        });
        break;
      case "tool_result":
        this.#emit({ type: "chat.toolResult", id: turnId, toolUseId: event.toolUseId, isError: event.isError });
        break;
      case "result":
        break;
    }
  }

  #emit(event: ChatEvent): void {
    this.#state = applyChatEvent(this.#state, event);
    this.#broadcast(event);
  }
}
