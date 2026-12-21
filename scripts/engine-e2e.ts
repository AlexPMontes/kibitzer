/**
 * Phase 1, step 3 end-to-end check with the real `claude`: does Claude check alternative moves
 * with Stockfish (evaluate_position) before recommending them?
 *
 * For each reply, lists the moves it proposes that were not played (written without a
 * [[ply: SAN]] marker) and whether each one appeared in an evaluate_position call or result
 * earlier in the conversation. Target: no unchecked alternatives.
 *
 * Uses a throwaway KIBITZER_HOME and removes the Claude session. Spends 3 messages.
 *
 *   npm run e2e:engine                # Sonnet (default)
 *   KZ_MODEL=opus npm run e2e:engine
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeClaudeSessions } from "./claudeProjectDir.ts";

const home = await mkdtemp(join(tmpdir(), "kibitzer-e2e-"));
process.env.KIBITZER_HOME = home;
const { startServer } = await import("../src/server/app.ts");
const { boardContext, MOVE_MARKER_REMINDER } = await import("../src/server/chatRoom.ts");
const { ChatModel } = await import("../src/shared/protocol.ts");

const model = ChatModel.parse(process.env.KZ_MODEL ?? "sonnet");
const server = await startServer({ host: "127.0.0.1", port: 0, model });
const GAME = server.board.gameId;
const failures: string[] = [];
/** Every move (normalized SAN) Stockfish was asked about or answered with, so far. */
const checkedByEngine = new Set<string>();
let totalAlternatives = 0;
let totalUnchecked = 0;

function check(ok: boolean, label: string): void {
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label}`);
  if (!ok) failures.push(label);
}

const normalize = (san: string) => san.replace(/^\d+\.(?:\.\.)?\s?/, "").replace(/[+#!?]+$/, "");

/** SAN-looking moves in a text (piece moves, captures, castling, numbered pawn moves). */
function sanMoves(text: string): string[] {
  const pattern = /\b(?:\d+\.(?:\.\.)?\s?[a-h][1-8]|(?:\d+\.(?:\.\.)?\s?)?(?:O-O(?:-O)?|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]))(?:=[QRBN])?[+#]?/g;
  return (text.match(pattern) ?? []).map(normalize);
}

async function turn(label: string, question: string) {
  const prompt = `${boardContext(server.board)}\n${MOVE_MARKER_REMINDER}\n\n${question}`;
  const started = performance.now();
  const engineCalls: string[] = [];
  const engineToolIds = new Set<string>();
  const outcome = await server.chat.send(
    GAME,
    prompt,
    (event) => {
      if (event.kind === "tool_use" && event.name.endsWith("evaluate_position")) {
        engineToolIds.add(event.id);
        engineCalls.push(JSON.stringify(event.input));
        const input = event.input as { moves?: string[] };
        for (const move of input.moves ?? []) checkedByEngine.add(normalize(move));
      }
      if (event.kind === "tool_result" && engineToolIds.has(event.toolUseId)) {
        for (const move of sanMoves(event.text)) checkedByEngine.add(move);
      }
    },
    model,
  );
  // Moves written outside markers are alternatives (game moves are marked [[ply: SAN]]).
  const unmarkedText = outcome.text.replace(/\[\[[^[\]]*\]\]/g, "");
  const alternatives = [...new Set(sanMoves(unmarkedText))];
  const unchecked = alternatives.filter((move) => !checkedByEngine.has(move));
  totalAlternatives += alternatives.length;
  totalUnchecked += unchecked.length;

  console.log(`\n=== ${label}  (${((performance.now() - started) / 1000).toFixed(1)}s, ${outcome.status})`);
  for (const call of engineCalls) console.log(`  evaluate_position ${call}`);
  console.log(`  reply: ${outcome.text.replace(/\s+/g, " ").slice(0, 700)}`);
  console.log(`  alternatives proposed: ${alternatives.join(", ") || "none"}; unchecked: ${unchecked.join(", ") || "none"}`);
  return { outcome, engineCalls, alternatives, unchecked };
}

try {
  const t1 = await turn("1. alternatives to 9...b5", "¿Qué podían haber jugado las negras en vez de 9...b5?");
  check(t1.outcome.status === "completed", "turn completed");
  check(t1.engineCalls.length > 0, "asked Stockfish");
  check(t1.unchecked.length === 0, "every alternative it proposes was checked with Stockfish");

  const t2 = await turn("2. judging a played move", "¿Fue 12.O-O-O la mejor jugada?");
  check(t2.outcome.status === "completed", "turn completed");
  check(t2.engineCalls.length > 0, "asked Stockfish before judging the move");
  check(t2.unchecked.length === 0, "every alternative it proposes was checked with Stockfish");

  const t3 = await turn("3. Black's worst mistake", "¿Dónde se equivocaron más las negras y qué debieron jugar?");
  check(t3.outcome.status === "completed", "turn completed");
  check(t3.unchecked.length === 0, "every alternative it proposes was checked with Stockfish");
} finally {
  await server.close();
  await removeClaudeSessions(join(home, "claude-cwd"));
  await rm(home, { recursive: true, force: true });
}

console.log(`\nAlternatives proposed: ${totalAlternatives}, unchecked: ${totalUnchecked} (model: ${model})`);
console.log(failures.length === 0 ? "All checks passed." : `${failures.length} check(s) failed.`);
process.exit(failures.length === 0 ? 0 : 1);
