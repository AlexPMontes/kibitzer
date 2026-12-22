import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { isDeepStrictEqual } from "node:util";
import type { GameReview as Review } from "../shared/annotate.ts";
import type { Color, Game } from "../shared/game.ts";
import { parsePgn } from "../shared/game.ts";
import { GameReview, Orientation, type GameSummary } from "../shared/protocol.ts";
import { SAMPLE_PGN } from "../shared/samplePgn.ts";
import { importPgn } from "./pgnImport.ts";

/** The built-in example game. It is always in the list and never written to disk. */
export const SAMPLE_GAME_ID = "sample";

const StoredGame = z.object({
  white: z.string(),
  black: z.string(),
  result: z.string(),
  date: z.string(),
  event: z.string(),
  plies: z.number().int().min(0),
  addedAt: z.number(),
  openedAt: z.number(),
  orientation: Orientation,
  /**
   * The side the user played: set when they flip the board, or guessed from their name in other
   * games. Null while unknown. Indexes saved before this field existed get it from orientation.
   */
  side: Orientation.nullable().optional(),
  /** Its id in the user's chess.com list, once it has been seen there. */
  chessComId: z.string().nullable().default(null),
  /** Null until setReview: also in indexes saved before this field existed. */
  review: GameReview.nullable().default(null),
});
type StoredGame = z.infer<typeof StoredGame> & { side: Color | null };

const IndexFile = z.object({ games: z.record(z.string(), StoredGame) });

export interface LoadedGame {
  readonly id: string;
  readonly pgn: string;
  readonly game: Game;
  readonly orientation: Orientation;
  /** The side the user played, if known. */
  readonly side: Color | null;
}

function unknownToEmpty(value: string | undefined): string {
  return value === undefined || value === "?" || /^\?+(\.\?+)*$/.test(value) ? "" : value;
}

function describe(game: Game, addedAt: number, previous: StoredGame | undefined): StoredGame {
  const { headers } = game;
  return {
    white: unknownToEmpty(headers.White) || "White",
    black: unknownToEmpty(headers.Black) || "Black",
    result: unknownToEmpty(headers.Result === "*" ? undefined : headers.Result),
    date: unknownToEmpty(headers.Date),
    event: unknownToEmpty(headers.Event),
    plies: game.plies.length,
    addedAt: previous?.addedAt ?? addedAt,
    openedAt: previous?.openedAt ?? 0,
    orientation: previous?.orientation ?? "white",
    side: previous?.side ?? null,
    chessComId: previous?.chessComId ?? null,
    review: previous?.review ?? null,
  };
}

/** A player name to compare across games ("" if the PGN leaves it unknown). */
function nameKey(name: string | undefined): string {
  return unknownToEmpty(name?.trim()).toLowerCase();
}

function movesKey(game: Game): string {
  return `${game.startFen} ${game.plies.map((move) => move.uci).join(" ")}`;
}

/** "2026.12.11" and "2026.12.12" can be the same game in two time zones; an unknown date matches. */
function sameDay(a: string, b: string): boolean {
  const days = [a, b].map((date) => Date.parse(date.replaceAll(".", "-")) / (24 * 60 * 60 * 1000));
  return days.some(Number.isNaN) || Math.abs(days[0]! - days[1]!) <= 1;
}

/** One of the user's chess.com games, to be matched with the saved ones. */
export interface ChessComListing {
  readonly id: string;
  readonly white: string;
  readonly black: string;
  readonly pgn: string;
}

/**
 * The user's games, saved under ~/.kibitzer/games: one `<id>.pgn` per game and an `index.json`
 * with what the recent games list shows. They never leave the user's computer.
 */
export class GameLibrary {
  readonly #dir: string;
  readonly #games: Map<string, StoredGame>;
  #writes: Promise<void> = Promise.resolve();
  /** The user's chess.com name: in any game, that player is them. */
  #username: string | null = null;

  private constructor(dir: string, games: Map<string, StoredGame>) {
    this.#dir = dir;
    this.#games = games;
  }

  static async load(dir: string): Promise<GameLibrary> {
    const games = new Map<string, StoredGame>();
    const file = join(dir, "index.json");
    try {
      const parsed = IndexFile.safeParse(JSON.parse(await readFile(file, "utf8")));
      if (parsed.success) {
        for (const [id, game] of Object.entries(parsed.data.games)) {
          // Before `side` existed, a board flipped to Black was the only sign of the user's side.
          const side = game.side !== undefined ? game.side : game.orientation === "black" ? "black" : null;
          games.set(id, { ...game, side: id === SAMPLE_GAME_ID ? null : side });
        }
      } else console.warn(`ignoring malformed ${file}`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.warn(`could not read ${file}`, error);
    }
    if (!games.has(SAMPLE_GAME_ID)) games.set(SAMPLE_GAME_ID, describe(parsePgn(SAMPLE_PGN), 0, undefined));
    return new GameLibrary(dir, games);
  }

  setUsername(username: string | null): void {
    this.#username = username;
  }

  /** Every game, most recently opened first. */
  list(): GameSummary[] {
    return [...this.#games]
      .map(([id, game]) => ({
        id,
        white: game.white,
        black: game.black,
        result: game.result,
        date: game.date,
        event: game.event,
        plies: game.plies,
        openedAt: game.openedAt,
        side: game.side,
        chessComId: game.chessComId,
        review: game.review,
      }))
      .sort((a, b) => b.openedAt - a.openedAt);
  }

  /** The game opened last (the sample if none was ever opened). */
  get lastOpenedId(): string {
    return this.list()[0]?.id ?? SAMPLE_GAME_ID;
  }

  has(id: string): boolean {
    return this.#games.has(id);
  }

  /**
   * Saves a game and returns its id. A game that is already saved returns the existing id, even if
   * its PGN is written differently (pasted before, now from chess.com). Throws a PgnImportError if
   * the PGN cannot be read.
   */
  async import(input: string, now = Date.now()): Promise<string> {
    const { id, pgn, game } = importPgn(input);
    if (this.#games.has(id)) return id;
    const same = await this.#findSame(game);
    if (same !== null) return same;
    const side = this.#guessSide(game);
    this.#games.set(id, { ...describe(game, now, undefined), side, orientation: side ?? "white" });
    await this.#enqueue(async () => {
      await mkdir(this.#dir, { recursive: true, mode: 0o700 });
      await writeFile(join(this.#dir, `${id}.pgn`), `${pgn}\n`, { mode: 0o600 });
    });
    await this.#saveIndex();
    return id;
  }

  /** Saves one of the user's chess.com games, like import(), and remembers which one it is. */
  async importChessCom(chessComId: string, pgn: string): Promise<string> {
    const id = await this.import(pgn);
    await this.#update(id, { chessComId });
    return id;
  }

  /** The saved game that is this one of the user's chess.com list, if any. */
  findChessCom(chessComId: string): string | null {
    for (const [id, stored] of this.#games) if (stored.chessComId === chessComId) return id;
    return null;
  }

  /**
   * Finds the saved games (pasted, for example) that are in the user's chess.com list. Returns
   * whether it recognised any that was not already known to be there.
   */
  async recogniseChessCom(listed: readonly ChessComListing[]): Promise<boolean> {
    let found = false;
    const unknown = [...this.#games].filter(([id, stored]) => id !== SAMPLE_GAME_ID && stored.chessComId === null);
    for (const { id: chessComId, white, black, pgn } of listed) {
      // Reading every listed game would be slow: only those with the players of a saved one.
      const samePlayers = unknown.some(
        ([, stored]) => nameKey(stored.white) === nameKey(white) && nameKey(stored.black) === nameKey(black),
      );
      if (!samePlayers || this.findChessCom(chessComId) !== null) continue;
      let id: string | null;
      try {
        id = await this.#findSame(parsePgn(pgn));
      } catch {
        // A game chess.js cannot read cannot have been saved.
        continue;
      }
      if (id === null) continue;
      await this.#update(id, { chessComId });
      found = true;
    }
    return found;
  }

  /** Reads a saved game without opening it. */
  async read(id: string): Promise<Game> {
    return parsePgn(await this.#readPgn(id));
  }

  /** Keeps how the game's analysis is going, for the games list. */
  async setReview(id: string, review: Review): Promise<void> {
    await this.#update(id, { review });
  }

  async #update(id: string, change: Partial<StoredGame>): Promise<void> {
    const stored = this.#games.get(id);
    if (!stored) return;
    const updated = { ...stored, ...change };
    if (isDeepStrictEqual(updated, stored)) return;
    this.#games.set(id, updated);
    await this.#saveIndex();
  }

  async #readPgn(id: string): Promise<string> {
    return id === SAMPLE_GAME_ID ? SAMPLE_PGN : readFile(join(this.#dir, `${id}.pgn`), "utf8");
  }

  /** A saved game between the same two named players, on about the same day, with the same moves. */
  async #findSame(game: Game): Promise<string | null> {
    const wanted = describe(game, 0, undefined);
    const white = nameKey(game.headers.White);
    const black = nameKey(game.headers.Black);
    if (!white || !black) return null;
    const moves = movesKey(game);
    for (const [id, stored] of this.#games) {
      if (id === SAMPLE_GAME_ID || stored.plies !== wanted.plies) continue;
      if (nameKey(stored.white) !== white || nameKey(stored.black) !== black) continue;
      if (!sameDay(stored.date, wanted.date)) continue;
      try {
        if (movesKey(await this.read(id)) === moves) return id;
      } catch {
        // Its file is gone or damaged: it cannot be the one to open.
      }
    }
    return null;
  }

  /** Reads a saved game and marks it as the last opened one. */
  async open(id: string, now = Date.now()): Promise<LoadedGame> {
    const stored = this.#games.get(id);
    if (!stored) throw new Error(`Unknown game ${id}`);
    const pgn = await this.#readPgn(id);
    const game = parsePgn(pgn);
    let { side, orientation } = stored;
    if (side === null && id !== SAMPLE_GAME_ID) {
      // Games saved before the user's side was known may be recognised now.
      side = this.#guessSide(game);
      if (side) orientation = side;
    }
    await this.#update(id, { openedAt: now, side, orientation });
    return { id, pgn, game, orientation, side };
  }

  /**
   * Flipping the board says which side the user played (except in the sample game, which is not
   * theirs). Returns the side the user played, as now known.
   */
  async setOrientation(id: string, orientation: Orientation): Promise<Color | null> {
    if (!this.#games.has(id)) return null;
    const side = id === SAMPLE_GAME_ID ? null : orientation;
    await this.#update(id, { orientation, side });
    return side;
  }

  /**
   * The side of `game` the user played, if one player has the user's chess.com name, or is someone
   * the user has played as in another saved game and the other player is not.
   */
  #guessSide(game: Game): Color | null {
    if (this.#username !== null) {
      const user = nameKey(this.#username);
      if (nameKey(game.headers.White) === user) return "white";
      if (nameKey(game.headers.Black) === user) return "black";
    }
    const mine = new Set<string>();
    for (const [id, stored] of this.#games) {
      if (id === SAMPLE_GAME_ID || stored.side === null) continue;
      const key = nameKey(stored.side === "white" ? stored.white : stored.black);
      // "White"/"Black" are what the index shows for players the PGN leaves unknown.
      if (key && key !== stored.side) mine.add(key);
    }
    const white = mine.has(nameKey(game.headers.White));
    const black = mine.has(nameKey(game.headers.Black));
    return white === black ? null : white ? "white" : "black";
  }

  #saveIndex(): Promise<void> {
    return this.#enqueue(async () => {
      await mkdir(this.#dir, { recursive: true, mode: 0o700 });
      const file = join(this.#dir, "index.json");
      const temp = `${file}.${process.pid}.tmp`;
      const games = Object.fromEntries(this.#games);
      await writeFile(temp, `${JSON.stringify({ games }, null, 2)}\n`, {
        mode: 0o600,
      });
      await rename(temp, file);
    });
  }

  #enqueue(task: () => Promise<void>): Promise<void> {
    // Serialize writes; a failed write must not block the ones after it.
    const next = this.#writes.then(task);
    this.#writes = next.catch(() => undefined);
    return next;
  }
}
