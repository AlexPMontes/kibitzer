/**
 * Phase 0, step 4 end-to-end check with the real `claude` and the real server (no browser):
 * Claude moves the server-side board through MCP, the session persists across turns, a turn can
 * be cancelled, and the session still works after a cancellation.
 *
 * Uses a throwaway KIBITZER_HOME and a random port. Spends a few messages of your subscription.
 *
 *   npm run e2e:chat
 *   KZ_MODEL=sonnet npm run e2e:chat
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeClaudeSessions } from "./claudeProjectDir.ts";

const home = await mkdtemp(join(tmpdir(), "kibitzer-e2e-"));
process.env.KIBITZER_HOME = home;
const { startServer } = await import("../src/server/app.ts");
const { ChatModel } = await import("../src/shared/protocol.ts");

const model = process.env.KZ_MODEL ? ChatModel.parse(process.env.KZ_MODEL) : undefined;
const server = await startServer({ host: "127.0.0.1", port: 0, ...(model ? { model } : {}) });
const GAME = server.board.gameId;
const failures: string[] = [];

function check(ok: boolean, label: string): void {
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label}`);
  if (!ok) failures.push(label);
}

async function turn(label: string, prompt: string, options: { cancelAfterFirstToken?: boolean } = {}) {
  const started = performance.now();
  let firstToken: number | null = null;
  const tools: string[] = [];
  const outcome = await server.chat.send(GAME, prompt, (event) => {
    if (event.kind === "text_delta" && firstToken === null) {
      firstToken = performance.now() - started;
      if (options.cancelAfterFirstToken) server.chat.cancel(GAME);
    }
    if (event.kind === "tool_use") tools.push(`${event.name} ${JSON.stringify(event.input)}`);
  });
  const secs = (ms: number | null) => (ms === null ? "-" : `${(ms / 1000).toFixed(1)}s`);
  console.log(`\n=== ${label}`);
  console.log(`  status=${outcome.status}  first token=${secs(firstToken)}  wall=${secs(performance.now() - started)}`);
  for (const tool of tools) console.log(`  tool_use: ${tool}`);
  if (outcome.error) console.log(`  error: ${outcome.error}`);
  console.log(`  reply: ${outcome.text.replace(/\s+/g, " ").slice(0, 200)}`);
  return outcome;
}

try {
  const t1 = await turn("1. Claude moves the board", "Go to ply 23 on the board, then tell me in one short sentence which move was played there.");
  check(t1.status === "completed", "turn 1 completed");
  check(server.board.state.ply === 23, `server board is at ply 23 (is ${server.board.state.ply})`);
  check(t1.text.includes("O-O-O"), "reply names the move at ply 23 (O-O-O, from the tool result)");

  const t2 = await turn("2. session persists", "Which ply did you show me before? Reply with the number only.");
  check(t2.status === "completed" && t2.text.includes("23"), "remembers ply 23");

  const t3 = await turn("3. cancellation", "Write a 400-word history of the Opera Game.", { cancelAfterFirstToken: true });
  check(t3.status === "cancelled", "long turn was cancelled");
  check(!server.chat.isBusy(GAME), "chat is free again after cancelling");

  const t4 = await turn("4. session works after a cancel", "Reply with just: ok");
  check(t4.status === "completed", "turn after cancellation completed");
} finally {
  await server.close();
  await removeClaudeSessions(join(home, "claude-cwd"));
  await rm(home, { recursive: true, force: true });
}

console.log(failures.length === 0 ? "\nAll checks passed." : `\n${failures.length} check(s) failed.`);
process.exit(failures.length === 0 ? 0 : 1);
