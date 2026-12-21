import { z } from "zod";

/**
 * The chat transcript and the events that build it. The server applies each event to its own
 * transcript and broadcasts it; browsers apply the same events, so every tab shows the same chat.
 */

export const ToolPart = z.object({
  type: z.literal("tool"),
  toolUseId: z.string(),
  /** Tool name without the `mcp__chess__` prefix. */
  name: z.string(),
  input: z.unknown(),
  state: z.enum(["running", "done", "error"]),
});
export type ToolPart = z.infer<typeof ToolPart>;

export const ChatPart = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string() }),
  ToolPart,
]);
export type ChatPart = z.infer<typeof ChatPart>;

export const TurnStatus = z.enum(["completed", "cancelled", "failed"]);

export const ChatMessage = z.object({
  id: z.string(),
  role: z.enum(["user", "assistant"]),
  parts: z.array(ChatPart),
  status: z.enum(["streaming", "completed", "cancelled", "failed"]),
  error: z.string().nullable(),
  /** When the server started the reply (ms since epoch); null for user messages. */
  startedAt: z.number().nullable(),
});
export type ChatMessage = z.infer<typeof ChatMessage>;

export const ChatState = z.object({
  messages: z.array(ChatMessage),
  /** Model reported by Claude Code for the latest turn, e.g. "claude-opus-5-5". */
  model: z.string().nullable(),
});
export type ChatState = z.infer<typeof ChatState>;

export const EMPTY_CHAT: ChatState = { messages: [], model: null };

export const ChatEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("chat.user"), id: z.string(), text: z.string() }),
  z.object({ type: z.literal("chat.turnStarted"), id: z.string(), startedAt: z.number() }),
  z.object({ type: z.literal("chat.model"), model: z.string() }),
  z.object({ type: z.literal("chat.delta"), id: z.string(), text: z.string() }),
  /** Sent when a tool call starts (input null) and again when its input is complete. */
  z.object({
    type: z.literal("chat.tool"),
    id: z.string(),
    toolUseId: z.string(),
    name: z.string(),
    input: z.unknown(),
  }),
  z.object({ type: z.literal("chat.toolResult"), id: z.string(), toolUseId: z.string(), isError: z.boolean() }),
  z.object({
    type: z.literal("chat.turnEnded"),
    id: z.string(),
    status: TurnStatus,
    error: z.string().nullable(),
  }),
  /** A new conversation: the transcript starts empty. */
  z.object({ type: z.literal("chat.reset") }),
]);
export type ChatEvent = z.infer<typeof ChatEvent>;

function updateMessage(state: ChatState, id: string, update: (message: ChatMessage) => ChatMessage): ChatState {
  return { ...state, messages: state.messages.map((message) => (message.id === id ? update(message) : message)) };
}

/** Pure reducer: the transcript after `event`. Events for unknown messages are ignored. */
export function applyChatEvent(state: ChatState, event: ChatEvent): ChatState {
  switch (event.type) {
    case "chat.user":
      return {
        ...state,
        messages: [
          ...state.messages,
          {
            id: event.id,
            role: "user",
            parts: [{ type: "text", text: event.text }],
            status: "completed",
            error: null,
            startedAt: null,
          },
        ],
      };
    case "chat.turnStarted":
      return {
        ...state,
        messages: [
          ...state.messages,
          { id: event.id, role: "assistant", parts: [], status: "streaming", error: null, startedAt: event.startedAt },
        ],
      };
    case "chat.model":
      return { ...state, model: event.model };
    case "chat.delta":
      return updateMessage(state, event.id, (message) => {
        const last = message.parts.at(-1);
        const parts: ChatPart[] =
          last?.type === "text"
            ? [...message.parts.slice(0, -1), { type: "text", text: last.text + event.text }]
            : [...message.parts, { type: "text", text: event.text }];
        return { ...message, parts };
      });
    case "chat.tool":
      return updateMessage(state, event.id, (message) => {
        const exists = message.parts.some((part) => part.type === "tool" && part.toolUseId === event.toolUseId);
        const parts: ChatPart[] = exists
          ? message.parts.map((part) =>
              part.type === "tool" && part.toolUseId === event.toolUseId ? { ...part, input: event.input } : part,
            )
          : [
              ...message.parts,
              { type: "tool", toolUseId: event.toolUseId, name: event.name, input: event.input, state: "running" },
            ];
        return { ...message, parts };
      });
    case "chat.toolResult":
      return updateMessage(state, event.id, (message) => ({
        ...message,
        parts: message.parts.map((part) =>
          part.type === "tool" && part.toolUseId === event.toolUseId
            ? { ...part, state: event.isError ? "error" : "done" }
            : part,
        ),
      }));
    case "chat.turnEnded":
      return updateMessage(state, event.id, (message) => ({
        ...message,
        status: event.status,
        error: event.error,
        // A cancelled or failed turn never gets results for the tools still running.
        parts: message.parts.map((part) =>
          part.type === "tool" && part.state === "running" && event.status !== "completed"
            ? { ...part, state: "error" }
            : part,
        ),
      }));
    case "chat.reset":
      return EMPTY_CHAT;
  }
}

/** Whether an assistant reply is still being written. */
export function isChatBusy(state: ChatState): boolean {
  return state.messages.at(-1)?.status === "streaming";
}
