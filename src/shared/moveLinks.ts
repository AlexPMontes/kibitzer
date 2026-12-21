import { moveLabel, type Game } from "./game.ts";

/**
 * Claude marks every game move it mentions as `[[<ply>: <SAN>]]`, e.g. `[[23: O-O-O]]`. The chat
 * turns each marker into a link to that ply, but only after checking that the move really was
 * played at that ply: a wrong ply or an invented move is shown as unverified, never as a link.
 */

export interface MoveMarker {
  /** Range in the original text, including a move number written just before the marker. */
  readonly start: number;
  readonly end: number;
  readonly ply: number;
  /** True when the game's move at `ply` is the SAN inside the marker. */
  readonly verified: boolean;
  /** What to show: "16.Qb8+" when verified, otherwise the marker's text as written. */
  readonly label: string;
}

// Optional "16." / "16..." written before the marker, then [[ply: SAN]].
const MARKER = /(?:(\d+)\.(?:\.\.)?\s*)?\[\[\s*(\d+)\s*:\s*([^[\]\n]{1,30}?)\s*\]\]/g;

/** "16...Nxb8!" or "...Nxb8" → "Nxb8": no move number, dots, annotations, or check signs. */
function normalizeSan(san: string): string {
  return san
    .trim()
    .replace(/^\d*\.+\s*/, "")
    .replace(/[+#!?]+$/, "")
    .replace(/0/g, "O");
}

export function findMoveMarkers(text: string, game: Game): MoveMarker[] {
  const markers: MoveMarker[] = [];
  for (const match of text.matchAll(MARKER)) {
    const [whole, number, plyText = "", san = ""] = match;
    const ply = Number(plyText);
    const move = ply >= 1 ? game.plies[ply - 1] : undefined;
    const verified = move !== undefined && normalizeSan(move.san) === normalizeSan(san);
    // Drop a move number written before the marker only if it is the move's own number;
    // the verified label already includes it.
    const keepsPrefix = number !== undefined && !(verified && Number(number) === move.moveNumber);
    const prefixLength = keepsPrefix ? whole.indexOf("[[") : 0;
    markers.push({
      start: match.index + prefixLength,
      end: match.index + whole.length,
      ply,
      verified,
      label: verified ? moveLabel(move) : san.trim(),
    });
  }
  return markers;
}

/** Characters that could change the Markdown inside a link label. */
function escapeMarkdown(text: string): string {
  return text.replace(/[\\`*_[\]<>]/g, "\\$&");
}

export const MOVE_LINK_PREFIX = "#ply-";
export const UNVERIFIED_MOVE_HREF = "#unverified-move";

/**
 * Rewrites the markers as Markdown links (`[16.Qb8+](#ply-31)`), which the chat renders as move
 * buttons. While a reply is still streaming, an unfinished marker at the end is hidden.
 */
export function moveMarkersToMarkdown(text: string, game: Game, streaming = false): string {
  const source = streaming ? text.replace(/\[\[[^[\]\n]*\]?$/, "") : text;
  let result = "";
  let cursor = 0;
  for (const marker of findMoveMarkers(source, game)) {
    const href = marker.verified ? `${MOVE_LINK_PREFIX}${marker.ply}` : UNVERIFIED_MOVE_HREF;
    result += `${source.slice(cursor, marker.start)}[${escapeMarkdown(marker.label)}](${href})`;
    cursor = marker.end;
  }
  return result + source.slice(cursor);
}
