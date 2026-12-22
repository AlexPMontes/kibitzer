import { WebSocket } from "ws";
import { ServerMessage } from "../src/shared/protocol.ts";

/** A WebSocket client that queues parsed server messages, like a browser tab would receive them. */
export class TestClient {
  readonly socket: WebSocket;
  readonly #queue: ServerMessage[] = [];
  readonly #waiters: ((message: ServerMessage) => void)[] = [];

  constructor(url: string, origin?: string) {
    this.socket = new WebSocket(url, origin === undefined ? {} : { origin });
    this.socket.on("message", (data) => {
      const message = ServerMessage.parse(JSON.parse(String(data)));
      const waiter = this.#waiters.shift();
      if (waiter) waiter(message);
      else this.#queue.push(message);
    });
  }

  next(): Promise<ServerMessage> {
    const queued = this.#queue.shift();
    if (queued) return Promise.resolve(queued);
    return new Promise((resolve) => this.#waiters.push(resolve));
  }

  /** The next message of this type, skipping others (such as evaluations arriving meanwhile). */
  async nextOf<T extends ServerMessage["type"]>(type: T): Promise<Extract<ServerMessage, { type: T }>> {
    for (;;) {
      const message = await this.next();
      if (message.type === type) return message as Extract<ServerMessage, { type: T }>;
    }
  }

  send(message: unknown): void {
    this.socket.send(JSON.stringify(message));
  }
}
