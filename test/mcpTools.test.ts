import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { BoardStore } from "../src/server/boardStore.ts";
import { createBoardToolHandlers } from "../src/server/boardTools.ts";
import { EnginePool } from "../src/server/engine/pool.ts";
import { createMcpRequestHandler } from "../src/server/mcp/http.ts";
import { createChessMcpServer } from "../src/server/mcp/tools.ts";
import { parsePgn } from "../src/shared/game.ts";
import { SAMPLE_PGN } from "../src/shared/samplePgn.ts";

const pool = new EnginePool({ size: 1, hashMb: 16 });
afterAll(() => pool.close());

let board: BoardStore;
let http: Server;
let client: Client;

beforeEach(async () => {
  board = new BoardStore("sample", parsePgn(SAMPLE_PGN));
  const token = randomBytes(16).toString("hex");
  const handle = createMcpRequestHandler({
    token,
    createServer: () => createChessMcpServer(createBoardToolHandlers(board, { pool, nodes: 50_000 })),
  });
  http = createServer((req, res) => void handle(req, res));
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  const { port } = http.address() as AddressInfo;
  client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
});

afterEach(async () => {
  await client.close();
  await new Promise<void>((resolve) => http.close(() => resolve()));
});

async function call(name: string, args: Record<string, unknown> = {}) {
  const result = await client.callTool({ name, arguments: args });
  const content = result.content as { type: string; text: string }[];
  return { isError: result.isError === true, text: content[0]?.text ?? "" };
}

describe("chess MCP tools", () => {
  it("lists exactly the board tools", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      "clear_arrows",
      "draw_arrows",
      "evaluate_position",
      "get_current_position",
      "get_game_context",
      "go_to_move",
      "is_legal_move",
      "ping",
    ]);
  });

  it("get_game_context lists the players and every move with its ply", async () => {
    const { text } = await call("get_game_context");
    expect(text).toContain("White: Paul Morphy");
    expect(text).toContain("ply 1: 1.e4");
    expect(text).toContain("ply 23: 12.O-O-O");
    expect(text).toContain("ply 33: 17.Rd8#");
  });

  it("go_to_move moves the board and reports the position", async () => {
    const result = JSON.parse((await call("go_to_move", { ply: 23 })).text);
    expect(result).toMatchObject({ ply: 23, move: "12.O-O-O", sideToMove: "black", lastPly: 33 });
    expect(board.state.ply).toBe(23);
  });

  it("draw_arrows replaces the arrows, defaulting to green; clear_arrows removes them", async () => {
    await call("draw_arrows", { arrows: [{ from: "a1", to: "a8", color: "red" }] });
    await call("draw_arrows", { arrows: [{ from: "e2", to: "e4" }] });
    expect(board.state.arrows).toEqual([{ from: "e2", to: "e4", color: "green" }]);
    const position = JSON.parse((await call("get_current_position")).text);
    expect(position.arrows).toEqual([{ from: "e2", to: "e4", color: "green" }]);
    await call("clear_arrows");
    expect(board.state.arrows).toEqual([]);
  });

  it("moving the board clears the arrows", async () => {
    await call("draw_arrows", { arrows: [{ from: "e2", to: "e4" }] });
    await call("go_to_move", { ply: 4 });
    expect(board.state.arrows).toEqual([]);
  });

  it("rejects invalid arrows without touching the board", async () => {
    for (const arrows of [[{ from: "z9", to: "e4" }], [{ from: "e4", to: "e4" }], [{ from: "e2", to: "e4", color: "pink" }], []]) {
      expect((await call("draw_arrows", { arrows })).isError).toBe(true);
    }
    expect(board.state).toMatchObject({ arrows: [], version: 0 });
  });

  it("evaluate_position evaluates the viewed position by default, from White's point of view", async () => {
    board.navigate(30, null);
    const result = JSON.parse((await call("evaluate_position")).text);
    expect(result).toMatchObject({
      position: "after 15...Nxd7 (ply 30), the position the user is viewing",
      sideToMove: "white",
      lines: [{ eval: "#2" }],
    });
  });

  it("evaluate_position plays an alternative from a game position and returns several lines", async () => {
    const result = JSON.parse((await call("evaluate_position", { ply: 17, moves: ["Qb4"], lines: 2 })).text);
    expect(result.position).toBe("after 9.Bg5 (ply 17), then 9...Qb4");
    expect(result.sideToMove).toBe("white");
    expect(result.lines).toHaveLength(2);
    expect(result.lines[0].moves).toMatch(/^10\./);
    expect(result.lines[0].eval).toMatch(/^[+-]\d+\.\d\d$|^#-?\d+$/);
  });

  it("evaluate_position explains an illegal move as an error", async () => {
    const result = await call("evaluate_position", { ply: 17, moves: ["Qh8"] });
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/"Qh8" is not legal.*Legal moves/);
  });

  it("is_legal_move answers yes with the move's SAN, or no with the legal moves", async () => {
    const yes = JSON.parse((await call("is_legal_move", { ply: 17, move: "Nbd7" })).text);
    expect(yes).toMatchObject({ legal: true, san: "Nbd7" });
    const no = JSON.parse((await call("is_legal_move", { ply: 17, move: "Ke6" })).text);
    expect(no.legal).toBe(false);
    expect(no.legalMoves).toContain("Nbd7");
  });
});
