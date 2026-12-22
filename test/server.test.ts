import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { startServer, type RunningServer } from "../src/server/app.ts";
import { TestClient } from "./wsClient.ts";

let server: RunningServer;
let url: string;

beforeEach(async () => {
  server = await startServer({ host: "127.0.0.1", port: 0, analyseGames: false });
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

    a.send({ type: "board.navigate", gameId: "sample", ply: 5, seq: 1 });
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
    client.send({ type: "board.navigate", gameId: "sample", ply: "five" });
    client.send({ type: "board.navigate", gameId: "sample", ply: 999, seq: 1 });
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

describe("variations over WebSocket", () => {
  it("steps through a variation, answers a click on a replaced one, and replays one from the chat", async () => {
    const client = new TestClient(url);
    const hello = await client.next();
    if (hello.type !== "hello") throw new Error("expected hello");
    server.board.showVariation(22, ["Bxf6", "Qxf6"], null);
    expect(await client.next()).toMatchObject({
      board: { ply: 22, variation: { id: 1, moves: ["Bxf6", "Qxf6"] }, variationIndex: 2 },
      origin: null,
    });

    client.send({ type: "board.viewVariation", gameId: "sample", variationId: 1, index: 1, seq: 1 });
    expect(await client.next()).toMatchObject({ board: { variationIndex: 1 }, origin: { seq: 1 } });
    client.send({ type: "board.viewVariation", gameId: "sample", variationId: 9, index: 2, seq: 2 });
    expect(await client.next()).toMatchObject({ board: { variationIndex: 1 }, origin: { seq: 2 } });

    client.send({ type: "board.showVariation", gameId: "sample", fromPly: 0, moves: ["e4", "e4"] });
    client.send({ type: "board.showVariation", gameId: "sample", fromPly: 0, moves: ["d4", "d5"] });
    expect(await client.next()).toMatchObject({
      board: { ply: 0, variation: { id: 2, moves: ["d4", "d5"] }, variationIndex: 2 },
    });
  });
});

describe("arrows over WebSocket", () => {
  it("broadcasts arrows and clears them when a tab moves the board", async () => {
    const client = new TestClient(url);
    await client.next();
    server.board.setArrows([{ from: "d1", to: "d8", color: "red" }]);
    expect(await client.next()).toMatchObject({
      type: "board.state",
      board: { arrows: [{ from: "d1", to: "d8", color: "red" }] },
      origin: null,
    });
    client.send({ type: "board.navigate", gameId: "sample", ply: 3, seq: 1 });
    expect(await client.next()).toMatchObject({ board: { ply: 3, arrows: [] } });
  });
});
