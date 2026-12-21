import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { applyChatEvent, ChatEvent, EMPTY_CHAT, type ChatState } from "../shared/chat.ts";

/**
 * A game's chat transcript on disk: one chat event per line (JSONL), replayed with the same
 * reducer the browsers use. Streamed text is buffered and written as one event when something
 * else happens, so a reply takes a few lines instead of one per token.
 */
export class ChatLog {
  readonly #file: string;
  #pendingDelta: { id: string; text: string } | null = null;
  #writes: Promise<void> = Promise.resolve();

  constructor(file: string) {
    this.#file = file;
  }

  /** The saved transcript. A reply cut off by a restart is marked as failed. */
  async load(): Promise<ChatState> {
    let text: string;
    try {
      text = await readFile(this.#file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return EMPTY_CHAT;
      throw error;
    }
    let state = EMPTY_CHAT;
    for (const line of text.split("\n")) {
      if (line.trim() === "") continue;
      let json: unknown;
      try {
        json = JSON.parse(line);
      } catch {
        continue;
      }
      const event = ChatEvent.safeParse(json);
      if (event.success) state = applyChatEvent(state, event.data);
    }
    const last = state.messages.at(-1);
    if (last?.status === "streaming") {
      state = applyChatEvent(state, {
        type: "chat.turnEnded",
        id: last.id,
        status: "failed",
        error: "Interrupted: Kibitzer was restarted during this reply.",
      });
    }
    return state;
  }

  append(event: ChatEvent): void {
    if (event.type === "chat.delta") {
      if (this.#pendingDelta?.id === event.id) this.#pendingDelta.text += event.text;
      else {
        this.#flushDelta();
        this.#pendingDelta = { id: event.id, text: event.text };
      }
      return;
    }
    this.#flushDelta();
    this.#write(event);
  }

  /** Empties the transcript (a new conversation). */
  reset(): Promise<void> {
    this.#pendingDelta = null;
    return this.#enqueue(async () => {
      await mkdir(dirname(this.#file), { recursive: true });
      await writeFile(this.#file, "", { mode: 0o600 });
    });
  }

  /** Resolves once everything appended so far is on disk. */
  async flush(): Promise<void> {
    this.#flushDelta();
    await this.#writes;
  }

  #flushDelta(): void {
    if (!this.#pendingDelta) return;
    const { id, text } = this.#pendingDelta;
    this.#pendingDelta = null;
    this.#write({ type: "chat.delta", id, text });
  }

  #write(event: ChatEvent): void {
    void this.#enqueue(async () => {
      await mkdir(dirname(this.#file), { recursive: true });
      await appendFile(this.#file, `${JSON.stringify(event)}\n`, { mode: 0o600 });
    });
  }

  #enqueue(task: () => Promise<void>): Promise<void> {
    this.#writes = this.#writes.then(task).catch((error: unknown) => {
      console.error(`could not write ${this.#file}`, error);
    });
    return this.#writes;
  }
}
