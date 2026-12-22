import { formatClock } from "../../shared/clock.ts";
import { playerName, type Color, type Game } from "../../shared/game.ts";
import { useAppStore } from "../store.ts";
import styles from "./PlayerBar.module.css";

interface PlayerBarProps {
  readonly game: Game;
  readonly color: Color;
  /** Seconds left at the move on the board, null if the PGN has no clocks. */
  readonly clock: number | null;
  /** This player moves next in the position shown. */
  readonly toMove: boolean;
}

/** A player next to their side of the board: picture, name, rating and clock. */
export function PlayerBar({ game, color, clock, toMove }: PlayerBarProps) {
  const avatar = useAppStore((state) => state.avatars[color]);
  const name = playerName(game, color);
  const rating = game.headers[color === "white" ? "WhiteElo" : "BlackElo"];
  return (
    <div className={styles.bar}>
      {avatar ? (
        <img className={styles.avatar} src={avatar} alt="" />
      ) : (
        <span className={`${styles.avatar} ${styles[color]}`} aria-hidden="true">
          {name[0]!.toUpperCase()}
        </span>
      )}
      <span className={styles.name}>{name}</span>
      {rating && /^\d+$/.test(rating) && <span className={styles.rating}>({rating})</span>}
      {clock !== null && (
        <span
          className={toMove ? `${styles.clock} ${styles.toMove}` : styles.clock}
          title="Time left at this move of the game"
        >
          {formatClock(clock)}
        </span>
      )}
    </div>
  );
}
