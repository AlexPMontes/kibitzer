import { Chess } from "chess.js";
import { useEffect, useMemo } from "react";
import { clocksAt } from "../shared/clock.ts";
import { fenAtPly, moveLabel, playerName, type Color, type Game } from "../shared/game.ts";
import { EvalBar } from "./analysis/EvalBar.tsx";
import { EvalGraph } from "./analysis/EvalGraph.tsx";
import { JUDGEMENT_COLOR } from "./analysis/evalView.ts";
import { useAnnotations } from "./analysis/useAnnotations.ts";
import { Board } from "./board/Board.tsx";
import { MoveList } from "./board/MoveList.tsx";
import { PlayerBar } from "./board/PlayerBar.tsx";
import { useBoardView, useVariationPlayback } from "./board/useBoardView.ts";
import { Chat } from "./chat/Chat.tsx";
import { GamesScreen } from "./games/GamesScreen.tsx";
import { useAppStore, type ConnectionStatus } from "./store.ts";
import { Brand } from "./ui/Brand.tsx";
import { Icon } from "./ui/Icon.tsx";
import { OffScreen, QuitButton } from "./ui/Quit.tsx";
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
  const off = useAppStore((state) => state.off);
  if (off) return <OffScreen />;
  if (!game) return <p className={styles.loading}>Kibitzer · {STATUS_LABEL[status]}</p>;
  if (screen === "games") return <GamesScreen />;
  return <AnalysisView game={game} />;
}

/** How far Stockfish is, while the game is being analysed; nothing once it is done. */
function AnalysisProgress({ done, total }: { done: number; total: number }) {
  const failed = useAppStore((state) => state.analysis?.failed ?? null);
  if (failed) {
    return (
      <span className={styles.analysis} title={failed}>
        Stockfish stopped at {done}/{total}
      </span>
    );
  }
  if (done === total) return null;
  return (
    <span className={styles.analysis} role="status">
      Stockfish {done}/{total}
      <span className={styles.progress} aria-hidden="true">
        <span style={{ width: `${(done / total) * 100}%` }} />
      </span>
    </span>
  );
}

/** One move back or forward: within the variation while it is shown, in the game otherwise. */
function step(delta: number): void {
  const { board, playback, navigate, viewVariation } = useAppStore.getState();
  const variation = board.variation;
  const playing = playback !== null && playback.id === variation?.id;
  if (variation && (board.variationIndex !== null || playing)) {
    viewVariation((playing ? playback.index : (board.variationIndex ?? 0)) + delta);
    return;
  }
  navigate(board.ply + delta);
}

/** Legal moves in `fen`, as chessground wants them: from square to destinations. */
function legalMoves(fen: string): Map<string, string[]> {
  const moves = new Map<string, string[]>();
  for (const move of new Chess(fen).moves({ verbose: true })) {
    moves.set(move.from, [...(moves.get(move.from) ?? []), move.to]);
  }
  return moves;
}

/** Back to the game, at the move the variation starts from. */
function leaveVariation(): void {
  const { board, navigate } = useAppStore.getState();
  if (board.variation) navigate(board.variation.fromPly);
}

function AnalysisView({ game }: { game: Game }) {
  const goTo = useAppStore((state) => state.navigate);
  const viewVariation = useAppStore((state) => state.viewVariation);
  const orientation = useAppStore((state) => state.orientation);
  const flipBoard = useAppStore((state) => state.flipBoard);
  const showScreen = useAppStore((state) => state.showScreen);
  const annotations = useAnnotations(game);
  const view = useBoardView(game);
  useVariationPlayback();
  const { ply, move } = view;
  const playing = useAppStore((state) => state.playback !== null);
  const evaluations = useAppStore((state) => state.evaluations);
  // While a variation plays on its own, the board only shows.
  const moves = useMemo(() => (playing ? null : legalMoves(view.fen)), [playing, view.fen]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || isTypingTarget(event.target)) return;
      const actions: Record<string, () => void> = {
        ArrowLeft: () => step(-1),
        ArrowRight: () => step(1),
        ArrowUp: () => useAppStore.getState().navigate(0),
        Home: () => useAppStore.getState().navigate(0),
        ArrowDown: () => useAppStore.getState().navigate(game.plies.length),
        End: () => useAppStore.getState().navigate(game.plies.length),
        Escape: leaveVariation,
        f: () => useAppStore.getState().flipBoard(),
        F: () => useAppStore.getState().flipBoard(),
      };
      const action = actions[event.key];
      if (!action) return;
      event.preventDefault();
      action();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [game]);

  // A mistake of the game shows on the board: its mark, and the better move until Claude draws something.
  const mark = view.inVariation ? null : (annotations.marks[ply - 1] ?? null);
  const badge = useMemo(
    () => (mark && move ? { square: move.to, symbol: mark.symbol, color: JUDGEMENT_COLOR[mark.judgement] } : null),
    [mark, move],
  );
  const best = mark ? (annotations.moves[ply - 1]?.best ?? null) : null;
  const arrows = useMemo(
    () =>
      best && view.arrows.length === 0
        ? [{ from: best.slice(0, 2), to: best.slice(2, 4), color: "green" as const }]
        : view.arrows,
    [best, view.arrows],
  );

  const clocks = clocksAt(game, ply);
  const toMove: Color = view.fen.split(" ")[1] === "b" ? "black" : "white";
  const player = (color: Color) => (
    <PlayerBar game={game} color={color} clock={clocks[color]} toMove={color === toMove} />
  );
  const replaced = view.variation ? (game.plies[view.variation.variation.fromPly] ?? null) : null;

  return (
    <div className={styles.app}>
      <header className={styles.topbar}>
        <button type="button" className={styles.home} onClick={() => showScreen("games")} title="All your games">
          <Brand />
        </button>
        <span className={styles.slash}>/</span>
        <span className={styles.title}>
          {playerName(game, "white")} vs {playerName(game, "black")}
        </span>
        <span className={styles.meta}>
          {[game.headers.Date?.replace(/\.\?\?/g, ""), game.headers.Result]
            .filter((value) => value && !/^[?.*]+$/.test(value))
            .join(" · ")}
        </span>
        <div className={styles.right}>
          <AnalysisProgress done={annotations.done} total={annotations.total} />
          <QuitButton />
        </div>
      </header>
      <div className={styles.layout}>
        <section className={styles.boardColumn}>
          {player(orientation === "white" ? "black" : "white")}
          {/* Variation positions are evaluated by the server as they are shown: pending until then. */}
          <EvalBar
            evaluation={
              view.inVariation && view.fen !== fenAtPly(game, ply)
                ? (evaluations[view.fen]?.eval ?? null)
                : (annotations.evaluations[ply] ?? null)
            }
            orientation={orientation}
          />
          <Board
            fen={view.fen}
            lastMove={move ? [move.from, move.to] : null}
            orientation={orientation}
            check={move ? /[+#]$/.test(move.san) : false}
            badge={badge}
            arrows={arrows}
            moves={moves}
            onMove={(from, to, promotion) => useAppStore.getState().playMove(`${from}${to}${promotion ?? ""}`)}
          />
          {player(orientation)}
        </section>

        <section className={styles.sidePanel}>
          <EvalGraph
            game={game}
            evaluations={annotations.evaluations}
            marks={annotations.marks}
            currentPly={ply}
            onSelect={goTo}
          />
          {view.inVariation && view.variation && (
            <div className={styles.variationBar} role="status">
              <span className={styles.variationLabel}>
                {/* Where you are in the line comes first: the rest may be cut short in a narrow column. */}
                <span className={styles.variationStep} title="Move of the variation shown on the board">
                  {view.variation.index ?? 0}/{view.variation.moves.length}
                </span>{" "}
                {replaced ? `instead of ${moveLabel(replaced)}` : "after the game"}
              </span>
              <button type="button" onClick={leaveVariation} title="Back to the game (Esc)">
                <Icon name="back" size={14} /> Game
              </button>
            </div>
          )}
          <MoveList
            plies={game.plies}
            marks={annotations.marks}
            currentPly={view.inVariation ? null : ply}
            onSelect={goTo}
            variation={view.variation}
            onSelectVariation={viewVariation}
          />
          <nav className={styles.controls} aria-label="Move navigation">
            <button type="button" onClick={() => goTo(0)} title="Start (↑ / Home)" aria-label="Start">
              <Icon name="first" />
            </button>
            <button type="button" onClick={() => step(-1)} title="Previous (←)" aria-label="Previous move">
              <Icon name="previous" />
            </button>
            <button type="button" onClick={() => step(1)} title="Next (→)" aria-label="Next move">
              <Icon name="next" />
            </button>
            <button type="button" onClick={() => goTo(game.plies.length)} title="End (↓ / End)" aria-label="End">
              <Icon name="last" />
            </button>
            <button type="button" onClick={flipBoard} title="Flip the board (F)" aria-label="Flip the board">
              <Icon name="flip" />
            </button>
          </nav>
        </section>

        <Chat
          game={game}
          mistake={mark && move ? { label: moveLabel(move), color: move.color, judgement: mark.judgement } : null}
        />
      </div>
    </div>
  );
}
