import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BoardStore } from "../src/server/boardStore.ts";
import { createBoardToolHandlers } from "../src/server/boardTools.ts";
import { createMcpRequestHandler } from "../src/server/mcp/http.ts";
import { createChessMcpServer } from "../src/server/mcp/tools.ts";
import { parsePgn } from "../src/shared/game.ts";
import { SAMPLE_PGN } from "../src/shared/samplePgn.ts";

let board: BoardStore;
let http: Server;
let client: Client;

beforeEach(async () => {
  board = new BoardStore("sample", parsePgn(SAMPLE_PGN));
  const token = randomBytes(16).toString("hex");
  const handle = createMcpRequestHandler({
    token,
    createServer: () => createChessMcpServer(createBoardToolHandlers(board)),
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
      "get_current_position",
      "get_game_context",
      "go_to_move",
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
});
