import { useCallback, useEffect, useMemo, useState } from "react";
import { clampPly, fenAtPly, parsePgn } from "../shared/game.ts";
import { SAMPLE_PGN } from "../shared/samplePgn.ts";
import { Board } from "./board/Board.tsx";
import { MoveList } from "./board/MoveList.tsx";
import styles from "./App.module.css";

function isTypingTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.tagName === "INPUT" || target.tagName === "TEXTAREA")
  );
}

export function App() {
  const game = useMemo(() => parsePgn(SAMPLE_PGN), []);
  const [ply, setPly] = useState(0);

  const goTo = useCallback((target: number) => setPly(clampPly(game, target)), [game]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || isTypingTarget(event.target)) return;
      const actions: Record<string, (current: number) => number> = {
        ArrowLeft: (current) => current - 1,
        ArrowRight: (current) => current + 1,
        ArrowUp: () => 0,
        Home: () => 0,
        ArrowDown: () => game.plies.length,
        End: () => game.plies.length,
      };
      const action = actions[event.key];
      if (!action) return;
      event.preventDefault();
      setPly((current) => clampPly(game, action(current)));
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [game]);

  const move = ply === 0 ? null : (game.plies[ply - 1] ?? null);
  const white = game.headers.White ?? "White";
  const black = game.headers.Black ?? "Black";

  return (
    <div className={styles.layout}>
      <section className={styles.boardColumn}>
        <Board
          fen={fenAtPly(game, ply)}
          lastMove={move ? [move.from, move.to] : null}
          orientation="white"
          check={move ? /[+#]$/.test(move.san) : false}
        />
      </section>

      <section className={styles.sidePanel}>
        <header className={styles.gameHeader}>
          <div className={styles.players}>
            {white} <span className={styles.vs}>vs</span> {black}
          </div>
          <div className={styles.meta}>
            {[game.headers.Event, game.headers.Date, game.headers.Result].filter(Boolean).join(" · ")}
          </div>
        </header>
        <MoveList plies={game.plies} currentPly={ply} onSelect={goTo} />
        <nav className={styles.controls} aria-label="Move navigation">
          <button type="button" onClick={() => goTo(0)} title="Start (↑ / Home)">⏮</button>
          <button type="button" onClick={() => goTo(ply - 1)} title="Previous (←)">◀</button>
          <button type="button" onClick={() => goTo(ply + 1)} title="Next (→)">▶</button>
          <button type="button" onClick={() => goTo(game.plies.length)} title="End (↓ / End)">⏭</button>
        </nav>
      </section>

      <section className={styles.chatPanel}>
        <div className={styles.chatHeader}>Claude Code · not connected yet</div>
        <p className={styles.placeholder}>The chat arrives in step 5.</p>
      </section>
    </div>
  );
}
