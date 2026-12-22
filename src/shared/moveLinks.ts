import { moveLabel, type Game, type GamePly } from "./game.ts";
import { playVariation } from "./variation.ts";

/**
 * Claude marks every game move it mentions as `[[<ply>: <SAN>]]`, e.g. `[[23: O-O-O]]`. The chat
 * turns each marker into a link to that ply, but only after checking that the move really was
 * played at that ply: a wrong ply or an invented move is shown as unverified, never as a link.
 *
 * A move that could have been played instead of the one at a ply is `[[alt <ply>: <SAN>]]`. If it is
 * legal there, it becomes a link that shows it on the board as a variation.
 */

export interface MoveMarker {
  /** Range in the original text, including a move number written just before the marker. */
  readonly start: number;
  readonly end: number;
  readonly ply: number;
  /** True when the game's move at `ply` is the SAN inside the marker. */
  readonly verified: boolean;
  /** The move to show as a variation, when the marker is not a move of the game but is legal there. */
  readonly alternative: GamePly | null;
  /** What to show: "16.Qb8+" when verified or an alternative, otherwise the marker's text as written. */
  readonly label: string;
}

// Optional "16." / "16..." written before the marker, then [[ply: SAN]] or [[alt ply: SAN]].
const MARKER = /(?:(\d+)\.(?:\.\.)?\s*)?\[\[\s*(?:alt\s+)?(\d+)\s*:\s*([^[\]\n]{1,30}?)\s*\]\]/g;

/** "16...Nxb8!" or "...Nxb8" → "Nxb8": no move number, dots, annotations, or check signs. */
function normalizeSan(san: string): string {
  return san
    .trim()
    .replace(/^\d*\.+\s*/, "")
    .replace(/[+#!?]+$/, "")
    .replace(/0/g, "O");
}

/**
 * `san` played instead of the game's move at `ply`, or null if it is not legal there. The word "alt"
 * is not required: Claude sometimes forgets it, and the link says that the move was not played.
 */
function alternativeAt(game: Game, ply: number, san: string): GamePly | null {
  if (ply < 1 || ply > game.plies.length + 1) return null;
  try {
    return playVariation(game, ply - 1, [normalizeSan(san)])[0] ?? null;
  } catch {
    return null;
  }
}

export function findMoveMarkers(text: string, game: Game): MoveMarker[] {
  const markers: MoveMarker[] = [];
  for (const match of text.matchAll(MARKER)) {
    const [whole, number, plyText = "", san = ""] = match;
    const ply = Number(plyText);
    const move = ply >= 1 ? game.plies[ply - 1] : undefined;
    const verified = move !== undefined && normalizeSan(move.san) === normalizeSan(san);
    const alternative = verified ? null : alternativeAt(game, ply, san);
    const shown = verified ? move : alternative;
    // Drop a move number written before the marker only if it is the move's own number;
    // the label already includes it.
    const keepsPrefix = number !== undefined && Number(number) !== shown?.moveNumber;
    const prefixLength = keepsPrefix ? whole.indexOf("[[") : 0;
    markers.push({
      start: match.index + prefixLength,
      end: match.index + whole.length,
      ply,
      verified,
      alternative,
      label: shown ? moveLabel(shown) : san.trim(),
    });
  }
  return markers;
}

/** Characters that could change the Markdown inside a link label. */
function escapeMarkdown(text: string): string {
  return text.replace(/[\\`*_[\]<>]/g, "\\$&");
}

export const MOVE_LINK_PREFIX = "#ply-";
/** Followed by the ply it replaces and the move in UCI: "#alt-42-d6d3". */
const ALTERNATIVE_LINK = /^#alt-(\d+)-([a-h][1-8][a-h][1-8][qrbn]?)$/;
export const UNVERIFIED_MOVE_HREF = "#unverified-move";

/** What an alternative's link points to, or null if `href` is not one. */
export function parseAlternativeLink(href: string): { readonly ply: number; readonly uci: string } | null {
  const match = ALTERNATIVE_LINK.exec(href);
  return match ? { ply: Number(match[1]), uci: match[2]! } : null;
}

/**
 * Rewrites the markers as Markdown links (`[16.Qb8+](#ply-31)`), which the chat renders as move
 * buttons. While a reply is still streaming, an unfinished marker at the end is hidden.
 */
export function moveMarkersToMarkdown(text: string, game: Game, streaming = false): string {
  const source = streaming ? text.replace(/\[\[[^[\]\n]*\]?$/, "") : text;
  let result = "";
  let cursor = 0;
  for (const marker of findMoveMarkers(source, game)) {
    const { alternative } = marker;
    const href = marker.verified
      ? `${MOVE_LINK_PREFIX}${marker.ply}`
      : alternative
        ? `#alt-${alternative.ply}-${alternative.uci}`
        : UNVERIFIED_MOVE_HREF;
    result += `${source.slice(cursor, marker.start)}[${escapeMarkdown(marker.label)}](${href})`;
    cursor = marker.end;
  }
  return result + source.slice(cursor);
}
