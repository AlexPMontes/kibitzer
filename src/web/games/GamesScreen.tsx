import { useState, type FormEvent, type KeyboardEvent } from "react";
import { MAX_PGN_MESSAGE_LENGTH, type GameSummary } from "../../shared/protocol.ts";
import { useAppStore } from "../store.ts";
import { ChessComSection } from "./ChessComSection.tsx";
import styles from "./GamesScreen.module.css";

const SAMPLE_ID = "sample";

function gameDetails(game: GameSummary): string {
  const moves = Math.ceil(game.plies / 2);
  return [game.event, game.date.replace(/\.\?\?/g, ""), `${moves} ${moves === 1 ? "move" : "moves"}`]
    .filter(Boolean)
    .join(" · ");
}

/** Where the user pastes a game to analyse, or picks one of the games they already opened. */
export function GamesScreen() {
  const games = useAppStore((state) => state.games);
  const activeId = useAppStore((state) => state.gameId);
  const status = useAppStore((state) => state.status);
  const opening = useAppStore((state) => state.opening);
  const notice = useAppStore((state) => state.gameNotice);
  const importGame = useAppStore((state) => state.importGame);
  const openGame = useAppStore((state) => state.openGame);
  const showScreen = useAppStore((state) => state.showScreen);
  const [pgn, setPgn] = useState("");
  const offline = status !== "open";

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (pgn.trim() === "" || offline || opening) return;
    importGame(pgn);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) submit();
  };

  return (
    <main className={styles.screen}>
      <header className={styles.top}>
        <h1 className={styles.title}>Kibitzer</h1>
        {activeId !== null && (
          <button type="button" className={styles.back} onClick={() => showScreen("analysis")}>
            Back to the board →
          </button>
        )}
      </header>

      {notice && (
        <p className={styles.error} role="alert">
          {notice}
        </p>
      )}

      <ChessComSection />

      <form className={styles.paste} onSubmit={submit}>
        <label htmlFor="pgn" className={styles.label}>
          Or paste a game
        </label>
        <textarea
          id="pgn"
          className={styles.textarea}
          value={pgn}
          onChange={(event) => setPgn(event.target.value)}
          onKeyDown={onKeyDown}
          maxLength={MAX_PGN_MESSAGE_LENGTH}
          spellCheck={false}
          placeholder={'[White "You"]\n[Black "Opponent"]\n\n1. e4 e5 2. Nf3 Nc6 …'}
          rows={5}
        />
        <p className={styles.hint}>
          On chess.com: Share → PGN. On lichess: Share & export → PGN. Your games stay on this computer.
        </p>
        <button type="submit" className={styles.analyse} disabled={pgn.trim() === "" || offline || opening}>
          {opening ? "Opening…" : "Analyse"}
        </button>
      </form>

      {games.length > 0 && (
        <section className={styles.recent} aria-label="Opened games">
          <h2 className={styles.subtitle}>Opened games</h2>
          <ul className={styles.list}>
            {games.map((game) => (
              <li key={game.id}>
                <button
                  type="button"
                  className={game.id === activeId ? `${styles.game} ${styles.current}` : styles.game}
                  onClick={() => (game.id === activeId ? showScreen("analysis") : openGame(game.id))}
                  disabled={offline || opening}
                >
                  <span className={styles.players}>
                    {game.white} <span className={styles.vs}>vs</span> {game.black}
                    {game.id === SAMPLE_ID && <span className={styles.tag}>example</span>}
                  </span>
                  <span className={styles.result}>{game.result}</span>
                  <span className={styles.details}>{gameDetails(game)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
