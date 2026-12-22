import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";

const API = "https://api.chess.com/pub/player";
const USER_AGENT = "kibitzer";
const TIMEOUT_MS = 15_000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** chess.com serves avatars from here; nothing else a profile names is ever downloaded. */
const AVATAR_HOST = "images.chesscomfiles.com";
const MAX_AVATAR_BYTES = 200_000;

/** A failure with a message meant for the user. */
export class ChessComError extends Error {
  /** True when asking again later can work, so a cached copy is better than nothing. */
  readonly temporary: boolean;

  constructor(message: string, temporary: boolean) {
    super(message);
    this.temporary = temporary;
  }
}

const ApiPlayer = z.object({ username: z.string(), rating: z.number().optional(), result: z.string() });

/** What we keep of each game: chess.com's own fields, without the ones nothing uses. */
const ApiGame = z.object({
  uuid: z.string(),
  url: z.string(),
  pgn: z.string().optional(),
  end_time: z.number(),
  time_control: z.string(),
  time_class: z.string(),
  rules: z.string(),
  rated: z.boolean().optional(),
  accuracies: z.object({ white: z.number(), black: z.number() }).optional(),
  white: ApiPlayer,
  black: ApiPlayer,
});
export type ApiGame = z.infer<typeof ApiGame>;

const CachedMonth = z.object({ etag: z.string().nullable(), fetchedAt: z.number(), games: z.array(ApiGame) });
type CachedMonth = z.infer<typeof CachedMonth>;
const CachedMonths = z.object({ months: z.array(z.string()) });
const CachedAvatar = z.object({ fetchedAt: z.number(), avatar: z.string().nullable() });

export interface PlayerGames {
  /** Most recent first; only standard chess games with moves. */
  readonly games: readonly ApiGame[];
  /** Games of other variants (or without moves) skipped among the ones looked at. */
  readonly hidden: number;
  readonly hasMore: boolean;
  /** Why this comes from the saved copy instead of chess.com, or null if it is up to date. */
  readonly stale: string | null;
}

export interface ChessComOptions {
  /** Where downloaded months are kept. */
  readonly dir: string;
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
}

function hasMoves(pgn: string | undefined): boolean {
  return pgn !== undefined && /^1\.\s*\S/m.test(pgn);
}

/** A month ("2026/11") cannot change once it is over; a day of margin covers time zones. */
function isFinal(month: string, fetchedAt: number): boolean {
  const [year, number] = month.split("/").map(Number);
  return fetchedAt > Date.UTC(year!, number!, 1) + DAY_MS;
}

/**
 * Reads a player's games from chess.com's public API (no account or key), one request at a time as
 * chess.com asks, and keeps what it downloads. Only the username is ever sent.
 */
export class ChessComClient {
  readonly #dir: string;
  readonly #fetch: typeof fetch;
  readonly #now: () => number;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(options: ChessComOptions) {
    this.#dir = options.dir;
    this.#fetch = options.fetch ?? fetch;
    this.#now = options.now ?? Date.now;
  }

  /** The player's last `count` games. Throws a ChessComError if there is nothing to show. */
  games(username: string, count: number): Promise<PlayerGames> {
    return this.#enqueue(() => this.#games(username.toLowerCase(), count));
  }

  /** The player's picture as a data URL, or null if they have none or it cannot be read. */
  avatar(username: string): Promise<string | null> {
    return this.#enqueue(() => this.#avatar(username.toLowerCase()));
  }

  async #games(user: string, count: number): Promise<PlayerGames> {
    let stale: string | null = null;
    /** Falls back to the saved copy when chess.com cannot answer now. */
    const orCached = async <T>(ask: () => Promise<T>, cached: T | null): Promise<T> => {
      if (stale !== null && cached) return cached;
      try {
        return await ask();
      } catch (error) {
        if (!(error instanceof ChessComError) || !error.temporary || !cached) throw error;
        stale = error.message;
        return cached;
      }
    };

    const monthsFile = join(this.#dir, user, "months.json");
    const { months } = await orCached(
      () => this.#fetchMonths(user, monthsFile),
      await readCache(monthsFile, CachedMonths),
    );

    const games: ApiGame[] = [];
    let hidden = 0;
    // One game more than asked tells whether there are more to load.
    for (const month of [...months].reverse()) {
      const file = join(this.#dir, user, `${month.replace("/", "-")}.json`);
      const cached = await readCache(file, CachedMonth);
      let content: CachedMonth;
      if (cached && isFinal(month, cached.fetchedAt)) content = cached;
      else {
        try {
          content = await orCached(() => this.#fetchMonth(user, month, file, cached), cached);
        } catch (error) {
          // What was already read is still worth showing.
          if (!(error instanceof ChessComError) || games.length === 0) throw error;
          return { games: games.slice(0, count), hidden, hasMore: true, stale: error.message };
        }
      }
      for (const game of [...content.games].sort((a, b) => b.end_time - a.end_time)) {
        if (game.rules === "chess" && hasMoves(game.pgn)) games.push(game);
        else hidden += 1;
        if (games.length > count) return { games: games.slice(0, count), hidden, hasMore: true, stale };
      }
    }
    return { games, hidden, hasMore: false, stale };
  }

  async #fetchMonths(user: string, file: string): Promise<{ months: string[] }> {
    const response = await this.#get(`${API}/${user}/games/archives`);
    const { archives } = await readJson(response, z.object({ archives: z.array(z.string()) }));
    const months = archives.flatMap((url) => /\/(\d{4}\/\d{2})$/.exec(url)?.[1] ?? []).sort();
    await writeCache(file, { months });
    return { months };
  }

  async #fetchMonth(user: string, month: string, file: string, cached: CachedMonth | null): Promise<CachedMonth> {
    const response = await this.#get(`${API}/${user}/games/${month}`, cached?.etag ?? null);
    const fetchedAt = this.#now();
    const content =
      response.status === 304 && cached
        ? { ...cached, fetchedAt }
        : {
            etag: response.headers.get("etag"),
            fetchedAt,
            games: (await readJson(response, z.object({ games: z.array(ApiGame) }))).games,
          };
    await writeCache(file, content);
    return content;
  }

  async #avatar(user: string): Promise<string | null> {
    const file = join(this.#dir, user, "avatar.json");
    const cached = await readCache(file, CachedAvatar);
    if (cached && this.#now() - cached.fetchedAt < DAY_MS) return cached.avatar;
    try {
      const profile = await readJson(await this.#get(`${API}/${user}`), z.object({ avatar: z.string().optional() }));
      const avatar = profile.avatar === undefined ? null : await this.#download(profile.avatar);
      await writeCache(file, { fetchedAt: this.#now(), avatar });
      return avatar;
    } catch (error) {
      if (!(error instanceof ChessComError)) throw error;
      return cached?.avatar ?? null;
    }
  }

  async #download(address: string): Promise<string | null> {
    if (!URL.canParse(address)) return null;
    const url = new URL(address);
    if (url.protocol !== "https:" || url.host !== AVATAR_HOST) return null;
    const response = await this.#get(url.href);
    const type = response.headers.get("content-type")?.split(";")[0] ?? "";
    if (!/^image\/(jpeg|png|gif|webp)$/.test(type)) return null;
    if (Number(response.headers.get("content-length") ?? 0) > MAX_AVATAR_BYTES) return null;
    let bytes: Buffer;
    try {
      bytes = Buffer.from(new Uint8Array(await response.arrayBuffer()));
    } catch {
      throw unreachable();
    }
    return bytes.length > MAX_AVATAR_BYTES ? null : `data:${type};base64,${bytes.toString("base64")}`;
  }

  async #get(url: string, etag: string | null = null): Promise<Response> {
    let response: Response;
    try {
      response = await this.#fetch(url, {
        headers: { "user-agent": USER_AGENT, ...(etag === null ? {} : { "if-none-match": etag }) },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw unreachable();
    }
    if (response.ok || response.status === 304) return response;
    if (response.status === 404 || response.status === 410) {
      throw new ChessComError("chess.com has no player with that username.", false);
    }
    if (response.status === 429) {
      throw new ChessComError("chess.com asks to wait before more requests. Try again in a minute.", true);
    }
    throw new ChessComError(`chess.com is not answering properly (error ${response.status}). Try again later.`, true);
  }

  #enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.#queue.then(task);
    this.#queue = next.catch(() => undefined);
    return next;
  }
}

function unreachable(): ChessComError {
  return new ChessComError("Could not reach chess.com. Check your internet connection.", true);
}

async function readJson<T>(response: Response, schema: z.ZodType<T>): Promise<T> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw unreachable();
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new ChessComError("chess.com answered something Kibitzer does not understand.", true);
  return parsed.data;
}

async function readCache<T>(file: string, schema: z.ZodType<T>): Promise<T | null> {
  try {
    const parsed = schema.safeParse(JSON.parse(await readFile(file, "utf8")));
    return parsed.success ? parsed.data : null;
  } catch {
    // Missing or damaged: download it again.
    return null;
  }
}

async function writeCache(file: string, content: unknown): Promise<void> {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${process.pid}.tmp`;
  await writeFile(temp, JSON.stringify(content), { mode: 0o600 });
  await rename(temp, file);
}
