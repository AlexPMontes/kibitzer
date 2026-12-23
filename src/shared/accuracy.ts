import { winPercent, type Evaluation } from "./classify.ts";
import type { Color } from "./game.ts";

/**
 * How accurately each player played, from 0 to 100, following lichess (lila, modules/analyse
 * AccuracyPercent.scala): each move by the winning chances it lost, and moves in the critical
 * parts of the game weighing more.
 */

/** Accuracy of a move, from the mover's winning chances (0-100) before and after it. */
export function moveAccuracy(before: number, after: number): number {
  if (after >= before) return 100;
  const raw = 103.1668100711649 * Math.exp(-0.04354415386753951 * (before - after)) - 3.166924740191411;
  // The point added is lichess's: the engine's evaluations are not exact either.
  return Math.min(100, Math.max(0, raw + 1));
}

function standardDeviation(values: readonly number[]): number {
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length);
}

/**
 * Both players' accuracy in a whole analysed game: `evaluations[ply]` is the position after `ply`,
 * and `first` whoever moves first. Null for a player without moves.
 */
export function gameAccuracy(
  evaluations: readonly Evaluation[],
  first: Color = "white",
): Readonly<Record<Color, number | null>> {
  const chances = evaluations.map(winPercent);
  const moves = chances.length - 1;
  const size = Math.min(8, Math.max(2, Math.floor(moves / 10)));
  const played: Record<Color, { accuracy: number; weight: number }[]> = { white: [], black: [] };
  for (let ply = 1; ply <= moves; ply++) {
    const color: Color = (ply % 2 === 1) === (first === "white") ? "white" : "black";
    const chancesOf = (value: number) => (color === "white" ? value : 100 - value);
    // How much the game swung around this move. The first moves share the first window.
    const start = Math.max(0, ply + 1 - size);
    const swing = standardDeviation(chances.slice(start, start + size));
    played[color].push({
      accuracy: moveAccuracy(chancesOf(chances[ply - 1]!), chancesOf(chances[ply]!)),
      weight: Math.min(12, Math.max(0.5, swing)),
    });
  }
  const total = (list: readonly { accuracy: number; weight: number }[]) => {
    if (list.length === 0) return null;
    const weights = list.reduce((sum, { weight }) => sum + weight, 0);
    const weighted = list.reduce((sum, { accuracy, weight }) => sum + accuracy * weight, 0) / weights;
    const harmonic = list.length / list.reduce((sum, { accuracy }) => sum + 1 / Math.max(1, accuracy), 0);
    return (weighted + harmonic) / 2;
  };
  return { white: total(played.white), black: total(played.black) };
}
