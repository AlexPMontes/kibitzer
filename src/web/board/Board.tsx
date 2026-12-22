import { useEffect, useRef } from "react";
import { Chessground } from "@lichess-org/chessground";
import type { Api } from "@lichess-org/chessground/api";
import type { DrawShape } from "@lichess-org/chessground/draw";
import type { Key } from "@lichess-org/chessground/types";
import type { Color } from "../../shared/game.ts";
import type { Arrow } from "../../shared/protocol.ts";
import styles from "./Board.module.css";

/** Stockfish's verdict on the move shown, drawn on the corner of the square it went to. */
export interface SquareBadge {
  readonly square: string;
  /** "?!", "?" or "??". */
  readonly symbol: string;
  readonly color: string;
}

export interface BoardProps {
  readonly fen: string;
  readonly lastMove: readonly [string, string] | null;
  readonly orientation: Color;
  readonly check: boolean;
  readonly badge: SquareBadge | null;
  /** Arrows to draw; the user cannot draw on this board. */
  readonly arrows: readonly Arrow[];
  /**
   * The moves the user may play here (from square to destination squares), or null for a board
   * that only shows. A move goes to `onMove`; if that returns false the piece goes back.
   */
  readonly moves: ReadonlyMap<string, readonly string[]> | null;
  readonly onMove: (from: string, to: string) => boolean;
}

/** Drawn in a square of 100 by 100. */
function badgeSvg({ symbol, color }: SquareBadge): string {
  return (
    `<circle cx="80" cy="20" r="19" fill="${color}" stroke="#fff" stroke-width="3"/>` +
    `<text x="80" y="29" text-anchor="middle" font-family="system-ui, sans-serif" font-size="25" font-weight="800" fill="#fff">${symbol}</text>`
  );
}

/** Chessground board driven by props; the user can play the legal moves it is given. */
export function Board({ fen, lastMove, orientation, check, badge, arrows, moves, onMove }: BoardProps) {
  const elementRef = useRef<HTMLDivElement>(null);
  const apiRef = useRef<Api | null>(null);
  // Chessground keeps the callback it was created with: it reads the latest props through refs.
  const latest = useRef({ fen, onMove });
  latest.current = { fen, onMove };

  useEffect(() => {
    const element = elementRef.current;
    if (!element) return;
    const api = Chessground(element, {
      coordinates: true,
      animation: { enabled: true, duration: 150 },
      drawable: { enabled: false },
      premovable: { enabled: false },
      movable: {
        free: false,
        showDests: true,
        events: {
          after: (from, to) => {
            // Refused: back to the position the props say (after chessground finishes its move).
            if (!latest.current.onMove(from, to)) queueMicrotask(() => api.set({ fen: latest.current.fen }));
          },
        },
      },
    });
    apiRef.current = api;
    return () => {
      api.destroy();
      apiRef.current = null;
    };
  }, []);

  useEffect(() => {
    const turnColor: Color = fen.split(" ")[1] === "b" ? "black" : "white";
    apiRef.current?.set({
      fen,
      orientation,
      turnColor,
      check: check ? turnColor : false,
      lastMove: lastMove ? (lastMove as unknown as Key[]) : [],
      movable: {
        // Without moves nothing can be played: the side to move has no destinations.
        color: turnColor,
        dests: (moves ?? new Map()) as Map<Key, Key[]>,
      },
    });
  }, [fen, lastMove, orientation, check, moves]);

  useEffect(() => {
    const shapes: DrawShape[] = arrows.map((arrow) => ({
      orig: arrow.from as Key,
      dest: arrow.to as Key,
      brush: arrow.color,
    }));
    // Last, so it is drawn over the arrows.
    if (badge) shapes.push({ orig: badge.square as Key, customSvg: { html: badgeSvg(badge) } });
    apiRef.current?.setAutoShapes(shapes);
  }, [arrows, badge]);

  return (
    <div className={styles.frame}>
      <div ref={elementRef} className={styles.board} />
    </div>
  );
}
