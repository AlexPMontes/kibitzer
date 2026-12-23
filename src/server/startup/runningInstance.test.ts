import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { startServer, type RunningServer } from "../app.ts";
import { kibitzerVersion } from "../paths.ts";
import { findRunningInstance, quitInstance, recordInstance } from "./runningInstance.ts";

const HOST = "127.0.0.1";
let home: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "kibitzer-instance-"));
  vi.stubEnv("KIBITZER_HOME", home);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true, maxRetries: 5 });
});

test("finds the Kibitzer that is open, with its version, and turns it off", async () => {
  const server: RunningServer = await startServer({
    host: HOST,
    port: 0,
    analyseGames: false,
    onQuit: () => void server.close(),
  });
  const url = `http://${HOST}:${server.port}`;
  await recordInstance(server, url);
  expect(await findRunningInstance()).toEqual({ url, port: server.port, version: kibitzerVersion() });
  expect(await quitInstance(HOST, server.port)).toBe(true);
  expect(await findRunningInstance()).toBeNull();
});

test("leaves alone one that cannot be turned off, such as the development server", async () => {
  const server = await startServer({ host: HOST, port: 0, analyseGames: false });
  expect(await quitInstance(HOST, server.port)).toBe(false);
  await recordInstance(server, "http://dev");
  expect(await findRunningInstance()).toMatchObject({ url: "http://dev" });
  await server.close();
});
