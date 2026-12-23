import { useState, type FormEvent, type KeyboardEvent } from "react";
import { MAX_PGN_MESSAGE_LENGTH, type GameSummary } from "../../shared/protocol.ts";
import { useAppStore } from "../store.ts";
import { Icon } from "../ui/Icon.tsx";
import { Brand } from "../ui/Brand.tsx";
import { QuitButton } from "../ui/Quit.tsx";
import { ChessComSection } from "./ChessComSection.tsx";
import { Rating, ReviewMark } from "./ReviewMark.tsx";
import { otherGames } from "./reviewView.ts";
import styles from "./GamesScreen.module.css";

const SAMPLE_ID = "sample";

function gameDetails(game: GameSummary): string {
  const moves = Math.ceil(game.plies / 2);
  return [game.event, game.date.replace(/\.\?\?/g, ""), `${moves} ${moves === 1 ? "move" : "moves"}`]
    .filter(Boolean)
    .join(" · ");
}

/** Where the user picks a game: their chess.com games first, then any other they pasted. */
export function GamesScreen() {
  const games = useAppStore((state) => state.games);
  const activeId = useAppStore((state) => state.gameId);
  const status = useAppStore((state) => state.status);
  const opening = useAppStore((state) => state.opening);
  const notice = useAppStore((state) => state.gameNotice);
  const importGame = useAppStore((state) => state.importGame);
  const openGame = useAppStore((state) => state.openGame);
  const showScreen = useAppStore((state) => state.showScreen);
  const user = useAppStore((state) => state.chessComUser);
  const listed = useAppStore((state) => state.chessCom);
  const listFailed = useAppStore((state) => state.chessComNotice !== null);
  const [pgn, setPgn] = useState("");
  const [pasteOpen, setPasteOpen] = useState(false);
  // Without a username, pasting is the other way to start: it is there from the beginning.
  const pasting = pasteOpen || user === null;
  const others = otherGames(games, user, listed?.games ?? null, listFailed);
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
    <div className={styles.page}>
      <header className={styles.top}>
        <h1 className={styles.title}>
          <Brand />
        </h1>
        <div className={styles.right}>
          {activeId !== null && (
            <button type="button" className={styles.back} onClick={() => showScreen("analysis")}>
              Back to the board
            </button>
          )}
          <QuitButton />
        </div>
      </header>
      <main className={styles.screen}>
        {notice && (
          <p className={styles.error} role="alert">
            {notice}
          </p>
        )}

        <ChessComSection />

        {pasting ? (
          <form className={styles.paste} onSubmit={submit}>
            <label htmlFor="pgn" className={styles.label}>
              {user === null ? "Or paste a game" : "Paste a game"}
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
              autoFocus={pasteOpen}
            />
            <p className={styles.hint}>
              On chess.com: Share → PGN. On lichess: Share & export → PGN. Your games stay on this computer.
            </p>
            <div className={styles.formButtons}>
              {user !== null && (
                <button type="button" className={styles.back} onClick={() => setPasteOpen(false)}>
                  Cancel
                </button>
              )}
              <button type="submit" className={styles.analyse} disabled={pgn.trim() === "" || offline || opening}>
                {opening ? "Opening…" : "Analyse"}
              </button>
            </div>
          </form>
        ) : (
          <button type="button" className={styles.pasteButton} onClick={() => setPasteOpen(true)}>
            <Icon name="plus" size={14} /> Paste a game (PGN)
          </button>
        )}

        {others.length > 0 && (
          <section className={styles.recent} aria-label="Other games">
            <h2 className={styles.subtitle}>Other games</h2>
            <ul className={styles.list}>
              {others.map((game) => (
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
                    <ReviewMark game={game} />
                    <Rating review={game.review} side={game.side} />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
    </div>
  );
}
