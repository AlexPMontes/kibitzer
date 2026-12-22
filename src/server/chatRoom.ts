import { randomUUID } from "node:crypto";
import { applyChatEvent, EMPTY_CHAT, type ChatEvent, type ChatState } from "../shared/chat.ts";
import { fenAtPly, moveLabel } from "../shared/game.ts";
import type { BoardStore } from "./boardStore.ts";
import { variationDescription } from "./boardTools.ts";
import type { ChatLog } from "./chatLog.ts";
import type { ClaudeChat } from "./claude/chat.ts";
import type { ClaudeStreamEvent } from "./claude/stream.ts";
import { CHESS_MCP_SERVER_NAME } from "./mcp/tools.ts";

const TOOL_PREFIX = `mcp__${CHESS_MCP_SERVER_NAME}__`;

function toolName(name: string): string {
  return name.startsWith(TOOL_PREFIX) ? name.slice(TOOL_PREFIX.length) : name;
}

/** What the user is looking at, prepended to each message so Claude knows without a tool call. */
export function boardContext(board: BoardStore): string {
  const variation = variationDescription(board);
  if (variation) {
    return `[Board: the user is viewing a variation: ${variation}. FEN: ${board.view.fen}]`;
  }
  const { ply } = board.state;
  const move = board.game.plies[ply - 1];
  const where = move ? `ply ${ply}, after ${moveLabel(move)}` : "ply 0, the starting position";
  return `[Board: the user is viewing ${where}. FEN: ${fenAtPly(board.game, ply)}]`;
}

/**
 * Sent with every message. A long conversation tends to keep the style of its earlier replies
 * over the system prompt, so the marker rule is repeated where Claude cannot miss it.
 */
export const MOVE_MARKER_REMINDER =
  "[Reminder: write every game move you mention as [[ply: SAN]], and every alternative to one as [[alt ply: SAN]]. Check any alternative move with evaluate_position before recommending it.]";

export interface ChatRoomOptions {
  readonly chat: ClaudeChat;
  readonly board: BoardStore;
  readonly broadcast: (event: ChatEvent) => void;
  /** Where the transcript is saved; its saved state is the room's initial state. */
  readonly log: ChatLog;
  readonly initialState: ChatState;
  /** The model to use for the next message (the user's current choice). */
  readonly model: () => string;
}

const BUSY_REASON = "Claude is still answering. Wait or stop it first.";
const CLOSED_REASON = "This game is no longer open.";

/**
 * The chat of one game: forwards the user's messages to Claude, turns Claude's stream into chat
 * events, keeps the transcript (saved to disk) and broadcasts every event to all tabs.
 */
export class ChatRoom {
  readonly #options: ChatRoomOptions;
  #state: ChatState;
  #resetting = false;
  #closed = false;
  /** Settles when the reply (or reset) in progress has ended and its last event was emitted. */
  #turn: Promise<void> = Promise.resolve();

  constructor(options: ChatRoomOptions) {
    this.#options = options;
    this.#state = options.initialState;
  }

  get state(): ChatState {
    return this.#state;
  }

  /**
   * Starts a turn. `text` is what the user wrote (shown in the chat); `instruction`, if given, is
   * sent to Claude in its place (a button's request). Returns a reason if it cannot be sent now.
   */
  send(text: string, instruction?: string): string | null {
    const { chat, board, model } = this.#options;
    const gameId = board.gameId;
    if (this.#closed) return CLOSED_REASON;
    if (chat.isBusy(gameId) || this.#resetting) return BUSY_REASON;

    const prompt = `${boardContext(board)}\n${MOVE_MARKER_REMINDER}\n\n${instruction ?? text}`;
    const turnId = randomUUID();
    this.#emit({ type: "chat.user", id: randomUUID(), text });
    this.#emit({ type: "chat.turnStarted", id: turnId, startedAt: Date.now() });

    this.#turn = chat
      .send(gameId, prompt, (event) => this.#onClaudeEvent(turnId, event), model())
      .then(
        (outcome) => this.#emit({ type: "chat.turnEnded", id: turnId, status: outcome.status, error: outcome.error }),
        (error: unknown) =>
          this.#emit({ type: "chat.turnEnded", id: turnId, status: "failed", error: String(error) }),
      );
    return null;
  }

  /** Starts a new Claude conversation for this game with an empty transcript. */
  async newConversation(): Promise<string | null> {
    const { chat, board, log } = this.#options;
    if (this.#closed) return CLOSED_REASON;
    if (chat.isBusy(board.gameId) || this.#resetting) return BUSY_REASON;
    this.#resetting = true;
    const reset = (async () => {
      try {
        await chat.resetSession(board.gameId);
        await log.reset();
        this.#state = EMPTY_CHAT;
        this.#options.broadcast({ type: "chat.reset" });
      } finally {
        this.#resetting = false;
      }
    })();
    this.#turn = reset.catch(() => undefined);
    await reset;
    return null;
  }

  /**
   * Stops any reply in progress and waits until it has ended (its last events are still
   * broadcast). Afterwards the room accepts no more messages.
   */
  async close(): Promise<void> {
    this.#closed = true;
    this.cancel();
    await this.#turn;
  }

  cancel(): void {
    this.#options.chat.cancel(this.#options.board.gameId);
  }

  #onClaudeEvent(turnId: string, event: ClaudeStreamEvent): void {
    switch (event.kind) {
      case "init":
        if (event.model !== this.#state.model) this.#emit({ type: "chat.model", model: event.model });
        break;
      case "text_delta":
        this.#emit({ type: "chat.delta", id: turnId, text: event.text });
        break;
      case "tool_start":
        this.#emit({ type: "chat.tool", id: turnId, toolUseId: event.id, name: toolName(event.name), input: null });
        break;
      case "tool_use":
        this.#emit({
          type: "chat.tool",
          id: turnId,
          toolUseId: event.id,
          name: toolName(event.name),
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
    this.#options.log.append(event);
    this.#options.broadcast(event);
  }
}
