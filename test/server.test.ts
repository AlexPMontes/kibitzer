import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { startServer, type RunningServer } from "../src/server/app.ts";
import { ServerMessage } from "../src/shared/protocol.ts";

/** A WebSocket client that queues parsed server messages, like a browser tab would receive them. */
class TestClient {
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

  send(message: unknown): void {
    this.socket.send(JSON.stringify(message));
  }
}

let server: RunningServer;
let url: string;

beforeEach(async () => {
  server = await startServer({ host: "127.0.0.1", port: 0 });
  url = `ws://127.0.0.1:${server.port}/ws`;
});

afterEach(async () => {
  await server.close();
});

describe("board sync over WebSocket", () => {
  it("greets each client with the game and the current board", async () => {
    const client = new TestClient(url);
    const hello = await client.next();
    expect(hello).toMatchObject({ type: "hello", game: { id: "sample" }, board: { ply: 0 } });
  });

  it("broadcasts one tab's navigation to every tab, tagged with its origin", async () => {
    const a = new TestClient(url);
    const b = new TestClient(url);
    const helloA = await a.next();
    await b.next();
    if (helloA.type !== "hello") throw new Error("expected hello");

    a.send({ type: "board.navigate", ply: 5, seq: 1 });
    const expected = {
      type: "board.state",
      board: { ply: 5, version: 1 },
      origin: { clientId: helloA.clientId, seq: 1 },
    };
    expect(await a.next()).toMatchObject(expected);
    expect(await b.next()).toMatchObject(expected);
  });

  it("broadcasts server-side changes (as Claude will make them) with no origin", async () => {
    const client = new TestClient(url);
    await client.next();
    server.board.navigate(12, null);
    expect(await client.next()).toMatchObject({ type: "board.state", board: { ply: 12 }, origin: null });
  });

  it("clamps navigation to the game and ignores invalid messages", async () => {
    const client = new TestClient(url);
    await client.next();
    client.send({ type: "board.navigate", ply: "five" });
    client.send({ type: "board.navigate", ply: 999, seq: 1 });
    expect(await client.next()).toMatchObject({ board: { ply: 33 } });
  });

  it("rejects WebSocket connections from other websites", async () => {
    const socket = new WebSocket(url, { origin: "https://evil.example" });
    const status = await new Promise<number | undefined>((resolve) => {
      socket.on("unexpected-response", (_req, res) => resolve(res.statusCode));
      socket.on("error", () => resolve(undefined));
    });
    expect(status).toBe(403);
  });

  it("accepts the server's own origin", async () => {
    const client = new TestClient(url, `http://127.0.0.1:${server.port}`);
    expect(await client.next()).toMatchObject({ type: "hello" });
  });
});
