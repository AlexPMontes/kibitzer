/**
 * Phase 1, step 11: measures a scripted session per model with the real `claude`, through the
 * same server the app runs (analysis, board facts, variations, summary).
 *
 * Per message: process start-up, time to first token, total time, API calls, context size of the
 * last call, output tokens, equivalent API cost (a proxy for how much of the plan it uses), tools,
 * where the board ended up, clickable moves, and alternative moves Claude wrote that no tool or
 * prompt gave it (candidates for "unchecked"; listed for a manual look).
 *
 * Uses the sample game (public domain) and a throwaway KIBITZER_HOME per model, and removes the
 * Claude sessions it creates. Spends 9 messages of your subscription per model.
 *
 *   npm run measure                  # sonnet and opus
 *   KZ_MODELS=sonnet npm run measure
 *   KZ_STEPS=1 KZ_RUNS=3 npm run measure   # only the first message (the summary), three times
 *   KZ_PROMPT_FILE=/tmp/prompts.txt ...     # also append what Claude was sent
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeClaudeSessions } from "./claudeProjectDir.ts";
import { TestClient } from "../test/wsClient.ts";
import { runClaudeTurn, type RunTurnOptions } from "../src/server/claude/runTurn.ts";
import { decisiveMoments } from "../src/server/claude/summary.ts";
import { fenAtPly, moveLabel } from "../src/shared/game.ts";
import { findMoveMarkers } from "../src/shared/moveLinks.ts";
import type { RunningServer } from "../src/server/app.ts";
import { ChatModel } from "../src/shared/protocol.ts";

type Json = Record<string, any>;

interface Step {
  readonly prompt: string | ((server: RunningServer) => string);
  /** Sent with the summary button instead of as a chat message. */
  readonly summary?: boolean;
  /** Puts the board somewhere before sending, like the user would. */
  readonly before?: (server: RunningServer) => void;
  /** Where Claude should leave the board, as boardWhere() writes it; undefined when it does not matter. */
  readonly expect?: (server: RunningServer) => string;
}

/** The moves that cost their player the most, worst first. */
function worstMoves(server: RunningServer) {
  return decisiveMoments(server.board.game, server.analysis.state.positions).sort((a, b) => b.swing - a.swing);
}

const STEPS: Step[] = [
  { prompt: "(summary button)", summary: true },
  // The Phase 0 messages, to compare with docs/phase0-results.md.
  { prompt: "Llévame a la 12ª jugada de las blancas.", expect: () => "ply 23" },
  { prompt: "Enséñame la 16ª jugada de las negras.", expect: () => "ply 32" },
  { prompt: "Ve a la jugada en la que las blancas sacrifican la dama y dibuja la amenaza.", expect: () => "ply 31" },
  { prompt: "¿Qué acaba de pasar en esta jugada?", before: (s) => s.board.navigate(19, null) },
  { prompt: "Vuelve a la posición después de 4...Bxf3.", expect: () => "ply 8" },
  // New in Phase 1: the user's own move, and questions that invite alternatives.
  {
    prompt: "He jugado gxf3 en vez de Qxf3. ¿Qué tal esta jugada?",
    before: (s) => {
      s.board.navigate(8, null);
      s.board.playMove("g2f3", fenAtPly(s.board.game, 8), null);
    },
  },
  { prompt: (s) => `¿Por qué ${worstMoves(s)[0]!.move} es mala?` },
  { prompt: (s) => `¿Qué debería haber jugado en vez de ${worstMoves(s)[1]!.move}?` },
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
  readonly tools: string;
  readonly board: string;
  readonly markers: string;
  readonly unchecked: readonly string[];
  readonly gameContextChars: number | null;
}

/** What the turn's `claude` process printed, collected by the runTurn wrapper below. */
interface TurnLog {
  started: number;
  startupMs: number;
  firstTokenMs: number | null;
  readonly usage: Map<string, Json>;
  readonly tools: string[];
  /** When each API call started writing text or a tool call, in seconds from the spawn. */
  readonly timeline: string[];
  readonly toolResults: string[];
  readonly gameContextIds: Set<string>;
  gameContextChars: number | null;
  prompt: string;
  /** Everything Claude wrote, across API calls (the result message keeps only the last part). */
  text: string;
  result: Json | null;
}

function newTurnLog(): TurnLog {
  return {
    started: performance.now(),
    startupMs: 0,
    firstTokenMs: null,
    usage: new Map(),
    tools: [],
    timeline: [],
    toolResults: [],
    gameContextIds: new Set(),
    gameContextChars: null,
    prompt: "",
    text: "",
    result: null,
  };
}

let turn = newTurnLog();

function record(line: string): void {
  const event = JSON.parse(line) as Json;
  const now = performance.now() - turn.started;
  if (event.type === "system" && event.subtype === "init") turn.startupMs = now;
  if (event.type === "stream_event" && event.event?.type === "content_block_start") {
    const kind = event.event.content_block?.type;
    if (kind === "text" || kind === "thinking") turn.timeline.push(`${kind} ${(now / 1000).toFixed(1)}s`);
  }
  if (event.type === "stream_event" && event.event?.delta?.type === "text_delta") {
    turn.firstTokenMs ??= now;
    turn.text += event.event.delta.text;
  }
  if (event.type === "stream_event" && event.event?.type === "message_start" && turn.text) turn.text += "\n\n";
  if (event.type === "assistant") {
    turn.usage.set(event.message.id, event.message.usage);
    for (const block of event.message.content ?? []) {
      if (block.type !== "tool_use") continue;
      const name = String(block.name).replace("mcp__chess__", "");
      const input = (block.input ?? {}) as Json;
      const args = [input.ply, input.from_ply, input.moves && [input.moves].flat().join(" "), input.lines]
        .filter((value) => value !== undefined && value !== "")
        .join(", ");
      turn.tools.push(args ? `${name}(${args})` : name);
      turn.timeline.push(`${name} ${(now / 1000).toFixed(1)}s`);
      if (name === "get_game_context") turn.gameContextIds.add(block.id);
    }
  }
  if (event.type === "user") {
    for (const block of event.message?.content ?? []) {
      if (block.type !== "tool_result") continue;
      const content = typeof block.content === "string" ? block.content : JSON.stringify(block.content);
      turn.toolResults.push(content);
      if (turn.gameContextIds.has(block.tool_use_id)) turn.gameContextChars = content.length;
    }
  }
  if (event.type === "result") turn.result = event;
}

const measuredRunTurn = (options: RunTurnOptions) => {
  turn.started = performance.now();
  turn.prompt = options.prompt;
  return runClaudeTurn({
    ...options,
    onRawLine: (line) => {
      options.onRawLine?.(line);
      record(line);
    },
  });
};

// Moves with a piece letter, a capture or castling, or a pawn move after a move number ("5.gxf3",
// "9...b5"). A bare square ("e5") is too often a square, not a move.
const SAN =
  /(?<![\w[])(?:\d+\.(?:\.\.)?\s*)?(?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?|[a-h]x[a-h][1-8](?:=[QRBN])?|O-O(?:-O)?)[+#]?|(?<![\w[])\d+\.(?:\.\.)?\s*[a-h][1-8](?:=[QRBN])?[+#]?/g;

function normalizeSan(san: string): string {
  return san.replace(/^\d+\.(?:\.\.)?\s*/, "").replace(/[+#!?]+$/, "");
}

function sanMoves(text: string): Set<string> {
  const moves = new Set<string>();
  for (const [match] of text.matchAll(SAN)) moves.add(normalizeSan(match));
  // Bare pawn moves in engine lines and context ("pv e4 e5"), which the pattern above skips.
  for (const [match] of text.matchAll(/(?<![\w[])[a-h](?:x[a-h])?[1-8](?:=[QRBN])?(?![\w])/g)) moves.add(match);
  return moves;
}

function boardWhere(server: RunningServer): string {
  const { state } = server.board;
  if (state.variationIndex !== null && state.variation) {
    return `variation from ${state.variation.fromPly}, ${state.variationIndex}/${state.variation.moves.length}`;
  }
  return `ply ${state.ply}`;
}

const secs = (ms: number | null) => (ms === null ? "-" : (ms / 1000).toFixed(1));

async function measureModel(model: ChatModel): Promise<Row[]> {
  const home = await mkdtemp(join(tmpdir(), "kibitzer-measure-"));
  process.env.KIBITZER_HOME = home;
  const { startServer } = await import("../src/server/app.ts");
  const { claudeWorkingDirectory } = await import("../src/server/paths.ts");
  const cwd = claudeWorkingDirectory();
  const server = await startServer({ host: "127.0.0.1", port: 0, model, runClaudeTurn: measuredRunTurn });
  const client = new TestClient(`ws://127.0.0.1:${server.port}/ws`);
  const rows: Row[] = [];
  // Every move a tool or a prompt has shown Claude in this conversation counts as checked.
  const known = new Set<string>();
  // total_cost_usd in a resumed session is cumulative, so each turn's cost is the difference.
  let previousSessionCost = 0;
  try {
    await client.nextOf("hello");
    await server.analysis.finished();
    for (const move of server.board.game.plies) known.add(normalizeSan(move.san));

    for (const [index, step] of STEPS.slice(0, STEP_COUNT).entries()) {
      step.before?.(server);
      turn = newTurnLog();
      const asked = performance.now();
      const prompt = typeof step.prompt === "string" ? step.prompt : step.prompt(server);
      if (step.summary) client.send({ type: "chat.summarize", language: "es-ES" });
      else client.send({ type: "chat.send", text: prompt });
      const ended = await client.nextOf("chat.turnEnded");

      for (const move of sanMoves(turn.prompt)) known.add(move);
      for (const result of turn.toolResults) for (const move of sanMoves(result)) known.add(move);
      const finalResult = turn.result as Json | null;
      const text = turn.text.trim();
      const markers = findMoveMarkers(text, server.board.game);
      // Markers are game moves (checked by the Links column); look at the rest of the text.
      const plain = text.replace(/(?:\d+\.(?:\.\.)?\s*)?\[\[[^\]]*\]\]/g, " ");
      const unchecked = [...sanMoves(plain)].filter((move) => !known.has(move) && /[A-Zx]|O-O/.test(move));

      const calls = [...turn.usage.values()];
      const last = calls.at(-1) ?? {};
      const lastContext =
        (last.input_tokens ?? 0) + (last.cache_read_input_tokens ?? 0) + (last.cache_creation_input_tokens ?? 0);
      const sessionCost = Number(finalResult?.total_cost_usd ?? 0);
      const turnCost = sessionCost - previousSessionCost;
      previousSessionCost = sessionCost;
      const where = boardWhere(server);
      const expected = step.expect?.(server);
      const board =
        expected === undefined ? where : where === expected ? `${where} ✓` : `${where} ✗ (want ${expected})`;

      console.log(`\n[${model} #${index + 1}] ${prompt} (${ended.status})`);
      console.log(`  tools: ${turn.tools.join(" ") || "-"}; board: ${board}`);
      console.log(`  timeline: ${turn.timeline.join(", ")}`);
      console.log(`  prompt: ${turn.prompt.length} characters`);
      if (process.env.KZ_PROMPT_FILE) await writeFile(process.env.KZ_PROMPT_FILE, turn.prompt, { flag: "a" });
      for (const marker of markers.filter((m) => !m.verified)) {
        const played = server.board.game.plies[marker.ply - 1];
        console.log(
          `  unverified marker [[${marker.ply}: ${marker.label}]] (the game has ${played ? moveLabel(played) : "nothing"})`,
        );
      }
      if (unchecked.length > 0) console.log(`  moves no tool gave: ${unchecked.join(" ")}`);
      console.log(text.replace(/^/gm, "  | "));

      rows.push({
        step: index + 1,
        startupMs: turn.startupMs,
        firstTokenMs: turn.firstTokenMs,
        wallMs: performance.now() - asked,
        apiCalls: calls.length,
        lastContext,
        outputTokens: Number(finalResult?.usage?.output_tokens ?? 0),
        costUsd: turnCost,
        tools: turn.tools.join(", ") || "-",
        board,
        markers: `${markers.filter((marker) => marker.verified).length}/${markers.length}`,
        unchecked,
        gameContextChars: turn.gameContextChars,
      });
    }
  } finally {
    client.socket.close();
    await server.close();
    await removeClaudeSessions(cwd);
    await rm(home, { recursive: true, force: true });
  }
  return rows;
}

const STEP_COUNT = Number(process.env.KZ_STEPS ?? STEPS.length);
const RUNS = Number(process.env.KZ_RUNS ?? 1);
const models = (process.env.KZ_MODELS ?? "sonnet,opus").split(",").map((model) => ChatModel.parse(model.trim()));
for (const model of models.flatMap((model) => Array<ChatModel>(RUNS).fill(model))) {
  const rows = await measureModel(model);
  console.log(`\n### ${model}\n`);
  console.log(
    "| # | Start-up | First token | Total | API calls | Context | Output | Cost | Tools | Board | Links | Unchecked |",
  );
  console.log("|---|---|---|---|---|---|---|---|---|---|---|---|");
  for (const row of rows) {
    console.log(
      `| ${row.step} | ${secs(row.startupMs)} s | ${secs(row.firstTokenMs)} s | ${secs(row.wallMs)} s | ${row.apiCalls} | ` +
        `${row.lastContext.toLocaleString("en")} | ${row.outputTokens} | $${row.costUsd.toFixed(3)} | ${row.tools} | ` +
        `${row.board} | ${row.markers} | ${row.unchecked.join(" ") || "0"} |`,
    );
  }
  const total = rows.reduce((sum, row) => sum + row.costUsd, 0);
  const contextChars = rows.find((row) => row.gameContextChars !== null)?.gameContextChars;
  console.log(`\nTotal: $${total.toFixed(3)}. get_game_context: ${contextChars ?? "-"} characters.`);
}
process.exit(0);
