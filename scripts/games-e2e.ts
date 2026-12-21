/**
 * Phase 1, step 4 end-to-end check with the real `claude`: a pasted game replaces the sample, and
 * Claude's chess tools read and move that game (not the one open before).
 *
 * Uses a throwaway KIBITZER_HOME and a random port, and removes the Claude sessions it creates.
 * Spends 1 message of your subscription (Sonnet).
 *
 *   npm run e2e:games
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeClaudeSessions } from "./claudeProjectDir.ts";
import { TestClient } from "../test/wsClient.ts";
import type { ServerMessage } from "../src/shared/protocol.ts";

const home = await mkdtemp(join(tmpdir(), "kibitzer-e2e-"));
process.env.KIBITZER_HOME = home;
const { startServer } = await import("../src/server/app.ts");
const { claudeWorkingDirectory } = await import("../src/server/paths.ts");

const PGN = `[White "Alice Example"]
[Black "Bob Example"]
[Result "1-0"]

1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0`;

const server = await startServer({ host: "127.0.0.1", port: 0, model: "sonnet" });
const client = new TestClient(`ws://127.0.0.1:${server.port}/ws`);
const failures: string[] = [];

function check(ok: boolean, label: string): void {
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label}`);
  if (!ok) failures.push(label);
}

async function nextOfType<T extends ServerMessage["type"]>(type: T): Promise<Extract<ServerMessage, { type: T }>> {
  for (;;) {
    const message = await client.next();
    if (message.type === type) return message as Extract<ServerMessage, { type: T }>;
  }
}

try {
  await nextOfType("hello");
  client.send({ type: "game.import", pgn: PGN });
  const opened = await nextOfType("game.opened");
  check(server.board.gameId === opened.game.id && server.board.game.plies.length === 7, "pasted game is open");

  client.send({ type: "chat.send", text: "Who played White here, and how did the game end? Show me the final move." });
  const tools: string[] = [];
  let text = "";
  for (;;) {
    const message = await client.next();
    if (message.type === "chat.tool" && message.input !== null) tools.push(message.name);
    if (message.type === "chat.delta") text += message.text;
    if (message.type === "chat.turnEnded") {
      check(message.status === "completed", `reply completed (${message.status}${message.error ? `: ${message.error}` : ""})`);
      break;
    }
  }
  console.log(`  tools: ${tools.join(", ")}`);
  console.log(`  reply: ${text.replace(/\s+/g, " ").slice(0, 300)}`);
  check(/Alice/.test(text), "Claude names the pasted game's White player");
  check(!/Morphy/.test(text), "Claude does not talk about the sample game");
  check(server.board.state.ply === 7, `board at the final move, 4.Qxf7# (is ply ${server.board.state.ply})`);
} finally {
  await server.close();
  await removeClaudeSessions(claudeWorkingDirectory());
  await rm(home, { recursive: true, force: true });
}

if (failures.length > 0) {
  console.log(`\n${failures.length} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
