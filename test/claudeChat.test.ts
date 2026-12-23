import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CLAUDE_LOGGED_OUT_MESSAGE, CLAUDE_NOT_FOUND_MESSAGE, ClaudeChat, TurnInProgressError } from "../src/server/claude/chat.ts";
import type { RunTurnOptions, RunTurnResult } from "../src/server/claude/runTurn.ts";
import { SessionStore } from "../src/server/claude/sessionStore.ts";
import { parseStreamLine, type ClaudeStreamEvent } from "../src/server/claude/stream.ts";

const line = (value: unknown) => JSON.stringify(value);
const INIT = line({
  type: "system",
  subtype: "init",
  session_id: "s",
  model: "m",
  tools: ["mcp__chess__go_to_move"],
  mcp_servers: [{ name: "chess", status: "connected" }],
  apiKeySource: "none",
  permissionMode: "dontAsk",
});
const delta = (text: string) =>
  line({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text } } });
const result = (text: string) =>
  line({
    type: "result",
    subtype: "success",
    is_error: false,
    result: text,
    session_id: "s",
    duration_ms: 1,
    usage: { input_tokens: 1, output_tokens: 2 },
  });

/** A fake `claude` process: each call replays the next scripted turn and records its args. */
function fakeClaude(turns: ((options: RunTurnOptions) => Promise<RunTurnResult> | RunTurnResult)[]) {
  const calls: string[][] = [];
  const runTurn = async (options: RunTurnOptions): Promise<RunTurnResult> => {
    calls.push([...options.args]);
    const turn = turns.shift();
    if (!turn) throw new Error("unexpected extra turn");
    return turn(options);
  };
  return { calls, runTurn };
}

function replay(lines: string[], outcome: Partial<RunTurnResult> = {}) {
  return (options: RunTurnOptions): RunTurnResult => {
    for (const l of lines) for (const event of parseStreamLine(l)) options.onEvent(event);
    return { exitCode: 0, stderr: "", ...outcome };
  };
}

const flagValue = (args: string[], flag: string) => {
  const index = args.indexOf(flag);
  return index === -1 ? undefined : args[index + 1];
};

let dir: string;
let sessions: SessionStore;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "kibitzer-chat-test-"));
  sessions = new SessionStore(join(dir, "sessions.json"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function makeChat(runTurn: (options: RunTurnOptions) => Promise<RunTurnResult>) {
  return new ClaudeChat({
    sessions,
    cwd: join(dir, "claude-cwd"),
    mcp: { url: "http://127.0.0.1:1/mcp", token: "t" },
    systemPrompt: "coach",
    runTurn,
  });
}

describe("ClaudeChat", () => {
  it("creates a session on the first turn, then resumes it, also from a new instance", async () => {
    const fake = fakeClaude([
      replay([INIT, delta("Hello"), delta(" there"), result("Hello there")]),
      replay([INIT, result("Again")]),
    ]);
    const events: ClaudeStreamEvent[] = [];
    const first = await makeChat(fake.runTurn).send("game-1", "hi", (e) => events.push(e));
    expect(first).toMatchObject({ status: "completed", text: "Hello there", error: null });
    expect(events.filter((e) => e.kind === "text_delta")).toHaveLength(2);

    const sessionId = flagValue(fake.calls[0]!, "--session-id");
    expect(sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.parse(await readFile(join(dir, "sessions.json"), "utf8"))).toEqual({
      "game-1": { claudeSessionId: sessionId, started: true },
    });

    // A new ClaudeChat (e.g. after restarting the server) resumes the same session.
    const second = await makeChat(fake.runTurn).send("game-1", "again", () => {});
    expect(second.status).toBe("completed");
    expect(flagValue(fake.calls[1]!, "--resume")).toBe(sessionId);
  });

  it("keeps separate sessions per game", async () => {
    const fake = fakeClaude([replay([INIT, result("a")]), replay([INIT, result("b")])]);
    const chat = makeChat(fake.runTurn);
    await chat.send("game-1", "hi", () => {});
    await chat.send("game-2", "hi", () => {});
    expect(flagValue(fake.calls[0]!, "--session-id")).not.toBe(flagValue(fake.calls[1]!, "--session-id"));
  });

  it("starts a new conversation when Claude's history for the game is gone", async () => {
    await sessions.set("game-1", { claudeSessionId: "old", started: true });
    const notFound = line({
      type: "result",
      subtype: "error_during_execution",
      is_error: true,
      result: null,
      errors: ["No conversation found with session ID: old"],
      session_id: "old",
      duration_ms: 0,
      usage: { input_tokens: 0, output_tokens: 0 },
    });
    const fake = fakeClaude([replay([notFound], { exitCode: 1 }), replay([INIT, result("fresh")])]);
    const outcome = await makeChat(fake.runTurn).send("game-1", "hi", () => {});
    expect(outcome).toMatchObject({ status: "completed", text: "fresh" });
    expect(flagValue(fake.calls[0]!, "--resume")).toBe("old");
    const fresh = flagValue(fake.calls[1]!, "--session-id");
    expect(fresh).toBeDefined();
    expect(fresh).not.toBe("old");
    expect(await sessions.get("game-1")).toEqual({ claudeSessionId: fresh, started: true });
  });

  it("resumes when Claude says the new session id is already in use", async () => {
    await sessions.set("game-1", { claudeSessionId: "s-1", started: false });
    const fake = fakeClaude([
      replay([], { exitCode: 1, stderr: "Error: Session ID s-1 is already in use.\n" }),
      replay([INIT, result("ok")]),
    ]);
    const outcome = await makeChat(fake.runTurn).send("game-1", "hi", () => {});
    expect(outcome.status).toBe("completed");
    expect(flagValue(fake.calls[1]!, "--resume")).toBe("s-1");
  });

  it("runs one turn at a time per game and can cancel it", async () => {
    let started = () => {};
    const start = new Promise<void>((resolve) => (started = resolve));
    const fake = fakeClaude([
      (options) =>
        new Promise<RunTurnResult>((resolve) => {
          options.onEvent(parseStreamLine(INIT)[0]!);
          options.onEvent(parseStreamLine(delta("Thinking"))[0]!);
          options.signal?.addEventListener("abort", () => resolve({ exitCode: null, stderr: "" }));
          started();
        }),
    ]);
    const chat = makeChat(fake.runTurn);
    const pending = chat.send("game-1", "hi", () => {});
    await expect(chat.send("game-1", "again", () => {})).rejects.toBeInstanceOf(TurnInProgressError);
    // Let the first turn start before cancelling it.
    await start;
    expect(chat.isBusy("game-1")).toBe(true);
    expect(chat.cancel("game-1")).toBe(true);
    expect(await pending).toMatchObject({ status: "cancelled", text: "Thinking" });
    expect(chat.isBusy("game-1")).toBe(false);
  });

  it("explains how to fix a missing claude command", async () => {
    const fake = fakeClaude([
      () => {
        throw Object.assign(new Error("spawn claude ENOENT"), { code: "ENOENT" });
      },
    ]);
    const outcome = await makeChat(fake.runTurn).send("game-1", "hi", () => {});
    expect(outcome).toEqual({ status: "failed", error: CLAUDE_NOT_FOUND_MESSAGE, text: "", usage: null });
  });

  it("says how to log in from outside Claude Code", async () => {
    const loggedOut = line({
      type: "result",
      subtype: "success",
      is_error: true,
      result: "Not logged in · Please run /login",
      session_id: "s",
      duration_ms: 1,
      usage: { input_tokens: 0, output_tokens: 0 },
    });
    const fake = fakeClaude([replay([INIT, loggedOut], { exitCode: 1 })]);
    const outcome = await makeChat(fake.runTurn).send("game-1", "hi", () => {});
    expect(outcome).toMatchObject({ status: "failed", error: CLAUDE_LOGGED_OUT_MESSAGE });
  });

  it("reports Claude's error message when a turn fails", async () => {
    const failed = line({
      type: "result",
      subtype: "success",
      is_error: true,
      result: "API Error: Overloaded",
      session_id: "s",
      duration_ms: 0,
      usage: { input_tokens: 0, output_tokens: 0 },
    });
    const fake = fakeClaude([replay([INIT, failed], { exitCode: 1 })]);
    const outcome = await makeChat(fake.runTurn).send("game-1", "hi", () => {});
    expect(outcome).toMatchObject({ status: "failed", error: "API Error: Overloaded" });
  });
});

describe("ClaudeChat cancellation before Claude starts", () => {
  it("does not start Claude when cancelled while the turn is being prepared", async () => {
    const fake = fakeClaude([]);
    const chat = makeChat(fake.runTurn);
    const pending = chat.send("game-1", "hi", () => {});
    chat.cancel("game-1");
    expect(await pending).toMatchObject({ status: "cancelled" });
    expect(fake.calls).toHaveLength(0);
  });
});
