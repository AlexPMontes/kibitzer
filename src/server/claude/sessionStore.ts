import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";

const StoredSession = z.object({
  /** Claude Code session id (UUID) holding this game's conversation. */
  claudeSessionId: z.string(),
  /** True once Claude has created the session, so later turns must `--resume` it. */
  started: z.boolean(),
});
export type StoredSession = z.infer<typeof StoredSession>;

const SessionsFile = z.record(z.string(), StoredSession);

/** Maps each game to its Claude session, persisted as a small JSON file. */
export class SessionStore {
  readonly #file: string;
  #writes: Promise<void> = Promise.resolve();

  constructor(file: string) {
    this.#file = file;
  }

  async get(gameId: string): Promise<StoredSession | undefined> {
    return (await this.#read())[gameId];
  }

  set(gameId: string, session: StoredSession): Promise<void> {
    // Serialize writes so concurrent updates don't overwrite each other.
    this.#writes = this.#writes.then(async () => {
      const all = { ...(await this.#read()), [gameId]: session };
      await mkdir(dirname(this.#file), { recursive: true });
      const temp = `${this.#file}.${process.pid}.tmp`;
      await writeFile(temp, `${JSON.stringify(all, null, 2)}\n`, { mode: 0o600 });
      await rename(temp, this.#file);
    });
    return this.#writes;
  }

  async #read(): Promise<Record<string, StoredSession>> {
    let text: string;
    try {
      text = await readFile(this.#file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
      throw error;
    }
    const parsed = SessionsFile.safeParse(JSON.parse(text));
    if (!parsed.success) {
      console.warn(`ignoring malformed ${this.#file}`);
      return {};
    }
    return parsed.data;
  }
}
