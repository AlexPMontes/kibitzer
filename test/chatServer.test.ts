import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startServer, type RunningServer } from "../src/server/app.ts";
import { ChatLog } from "../src/server/chatLog.ts";
import { FINISH_PROMPT } from "../src/server/claude/finish.ts";
import type { RunTurnOptions, RunTurnResult } from "../src/server/claude/runTurn.ts";
import { parseStreamLine } from "../src/server/claude/stream.ts";
import type { ServerMessage } from "../src/shared/protocol.ts";
import { TestClient } from "./wsClient.ts";

const line = (value: unknown) => JSON.stringify(value);
const STREAM = [
  line({
    type: "system",
    subtype: "init",
    session_id: "s",
    model: "claude-opus-5-5",
    tools: ["mcp__chess__go_to_move"],
    mcp_servers: [{ name: "chess", status: "connected" }],
    apiKeySource: "none",
    permissionMode: "dontAsk",
  }),
  line({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "Going " } } }),
  line({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "there." } } }),
  line({
    type: "stream_event",
    event: { type: "content_block_start", index: 1, content_block: { type: "tool_use", id: "t1", name: "mcp__chess__go_to_move", input: {} } },
  }),
  line({
    type: "assistant",
    message: { content: [{ type: "tool_use", id: "t1", name: "mcp__chess__go_to_move", input: { ply: 23 } }] },
  }),
  line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "{}" }] } }),
  line({
    type: "result",
    subtype: "success",
    is_error: false,
    result: "Going there.",
    session_id: "s",
    duration_ms: 1,
    usage: { input_tokens: 1, output_tokens: 1 },
  }),
];

let home: string;
const sharedHome = process.env.KIBITZER_HOME;
let server: RunningServer;
let url: string;
let prompts: string[];
let argsList: string[][];
let runClaudeTurn: (options: RunTurnOptions) => Promise<RunTurnResult>;
let hold: boolean;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "kibitzer-chat-server-"));
  process.env.KIBITZER_HOME = home;
  prompts = [];
  argsList = [];
  hold = false;
  runClaudeTurn = (options: RunTurnOptions) =>
    new Promise<RunTurnResult>((resolve) => {
      // Its replies are short: the app asks whether they were whole, and they were.
      if (options.prompt === FINISH_PROMPT) {
        options.onEvent({ kind: "text_delta", text: "[[done]]" });
        for (const event of parseStreamLine(STREAM.at(-1)!)) options.onEvent(event);
        resolve({ exitCode: 0, stderr: "" });
        return;
      }
      prompts.push(options.prompt);
      argsList.push([...options.args]);
      if (hold) {
        options.signal?.addEventListener("abort", () => resolve({ exitCode: null, stderr: "" }));
        return;
      }
      for (const l of STREAM) for (const event of parseStreamLine(l)) options.onEvent(event);
      resolve({ exitCode: 0, stderr: "" });
    });
  server = await startServer({ host: "127.0.0.1", port: 0, runClaudeTurn, analyseGames: false });
  url = `ws://127.0.0.1:${server.port}/ws`;
});

afterEach(async () => {
  await server.close();
  process.env.KIBITZER_HOME = sharedHome;
  await rm(home, { recursive: true, force: true });
});

async function collectUntil(client: TestClient, done: (m: ServerMessage) => boolean): Promise<ServerMessage[]> {
  const messages: ServerMessage[] = [];
  for (;;) {
    const message = await client.next();
    messages.push(message);
    if (done(message)) return messages;
  }
}

describe("chat over WebSocket", () => {
  it("streams one tab's question and Claude's reply to every tab", async () => {
    const a = new TestClient(url);
    const b = new TestClient(url);
    await a.next();
    await b.next();

    a.send({ type: "chat.send", text: "  take me to ply 23  " });
    const ended = (m: ServerMessage) => m.type === "chat.turnEnded";
    const forA = await collectUntil(a, ended);
    const forB = await collectUntil(b, ended);

    expect(forA.map((m) => m.type)).toEqual([
      "chat.user",
      "chat.turnStarted",
      "chat.model",
      "chat.delta",
      "chat.delta",
      "chat.tool",
      "chat.tool",
      "chat.toolResult",
      "chat.turnEnded",
    ]);
    expect(forB.map((m) => m.type)).toEqual(forA.map((m) => m.type));
    expect(forA[0]).toMatchObject({ type: "chat.user", text: "take me to ply 23" });
    // The chip appears as soon as the call starts, and gets its input when the call is complete.
    expect(forA[5]).toMatchObject({ type: "chat.tool", toolUseId: "t1", name: "go_to_move", input: null });
    expect(forA[6]).toMatchObject({ type: "chat.tool", toolUseId: "t1", input: { ply: 23 } });
    expect(forA.at(-1)).toMatchObject({ status: "completed", error: null });
  });

  it("tells Claude what the user is looking at, without showing it in the chat", async () => {
    const client = new TestClient(url);
    await client.next();
    server.board.navigate(23, null);
    await client.next();
    client.send({ type: "chat.send", text: "why castle here?" });
    await collectUntil(client, (m) => m.type === "chat.turnEnded");
    expect(prompts[0]).toBe(
      "[Board: the user is viewing ply 23, after 12.O-O-O. " +
        `FEN: ${server.board.game.plies[22]!.fen}]\n` +
        "[Reminder: write every game move you mention as [[ply: SAN]], and every alternative to one as [[alt ply: SAN]]. Check any alternative move with evaluate_position before recommending it.]\n\nwhy castle here?",
    );
  });

  it("gives a reloaded tab the whole transcript", async () => {
    const first = new TestClient(url);
    await first.next();
    first.send({ type: "chat.send", text: "hi" });
    await collectUntil(first, (m) => m.type === "chat.turnEnded");

    const reloaded = new TestClient(url);
    const hello = await reloaded.next();
    expect(hello.type === "hello" && hello.chat.messages.map((m) => [m.role, m.status])).toEqual([
      ["user", "completed"],
      ["assistant", "completed"],
    ]);
    expect(hello.type === "hello" && hello.chat.model).toBe("claude-opus-5-5");
  });

  it("rejects a second message while Claude answers, and can stop the answer", async () => {
    hold = true;
    const client = new TestClient(url);
    await client.next();
    client.send({ type: "chat.send", text: "long question" });
    await collectUntil(client, (m) => m.type === "chat.turnStarted");

    client.send({ type: "chat.send", text: "another" });
    expect(await client.next()).toMatchObject({ type: "chat.rejected" });

    client.send({ type: "chat.cancel" });
    expect(await client.next()).toMatchObject({ type: "chat.turnEnded", status: "cancelled" });
  });

  it("ignores empty messages", async () => {
    const client = new TestClient(url);
    await client.next();
    client.send({ type: "chat.send", text: "   " });
    client.send({ type: "chat.send", text: "real" });
    expect(await client.next()).toMatchObject({ type: "chat.user", text: "real" });
  });

});

describe("game summary", () => {
  it("is refused until the analysis is done, then sent as a turn with the candidate moments", async () => {
    const client = new TestClient(url);
    await client.next();
    client.send({ type: "chat.summarize", language: "es-ES" });
    expect(await client.nextOf("chat.rejected")).toMatchObject({ reason: expect.stringMatching(/once Stockfish/) });

    await server.close();
    server = await startServer({ host: "127.0.0.1", port: 0, runClaudeTurn, engineNodes: 5_000 });
    url = `ws://127.0.0.1:${server.port}/ws`;
    await server.analysis.finished();
    const tab = new TestClient(url);
    await tab.next();
    tab.send({ type: "chat.summarize", language: "es-ES" });
    expect(await tab.nextOf("chat.user")).toMatchObject({ text: "Summarize this game" });
    await collectUntil(tab, (m) => m.type === "chat.turnEnded");
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toMatch(/^\[Board: the user is viewing/);
    expect(prompts[0]).toContain('their browser is set to "es-ES"');
    expect(prompts[0]).toMatch(/- ply \d+: \d+\.+\S+/);
  });
});

const argAfter = (args: readonly string[], flag: string) => args[args.indexOf(flag) + 1];

async function restart(): Promise<void> {
  await server.close();
  server = await startServer({ host: "127.0.0.1", port: 0, runClaudeTurn, analyseGames: false });
  url = `ws://127.0.0.1:${server.port}/ws`;
}

async function ask(client: TestClient, text: string): Promise<void> {
  client.send({ type: "chat.send", text });
  await collectUntil(client, (m) => m.type === "chat.turnEnded");
}

describe("saved conversation, new conversation and model", () => {
  it("shows the same transcript after a restart, with streamed text saved compactly", async () => {
    const client = new TestClient(url);
    await client.next();
    await ask(client, "hello");
    await restart();

    const hello = await new TestClient(url).next();
    if (hello.type !== "hello") throw new Error("expected hello");
    expect(hello.chat.messages.map((m) => [m.role, m.status])).toEqual([
      ["user", "completed"],
      ["assistant", "completed"],
    ]);
    expect(hello.chat.messages[1]!.parts).toMatchObject([
      { type: "text", text: "Going there." },
      { type: "tool", name: "go_to_move", input: { ply: 23 }, state: "done" },
    ]);
    const saved = await readFile(join(home, "chats", "sample.jsonl"), "utf8");
    expect(saved.split("\n").filter((l) => l.includes('"chat.delta"'))).toHaveLength(1);
  });

  it("marks a reply cut off by a crash as interrupted", async () => {
    // The log has the start of a reply but never its end.
    const file = join(home, "chats", "crashed.jsonl");
    await mkdir(join(home, "chats"), { recursive: true });
    await writeFile(file, `${JSON.stringify({ type: "chat.turnStarted", id: "x", startedAt: 1 })}\n`);
    const state = await new ChatLog(file).load();
    expect(state.messages[0]).toMatchObject({ status: "failed", error: expect.stringContaining("Interrupted") });
  });

  it("starts a new Claude session and an empty transcript on New chat", async () => {
    const a = new TestClient(url);
    const b = new TestClient(url);
    await a.next();
    await b.next();
    await ask(a, "first");
    a.send({ type: "chat.new" });
    expect(await collectUntil(b, (m) => m.type === "chat.reset")).toBeTruthy();
    await ask(a, "second");

    expect(argAfter(argsList[0]!, "--session-id")).toBeDefined();
    expect(argAfter(argsList[1]!, "--session-id")).toBeDefined();
    expect(argAfter(argsList[1]!, "--session-id")).not.toBe(argAfter(argsList[0]!, "--session-id"));
    await restart();
    const hello = await new TestClient(url).next();
    expect(hello).toMatchObject({ type: "hello", chat: { messages: [{ role: "user" }, { role: "assistant" }] } });
  });

  it("refuses New chat while Claude is answering", async () => {
    hold = true;
    const client = new TestClient(url);
    await client.next();
    client.send({ type: "chat.send", text: "long question" });
    await collectUntil(client, (m) => m.type === "chat.turnStarted");
    client.send({ type: "chat.new" });
    expect(await collectUntil(client, (m) => m.type === "chat.rejected")).toBeTruthy();
  });

  it("uses Sonnet by default, switches to the model the user picks and remembers it", async () => {
    const client = new TestClient(url);
    const hello = await client.next();
    expect(hello).toMatchObject({ settings: { model: "sonnet" } });
    await ask(client, "one");
    client.send({ type: "settings.setModel", model: "opus" });
    expect(await collectUntil(client, (m) => m.type === "settings.state")).toContainEqual({
      type: "settings.state",
      settings: { model: "opus", chessComUser: null },
    });
    await ask(client, "two");
    expect(argAfter(argsList[0]!, "--model")).toBe("sonnet");
    expect(argAfter(argsList[1]!, "--model")).toBe("opus");

    await restart();
    expect(await new TestClient(url).next()).toMatchObject({ settings: { model: "opus" } });
  });
});

const PASTED = `[White "Alice"]
[Black "Bob"]

1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7#`;

async function openedGame(client: TestClient) {
  const messages = await collectUntil(client, (m) => m.type === "game.opened" || m.type === "game.rejected");
  const last = messages.at(-1)!;
  if (last.type !== "game.opened") throw new Error(`expected game.opened, got ${JSON.stringify(last)}`);
  return last;
}

describe("pasting and switching games", () => {
  it("lists the sample game first, and opens a pasted game in every tab", async () => {
    const a = new TestClient(url);
    const b = new TestClient(url);
    expect(await a.next()).toMatchObject({ type: "hello", games: [{ id: "sample", white: "Paul Morphy" }] });
    await b.next();

    a.send({ type: "game.import", pgn: PASTED });
    const forA = await openedGame(a);
    const forB = await openedGame(b);
    expect(forA.game.id).toMatch(/^[0-9a-f]{16}$/);
    expect(forB).toEqual(forA);
    expect(forA).toMatchObject({ board: { gameId: forA.game.id, ply: 0 }, chat: { messages: [] } });
    expect(await a.next()).toMatchObject({ type: "games.list", games: [{ id: forA.game.id, white: "Alice" }, { id: "sample" }] });
    expect(server.board.game.plies).toHaveLength(7);
    expect(await readFile(join(home, "games", `${forA.game.id}.pgn`), "utf8")).toContain('[White "Alice"]');
  });

  it("tells only the tab that pasted it why a PGN was refused", async () => {
    const a = new TestClient(url);
    const b = new TestClient(url);
    await a.next();
    await b.next();
    a.send({ type: "game.import", pgn: "1. e4 e5 2. Ke3" });
    expect(await a.next()).toEqual({
      type: "game.rejected",
      reason: "Move 2 for White, “Ke3”, is not legal (after 1...e5).",
    });
    b.send({ type: "chat.send", text: "still here?" });
    expect(await b.next()).toMatchObject({ type: "chat.user" });
    expect(server.board.gameId).toBe("sample");
  });

  it("gives each game its own Claude conversation and transcript", async () => {
    const client = new TestClient(url);
    await client.next();
    await ask(client, "about the sample");
    client.send({ type: "game.import", pgn: PASTED });
    const pasted = await openedGame(client);
    await ask(client, "about my game");

    client.send({ type: "game.open", id: "sample" });
    const sample = await openedGame(client);
    expect(sample.chat.messages[0]).toMatchObject({ role: "user", parts: [{ text: "about the sample" }] });
    await ask(client, "back to the sample");

    const sessions = argsList.map((args) =>
      args.includes("--resume") ? argAfter(args, "--resume") : argAfter(args, "--session-id"),
    );
    expect(sessions[1]).not.toBe(sessions[0]);
    expect(sessions[2]).toBe(sessions[0]);
    expect(argsList[2]).toContain("--resume");

    await restart();
    const hello = await new TestClient(url).next();
    // The last opened game comes back after a restart.
    expect(hello).toMatchObject({ type: "hello", game: { id: "sample" } });
    expect(hello.type === "hello" && hello.games.map((game) => game.id)).toEqual(["sample", pasted.game.id]);
  });

  it("does not save the same game twice", async () => {
    const client = new TestClient(url);
    await client.next();
    client.send({ type: "game.import", pgn: PASTED });
    const first = await openedGame(client);
    client.send({ type: "game.import", pgn: `\n${PASTED.replace(" 2.", "\n2.")}\n` });
    const second = await openedGame(client);
    expect(second.game.id).toBe(first.game.id);
    expect(server.library.list()).toHaveLength(2);
  });

  it("stops Claude's reply about the previous game before switching", async () => {
    hold = true;
    const client = new TestClient(url);
    await client.next();
    client.send({ type: "chat.send", text: "long question" });
    await collectUntil(client, (m) => m.type === "chat.turnStarted");
    client.send({ type: "game.import", pgn: PASTED });
    const messages = await collectUntil(client, (m) => m.type === "game.opened");
    expect(messages.map((m) => m.type)).toEqual(["chat.turnEnded", "game.opened"]);
    expect(messages[0]).toMatchObject({ status: "cancelled" });
  });

  it("ignores navigation meant for a game that is no longer open", async () => {
    const client = new TestClient(url);
    await client.next();
    client.send({ type: "game.import", pgn: PASTED });
    const opened = await openedGame(client);
    await client.next(); // games.list
    client.send({ type: "board.navigate", gameId: "sample", ply: 20, seq: 1 });
    client.send({ type: "board.navigate", gameId: opened.game.id, ply: 3, seq: 2 });
    expect(await client.next()).toMatchObject({ type: "board.state", board: { ply: 3 }, origin: { seq: 2 } });
  });

  it("shares the board orientation between tabs and remembers it per game", async () => {
    const a = new TestClient(url);
    const b = new TestClient(url);
    await a.next();
    await b.next();
    a.send({ type: "game.setOrientation", gameId: "sample", orientation: "black" });
    const flipped = { type: "game.orientation", gameId: "sample", orientation: "black" };
    expect(await a.next()).toEqual(flipped);
    expect(await b.next()).toEqual(flipped);

    a.send({ type: "game.import", pgn: PASTED });
    expect((await openedGame(a)).game.orientation).toBe("white");
    a.send({ type: "game.open", id: "sample" });
    expect((await openedGame(a)).game.orientation).toBe("black");
    await restart();
    expect(await new TestClient(url).next()).toMatchObject({ game: { id: "sample", orientation: "black" } });
  });
});

describe("damaged game files", () => {
  it("opens the sample game if the last game's file is gone", async () => {
    const client = new TestClient(url);
    await client.next();
    client.send({ type: "game.import", pgn: PASTED });
    const opened = await openedGame(client);
    await rm(join(home, "games", `${opened.game.id}.pgn`));
    await restart();
    expect(await new TestClient(url).next()).toMatchObject({ type: "hello", game: { id: "sample" } });
  });
});
