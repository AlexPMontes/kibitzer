import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { Evaluation } from "../../shared/classify.ts";
import { moveLabel, type Game } from "../../shared/game.ts";
import type { MoveMark } from "../board/MoveList.tsx";
import { areaPath, evalText, graphSegments, JUDGEMENT_COLOR, plyAtX } from "./evalView.ts";
import styles from "./EvalGraph.module.css";

const HEIGHT = 72;

export interface EvalGraphProps {
  readonly game: Game;
  readonly evaluations: readonly (Evaluation | null)[];
  readonly marks: readonly (MoveMark | null)[];
  readonly currentPly: number;
  readonly onSelect: (ply: number) => void;
}

/** The game's evaluation over time (White's winning chances); click or drag to go to a move. */
export function EvalGraph({ game, evaluations, marks, currentPly, onSelect }: EvalGraphProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  const lastPly = game.plies.length;

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry?.contentRect.width ?? 0));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const segments = graphSegments(evaluations, width, HEIGHT);
  const x = (ply: number) => (ply / Math.max(1, lastPly)) * width;
  const pointerPly = (event: PointerEvent<HTMLDivElement>) =>
    plyAtX(event.clientX - event.currentTarget.getBoundingClientRect().left, width, lastPly);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    onSelect(pointerPly(event));
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const ply = pointerPly(event);
    setHover(ply);
    if (event.buttons === 1 && ply !== currentPly) onSelect(ply);
  };

  const hovered = hover === null ? null : describe(game, evaluations, marks, hover);

  return (
    <div
      ref={ref}
      className={styles.graph}
      style={{ height: HEIGHT }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerLeave={() => setHover(null)}
      role="slider"
      aria-label="Evaluation graph: go to a move"
      aria-valuemin={0}
      aria-valuemax={lastPly}
      aria-valuenow={currentPly}
    >
      {width > 0 && (
        <svg width={width} height={HEIGHT} aria-hidden="true">
          {segments.map((segment) => (
            <path key={segment[0]!.ply} d={areaPath(segment, HEIGHT)} className={styles.area} />
          ))}
          <line x1={0} x2={width} y1={HEIGHT / 2} y2={HEIGHT / 2} className={styles.middle} />
          <line x1={x(currentPly)} x2={x(currentPly)} y1={0} y2={HEIGHT} className={styles.current} />
          {hover !== null && hover !== currentPly && (
            <line x1={x(hover)} x2={x(hover)} y1={0} y2={HEIGHT} className={styles.hover} />
          )}
          {segments.flat().map((point) => {
            const mark = point.ply > 0 ? marks[point.ply - 1] : null;
            if (!mark) return null;
            return (
              <circle
                key={point.ply}
                cx={point.x}
                cy={point.y}
                r={point.ply === currentPly ? 4.5 : 3.2}
                fill={JUDGEMENT_COLOR[mark.judgement]}
                className={styles.dot}
              />
            );
          })}
        </svg>
      )}
      {hovered && hover !== null && (
        <div className={styles.tooltip} style={{ left: Math.min(Math.max(x(hover), 50), width - 50) }}>
          {hovered}
        </div>
      )}
    </div>
  );
}

/** "23...Rf7?? 0.00" for the tooltip; "Start" for ply 0. */
function describe(
  game: Game,
  evaluations: readonly (Evaluation | null)[],
  marks: readonly (MoveMark | null)[],
  ply: number,
): string {
  const move = game.plies[ply - 1];
  const name = move ? `${moveLabel(move)}${marks[ply - 1]?.symbol ?? ""}` : "Start";
  const evaluation = evaluations[ply];
  return evaluation ? `${name}  ${evalText(evaluation)}` : name;
}
