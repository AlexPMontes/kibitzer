import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ChessComClient } from "./client.ts";

const NOW = Date.UTC(2026, 11, 15);
const API = "https://api.chess.com/pub/player/alice";

function apiGame(id: string, day: number, extra: object = {}) {
  return {
    uuid: id,
    url: `https://www.chess.com/game/live/${id}`,
    pgn: `[White "Alice"]\n[Black "Bob"]\n\n1. e4 {[%clk 0:10:00]} 1... e5 1-0\n`,
    end_time: day,
    time_control: "600",
    time_class: "rapid",
    rules: "chess",
    white: { username: "Alice", rating: 1200, result: "win" },
    black: { username: "Bob", rating: 1210, result: "resigned" },
    ...extra,
  };
}

let dir: string;
let requests: string[];
let answers: Record<string, () => Response>;
let now: number;

const json =
  (body: unknown, headers: Record<string, string> = {}) =>
  () =>
    Response.json(body, { headers });

const fakeFetch = ((url: string, init?: RequestInit) => {
  const etag = new Headers(init?.headers).get("if-none-match");
  requests.push(url.replace(API, "") + (etag ? ` etag ${etag}` : ""));
  const answer = answers[url];
  return answer ? Promise.resolve(answer()) : Promise.reject(new TypeError("fetch failed"));
}) as typeof fetch;

const client = () => new ChessComClient({ dir, fetch: fakeFetch, now: () => now });

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "kibitzer-chesscom-"));
  requests = [];
  now = NOW;
  answers = {
    [`${API}/games/archives`]: json({ archives: [`${API}/games/2026/11`, `${API}/games/2026/12`] }),
    [`${API}/games/2026/11`]: json({ games: [apiGame("a", 1), apiGame("b", 2)] }),
    [`${API}/games/2026/12`]: json(
      { games: [apiGame("c", 3), apiGame("d", 4, { rules: "chess960" }), apiGame("e", 5)] },
      { etag: '"v1"' },
    ),
  };
});

afterEach(() => rm(dir, { recursive: true, force: true }));

describe("ChessComClient", () => {
  it("lists the latest games first, going back only as many months as needed", async () => {
    const two = await client().games("Alice", 1);
    expect(two.games.map((game) => game.uuid)).toEqual(["e"]);
    expect(two.hasMore).toBe(true);
    expect(requests).toEqual(["/games/archives", "/games/2026/12"]);

    const all = await client().games("alice", 50);
    expect(all.games.map((game) => game.uuid)).toEqual(["e", "c", "b", "a"]);
    expect(all).toMatchObject({ hidden: 1, hasMore: false, stale: null });
  });

  it("never downloads a finished month twice, and asks only for changes in the current one", async () => {
    await client().games("alice", 50);
    requests = [];
    answers[`${API}/games/2026/12`] = () => new Response(null, { status: 304 });
    expect((await client().games("alice", 50)).games).toHaveLength(4);
    expect(requests).toEqual(["/games/archives", '/games/2026/12 etag "v1"']);
  });

  it("downloads a month again if it was still being played when it was saved", async () => {
    await client().games("alice", 1);
    now = Date.UTC(2027, 0, 20);
    requests = [];
    await client().games("alice", 1);
    expect(requests).toContain('/games/2026/12 etag "v1"');
    requests = [];
    await client().games("alice", 1);
    expect(requests).toEqual(["/games/archives"]);
  });

  it("shows the saved games when chess.com cannot be reached, saying so", async () => {
    await client().games("alice", 50);
    answers = {};
    const offline = await client().games("alice", 50);
    expect(offline.games).toHaveLength(4);
    expect(offline.stale).toMatch(/internet connection/);
  });

  it("explains an unknown player, a rate limit and a missing connection", async () => {
    answers[`${API}/games/archives`] = () => new Response("{}", { status: 404 });
    await expect(client().games("alice", 50)).rejects.toThrow("no player with that username");
    answers[`${API}/games/archives`] = () => new Response("", { status: 429 });
    await expect(client().games("alice", 50)).rejects.toThrow("asks to wait");
    answers = {};
    await expect(client().games("alice", 50)).rejects.toThrow("Could not reach chess.com");
  });

  it("skips games without moves", async () => {
    answers[`${API}/games/2026/12`] = json({
      games: [apiGame("x", 9, { pgn: '[White "Alice"]\n\n0-1\n' }), apiGame("y", 8, { pgn: undefined })],
    });
    expect(await client().games("alice", 1)).toMatchObject({ games: [{ uuid: "b" }], hidden: 2 });
  });

  it("downloads the player's picture once a day, and only from chess.com's image server", async () => {
    const image = "https://images.chesscomfiles.com/uploads/a.png";
    answers[API] = json({ avatar: image });
    answers[image] = () => new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/png" } });
    expect(await client().avatar("alice")).toBe("data:image/png;base64,AQID");
    requests = [];
    expect(await client().avatar("alice")).toBe("data:image/png;base64,AQID");
    expect(requests).toEqual([]);

    now += 2 * 24 * 60 * 60 * 1000;
    answers[API] = json({ avatar: "https://example.com/a.png" });
    expect(await client().avatar("alice")).toBeNull();
    expect(requests).toEqual([""]);
  });
});
