/**
 * Phase 1, step 5: which node budget the whole-game analysis needs. Analyses every position of a
 * few public games at several budgets and compares the move classifications (and evaluations)
 * with those at 1,000,000 nodes, the budget of evaluate_position (or KZ_REFERENCE). Also prints this machine's
 * nodes per second, to estimate the analysis time on other computers.
 *
 *   npm run spike:budget                     # the public games below
 *   npm run spike:budget -- my-game.pgn      # also your own games (printed only, never saved)
 *   KZ_BUDGETS=200000,300000 npm run spike:budget
 *   KZ_REFERENCE=2000000 KZ_BUDGETS=1000000 npm run spike:budget   # how stable is 1M itself?
 */
import { readFileSync } from "node:fs";
import { availableParallelism, cpus } from "node:os";
import { basename } from "node:path";
import { Chess } from "chess.js";
import { DEFAULT_HASH_MB, EnginePool } from "../src/server/engine/pool.ts";
import { evaluationFromUci, judgeMove, type Evaluation, type Judgement } from "../src/shared/classify.ts";
import { fenAtPly, moveLabel, parsePgn, type Game, type GamePly } from "../src/shared/game.ts";
import { SAMPLE_PGN } from "../src/shared/samplePgn.ts";

/** Budget compared against: evaluate_position's (KZ_REFERENCE to check that one's own stability). */
const REFERENCE = Number(process.env.KZ_REFERENCE ?? 1_000_000);
const BUDGETS = (process.env.KZ_BUDGETS ?? "300000,500000")
  .split(",")
  .map(Number)
  .filter((n) => n > 0 && n !== REFERENCE);
const POOL_SIZE = 2;

/** Game scores are facts, not creative works; these are among the best known games. */
const PUBLIC_GAMES: Record<string, string> = {
  "Morphy vs Duke Karl / Count Isouard, 1858": SAMPLE_PGN,
  "Deep Blue vs Kasparov, 1997 game 6": `1. e4 c6 2. d4 d5 3. Nc3 dxe4 4. Nxe4 Nd7 5. Ng5 Ngf6 6. Bd3 e6 7. N1f3 h6
8. Nxe6 Qe7 9. O-O fxe6 10. Bg6+ Kd8 11. Bf4 b5 12. a4 Bb7 13. Re1 Nd5 14. Bg3 Kc8 15. axb5 cxb5
16. Qd3 Bc6 17. Bf5 exf5 18. Rxe7 Bxe7 19. c4 1-0`,
  "Kasparov vs Topalov, 1999": `1. e4 d6 2. d4 Nf6 3. Nc3 g6 4. Be3 Bg7 5. Qd2 c6 6. f3 b5 7. Nge2 Nbd7 8. Bh6 Bxh6
9. Qxh6 Bb7 10. a3 e5 11. O-O-O Qe7 12. Kb1 a6 13. Nc1 O-O-O 14. Nb3 exd4 15. Rxd4 c5 16. Rd1 Nb6
17. g3 Kb8 18. Na5 Ba8 19. Bh3 d5 20. Qf4+ Ka7 21. Rhe1 d4 22. Nd5 Nbxd5 23. exd5 Qd6 24. Rxd4 cxd4
25. Re7+ Kb6 26. Qxd4+ Kxa5 27. b4+ Ka4 28. Qc3 Qxd5 29. Ra7 Bb7 30. Rxb7 Qc4 31. Qxf6 Kxa3
32. Qxa6+ Kxb4 33. c3+ Kxc3 34. Qa1+ Kd2 35. Qb2+ Kd1 36. Bf1 Rd2 37. Rd7 Rxd7 38. Bxc4 bxc4
39. Qxh8 Rd3 40. Qa8 c3 41. Qa4+ Ke1 42. f4 f5 43. Kc1 Rd2 44. Qa7 1-0`,
};

interface PositionResult {
  readonly evaluation: Evaluation;
  readonly bestMove: string | null;
}

interface Analysis {
  readonly positions: readonly PositionResult[];
  readonly judgements: readonly (Judgement | null)[];
  readonly seconds: number;
  readonly nodes: number;
}

function gameOver(fen: string): Evaluation | null {
  const chess = new Chess(fen);
  if (chess.isCheckmate()) return { kind: "over", winner: chess.turn() === "w" ? "black" : "white" };
  if (chess.isStalemate() || chess.isInsufficientMaterial()) return { kind: "over", winner: null };
  return null;
}

function uciOf(move: GamePly): string {
  const promotion = /=([QRBN])/.exec(move.san)?.[1]?.toLowerCase() ?? "";
  return `${move.from}${move.to}${promotion}`;
}

async function analyse(pool: EnginePool, game: Game, nodes: number): Promise<Analysis> {
  const started = performance.now();
  let totalNodes = 0;
  const positions = await Promise.all(
    Array.from({ length: game.plies.length + 1 }, async (_, ply): Promise<PositionResult> => {
      const fen = fenAtPly(game, ply);
      const over = gameOver(fen);
      if (over) return { evaluation: over, bestMove: null };
      const result = await pool.search(fen, { nodes, multiPv: 1, priority: "background" });
      totalNodes += result.nodes;
      const line = result.lines[0];
      if (!line) throw new Error(`no line for ply ${ply}`);
      return {
        evaluation: evaluationFromUci(line.score, fen.split(" ")[1] === "w" ? "white" : "black"),
        bestMove: result.bestMove,
      };
    }),
  );
  const seconds = (performance.now() - started) / 1000;
  const judgements = game.plies.map((move, index) =>
    judgeMove({
      mover: move.color,
      before: positions[index]!.evaluation,
      after: positions[index + 1]!.evaluation,
      playedBest: positions[index]!.bestMove === uciOf(move),
    }),
  );
  return { positions, judgements, seconds, nodes: totalNodes };
}

const SEVERITY: Record<Judgement, number> = { inaccuracy: 1, mistake: 2, blunder: 3 };
const label = (judgement: Judgement | null) => judgement ?? "good";

function cpOf(evaluation: Evaluation): number | null {
  return evaluation.kind === "cp" ? Math.max(-1000, Math.min(1000, evaluation.cp)) : null;
}

function summary(judgements: readonly (Judgement | null)[]): string {
  const count = (j: Judgement) => judgements.filter((x) => x === j).length;
  return `${count("inaccuracy")} ?!, ${count("mistake")} ?, ${count("blunder")} ??`;
}

const games: [string, string, boolean][] = [
  ...Object.entries(PUBLIC_GAMES).map(([name, pgn]): [string, string, boolean] => [name, pgn, true]),
  ...process.argv.slice(2).map((file): [string, string, boolean] => [basename(file), readFileSync(file, "utf8"), false]),
];

console.log(`CPU: ${cpus()[0]?.model ?? "unknown"} (${availableParallelism()} threads), ${POOL_SIZE} engines`);
const pool = new EnginePool({ size: POOL_SIZE, hashMb: DEFAULT_HASH_MB });
const rows: string[] = [];
const totals = new Map<number, { seconds: number; positions: number; nodes: number; seriousDiffs: number; inaccuracyDiffs: number }>();

try {
  // Start both engines before timing anything.
  await Promise.all([1, 2].map(() => pool.search(fenAtPly(parsePgn(SAMPLE_PGN), 0), { nodes: 1, multiPv: 1, priority: "background" })));

  for (const [name, pgn, isPublic] of games) {
    const game = parsePgn(pgn);
    const reference = await analyse(pool, game, REFERENCE);
    console.log(`\n${name}${isPublic ? "" : " (yours: not for the docs)"} · ${game.plies.length} plies`);
    console.log(`  ${REFERENCE.toLocaleString("en-US")} nodes: ${reference.seconds.toFixed(1)} s · ${summary(reference.judgements)}`);
    for (const budget of [REFERENCE, ...BUDGETS]) {
      const analysis = budget === REFERENCE ? reference : await analyse(pool, game, budget);
      const total = totals.get(budget) ?? { seconds: 0, positions: 0, nodes: 0, seriousDiffs: 0, inaccuracyDiffs: 0 };
      total.seconds += analysis.seconds;
      total.positions += analysis.positions.length;
      total.nodes += analysis.nodes;
      totals.set(budget, total);
      if (budget === REFERENCE) continue;

      const diffs: string[] = [];
      let serious = 0;
      let inaccuracies = 0;
      for (const [index, move] of game.plies.entries()) {
        const at = analysis.judgements[index] ?? null;
        const ref = reference.judgements[index] ?? null;
        if (at === ref) continue;
        const worst = Math.max(at ? SEVERITY[at] : 0, ref ? SEVERITY[ref] : 0);
        if (worst >= 2) serious += 1;
        else inaccuracies += 1;
        diffs.push(`${moveLabel(move)} ${label(ref)}→${label(at)}`);
      }
      total.seriousDiffs += serious;
      total.inaccuracyDiffs += inaccuracies;
      const deltas = analysis.positions.flatMap((position, index) => {
        const a = cpOf(position.evaluation);
        const b = cpOf(reference.positions[index]!.evaluation);
        return a === null || b === null ? [] : [Math.abs(a - b)];
      });
      const mean = deltas.reduce((sum, d) => sum + d, 0) / Math.max(1, deltas.length);
      const sameBest = analysis.positions.filter((p, i) => p.bestMove === reference.positions[i]!.bestMove).length;
      console.log(
        `  ${budget.toLocaleString("en-US")} nodes: ${analysis.seconds.toFixed(1)} s · ${summary(analysis.judgements)} · ` +
          `differs on ${serious} mistake/blunder, ${inaccuracies} inaccuracy · eval Δ mean ${(mean / 100).toFixed(2)}, ` +
          `max ${(Math.max(0, ...deltas) / 100).toFixed(2)} · same best move ${sameBest}/${analysis.positions.length}`,
      );
      if (diffs.length > 0) console.log(`    ${diffs.join(", ")}`);
      if (isPublic) {
        rows.push(
          `| ${name} | ${budget.toLocaleString("en-US")} | ${analysis.seconds.toFixed(1)} s | ${serious} | ${inaccuracies} | ${(mean / 100).toFixed(2)} | ${sameBest}/${analysis.positions.length} |`,
        );
      }
    }
  }

  console.log("\nTotals (all games):");
  for (const [budget, total] of [...totals].sort((a, b) => a[0] - b[0])) {
    const nps = total.nodes / total.seconds / POOL_SIZE;
    const perPosition = total.seconds / total.positions;
    console.log(
      `  ${budget.toLocaleString("en-US")} nodes: ${perPosition.toFixed(2)} s per position with ${POOL_SIZE} engines ` +
        `(${Math.round(nps / 1000).toLocaleString("en-US")}k nodes/s per engine) · a 60-move game ≈ ${Math.round(perPosition * 121)} s` +
        (budget === REFERENCE ? "" : ` · differs on ${total.seriousDiffs} mistake/blunder, ${total.inaccuracyDiffs} inaccuracy`),
    );
  }
  console.log("\nMarkdown (public games only):");
  console.log("| Game | Nodes | Time | Mistake/blunder changes | Inaccuracy changes | Mean eval Δ | Same best move |");
  console.log("|---|---|---|---|---|---|---|");
  for (const row of rows) console.log(row);
} finally {
  pool.close();
}
