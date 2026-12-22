/**
 * Writes site/src/game.json: the game the landing page plays, with the evaluations and marks the
 * app itself would give it (same Stockfish, same node budget). Run it again if either changes.
 *
 *   npm run site:game
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Chess } from "chess.js";
import { overPosition } from "../src/server/analysis/gameAnalysis.ts";
import { formatEvaluation, searchLines } from "../src/server/engine/evaluate.ts";
import { DEFAULT_HASH_MB, EnginePool } from "../src/server/engine/pool.ts";
import { annotateGame, type AnalysedPosition } from "../src/shared/annotate.ts";
import { winPercent } from "../src/shared/classify.ts";
import { parsePgn } from "../src/shared/game.ts";
import { SAMPLE_PGN } from "../src/shared/samplePgn.ts";

/** The position the page stops at (after 9...b5) and what it shows instead: the line Claude played there. */
const MISTAKE_PLY = 18;
const INSTEAD = ["Na6", "Bxa6", "bxa6", "O-O", "Qb4"];

const pool = new EnginePool({ size: 2, hashMb: DEFAULT_HASH_MB });

async function analyse(fen: string): Promise<AnalysedPosition> {
  const over = overPosition(fen);
  if (over) return over;
  const [line] = await searchLines(pool, fen);
  if (!line) throw new Error(`No line for ${fen}`);
  return { eval: line.evaluation, best: line.pv[0] ?? null };
}

function describe(fen: string, position: AnalysedPosition) {
  return {
    fen: fen.split(" ")[0]!,
    eval: formatEvaluation(position.eval),
    white: Math.round(winPercent(position.eval)),
  };
}

const game = parsePgn(SAMPLE_PGN);
const fens = [game.startFen, ...game.plies.map((ply) => ply.fen)];
const positions = await Promise.all(fens.map(analyse));
const notes = annotateGame(game, positions);

const chess = new Chess(fens[MISTAKE_PLY - 1]);
const instead = [];
for (const san of INSTEAD) {
  const move = chess.move(san);
  instead.push({ san: move.san, ...describe(move.after, await analyse(move.after)) });
}
const best = positions[MISTAKE_PLY - 1]!.best;
const shown = new Chess(fens[MISTAKE_PLY - 1]).move(INSTEAD[0]!);
if (best !== shown.lan) throw new Error(`Stockfish now prefers ${best}, not ${shown.lan}: change the page`);

const data = {
  start: describe(fens[0]!, positions[0]!),
  moves: game.plies.map((ply, index) => ({
    san: ply.san,
    ...describe(ply.fen, positions[index + 1]!),
    mark: notes[index]!.judgement,
  })),
  mistakePly: MISTAKE_PLY,
  instead,
};
await writeFile(join(import.meta.dirname, "../site/src/game.json"), `${JSON.stringify(data, null, 1)}\n`);
console.log(
  data.moves.map((move, i) => `${i + 1} ${move.san} ${move.eval} ${move.white}% ${move.mark ?? ""}`).join("\n"),
);
console.log(instead);
process.exit(0);
