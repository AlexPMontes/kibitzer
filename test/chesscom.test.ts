import { rm } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startServer, type RunningServer } from "../src/server/app.ts";
import { TestClient } from "./wsClient.ts";

const API = "https://api.chess.com/pub/player/alice";
const MOVES = "1. e4 {[%clk 0:10:00]} 1... e5 {[%clk 0:09:58]} 2. Nf3 {[%clk 0:09:55]} 2... Nc6 {[%clk 0:09:50]} 0-1";
const HEADERS = `[White "Bob"]\n[Black "Alice"]\n[Date "2026.12.01"]\n[Result "0-1"]\n[CurrentPosition "8/8/8/8/8/8/8/K1k5 w - - 0 3"]`;

const answers: Record<string, unknown> = {
  [`${API}/games/archives`]: { archives: [`${API}/games/2026/12`] },
  [`${API}/games/2026/12`]: {
    games: [
      {
        uuid: "game-1",
        url: "https://www.chess.com/game/live/1",
        pgn: `${HEADERS}\n\n${MOVES}\n`,
        end_time: 1_796_000_000,
        time_control: "600",
        time_class: "rapid",
        rules: "chess",
        white: { username: "Bob", rating: 1210, result: "resigned" },
        black: { username: "Alice", rating: 1200, result: "win" },
      },
    ],
  },
  [API]: {},
  "https://api.chess.com/pub/player/bob": { avatar: "https://images.chesscomfiles.com/bob.png" },
};
const BOB_PICTURE = "https://images.chesscomfiles.com/bob.png";
const asked: string[] = [];
const fakeFetch = ((url: string) => {
  asked.push(url);
  if (url === BOB_PICTURE) return Promise.resolve(new Response("x", { headers: { "content-type": "image/png" } }));
  return Promise.resolve(url in answers ? Response.json(answers[url]) : new Response("{}", { status: 404 }));
}) as typeof fetch;

let server: RunningServer;
const start = () => startServer({ host: "127.0.0.1", port: 0, analyseGames: false, fetch: fakeFetch });

beforeEach(async () => {
  // Each test starts without a remembered username or saved games.
  await rm(process.env.KIBITZER_HOME!, { recursive: true, force: true });
  asked.length = 0;
  server = await start();
});
afterEach(() => server.close());

const connect = () => new TestClient(`ws://127.0.0.1:${server.port}/ws`);

describe("chess.com games over WebSocket", () => {
  it("lists the user's games, opens one from their side and remembers who they are", async () => {
    const client = connect();
    expect(await client.nextOf("hello")).toMatchObject({ settings: { chessComUser: null } });
    client.send({ type: "chesscom.list", username: "alice", count: 50 });
    expect((await client.nextOf("settings.state")).settings.chessComUser).toBe("alice");
    expect(await client.nextOf("chesscom.games")).toMatchObject({
      games: [
        {
          id: "game-1",
          side: "black",
          winner: "black",
          white: { name: "Bob", rating: 1210 },
          ending: "resigned",
          finalFen: "8/8/8/8/8/8/8/K1k5 w - - 0 3",
        },
      ],
      hasMore: false,
      stale: null,
    });
    expect(await client.nextOf("chesscom.avatar")).toMatchObject({ avatar: null });

    client.send({ type: "chesscom.open", id: "game-1" });
    const opened = await client.nextOf("game.opened");
    expect(opened.game.orientation).toBe("black");
    const avatars = { white: "data:image/png;base64,eA==", black: null };
    expect(await client.nextOf("game.avatars")).toMatchObject({ gameId: opened.game.id, avatars });
    expect(await connect().nextOf("hello")).toMatchObject({ avatars });

    await server.close();
    server = await start();
    expect(await connect().nextOf("hello")).toMatchObject({
      settings: { chessComUser: "alice" },
      game: { id: opened.game.id },
    });
  });

  it("recognises the user's side in the game that is already open", async () => {
    const client = connect();
    await client.nextOf("hello");
    client.send({ type: "game.import", pgn: `${HEADERS}\n\n1. d4 d5 0-1` });
    expect((await client.nextOf("game.opened")).game.orientation).toBe("white");
    client.send({ type: "chesscom.list", username: "Alice", count: 50 });
    expect((await client.nextOf("game.orientation")).orientation).toBe("black");
  });

  it("marks a pasted game as one of the user's list, and opens that same one from it", async () => {
    const client = connect();
    await client.nextOf("hello");
    client.send({ type: "game.import", pgn: `${HEADERS}\n\n1. e4 e5 2. Nf3 Nc6 0-1` });
    const pasted = (await client.nextOf("game.opened")).game.id;
    expect((await client.nextOf("games.list")).games.find((game) => game.id === pasted)?.chessComId).toBeNull();
    // Until it is known to be in the user's list, opening it contacts nobody.
    expect(asked).toEqual([]);
    client.send({ type: "chesscom.list", username: "alice", count: 50 });
    expect((await client.nextOf("games.list")).games.find((game) => game.id === pasted)?.chessComId).toBe("game-1");

    await server.close();
    server = await start();
    // Already saved: it opens without listing the games again.
    const later = connect();
    await later.nextOf("hello");
    later.send({ type: "chesscom.open", id: "game-1" });
    expect((await later.nextOf("game.opened")).game.id).toBe(pasted);
  });

  it("explains an unknown player and a game it has not listed", async () => {
    const client = connect();
    await client.nextOf("hello");
    client.send({ type: "chesscom.list", username: "nobody", count: 50 });
    expect((await client.nextOf("chesscom.failed")).reason).toMatch(/no player/);
    client.send({ type: "chesscom.open", id: "game-9" });
    expect((await client.nextOf("game.rejected")).reason).toMatch(/Refresh/);
  });
});
