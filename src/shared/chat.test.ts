import { describe, expect, it } from "vitest";
import { applyChatEvent, EMPTY_CHAT, isChatBusy, type ChatEvent, type ChatState } from "./chat.ts";

const run = (events: ChatEvent[], state: ChatState = EMPTY_CHAT) => events.reduce(applyChatEvent, state);

describe("chat transcript", () => {
  it("builds a streamed reply with text and tool calls in order", () => {
    const state = run([
      { type: "chat.user", id: "u1", text: "go to ply 23" },
      { type: "chat.turnStarted", id: "a1", startedAt: 0 },
      { type: "chat.model", model: "claude-opus-5-5" },
      { type: "chat.delta", id: "a1", text: "Let me " },
      { type: "chat.delta", id: "a1", text: "look." },
      { type: "chat.tool", id: "a1", toolUseId: "t1", name: "go_to_move", input: { ply: 23 } },
      { type: "chat.toolResult", id: "a1", toolUseId: "t1", isError: false },
      { type: "chat.delta", id: "a1", text: "That's O-O-O." },
    ]);
    expect(state.model).toBe("claude-opus-5-5");
    expect(isChatBusy(state)).toBe(true);
    expect(state.messages[1]?.parts).toEqual([
      { type: "text", text: "Let me look." },
      { type: "tool", toolUseId: "t1", name: "go_to_move", input: { ply: 23 }, state: "done" },
      { type: "text", text: "That's O-O-O." },
    ]);

    const done = applyChatEvent(state, { type: "chat.turnEnded", id: "a1", status: "completed", error: null });
    expect(done.messages[1]?.status).toBe("completed");
    expect(isChatBusy(done)).toBe(false);
  });

  it("marks tools still running as failed when a turn is cancelled", () => {
    const state = run([
      { type: "chat.turnStarted", id: "a1", startedAt: 0 },
      { type: "chat.tool", id: "a1", toolUseId: "t1", name: "go_to_move", input: {} },
      { type: "chat.turnEnded", id: "a1", status: "cancelled", error: null },
    ]);
    expect(state.messages[0]).toMatchObject({ status: "cancelled", parts: [{ state: "error" }] });
  });

  it("ignores events for unknown messages", () => {
    expect(run([{ type: "chat.delta", id: "nope", text: "x" }])).toEqual(EMPTY_CHAT);
  });

  it("adds a tool chip when the call starts and fills in its input later", () => {
    let state = applyChatEvent(EMPTY_CHAT, { type: "chat.turnStarted", id: "a1", startedAt: 5 });
    state = applyChatEvent(state, { type: "chat.tool", id: "a1", toolUseId: "t1", name: "go_to_move", input: null });
    state = applyChatEvent(state, { type: "chat.tool", id: "a1", toolUseId: "t1", name: "go_to_move", input: { ply: 3 } });
    expect(state.messages[0]).toMatchObject({
      startedAt: 5,
      parts: [{ type: "tool", toolUseId: "t1", input: { ply: 3 }, state: "running" }],
    });
  });

  it("empties the transcript on reset", () => {
    const state = applyChatEvent(EMPTY_CHAT, { type: "chat.user", id: "u1", text: "hi" });
    expect(applyChatEvent(state, { type: "chat.reset" })).toEqual(EMPTY_CHAT);
  });
});
