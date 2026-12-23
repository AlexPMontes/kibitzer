import { useEffect, useState, type FormEvent } from "react";
import { CHESSCOM_PAGE_SIZE, ChessComUsername, type ChessComGame } from "../../shared/protocol.ts";
import { useAppStore } from "../store.ts";
import { endingText, timeControlLabel, userView } from "./chessComView.ts";
import { LastGame, Welcome } from "./Hero.tsx";
import { Rating, ReviewMark, useChessComReview } from "./ReviewMark.tsx";
import { letItGo } from "./reviewView.ts";
import styles from "./GamesScreen.module.css";

const OUTCOME = { win: "Won", loss: "Lost", draw: "Draw" } as const;
const dateFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });

/** The user's chess.com games: they type their username once, and pick a game to analyse. */
export function ChessComSection() {
  const user = useAppStore((state) => state.chessComUser);
  const avatar = useAppStore((state) => state.chessComAvatar);
  const listed = useAppStore((state) => state.chessCom);
  const loading = useAppStore((state) => state.chessComLoading);
  const notice = useAppStore((state) => state.chessComNotice);
  const status = useAppStore((state) => state.status);
  const listChessCom = useAppStore((state) => state.listChessCom);
  const clearNotice = useAppStore((state) => state.clearChessComNotice);
  const [changing, setChanging] = useState(false);
  const offline = status !== "open";

  // Each visit to this screen brings the games played since the last one.
  useEffect(() => {
    if (user === null || offline) return;
    const shown = useAppStore.getState().chessCom?.games.length ?? 0;
    listChessCom(user, Math.max(CHESSCOM_PAGE_SIZE, shown));
  }, [user, offline, listChessCom]);

  // chess.com recognised the new name (also when another tab changed it).
  useEffect(() => setChanging(false), [user]);

  const change = (next: boolean) => {
    clearNotice();
    setChanging(next);
  };

  const asking = user === null || changing;
  const [last, ...earlier] = listed?.games ?? [];
  const count = Math.max(CHESSCOM_PAGE_SIZE, listed?.games.length ?? 0);

  return (
    <section className={styles.chessCom} aria-label="Your chess.com games">
      {user === null ? <Welcome /> : last && <LastGame games={[last, ...earlier]} />}
      {asking ? (
        <UsernameForm
          initial={user ?? ""}
          disabled={offline || loading}
          loading={loading}
          onSubmit={(username) => {
            if (username.toLowerCase() === user?.toLowerCase()) change(false);
            else listChessCom(username, CHESSCOM_PAGE_SIZE);
          }}
          {...(user === null ? {} : { onCancel: () => change(false) })}
        />
      ) : (
        <header className={styles.user}>
          {avatar ? (
            <img className={styles.avatar} src={avatar} alt="" />
          ) : (
            <span className={styles.avatar} aria-hidden="true">
              {user[0]!.toUpperCase()}
            </span>
          )}
          <span className={styles.username}>
            {user}
            <span className={styles.site}>chess.com</span>
          </span>
          <button
            type="button"
            className={styles.back}
            disabled={offline || loading}
            onClick={() => listChessCom(user, count)}
          >
            {loading ? "Loading…" : "Refresh"}
          </button>
          <button type="button" className={styles.back} disabled={loading} onClick={() => change(true)}>
            Change
          </button>
        </header>
      )}
      {(notice ?? listed?.stale) && (
        <p className={styles.error} role="alert">
          {notice ?? `${listed?.stale} These are the games saved last time.`}
        </p>
      )}
      {!asking && listed && (
        <>
          {last === undefined ? (
            <p className={styles.hint}>No games to show yet.</p>
          ) : (
            <ul className={styles.list}>
              {earlier.map((game) => (
                <ChessComRow key={game.id} game={game} />
              ))}
            </ul>
          )}
          {listed.hidden > 0 && (
            <p className={styles.hint}>
              {listed.hidden === 1 ? "1 game is" : `${listed.hidden} games are`} not shown: variants such as Chess960,
              or games without moves.
            </p>
          )}
          {listed.hasMore && (
            <button
              type="button"
              className={styles.more}
              disabled={offline || loading}
              onClick={() => listChessCom(user, listed.games.length + CHESSCOM_PAGE_SIZE)}
            >
              {loading ? "Loading…" : "Load more"}
            </button>
          )}
        </>
      )}
    </section>
  );
}

interface UsernameFormProps {
  readonly initial: string;
  readonly disabled: boolean;
  readonly loading: boolean;
  readonly onSubmit: (username: string) => void;
  readonly onCancel?: () => void;
}

function UsernameForm({ initial, disabled, loading, onSubmit, onCancel }: UsernameFormProps) {
  const [value, setValue] = useState(initial);
  const username = value.trim();
  const valid = ChessComUsername.safeParse(username).success;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (valid && !disabled) onSubmit(username);
  };

  return (
    <form className={styles.paste} onSubmit={submit}>
      <label htmlFor="chesscom" className={styles.label}>
        Your chess.com username
      </label>
      <div className={styles.usernameRow}>
        <input
          id="chesscom"
          className={styles.input}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          autoFocus
        />
        {onCancel && (
          <button type="button" className={styles.back} onClick={onCancel}>
            Cancel
          </button>
        )}
        <button type="submit" className={styles.analyse} disabled={!valid || disabled}>
          {loading ? "Looking…" : "Show my games"}
        </button>
      </div>
      <p className={styles.hint}>No password needed: chess.com games are public. Only the username is sent.</p>
    </form>
  );
}

function ChessComRow({ game }: { readonly game: ChessComGame }) {
  const opening = useAppStore((state) => state.opening);
  const offline = useAppStore((state) => state.status !== "open");
  const openGame = useAppStore((state) => state.openChessComGame);
  const showScreen = useAppStore((state) => state.showScreen);
  const { saved, quick, review, isQuick } = useChessComReview(game.id);
  const current = useAppStore((state) => saved !== undefined && state.gameId === saved.id);
  const { opponent, outcome } = userView(game);
  return (
    <li>
      <button
        type="button"
        className={current ? `${styles.game} ${styles.current}` : styles.game}
        disabled={offline || opening}
        onClick={() => (current ? showScreen("analysis") : openGame(game.id))}
      >
        <span className={styles.players}>
          <span
            className={`${styles.side} ${game.side === "white" ? styles.white : styles.black}`}
            role="img"
            aria-label={`You played ${game.side}`}
          />
          {opponent.name} {opponent.rating !== null && <span className={styles.vs}>({opponent.rating})</span>}
        </span>
        <span className={`${styles.outcome} ${styles[outcome]}`}>
          {OUTCOME[outcome]} <span className={styles.ending}>{endingText(game)}</span>
        </span>
        <span className={styles.details}>
          {game.timeClass} · {timeControlLabel(game.timeControl)} · {dateFormat.format(game.endedAt)}
          {letItGo(review, game.side, outcome) && <span className={styles.letGo}> · you were winning</span>}
        </span>
        <ReviewMark game={saved} quick={quick?.[game.side]} />
        <Rating review={review} side={game.side} quick={isQuick} />
      </button>
    </li>
  );
}
