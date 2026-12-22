import { Chessground } from "@lichess-org/chessground";
import { useEffect, useRef } from "react";
import type { Color } from "../../shared/game.ts";

/** A still picture of a position. */
export function MiniBoard({ fen, side, className }: { fen: string; side: Color; className?: string | undefined }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    const board = Chessground(ref.current, { fen, orientation: side, viewOnly: true, coordinates: false });
    return () => board.destroy();
  }, [fen, side]);
  return (
    <div className={className} aria-hidden="true">
      <div ref={ref} style={{ width: "100%", height: "100%" }} />
    </div>
  );
}
