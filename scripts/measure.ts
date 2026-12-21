/**
 * Phase 0, step 8: measures a scripted six-message session per model with the real `claude`.
 * Per message: process start-up, time to first token, total time, API calls, context size of the
 * last call, output tokens, equivalent API cost (a proxy for how much of the plan it uses), and
 * whether Claude took the board to the right ply.
 *
 * Uses a throwaway KIBITZER_HOME and removes the Claude sessions it creates. Spends
 * 6 messages of your subscription per model.
 *
 *   npm run measure                  # opus and sonnet
 *   KZ_MODELS=haiku npm run measure
 */
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BoardStore } from "../src/server/boardStore.ts";
import { createBoardToolHandlers } from "../src/server/boardTools.ts";
import { DEFAULT_HASH_MB, DEFAULT_POOL_SIZE, EnginePool } from "../src/server/engine/pool.ts";
import { boardContext, MOVE_MARKER_REMINDER } from "../src/server/chatRoom.ts";
import { buildClaudeArgs } from "../src/server/claude/args.ts";
import { writeMcpConfig } from "../src/server/claude/mcpConfig.ts";
import { runClaudeTurn } from "../src/server/claude/runTurn.ts";
import { COACH_SYSTEM_PROMPT } from "../src/server/claude/systemPrompt.ts";
import { createMcpRequestHandler } from "../src/server/mcp/http.ts";
import { createChessMcpServer } from "../src/server/mcp/tools.ts";
import { parsePgn } from "../src/shared/game.ts";
import { findMoveMarkers } from "../src/shared/moveLinks.ts";
import { SAMPLE_PGN } from "../src/shared/samplePgn.ts";
import { removeClaudeSessions } from "./claudeProjectDir.ts";

interface Step {
  readonly prompt: string;
  /** The user moves the board here before sending, like with the arrow keys. */
  readonly userAt?: number;
  /** Ply Claude should take the board to; undefined when it should not need to move it. */
  readonly expectPly?: number;
}

const STEPS: Step[] = [
  { prompt: "Resume en pocas líneas los momentos clave de la partida." },
  { prompt: "Llévame a la 12ª jugada de las blancas.", expectPly: 23 },
  { prompt: "Enséñame la 16ª jugada de las negras.", expectPly: 32 },
  { prompt: "Ve a la jugada en la que las blancas sacrifican la dama y dibuja la amenaza.", expectPly: 31 },
  { prompt: "¿Qué acaba de pasar en esta jugada?", userAt: 19 },
  { prompt: "Vuelve a la posición después de 4...Bxf3.", expectPly: 8 },
];

interface Row {
  readonly step: number;
  readonly startupMs: number;
  readonly firstTokenMs: number | null;
  readonly wallMs: number;
  readonly apiCalls: number;
  readonly lastContext: number;
  readonly outputTokens: number;
  readonly costUsd: number;
  readonly sideModels: string;
  readonly tools: string;
  readonly plyOk: string;
  readonly markers: string;
  readonly gameContextChars: number | null;
}

const models = (process.env.KZ_MODELS ?? "opus,sonnet").split(",").map((model) => model.trim());
const sandbox = await mkdtemp(join(tmpdir(), "kibitzer-measure-"));
const cwd = join(sandbox, "claude-cwd");
await mkdir(cwd, { recursive: true });

const board = new BoardStore("sample", parsePgn(SAMPLE_PGN));
const engines = new EnginePool({ size: DEFAULT_POOL_SIZE, hashMb: DEFAULT_HASH_MB });
const token = randomBytes(16).toString("hex");
const handleMcp = createMcpRequestHandler({
  token,
  createServer: () => createChessMcpServer(createBoardToolHandlers(board, { pool: engines })),
});
const http = createServer((req, res) => void handleMcp(req, res));
await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
const mcp = await writeMcpConfig(`http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`, token);

type Json = Record<string, any>;

// total_cost_usd in a resumed session is cumulative, so each turn's cost is the difference.
let previousSessionCost = 0;

async function measureTurn(sessionId: string, model: string, index: number, step: Step): Promise<Row> {
  if (step.userAt !== undefined) board.navigate(step.userAt, null);
  const plyBefore = board.state.ply;
  const args = buildClaudeArgs({
    sessionId,
    resume: index > 0,
    mcpConfigPath: mcp.path,
    systemPrompt: COACH_SYSTEM_PROMPT,
    model,
  });
  const prompt = `${boardContext(board)}\n${MOVE_MARKER_REMINDER}\n\n${step.prompt}`;
  const started = performance.now();
  let startupMs = 0;
  let firstTokenMs: number | null = null;
  const callUsage = new Map<string, Json>();
  const tools: string[] = [];
  const gameContextIds = new Set<string>();
  let gameContextChars: number | null = null;
  let result: Json | null = null;

  await runClaudeTurn({
    args,
    cwd,
    prompt,
    onEvent: () => {},
    onRawLine: (line) => {
      const event = JSON.parse(line) as Json;
      const now = performance.now() - started;
      if (event.type === "system" && event.subtype === "init") startupMs = now;
      if (event.type === "stream_event" && event.event?.delta?.type === "text_delta") firstTokenMs ??= now;
      if (event.type === "assistant") {
        callUsage.set(event.message.id, event.message.usage);
        for (const block of event.message.content ?? []) {
          if (block.type !== "tool_use") continue;
          const name = String(block.name).replace("mcp__chess__", "");
          tools.push(block.input?.ply === undefined ? name : `${name}(${block.input.ply})`);
          if (name === "get_game_context") gameContextIds.add(block.id);
        }
      }
      if (event.type === "user") {
        for (const block of event.message?.content ?? []) {
          if (block.type === "tool_result" && gameContextIds.has(block.tool_use_id)) {
            const content = block.content;
            gameContextChars = typeof content === "string" ? content.length : JSON.stringify(content).length;
          }
        }
      }
      if (event.type === "result") result = event;
    },
  });

  const calls = [...callUsage.values()];
  const last = calls.at(-1) ?? {};
  const lastContext =
    (last.input_tokens ?? 0) + (last.cache_read_input_tokens ?? 0) + (last.cache_creation_input_tokens ?? 0);
  const finalResult = result as Json | null;
  const modelUsage = (finalResult?.modelUsage ?? {}) as Record<string, Json>;
  const mainModel = Object.keys(modelUsage).find((name) => name.includes(model)) ?? "";
  const sideModels = Object.entries(modelUsage)
    .filter(([name]) => name !== mainModel)
    .map(([name, usage]) => `${name.replace("claude-", "")} $${Number(usage.costUSD).toFixed(4)}`)
    .join(", ");
  const text = String(finalResult?.result ?? "");
  const markers = findMoveMarkers(text, board.game);
  let plyOk = "-";
  if (step.expectPly !== undefined) plyOk = board.state.ply === step.expectPly ? "yes" : `no (${board.state.ply})`;
  else if (board.state.ply !== plyBefore) plyOk = `moved to ${board.state.ply}`;

  const sessionCost = Number(finalResult?.total_cost_usd ?? 0);
  const turnCost = sessionCost - previousSessionCost;
  previousSessionCost = sessionCost;
  console.log(`  [${model} #${index + 1}] ${text.replace(/\s+/g, " ").slice(0, 160)}`);
  for (const marker of markers.filter((m) => !m.verified)) {
    const played = board.game.plies[marker.ply - 1]?.san ?? "nothing";
    console.log(`    unverified [[${marker.ply}: ${marker.label}]] (the game has ${played} there)`);
  }
  return {
    step: index + 1,
    startupMs,
    firstTokenMs,
    wallMs: performance.now() - started,
    apiCalls: calls.length,
    lastContext,
    outputTokens: Number(finalResult?.usage?.output_tokens ?? 0),
    costUsd: turnCost,
    sideModels,
    tools: tools.join(" ") || "-",
    plyOk,
    markers: `${markers.filter((marker) => marker.verified).length}/${markers.length}`,
    gameContextChars,
  };
}

const secs = (ms: number | null) => (ms === null ? "-" : (ms / 1000).toFixed(1));

try {
  for (const model of models) {
    board.navigate(0, null);
    previousSessionCost = 0;
    const sessionId = randomUUID();
    const rows: Row[] = [];
    console.log(`\n### ${model}`);
    for (const [index, step] of STEPS.entries()) rows.push(await measureTurn(sessionId, model, index, step));

    console.log(`\n| # | Start-up s | First token s | Total s | API calls | Context (last call) | Output | Cost $ (turn) | Tools | Ply OK | Links ok/all |`);
    console.log(`|---|---|---|---|---|---|---|---|---|---|---|`);
    for (const row of rows) {
      console.log(
        `| ${row.step} | ${secs(row.startupMs)} | ${secs(row.firstTokenMs)} | ${secs(row.wallMs)} | ${row.apiCalls} | ` +
          `${row.lastContext} | ${row.outputTokens} | ${row.costUsd.toFixed(4)} | ${row.tools} | ${row.plyOk} | ${row.markers} |`,
      );
    }
    const total = rows.reduce((sum, row) => sum + row.costUsd, 0);
    const gameContext = rows.find((row) => row.gameContextChars !== null)?.gameContextChars;
    console.log(`\nTotal equivalent cost: $${total.toFixed(4)}; get_game_context result: ${gameContext ?? "-"} chars`);
    const side = rows.map((row) => row.sideModels).filter(Boolean);
    if (side.length > 0) console.log(`Side models used by Claude Code: ${side.join("; ")}`);
  }
} finally {
  engines.close();
  http.close();
  await mcp.dispose();
  await removeClaudeSessions(cwd);
  await rm(sandbox, { recursive: true, force: true });
}
