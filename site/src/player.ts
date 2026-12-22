import { PARTS } from "./director.ts";
import { clamp } from "./timeline.ts";

/** Screens per second when a part plays by itself, and when the visitor is in a hurry. */
const NORMAL = 0.72;
const FAST = 4.5;

/**
 * Plays the story from one part to the next, by moving the page's own scroll: the visitor can take
 * over at any moment. Asking for the next part again while one plays runs it fast.
 */
export class Player {
  #goal: number | null = null;
  #speed = NORMAL;

  get playing(): boolean {
    return this.#goal !== null;
  }

  /** The part that comes after `at`, or null at the end. */
  static after(at: number) {
    return PARTS.find((part) => part.at > at + 0.05) ?? null;
  }

  next(at: number): void {
    if (this.#goal !== null && this.#goal > at) {
      if (this.#speed === FAST) this.#goal = Player.after(this.#goal)?.at ?? this.#goal;
      this.#speed = FAST;
      return;
    }
    this.#goal = Player.after(at)?.at ?? null;
    this.#speed = NORMAL;
  }

  back(at: number): void {
    const from = this.#goal !== null && this.#goal < at ? this.#goal : at;
    this.#goal = PARTS.findLast((part) => part.at < from - 0.05)?.at ?? null;
    this.#speed = FAST;
  }

  stop(): void {
    this.#goal = null;
  }

  /** Where the story is `seconds` after `at`. `still`: jump there at once. */
  advance(at: number, seconds: number, still: boolean): number {
    if (this.#goal === null) return at;
    const step = still ? Infinity : this.#speed * seconds;
    const next = at + clamp(this.#goal - at, -step, step);
    if (next === this.#goal) this.#goal = null;
    return next;
  }
}
