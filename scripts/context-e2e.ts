/**
 * Phase 1, step 7 check with the real `claude`: with the annotated game context, does Claude
 * answer questions about your own game from the analysis (few evaluate_position calls) and keep
 * your moves and your opponent's apart?
 *
 * Pass one of your games and the side you played. The game is copied into a throwaway
 * KIBITZER_HOME (never into the repo), analysed at the usual budget, and the Claude sessions the
 * script creates are removed. Spends 2 messages of your subscription.
 *
 *   npm run e2e:context -- path/to/game.pgn white|black [sonnet|opus]
 */
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeClaudeSessions } from "./claudeProjectDir.ts";
import { TestClient } from "../test/wsClient.ts";
import type { ServerMessage } from "../src/shared/protocol.ts";

const [pgnFile, side, model = "sonnet"] = process.argv.slice(2);
if (!pgnFile || (side !== "white" && side !== "black") || (model !== "sonnet" && model !== "opus")) {
  console.error("usage: npm run e2e:context -- <game.pgn> white|black [sonnet|opus]");
  process.exit(2);
}

const QUESTIONS = [
  "Dime las jugadas clave en las que lo hice bien.",
  "¿Dónde perdí la ventaja o cometí mis peores errores?",
];

const home = await mkdtemp(join(tmpdir(), "kibitzer-e2e-"));
process.env.KIBITZER_HOME = home;
const { startServer } = await import("../src/server/app.ts");
const { claudeWorkingDirectory } = await import("../src/server/paths.ts");

const server = await startServer({ host: "127.0.0.1", port: 0, model });
const client = new TestClient(`ws://127.0.0.1:${server.port}/ws`);

async function nextOfType<T extends ServerMessage["type"]>(type: T): Promise<Extract<ServerMessage, { type: T }>> {
  for (;;) {
    const message = await client.next();
    if (message.type === type) return message as Extract<ServerMessage, { type: T }>;
  }
}

try {
  await nextOfType("hello");
  client.send({ type: "game.import", pgn: await readFile(pgnFile, "utf8") });
  const opened = await nextOfType("game.opened");
  client.send({ type: "game.setOrientation", gameId: opened.game.id, orientation: side });
  const started = Date.now();
  await server.analysis.finished();
  console.log(
    `analysis: ${server.board.game.plies.length + 1} positions in ${((Date.now() - started) / 1000).toFixed(1)} s`,
  );
  const plyColor = (ply: number) => (server.board.game.plies[ply - 1]?.color === side ? "you" : "opp");

  for (const question of QUESTIONS) {
    console.log(`\n> ${question}`);
    client.send({ type: "chat.send", text: question });
    const tools: string[] = [];
    let text = "";
    const asked = Date.now();
    for (;;) {
      const message = await client.next();
      if (message.type === "chat.tool" && message.input !== null) tools.push(message.name);
      if (message.type === "chat.delta") text += message.text;
      if (message.type === "chat.turnEnded") {
        console.log(`  ${message.status} in ${((Date.now() - asked) / 1000).toFixed(1)} s`);
        break;
      }
    }
    const evaluations = tools.filter((name) => name === "evaluate_position").length;
    console.log(`  tools (${tools.length}, evaluate_position ×${evaluations}): ${tools.join(", ")}`);
    const moves = [...text.matchAll(/\[\[(\d+):\s*([^\]]+)\]\]/g)].map(
      ([, ply, san]) => `${san}(${plyColor(Number(ply))})`,
    );
    console.log(`  game moves mentioned: ${moves.join(" ")}`);
    console.log(`  reply:\n${text.replace(/^/gm, "    ")}`);
  }
} finally {
  await server.close();
  await removeClaudeSessions(claudeWorkingDirectory());
  await rm(home, { recursive: true, force: true });
}
