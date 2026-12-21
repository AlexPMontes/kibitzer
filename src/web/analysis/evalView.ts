import { winPercent, type Evaluation, type Judgement } from "../../shared/classify.ts";

/** Colours of the move marks, as lichess uses them. */
export const JUDGEMENT_COLOR: Record<Judgement, string> = {
  inaccuracy: "#56b4e9",
  mistake: "#e69f00",
  blunder: "#db3031",
};

export const JUDGEMENT_NAME: Record<Judgement, string> = {
  inaccuracy: "Inaccuracy",
  mistake: "Mistake",
  blunder: "Blunder",
};

/**
 * The evaluation bar's number, shown at the end of the side that is better: "1.7", "M3",
 * "1-0", "½-½". `side` says which end (null: equal, shown on White's side).
 */
export function evalBarLabel(evaluation: Evaluation): { readonly text: string; readonly side: "white" | "black" } {
  switch (evaluation.kind) {
    case "mate":
      return { text: `M${Math.abs(evaluation.moves)}`, side: evaluation.moves > 0 ? "white" : "black" };
    case "cp":
      return { text: (Math.abs(evaluation.cp) / 100).toFixed(1), side: evaluation.cp < 0 ? "black" : "white" };
    case "over":
      if (evaluation.winner === null) return { text: "½-½", side: "white" };
      return { text: evaluation.winner === "white" ? "1-0" : "0-1", side: evaluation.winner };
  }
}

/** The evaluation as players write it, from White's point of view: "+1.69", "-0.32", "#-3". */
export function evalText(evaluation: Evaluation): string {
  switch (evaluation.kind) {
    case "mate":
      return `#${evaluation.moves}`;
    case "cp":
      return `${evaluation.cp >= 0 ? "+" : ""}${(evaluation.cp / 100).toFixed(2)}`;
    case "over":
      return evaluation.winner === null ? "½-½" : evaluation.winner === "white" ? "1-0" : "0-1";
  }
}

export interface GraphPoint {
  readonly ply: number;
  readonly x: number;
  readonly y: number;
}

/**
 * Points of the evaluation graph, `width` × `height` pixels: one per analysed position (ply 0 to
 * the last), x by ply and y by White's winning percentage (White better = higher). Positions not
 * analysed yet split the curve into segments.
 */
export function graphSegments(
  evaluations: readonly (Evaluation | null)[],
  width: number,
  height: number,
): GraphPoint[][] {
  const last = Math.max(1, evaluations.length - 1);
  const segments: GraphPoint[][] = [];
  let current: GraphPoint[] = [];
  evaluations.forEach((evaluation, ply) => {
    if (!evaluation) {
      if (current.length > 0) segments.push(current);
      current = [];
      return;
    }
    current.push({ ply, x: (ply / last) * width, y: height * (1 - winPercent(evaluation) / 100) });
  });
  if (current.length > 0) segments.push(current);
  return segments;
}

/** The filled area under a segment, down to the bottom of the graph (SVG path). */
export function areaPath(segment: readonly GraphPoint[], height: number): string {
  const first = segment[0];
  const last = segment[segment.length - 1];
  if (!first || !last) return "";
  // A lone point gets a sliver of width so it stays visible.
  const points = segment.length === 1 ? [first, { ...first, x: first.x + 1 }] : segment;
  const line = points.map((point) => `L${point.x.toFixed(1)},${point.y.toFixed(1)}`).join("");
  return `M${first.x.toFixed(1)},${height}${line}L${points[points.length - 1]!.x.toFixed(1)},${height}Z`;
}

/** The ply under the pointer at `x` pixels in a graph `width` wide with `lastPly` plies. */
export function plyAtX(x: number, width: number, lastPly: number): number {
  if (width <= 0) return 0;
  return Math.min(lastPly, Math.max(0, Math.round((x / width) * lastPly)));
}
