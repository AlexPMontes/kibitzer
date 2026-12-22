import { Chess, type Color as ChessColor, type PieceSymbol, type Square } from "chess.js";

/**
 * Facts about a position that a language model gets wrong when it imagines the board: what attacks
 * what, what is defended, pins, material and what the last move changed. Everything is computed by
 * chess.js from the position, so Claude can explain a move without inventing its tactics.
 *
 * Attacks are geometric: a pinned piece still counts as attacking and defending.
 */
export interface PositionFacts {
  readonly sideToMove: "white" | "black";
  /** "Black is in check from Qh5." or null. */
  readonly check: string | null;
  readonly material: string;
  /** What the move that led here did, or null when there is none (start position, a bare FEN). */
  readonly lastMove: string | null;
  /** Each side's pieces under attack, with their attackers and defenders. */
  readonly attacked: { readonly white: readonly string[]; readonly black: readonly string[] };
  readonly pins: readonly string[];
}

export interface LastMove {
  /** Position before the move. */
  readonly fenBefore: string;
  /** The move in SAN or UCI. */
  readonly move: string;
  /** How to name it: "14.b4". */
  readonly label: string;
}

interface Piece {
  readonly square: Square;
  readonly type: PieceSymbol;
  readonly color: ChessColor;
}

const VALUE: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
const NAME: Record<PieceSymbol, string> = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };
const MATERIAL_ORDER: readonly PieceSymbol[] = ["q", "r", "b", "n", "p"];

const sideName = (color: ChessColor) => (color === "w" ? "White" : "Black");
const other = (color: ChessColor): ChessColor => (color === "w" ? "b" : "w");

/** "Na5", "Kg8", or "pawn b4". */
function pieceLabel(piece: Piece): string {
  return piece.type === "p" ? `pawn ${piece.square}` : `${piece.type.toUpperCase()}${piece.square}`;
}

function piecesOf(chess: Chess): Piece[] {
  return chess.board().flatMap((row) => row.filter((cell) => cell !== null));
}

function pieceAt(chess: Chess, square: Square): Piece {
  const found = chess.get(square);
  if (!found) throw new Error(`No piece on ${square}`);
  return { square, type: found.type, color: found.color };
}

/** Pieces of `color` that attack `square`, cheapest first. */
function attackersOf(chess: Chess, square: Square, color: ChessColor): Piece[] {
  return chess
    .attackers(square, color)
    .map((from) => pieceAt(chess, from))
    .sort((a, b) => VALUE[a.type] - VALUE[b.type]);
}

const list = (pieces: readonly Piece[]) => pieces.map(pieceLabel).join(", ");

/** Lists like "Na5 and Bc5" or "Na5, Bc5 and Rf8". */
function join(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

export function positionFacts(fen: string, last?: LastMove): PositionFacts {
  const chess = new Chess(fen);
  const pieces = piecesOf(chess);
  return {
    sideToMove: chess.turn() === "w" ? "white" : "black",
    check: checkFact(chess, pieces),
    material: materialFact(pieces),
    lastMove: last ? lastMoveFact(last) : null,
    attacked: { white: attackedFacts(chess, pieces, "w"), black: attackedFacts(chess, pieces, "b") },
    pins: pinFacts(chess, pieces),
  };
}

function checkFact(chess: Chess, pieces: readonly Piece[]): string | null {
  if (!chess.inCheck()) return null;
  const color = chess.turn();
  const king = pieces.find((piece) => piece.type === "k" && piece.color === color)!;
  const checkers = attackersOf(chess, king.square, other(color));
  const mate = chess.isCheckmate() ? " It is checkmate." : "";
  return `${sideName(color)} is in check from ${join(checkers.map(pieceLabel))}.${mate}`;
}

function materialFact(pieces: readonly Piece[]): string {
  const count = (color: ChessColor, type: PieceSymbol) =>
    pieces.filter((piece) => piece.color === color && piece.type === type).length;
  const side = (color: ChessColor) => {
    const parts = MATERIAL_ORDER.flatMap((type) => {
      const n = count(color, type);
      if (n === 0) return [];
      return [`${n > 1 ? n : ""}${type === "p" ? "P" : type.toUpperCase()}`];
    });
    const points = MATERIAL_ORDER.reduce((sum, type) => sum + count(color, type) * VALUE[type], 0);
    return { text: `${sideName(color)} ${parts.join(" ") || "king only"} (${points})`, points };
  };
  const white = side("w");
  const black = side("b");
  const extras = (color: ChessColor) =>
    MATERIAL_ORDER.flatMap((type) => {
      const n = count(color, type) - count(other(color), type);
      if (n <= 0) return [];
      return [n === 1 ? `an extra ${NAME[type]}` : `${n} extra ${NAME[type]}s`];
    });
  const whiteExtras = extras("w");
  const blackExtras = extras("b");
  const difference = white.points - black.points;
  let balance =
    difference === 0
      ? "Material is equal"
      : `${difference > 0 ? "White" : "Black"} is ahead by ${Math.abs(difference)} point${Math.abs(difference) === 1 ? "" : "s"}`;
  if (whiteExtras.length > 0 || blackExtras.length > 0) {
    const has = (color: ChessColor, items: string[]) =>
      items.length > 0 ? [`${sideName(color)} has ${join(items)}`] : [];
    balance += ` (${[...has("w", whiteExtras), ...has("b", blackExtras)].join("; ")})`;
  }
  return `${white.text}, ${black.text}. ${balance}.`;
}

/** How exposed a piece is: who attacks and defends it, and whether it hangs. */
function exposure(chess: Chess, piece: Piece): { attackers: Piece[]; defenders: Piece[]; text: string } {
  const attackers = attackersOf(chess, piece.square, other(piece.color));
  const defenders = attackersOf(chess, piece.square, piece.color);
  const parts = [`attacked by ${list(attackers)}`];
  parts.push(defenders.length > 0 ? `defended by ${list(defenders)}` : "not defended");
  if (attackers.length > 0) {
    if (defenders.length === 0) {
      // With its side to move, a hanging piece can still be saved; otherwise it is lost for nothing.
      parts.push(
        chess.turn() === piece.color
          ? `hanging, but ${sideName(piece.color)} is to move and can still save it`
          : "hanging: it can be taken for free",
      );
    } else if (VALUE[attackers[0]!.type] < VALUE[piece.type]) parts.push("attacked by a cheaper piece");
  }
  return { attackers, defenders, text: `${pieceLabel(piece)}: ${parts.join("; ")}` };
}

/**
 * A side's attacked pieces: every piece but the king (check says that), and pawns only when they are
 * not defended, to keep the list short.
 */
function attackedFacts(chess: Chess, pieces: readonly Piece[], color: ChessColor): string[] {
  return pieces.flatMap((piece) => {
    if (piece.color !== color || piece.type === "k") return [];
    const { attackers, defenders, text } = exposure(chess, piece);
    if (attackers.length === 0) return [];
    if (piece.type === "p" && defenders.length > 0) return [];
    return [text];
  });
}

const DIRECTIONS: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

function offset(square: Square, file: number, rank: number): Square | null {
  const f = square.charCodeAt(0) - 97 + file;
  const r = Number(square[1]) + rank;
  if (f < 0 || f > 7 || r < 1 || r > 8) return null;
  return `${String.fromCharCode(97 + f)}${r}` as Square;
}

/**
 * Pins against a king (the pinned piece cannot leave the line) or a queen (leaving the line exposes
 * the queen to a cheaper piece).
 */
function pinFacts(chess: Chess, pieces: readonly Piece[]): string[] {
  const facts: string[] = [];
  for (const target of pieces) {
    if (target.type !== "k" && target.type !== "q") continue;
    for (const [file, rank] of DIRECTIONS) {
      const diagonal = file !== 0 && rank !== 0;
      let pinned: Piece | null = null;
      for (let square = offset(target.square, file, rank); square; square = offset(square, file, rank)) {
        const found = chess.get(square);
        if (!found) continue;
        const piece: Piece = { square, type: found.type, color: found.color };
        if (!pinned) {
          if (piece.color !== target.color || piece.type === "k") break;
          pinned = piece;
          continue;
        }
        const slides = piece.type === "q" || piece.type === (diagonal ? "b" : "r");
        const pins = piece.color !== target.color && slides && (target.type === "k" || piece.type !== "q");
        if (pins) {
          const consequence =
            target.type === "k" ? "it cannot move off that line" : "if it moves, the queen can be taken";
          facts.push(
            `${sideName(target.color)}'s ${pieceLabel(pinned)} is pinned to its ${target.type === "k" ? "king" : "queen"} ` +
              `on ${target.square} by ${sideName(piece.color)}'s ${pieceLabel(piece)}: ${consequence}.`,
          );
        }
        break;
      }
    }
  }
  return facts;
}

function lastMoveFact(last: LastMove): string {
  const before = new Chess(last.fenBefore);
  const move = new Chess(last.fenBefore).move(toMoveInput(last.move));
  const after = new Chess(move.after);
  const mover = move.color;
  const moved = pieceAt(after, move.to);
  const parts = [`${last.label}: ${NAME[move.piece]} ${move.from} to ${move.to}`];
  if (move.captured)
    parts.push(
      `captures the ${NAME[move.captured]} on ${move.isEnPassant() ? `${move.to[0]}${move.from[1]}` : move.to}`,
    );
  if (move.promotion) parts.push(`promotes to a ${NAME[move.promotion]}`);
  if (move.isKingsideCastle() || move.isQueensideCastle()) parts.push("castles");

  const enemies = piecesOf(after).filter((piece) => piece.color !== mover);
  const king = enemies.find((piece) => piece.type === "k");
  const checksFrom = king ? after.attackers(king.square, mover) : [];
  if (checksFrom.includes(move.to)) parts.push("gives check");

  // Enemy pieces the moved piece now hits. Pawns only count when nobody defends them.
  const hits = enemies.filter((piece) => {
    if (piece.type === "k" || !after.attackers(piece.square, mover).includes(move.to)) return false;
    return piece.type !== "p" || after.attackers(piece.square, piece.color).length === 0;
  });
  const describeTarget = (piece: Piece) => {
    const defended = after.attackers(piece.square, piece.color).length > 0;
    if (!defended) return `${pieceLabel(piece)} (not defended)`;
    if (VALUE[piece.type] > VALUE[moved.type]) return `${pieceLabel(piece)} (worth more than the ${NAME[moved.type]})`;
    return `${pieceLabel(piece)} (defended)`;
  };
  // Targets it already hit from its old square are not new: "8...Bh5" keeps the pin it had on g4.
  const hadBefore = (piece: Piece) =>
    before.get(piece.square)?.color === piece.color && before.attackers(piece.square, mover).includes(move.from);
  const fresh = hits.filter((piece) => !hadBefore(piece));
  const kept = hits.filter(hadBefore);
  if (fresh.length > 0) parts.push(`the ${NAME[moved.type]} now attacks ${join(fresh.map(describeTarget))}`);
  if (kept.length > 0) parts.push(`it still attacks ${join(kept.map(describeTarget))}, as before the move`);
  if (hits.length === 0 && !checksFrom.includes(move.to)) {
    parts.push(`from ${move.to} the ${NAME[moved.type]} attacks no enemy piece and no undefended pawn`);
  }
  // Fork targets are pieces: attacking two loose pawns is not a fork worth the name.
  const forked = hits.filter(
    (piece) =>
      (piece.type !== "p" && after.attackers(piece.square, piece.color).length === 0) ||
      VALUE[piece.type] > VALUE[moved.type],
  );
  // A fork needs the forking piece to survive: one that can just be taken (for free, or by a cheaper
  // piece) is not one.
  const { attackers: threats, defenders: guards } = exposure(after, moved);
  const survives = threats.length === 0 || (guards.length > 0 && VALUE[threats[0]!.type] >= VALUE[moved.type]);
  if (survives && !after.isCheckmate() && forked.length + (checksFrom.includes(move.to) ? 1 : 0) >= 2) {
    parts.push("so it is a fork: it attacks two targets at once");
  }

  // Attacks by other pieces that the move opened (discovered attacks and checks). Castling moves the
  // rook too, so its new attacks are not discoveries.
  const movedSquares = new Set<Square>([move.to]);
  if (move.isKingsideCastle() || move.isQueensideCastle()) {
    movedSquares.add(offset(move.to, move.isKingsideCastle() ? -1 : 1, 0)!);
  }
  const discovered: string[] = [];
  for (const piece of enemies) {
    if (piece.type === "p") continue;
    const opened = after
      .attackers(piece.square, mover)
      .filter((square) => !movedSquares.has(square) && !before.attackers(piece.square, mover).includes(square));
    for (const square of opened) {
      const attacker = pieceAt(after, square);
      discovered.push(
        piece.type === "k"
          ? `a discovered check by ${pieceLabel(attacker)}`
          : `a discovered attack by ${pieceLabel(attacker)} on ${pieceLabel(piece)}`,
      );
    }
  }
  if (discovered.length > 0) parts.push(`it opens ${join(discovered)}`);

  if (after.isCheckmate()) parts.push("checkmate");
  return `${parts.join("; ")}.`;
}

const UCI_MOVE = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/;

function toMoveInput(move: string): string | { from: string; to: string; promotion?: string } {
  const uci = UCI_MOVE.exec(move);
  if (!uci) return move;
  const [, from = "", to = "", promotion] = uci;
  return promotion ? { from, to, promotion } : { from, to };
}
