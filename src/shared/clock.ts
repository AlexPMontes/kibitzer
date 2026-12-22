import type { Color, Game } from "./game.ts";

/** The clock after one move, in seconds. */
export interface MoveClock {
  /** Time left to the player who moved. */
  readonly left: number;
  /** Time the move took, or null when the PGN does not let us work it out. */
  readonly spent: number | null;
}

/** Seconds in a PGN comment's "[%clk 0:03:46.9]" (chess.com and lichess write it), or null. */
export function readClock(comment: string): number | null {
  const match = /\[%clk\s+(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)\]/.exec(comment);
  return match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) : null;
}

/**
 * Each player's clock when the board shows `ply`: what was left after their last move, or the
 * starting time before they moved. Null when the PGN does not say.
 */
export function clocksAt(game: Game, ply: number): Record<Color, number | null> {
  const start = /^(\d+)(?:\+\d+)?$/.exec(game.headers.TimeControl?.trim() ?? "")?.[1];
  // A time control alone is no clock: without times in the moves it would never run.
  const base = start !== undefined && game.clocks.some((clock) => clock !== null) ? Number(start) : null;
  const of = (color: Color) => {
    const last = game.plies.slice(0, ply).findLast((move) => move.color === color);
    return last ? game.clocks[last.ply - 1]! : base;
  };
  return { white: of("white"), black: of("black") };
}

/** "3:46", "1:02:05", and "0:05.9" under twenty seconds, like a chess clock. */
export function formatClock(seconds: number): string {
  if (seconds < 20) return `0:${(Math.floor(seconds * 10 + 1e-6) / 10).toFixed(1).padStart(4, "0")}`;
  return seconds < 60 ? `0:${Math.floor(seconds)}` : formatSeconds(seconds);
}

/** Seconds added per move by a TimeControl header ("300", "180+2"), or null for any other kind. */
function increment(timeControl: string | undefined): number | null {
  const match = /^\d+(?:\+(\d+))?$/.exec(timeControl?.trim() ?? "");
  return match ? Number(match[1] ?? 0) : null;
}

/**
 * The clock after each move (index 0 is ply 1), null where the PGN has none. A player's first move
 * has no time spent: sites differ on whether the clock runs, or adds the increment, on it.
 */
export function moveClocks(game: Game): (MoveClock | null)[] {
  const added = increment(game.headers.TimeControl);
  return game.clocks.map((left, index) => {
    if (left === null) return null;
    const before = game.clocks[index - 2] ?? null;
    const spent = before === null || added === null ? null : Math.round((before + added - left) * 10) / 10;
    // Negative: the clock was changed by hand (a player gave time), so the difference means nothing.
    return { left, spent: spent !== null && spent >= 0 ? spent : null };
  });
}

/** "3.5s", "50s", "3:46", "1:02:05": tenths only under ten seconds, never rounded up. */
export function formatSeconds(seconds: number): string {
  if (seconds < 10) return `${Math.floor(seconds * 10 + 1e-6) / 10}s`;
  const whole = Math.floor(seconds);
  if (whole < 60) return `${whole}s`;
  const two = (value: number) => String(value).padStart(2, "0");
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor(whole / 60) % 60;
  return hours > 0 ? `${hours}:${two(minutes)}:${two(whole % 60)}` : `${minutes}:${two(whole % 60)}`;
}
