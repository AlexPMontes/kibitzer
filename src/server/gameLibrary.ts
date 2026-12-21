import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { Game } from "../shared/game.ts";
import { parsePgn } from "../shared/game.ts";
import { Orientation, type GameSummary } from "../shared/protocol.ts";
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
});
type StoredGame = z.infer<typeof StoredGame>;

const IndexFile = z.object({ games: z.record(z.string(), StoredGame) });

export interface LoadedGame {
  readonly id: string;
  readonly pgn: string;
  readonly game: Game;
  readonly orientation: Orientation;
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
  };
}

/**
 * The user's games, saved under ~/.kibitzer/games: one `<id>.pgn` per game and an `index.json`
 * with what the recent games list shows. They never leave the user's computer.
 */
export class GameLibrary {
  readonly #dir: string;
  readonly #games: Map<string, StoredGame>;
  #writes: Promise<void> = Promise.resolve();

  private constructor(dir: string, games: Map<string, StoredGame>) {
    this.#dir = dir;
    this.#games = games;
  }

  static async load(dir: string): Promise<GameLibrary> {
    const games = new Map<string, StoredGame>();
    const file = join(dir, "index.json");
    try {
      const parsed = IndexFile.safeParse(JSON.parse(await readFile(file, "utf8")));
      if (parsed.success) for (const [id, game] of Object.entries(parsed.data.games)) games.set(id, game);
      else console.warn(`ignoring malformed ${file}`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.warn(`could not read ${file}`, error);
    }
    if (!games.has(SAMPLE_GAME_ID)) games.set(SAMPLE_GAME_ID, describe(parsePgn(SAMPLE_PGN), 0, undefined));
    return new GameLibrary(dir, games);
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
   * Saves a pasted game and returns its id. Pasting a game that is already saved returns the
   * existing id. Throws a PgnImportError if the PGN cannot be read.
   */
  async import(input: string, now = Date.now()): Promise<string> {
    const { id, pgn, game } = importPgn(input);
    if (this.#games.has(id)) return id;
    this.#games.set(id, describe(game, now, undefined));
    await this.#enqueue(async () => {
      await mkdir(this.#dir, { recursive: true, mode: 0o700 });
      await writeFile(join(this.#dir, `${id}.pgn`), `${pgn}\n`, { mode: 0o600 });
    });
    await this.#saveIndex();
    return id;
  }

  /** Reads a saved game and marks it as the last opened one. */
  async open(id: string, now = Date.now()): Promise<LoadedGame> {
    const stored = this.#games.get(id);
    if (!stored) throw new Error(`Unknown game ${id}`);
    const pgn = id === SAMPLE_GAME_ID ? SAMPLE_PGN : await readFile(join(this.#dir, `${id}.pgn`), "utf8");
    const game = parsePgn(pgn);
    this.#games.set(id, { ...stored, openedAt: now });
    await this.#saveIndex();
    return { id, pgn, game, orientation: stored.orientation };
  }

  async setOrientation(id: string, orientation: Orientation): Promise<void> {
    const stored = this.#games.get(id);
    if (!stored || stored.orientation === orientation) return;
    this.#games.set(id, { ...stored, orientation });
    await this.#saveIndex();
  }

  #saveIndex(): Promise<void> {
    return this.#enqueue(async () => {
      await mkdir(this.#dir, { recursive: true, mode: 0o700 });
      const file = join(this.#dir, "index.json");
      const temp = `${file}.${process.pid}.tmp`;
      const games = Object.fromEntries(this.#games);
      await writeFile(temp, `${JSON.stringify({ games }, null, 2)}\n`, { mode: 0o600 });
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
