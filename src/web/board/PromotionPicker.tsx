import { useEffect, useRef, type CSSProperties } from "react";
import type { Color } from "../../shared/game.ts";
import styles from "./PromotionPicker.module.css";

/** As UCI writes it: "e7e8q". */
export type PromotionPiece = "q" | "n" | "r" | "b";

const PIECES: readonly { readonly piece: PromotionPiece; readonly name: string }[] = [
  { piece: "q", name: "queen" },
  { piece: "n", name: "knight" },
  { piece: "r", name: "rook" },
  { piece: "b", name: "bishop" },
];

interface PromotionPickerProps {
  readonly square: string;
  readonly color: Color;
  readonly orientation: Color;
  /** Null when the user changes their mind (Esc, or a click elsewhere on the board). */
  readonly onPick: (piece: PromotionPiece | null) => void;
}

/** Over the board, on the pawn's file: the queen on the promotion square and the others next to it. */
export function PromotionPicker({ square, color, orientation, onPick }: PromotionPickerProps) {
  const firstRef = useRef<HTMLButtonElement>(null);
  useEffect(() => firstRef.current?.focus(), []);

  const file = square.charCodeAt(0) - "a".charCodeAt(0);
  const column = orientation === "white" ? file : 7 - file;
  const fromTop = color === orientation;
  const style = { left: `${column * 12.5}%`, flexDirection: fromTop ? "column" : "column-reverse" } as CSSProperties;

  return (
    <div
      className={styles.overlay}
      onClick={() => onPick(null)}
      onKeyDown={(event) => {
        // The board's own keys wait until the user has decided.
        event.stopPropagation();
        if (event.key === "Escape") onPick(null);
      }}
    >
      <div className={`cg-wrap ${styles.pieces}`} style={style} role="group" aria-label="Promote to">
        {PIECES.map(({ piece, name }, index) => (
          <button
            key={piece}
            ref={index === 0 ? firstRef : undefined}
            type="button"
            className={styles.choice}
            aria-label={name}
            onClick={(event) => {
              event.stopPropagation();
              onPick(piece);
            }}
          >
            {/* Chessground's own element, so the piece looks like the ones on the board. */}
            <span ref={(element) => drawPiece(element, name, color)} />
          </button>
        ))}
      </div>
    </div>
  );
}

function drawPiece(element: HTMLElement | null, name: string, color: Color): void {
  if (!element || element.firstChild) return;
  const piece = document.createElement("piece");
  piece.className = `${name} ${color}`;
  element.append(piece);
}
