import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";
import { DEFAULT_CHAT_MODEL, Settings } from "../shared/protocol.ts";

const SettingsFile = Settings.partial();

/** The user's preferences, remembered across restarts in a small JSON file. */
export class SettingsStore {
  readonly #file: string;
  #settings: Settings;

  private constructor(file: string, settings: Settings) {
    this.#file = file;
    this.#settings = settings;
  }

  static async load(
    file: string,
    defaults: Settings = { model: DEFAULT_CHAT_MODEL, chessComUser: null },
  ): Promise<SettingsStore> {
    let stored: z.infer<typeof SettingsFile> = {};
    try {
      const parsed = SettingsFile.safeParse(JSON.parse(await readFile(file, "utf8")));
      if (parsed.success) stored = parsed.data;
      else console.warn(`ignoring malformed ${file}`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.warn(`could not read ${file}`, error);
    }
    return new SettingsStore(file, {
      model: stored.model ?? defaults.model,
      chessComUser: stored.chessComUser ?? defaults.chessComUser,
    });
  }

  get current(): Settings {
    return this.#settings;
  }

  async update(change: Partial<Settings>): Promise<Settings> {
    this.#settings = { ...this.#settings, ...change };
    await mkdir(dirname(this.#file), { recursive: true });
    const temp = `${this.#file}.${process.pid}.tmp`;
    await writeFile(temp, `${JSON.stringify(this.#settings, null, 2)}\n`, { mode: 0o600 });
    await rename(temp, this.#file);
    return this.#settings;
  }
}
