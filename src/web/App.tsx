import { useEffect } from "react";
import { fenAtPly, playerName, type Game } from "../shared/game.ts";
import { EvalBar } from "./analysis/EvalBar.tsx";
import { EvalGraph } from "./analysis/EvalGraph.tsx";
import { useAnnotations } from "./analysis/useAnnotations.ts";
import { Board } from "./board/Board.tsx";
import { MoveList } from "./board/MoveList.tsx";
import { Chat } from "./chat/Chat.tsx";
import { GamesScreen } from "./games/GamesScreen.tsx";
import { useAppStore, type ConnectionStatus } from "./store.ts";
import styles from "./App.module.css";

function isTypingTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.tagName === "INPUT" || target.tagName === "TEXTAREA")
  );
}

const STATUS_LABEL: Record<ConnectionStatus, string> = {
  connecting: "connecting to the local server…",
  open: "connected",
  closed: "server offline, reconnecting…",
};

export function App() {
  const game = useAppStore((state) => state.game);
  const status = useAppStore((state) => state.status);
  const screen = useAppStore((state) => state.screen);
  if (!game) return <p className={styles.loading}>Kibitzer · {STATUS_LABEL[status]}</p>;
  if (screen === "games") return <GamesScreen />;
  return <AnalysisView game={game} />;
}

/** "Stockfish 23/61 · " before the game details while the game is being analysed; nothing once it is done. */
function AnalysisProgress({ done, total }: { done: number; total: number }) {
  const failed = useAppStore((state) => state.analysis?.failed ?? null);
  if (failed) {
    return (
      <span className={styles.analysis} title={failed}>
        Stockfish stopped at {done}/{total} ·{" "}
      </span>
    );
  }
  if (done === total) return null;
  return (
    <span className={styles.analysis} role="status">
      Stockfish {done}/{total} ·{" "}
    </span>
  );
}

function AnalysisView({ game }: { game: Game }) {
  const ply = useAppStore((state) => state.board.ply);
  const arrows = useAppStore((state) => state.board.arrows);
  const goTo = useAppStore((state) => state.navigate);
  const orientation = useAppStore((state) => state.orientation);
  const flipBoard = useAppStore((state) => state.flipBoard);
  const showScreen = useAppStore((state) => state.showScreen);
  const annotations = useAnnotations(game);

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
      if (event.key === "f" || event.key === "F") {
        event.preventDefault();
        useAppStore.getState().flipBoard();
        return;
      }
      const action = actions[event.key];
      if (!action) return;
      event.preventDefault();
      const { board, navigate } = useAppStore.getState();
      navigate(action(board.ply));
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [game]);

  const move = ply === 0 ? null : (game.plies[ply - 1] ?? null);
  const white = playerName(game, "white");
  const black = playerName(game, "black");

  return (
    <div className={styles.layout}>
      <section className={styles.boardColumn}>
        <EvalBar evaluation={annotations.evaluations[ply] ?? null} orientation={orientation} />
        <Board
          fen={fenAtPly(game, ply)}
          lastMove={move ? [move.from, move.to] : null}
          orientation={orientation}
          check={move ? /[+#]$/.test(move.san) : false}
          arrows={arrows}
        />
      </section>

      <section className={styles.sidePanel}>
        <header className={styles.gameHeader}>
          <button type="button" className={styles.gamesLink} onClick={() => showScreen("games")}>
            ← Games
          </button>
          <div className={styles.players}>
            {white} <span className={styles.vs}>vs</span> {black}
          </div>
          <div className={styles.meta}>
            <AnalysisProgress done={annotations.done} total={annotations.total} />
            {[game.headers.Event, game.headers.Date, game.headers.Result]
              .filter((value) => value && !/^[?.*]+$/.test(value))
              .join(" · ")}
          </div>
        </header>
        <EvalGraph
          game={game}
          evaluations={annotations.evaluations}
          marks={annotations.marks}
          currentPly={ply}
          onSelect={goTo}
        />
        <MoveList plies={game.plies} marks={annotations.marks} currentPly={ply} onSelect={goTo} />
        <nav className={styles.controls} aria-label="Move navigation">
          <button type="button" onClick={() => goTo(0)} title="Start (↑ / Home)">⏮</button>
          <button type="button" onClick={() => goTo(ply - 1)} title="Previous (←)">◀</button>
          <button type="button" onClick={() => goTo(ply + 1)} title="Next (→)">▶</button>
          <button type="button" onClick={() => goTo(game.plies.length)} title="End (↓ / End)">⏭</button>
          <button type="button" onClick={flipBoard} title="Flip the board (F)" aria-label="Flip the board">⇅</button>
        </nav>
      </section>

      <Chat game={game} />
    </div>
  );
}
