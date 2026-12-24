import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ClaudeChat } from "./chat.ts";
import { FINISH_PROMPT } from "./finish.ts";
import type { RunTurnOptions } from "./runTurn.ts";
import { SessionStore } from "./sessionStore.ts";
import type { ClaudeStreamEvent } from "./stream.ts";

let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "kibitzer-chat-"));
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

const TOOL: ClaudeStreamEvent = { kind: "tool_start", id: "t", name: "mcp__chess__draw_arrows" };
const say = (text: string): ClaudeStreamEvent => ({ kind: "text_delta", text });
const LONG = "9...b5 lets White sacrifice the knight on b5. ".repeat(8);
const STATUS = "I'm writing up the explanation now.";

/** Sends one message to a Claude that plays one list of events per turn. */
async function ask(turns: readonly ClaudeStreamEvent[][], onTurn?: (turn: number, chat: ClaudeChat) => void) {
  const calls: RunTurnOptions[] = [];
  const chat: ClaudeChat = new ClaudeChat({
    sessions: new SessionStore(join(home, "sessions.json")),
    cwd: home,
    mcp: { url: "http://127.0.0.1:1/mcp", token: "token" },
    systemPrompt: "",
    runTurn: async (options) => {
      const turn = calls.push(options) - 1;
      options.onEvent({
        kind: "init",
        sessionId: "s",
        model: "m",
        tools: [],
        mcpServers: [],
        apiKeySource: "none",
        permissionMode: "dontAsk",
      });
      for (const event of turns[turn] ?? []) options.onEvent(event);
      onTurn?.(turn, chat);
      options.onEvent({
        kind: "result",
        isError: false,
        subtype: "success",
        errors: [],
        text: null,
        sessionId: "s",
        durationMs: 1,
        usage: { input_tokens: 1, output_tokens: 1 },
        permissionDenials: [],
      });
      return { exitCode: 0, stderr: "" };
    },
  });
  let shown = "";
  const outcome = await chat.send("game", "Why?", (event) => {
    if (event.kind === "text_delta") shown += event.text;
  });
  return { calls, shown, outcome };
}

describe("a turn that ends without its answer", () => {
  it("is asked once for the answer, in the same conversation and the same reply", async () => {
    const { calls, shown, outcome } = await ask([[TOOL, say(STATUS)], [say(LONG)]]);
    expect(calls.map((call) => call.prompt)).toEqual(["Why?", FINISH_PROMPT]);
    expect(calls[1]?.args).toContain("--resume");
    expect(shown).toBe(`${STATUS}\n\n${LONG}`);
    expect(outcome.status).toBe("completed");
  });

  it("is also asked when it said nothing after its last tool call", async () => {
    const { shown } = await ask([[say(LONG), TOOL], [say("The answer.")]]);
    expect(shown).toBe(`${LONG}The answer.`);
  });

  it("is not asked a second time", async () => {
    const { calls } = await ask([[TOOL, say(STATUS)], [TOOL, say(STATUS)], [say(LONG)]]);
    expect(calls).toHaveLength(2);
  });

  it("adds nothing when the short reply was the whole answer", async () => {
    const { shown, outcome } = await ask([
      [TOOL, say("Yes, it does.")],
      [say("[["), say("done"), say("]]")],
    ]);
    expect(shown).toBe("Yes, it does.");
    expect(outcome.status).toBe("completed");
  });

  it("shows an answer that starts with a move link", async () => {
    const { shown } = await ask([[TOOL], [say("[["), say("18: b5]] loses a pawn.")]]);
    expect(shown).toBe("[[18: b5]] loses a pawn.");
  });

  it("leaves whole answers, and replies without tools, alone", async () => {
    expect((await ask([[TOOL, say(LONG)]])).calls).toHaveLength(1);
    expect((await ask([[say("You're welcome!")]])).calls).toHaveLength(1);
  });

  it("is not asked after the user pressed stop, and can be stopped while it finishes", async () => {
    const stopAt = (stop: number) =>
      ask([[TOOL, say(STATUS)], [say("The")]], (turn, chat) => {
        if (turn === stop) chat.cancel("game");
      });
    const first = await stopAt(0);
    expect(first.calls).toHaveLength(1);
    expect(first.outcome.status).toBe("cancelled");
    expect((await stopAt(1)).outcome.status).toBe("cancelled");
  });
});
