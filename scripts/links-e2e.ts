/**
 * Phase 0, step 7 end-to-end check with the real `claude`: does it mark the game moves it
 * mentions as [[ply: SAN]], with the right ply, and alternatives as [[alt ply: SAN]]?
 *
 * Uses a throwaway KIBITZER_HOME and a random port. Spends a few messages of your subscription.
 *
 *   npm run e2e:links
 *   KZ_MODEL=sonnet npm run e2e:links
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeClaudeSessions } from "./claudeProjectDir.ts";
import { findMoveMarkers } from "../src/shared/moveLinks.ts";

const home = await mkdtemp(join(tmpdir(), "kibitzer-e2e-"));
process.env.KIBITZER_HOME = home;
const { startServer } = await import("../src/server/app.ts");
const { ChatModel } = await import("../src/shared/protocol.ts");

const model = process.env.KZ_MODEL ? ChatModel.parse(process.env.KZ_MODEL) : undefined;
const server = await startServer({ host: "127.0.0.1", port: 0, ...(model ? { model } : {}) });
const GAME = server.board.gameId;
const game = server.board.game;
const failures: string[] = [];
let totalMarkers = 0;
let totalVerified = 0;

function check(ok: boolean, label: string): void {
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label}`);
  if (!ok) failures.push(label);
}

/** Moves written with a number but no marker, like "16.Qb8+": mentions the user cannot click. */
function unmarkedMoves(text: string): string[] {
  const withoutMarkers = text.replace(/\[\[[^[\]]*\]\]/g, "");
  return withoutMarkers.match(/\b\d+\.(?:\.\.)?\s?(?:O-O(?:-O)?|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?)[+#]?/g) ?? [];
}

async function turn(label: string, prompt: string) {
  const started = performance.now();
  const outcome = await server.chat.send(GAME, prompt, () => {});
  const markers = findMoveMarkers(outcome.text, game);
  const verified = markers.filter((marker) => marker.verified);
  totalMarkers += markers.length;
  totalVerified += markers.filter((marker) => marker.verified || marker.alternative).length;
  console.log(`\n=== ${label}  (${((performance.now() - started) / 1000).toFixed(1)}s)`);
  console.log(`  reply: ${outcome.text.replace(/\s+/g, " ").slice(0, 600)}`);
  console.log(`  markers: ${markers.length}, verified: ${verified.length}`);
  for (const marker of markers.filter((m) => !m.verified && !m.alternative)) {
    console.log(`  unverified: [[${marker.ply}: ${marker.label}]] (game has ${game.plies[marker.ply - 1]?.san ?? "nothing"} there)`);
  }
  const unmarked = unmarkedMoves(outcome.text);
  if (unmarked.length > 0) console.log(`  numbered moves without a marker: ${unmarked.join(", ")}`);
  return { outcome, markers, verified, unmarked };
}

try {
  const t1 = await turn("1. summary of the decisive moments", "Summarize the 3 or 4 decisive moments of this game in a few lines.");
  check(t1.outcome.status === "completed", "turn completed");
  check(t1.markers.length >= 3, "marks at least 3 moves");
  check(t1.markers.every((marker) => marker.verified || marker.alternative), "every marker is a legal move");

  const t2 = await turn("2. Spanish question about the finish", "¿Por qué funciona el sacrificio de dama del final? Explícalo breve.");
  check(t2.outcome.status === "completed", "turn completed");
  check(t2.markers.length >= 2, "marks the moves of the finish");
  check(t2.markers.every((marker) => marker.verified || marker.alternative), "every marker is a legal move");

  const t3 = await turn("3. alternatives are marked as such", "What could Black have played instead of 9...b5? Name one alternative move.");
  check(t3.outcome.status === "completed", "turn completed");
  check(t3.markers.some((marker) => marker.alternative), "marks the alternative");
  check(t3.markers.every((marker) => marker.verified || marker.alternative), "every marker is a legal move");
} finally {
  await server.close();
  await removeClaudeSessions(join(home, "claude-cwd"));
  await rm(home, { recursive: true, force: true });
}

console.log(`\nMarker accuracy: ${totalVerified}/${totalMarkers}`);
console.log(failures.length === 0 ? "All checks passed." : `${failures.length} check(s) failed.`);
process.exit(failures.length === 0 ? 0 : 1);
