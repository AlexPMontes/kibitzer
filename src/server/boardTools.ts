import { Chess } from "chess.js";
import { positionFacts, type LastMove, type PositionFacts } from "../shared/boardFacts.ts";
import { annotateGame, type MoveAnnotation } from "../shared/annotate.ts";
import { formatSeconds, moveClocks } from "../shared/clock.ts";
import { JUDGEMENT_SYMBOL, type Judgement } from "../shared/classify.ts";
import { clampPly, fenAtPly, moveLabel, uciToSan, type Color, type Game } from "../shared/game.ts";
import type { BoardStore } from "./boardStore.ts";
import { variationText } from "../shared/variation.ts";
import type { PositionAnalysis } from "../shared/protocol.ts";
import {
  EVALUATE_NODES,
  formatEvaluation,
  gameOverIn,
  numberedLine,
  playMoves,
  presentLines,
  PV_PLIES,
  searchLines,
  type EngineLine,
} from "./engine/evaluate.ts";
import type { EnginePool } from "./engine/pool.ts";
import type { ChessToolHandlers, PositionInfo, PositionInput } from "./mcp/tools.ts";

const STANDARD_START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

/** Headers worth showing to Claude, in this order. */
const CONTEXT_HEADERS = [
  "White",
  "Black",
  "WhiteElo",
  "BlackElo",
  "Result",
  "Event",
  "Site",
  "Date",
  "TimeControl",
  "ECO",
  "Opening",
  "Termination",
];

/**
 * The variation on the board in words, for Claude: "23...Kh7 24.Rg1 Rg8, from ply 45 (instead of
 * 23...Rf7); the board shows its move 2 of 3, 24.Rg1".
 */
export function variationDescription(board: BoardStore): string | null {
  const { view } = board;
  if (!view.variation) return null;
  const { moves, index } = view.variation;
  const fromPly = moves[0]!.ply - 1;
  const replaced = board.game.plies[fromPly];
  const instead = replaced ? ` (instead of ${moveLabel(replaced)})` : " (after the game's last move)";
  return `${variationText(moves)}, from ply ${fromPly}${instead}; the board shows its move ${index} of ${moves.length}, ${moveLabel(moves[index - 1]!)}`;
}

export function positionInfo(board: BoardStore): PositionInfo {
  const { ply, arrows } = board.state;
  const { fen, move } = board.view;
  return {
    ply,
    move: move ? moveLabel(move) : null,
    variation: variationDescription(board),
    fen,
    sideToMove: fen.split(" ")[1] === "b" ? "black" : "white",
    arrows,
    lastPly: board.game.plies.length,
  };
}

/** What the game context knows beyond the PGN. */
export interface GameContextSource {
  /** The side the user played, if known: their moves are marked "you". */
  readonly side: () => Color | null;
  /** The game analysis so far: index ply is the position after that ply (0 is the start). */
  readonly analysis: () => readonly (PositionAnalysis | null)[];
  /** Node budget of the analysis, as shown to Claude. */
  readonly nodes?: number;
}

const READING_GUIDE = [
  "Each move line: ply, move, who played it, Stockfish's eval after the move, then marks.",
  "eval is from White's point of view: + is good for White, - is good for Black; #3 means White mates in 3, #-3 Black mates in 3.",
  "What a move changed is its eval minus the eval on the line just above it (the position before that move), not any earlier line.",
  "Marks: \"top\" = the engine's first choice; ?! inaccuracy, ? mistake, ?? blunder (lichess rules: how much the move lowered the mover's winning chances).",
  '"best X" belongs to the marked move on the same line: X is what that same player should have played instead (the engine\'s first choice), which would have kept the eval of the line above.',
];

const CLOCK_GUIDE =
  '"clock 3:46 (3.5s)" at the end of a move line: that player had 3:46 left after the move, and the move took them 3.5 seconds.';

/**
 * Text form of the game for Claude: headers, then one line per move with Stockfish's annotation
 * ("ply 46: 23...Rf7 you 0.00 ?? best Kh7"), compact so a long game stays small.
 */
export function gameContextText(board: BoardStore, source?: GameContextSource): string {
  const { game } = board;
  const { headers, plies, startFen } = game;
  const side = source?.side() ?? null;
  const lines = CONTEXT_HEADERS.flatMap((key) => {
    const value = headers[key];
    if (!value || value === "?" || value === "????.??.??") return [];
    const isUser = (key === "White" && side === "white") || (key === "Black" && side === "black");
    return [`${key}: ${value}${isUser ? " (the user)" : ""}`];
  });
  if (startFen !== STANDARD_START_FEN) lines.push(`Start position (ply 0): ${startFen}`);

  const positions = source?.analysis() ?? [];
  const analysed = positions.filter((position) => position !== null).length;
  const annotations = annotateGame(game, positions);
  if (source) {
    const nodes = (source.nodes ?? EVALUATE_NODES).toLocaleString("en-US");
    const total = plies.length + 1;
    lines.push(
      "",
      analysed === total
        ? `Stockfish 19 lite analysed every position (${nodes} nodes each).`
        : `Stockfish 19 lite is analysing the game (${nodes} nodes per position): ${analysed} of ${total} positions done. Moves without an eval are pending; call get_game_context again later, or evaluate_position now.`,
      ...READING_GUIDE,
    );
    lines.push(
      side
        ? `"you" marks the user's moves, "opp" their opponent's.`
        : "The app does not know which side the user played.",
    );
    lines.push(errorCounts(game, annotations, side, analysed === total));
  }

  const clocks = moveClocks(game);
  if (clocks.some((clock) => clock !== null)) lines.push(CLOCK_GUIDE);

  lines.push("", `Moves (${plies.length} plies; ply 0 is the start position):`);
  for (const move of plies) {
    const parts = [`ply ${move.ply}: ${moveLabel(move)}`];
    if (source) {
      const note = annotations[move.ply - 1]!;
      if (side) parts.push(move.color === side ? "you" : "opp");
      if (note.eval) parts.push(formatEvaluation(note.eval));
      if (note.top) parts.push("top");
      if (note.judgement) parts.push(JUDGEMENT_SYMBOL[note.judgement]);
      if (note.best) parts.push(`best ${uciToSan(fenAtPly(game, move.ply - 1), note.best)}`);
    }
    const clock = clocks[move.ply - 1];
    if (clock) {
      parts.push(`clock ${formatSeconds(clock.left)}${clock.spent === null ? "" : ` (${formatSeconds(clock.spent)})`}`);
    }
    lines.push(parts.join(" "));
  }
  return lines.join("\n");
}

/** "Errors: you (Black) 2 ?!, 1 ?, 0 ??; opponent (White) 1 ?!, 0 ?, 1 ??." */
export function errorCounts(
  game: Game,
  annotations: readonly MoveAnnotation[],
  side: Color | null,
  done: boolean,
): string {
  const count = (color: Color) => {
    const judged = annotations.filter((note, index) => game.plies[index]!.color === color && note.judgement);
    const of = (judgement: Judgement) => judged.filter((note) => note.judgement === judgement).length;
    return `${of("inaccuracy")} ?!, ${of("mistake")} ?, ${of("blunder")} ??`;
  };
  const title = done ? "Errors" : "Errors so far";
  if (!side) return `${title}: White ${count("white")}; Black ${count("black")}.`;
  const opponent: Color = side === "white" ? "black" : "white";
  const name = (color: Color) => (color === "white" ? "White" : "Black");
  return `${title}: you (${name(side)}) ${count(side)}; opponent (${name(opponent)}) ${count(opponent)}.`;
}

export interface EngineAccess {
  readonly pool: EnginePool;
  /** Overrides the node budget (tests use a small one). */
  readonly nodes?: number;
  /**
   * The game analysis's result for a position, if it has one. It was searched exactly as
   * evaluate_position would (same budget, one line), so it is reused instead of searching again.
   */
  readonly known?: (fen: string) => PositionAnalysis | null;
  /** Keeps a one-line result evaluate_position had to search, so the evaluation bar shows the same. */
  readonly remember?: (fen: string, position: PositionAnalysis) => void;
}

interface ResolvedPosition {
  /** Where the position comes from, in words: "after 9.Bg5 (ply 17), then 9...Qb4". */
  readonly description: string;
  /** Position before `moves`. */
  readonly startFen: string;
  /** Position to look at, after `moves`. */
  readonly fen: string;
  /** The move that led to `fen`, when there is one. */
  readonly last: LastMove | null;
}

function resolvePosition(board: BoardStore, input: PositionInput): ResolvedPosition {
  if (input.fen !== undefined && input.ply !== undefined) throw new Error("Give either ply or fen, not both.");
  let startFen: string;
  let description: string;
  let last: LastMove | null = null;
  if (input.fen !== undefined) {
    try {
      startFen = new Chess(input.fen).fen();
    } catch (error) {
      throw new Error(`Invalid FEN: ${(error as Error).message}`);
    }
    description = "the given FEN";
  } else if (input.ply === undefined && board.view.variation) {
    const { moves, index } = board.view.variation;
    const move = moves[index - 1]!;
    startFen = board.view.fen;
    description = `the position the user is viewing, in the variation ${variationDescription(board)}`;
    const fenBefore = index > 1 ? moves[index - 2]!.fen : fenAtPly(board.game, moves[0]!.ply - 1);
    last = { fenBefore, move: move.uci, label: moveLabel(move) };
  } else {
    const ply = clampPly(board.game, input.ply ?? board.state.ply);
    const move = board.game.plies[ply - 1];
    startFen = fenAtPly(board.game, ply);
    description = move ? `after ${moveLabel(move)} (ply ${ply})` : "the starting position (ply 0)";
    if (move) last = { fenBefore: fenAtPly(board.game, ply - 1), move: move.uci, label: moveLabel(move) };
    if (input.ply === undefined) description += ", the position the user is viewing";
  }
  const moves = input.moves ?? [];
  const fen = playMoves(startFen, moves);
  if (moves.length > 0) {
    description += `, then ${numberedLine(startFen, moves)}`;
    const fenBefore = playMoves(startFen, moves.slice(0, -1));
    last = { fenBefore, move: moves.at(-1)!, label: numberedLine(fenBefore, moves.slice(-1)) };
  }
  return { description, startFen, fen, last };
}

function factsOf(position: ResolvedPosition): PositionFacts {
  return positionFacts(position.fen, position.last ?? undefined);
}

/** What the board shows plus its facts, so Claude has them whenever it looks at a position. */
function withFacts(board: BoardStore) {
  return { ...positionInfo(board), boardFacts: factsOf(resolvePosition(board, {})) };
}

/** MCP tool handlers that read and drive the server-side board and query Stockfish. */
export function createBoardToolHandlers(
  board: BoardStore,
  engine: EngineAccess,
  context?: GameContextSource,
): ChessToolHandlers {
  return {
    async evaluatePosition(input) {
      const position = resolvePosition(board, input);
      const boardFacts = factsOf(position);
      const over = gameOverIn(position.fen);
      if (over) return { position: position.description, ...over, boardFacts };
      const nodes = engine.nodes ?? EVALUATE_NODES;
      const search = (lines: number) =>
        searchLines(engine.pool, position.fen, { lines, ...(engine.nodes === undefined ? {} : { nodes }) });

      // The first line is always the one-line evaluation, the number the evaluation bar shows: a
      // multi-line search can score the same best move a little differently.
      const known = engine.known?.(position.fen);
      let first: EngineLine;
      if (known && known.eval.kind !== "over") {
        first = { evaluation: known.eval, pv: known.pv };
      } else {
        const [line] = await search(1);
        if (!line) throw new Error("Stockfish returned no line");
        first = line;
        const pv = line.pv.slice(0, PV_PLIES);
        engine.remember?.(position.fen, { eval: line.evaluation, best: pv[0] ?? null, pv });
      }
      const lines = [first];
      const wanted = input.lines ?? 1;
      if (wanted > 1) {
        const others = (await search(wanted)).filter((line) => line.pv[0] !== first.pv[0]);
        lines.push(...others.slice(0, wanted - 1));
      }
      return { position: position.description, ...presentLines(position.fen, lines, nodes), boardFacts };
    },
    describePosition(input) {
      const position = resolvePosition(board, input);
      return { position: position.description, ...factsOf(position) };
    },
    isLegalMove(input) {
      const position = resolvePosition(board, input);
      const chess = new Chess(position.fen);
      try {
        const move = chess.move(input.move);
        return { legal: true, position: position.description, san: move.san, fenAfter: chess.fen() };
      } catch {
        return { legal: false, position: position.description, legalMoves: chess.moves() };
      }
    },
    goToMove(ply) {
      board.navigate(ply, null);
      return withFacts(board);
    },
    showVariation(fromPly, moves) {
      board.showVariation(fromPly, moves, null);
      return withFacts(board);
    },
    drawArrows(arrows) {
      board.setArrows(arrows);
      return positionInfo(board);
    },
    clearArrows() {
      board.setArrows([]);
      return positionInfo(board);
    },
    getCurrentPosition: () => withFacts(board),
    getGameContext: () => gameContextText(board, context),
  };
}
