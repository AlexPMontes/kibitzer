import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { WebSocket } from "ws";
import type { ServerMessage } from "../shared/protocol.ts";
import { startServer, type RunningServer } from "./app.ts";

let home: string;
let server: RunningServer | null = null;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "kibitzer-app-"));
  vi.stubEnv("KIBITZER_HOME", home);
});

afterEach(async () => {
  await server?.close();
  server = null;
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true, maxRetries: 5 });
});

async function start(options: { onQuit?: () => void; quitWhenUnusedMs?: number }): Promise<RunningServer> {
  server = await startServer({ host: "127.0.0.1", port: 0, analyseGames: false, ...options });
  return server;
}

/** A tab, once it has got its first message. */
async function openTab({ port }: RunningServer): Promise<{ socket: WebSocket; messages: ServerMessage[] }> {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const messages: ServerMessage[] = [];
  socket.on("message", (data) => messages.push(JSON.parse(String(data)) as ServerMessage));
  await vi.waitFor(() => expect(messages[0]?.type).toBe("hello"), 5_000);
  return { socket, messages };
}

test("a tab can turn Kibitzer off, and every tab is told", async () => {
  const onQuit = vi.fn();
  const running = await start({ onQuit });
  const [one, other] = await Promise.all([openTab(running), openTab(running)]);
  expect(one.messages[0]).toMatchObject({ canQuit: true });

  one.socket.send(JSON.stringify({ type: "app.quit" }));
  await vi.waitFor(() => expect(onQuit).toHaveBeenCalledOnce(), 5_000);
  await running.close();
  server = null;
  await vi.waitFor(() => expect(other.messages.at(-1)).toEqual({ type: "app.closing" }), 5_000);
});

test("tabs do not offer to turn it off when they cannot", async () => {
  const { socket, messages } = await openTab(await start({}));
  expect(messages[0]).toMatchObject({ canQuit: false });
  socket.terminate();
});

test("quits when nobody uses it, but not while a tab is open", async () => {
  const onQuit = vi.fn();
  const { socket } = await openTab(await start({ onQuit, quitWhenUnusedMs: 1_000 }));
  await new Promise((resolve) => setTimeout(resolve, 1_300));
  expect(onQuit).not.toHaveBeenCalled();
  socket.close();
  await vi.waitFor(() => expect(onQuit).toHaveBeenCalledOnce(), 5_000);
});
