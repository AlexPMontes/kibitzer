import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startServer, type RunningServer } from "../src/server/app.ts";
import {
  findFreePort,
  findRunningInstance,
  forgetInstance,
  recordInstance,
} from "../src/server/startup/runningInstance.ts";
import { TestClient } from "./wsClient.ts";

const HOST = "127.0.0.1";
let dir: string;
let server: RunningServer;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "kibitzer-web-"));
  await writeFile(join(dir, "secret.txt"), "not part of the web app");
  await mkdir(join(dir, "web/assets"), { recursive: true });
  await writeFile(join(dir, "web/index.html"), "<title>Kibitzer</title>");
  await writeFile(join(dir, "web/assets/index-abc.js"), "start()");
  server = await startServer({ host: HOST, port: 0, analyseGames: false, webRoot: join(dir, "web") });
});

afterEach(async () => {
  await server.close();
  await rm(dir, { recursive: true, force: true });
});

/** `fetch` tidies up "..", so paths are sent as they are. */
function get(path: string): Promise<{ status: number; type: string | undefined; body: string }> {
  return new Promise((resolve, reject) => {
    request({ host: HOST, port: server.port, path }, (res) => {
      let body = "";
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode!, type: res.headers["content-type"], body }));
    })
      .on("error", reject)
      .end();
  });
}

describe("the web app on the server's port", () => {
  it("serves the page and its files next to the WebSocket", async () => {
    expect(await get("/")).toEqual({ status: 200, type: "text/html; charset=utf-8", body: "<title>Kibitzer</title>" });
    expect(await get("/?from=terminal")).toMatchObject({ status: 200 });
    expect(await get("/assets/index-abc.js")).toMatchObject({
      type: "text/javascript; charset=utf-8",
      body: "start()",
    });
    const client = new TestClient(`ws://${HOST}:${server.port}/ws`, `http://${HOST}:${server.port}`);
    expect(await client.next()).toMatchObject({ type: "hello" });
  });

  it("serves nothing outside its folder", async () => {
    for (const path of [
      "/../secret.txt",
      "/%2e%2e/secret.txt",
      "/assets/../../secret.txt",
      "/..%2fsecret.txt",
      "/nope",
    ]) {
      expect(await get(path)).toMatchObject({ status: 404, body: "Not found" });
    }
  });

  it("says when the web app is not built", async () => {
    const start = startServer({ host: HOST, port: 0, analyseGames: false, webRoot: join(dir, "web/assets") });
    await expect(start).rejects.toThrow("The web app is not built");
  });
});

describe("starting Kibitzer twice", () => {
  it("finds the one running, and not one that is gone", async () => {
    expect(await findRunningInstance()).toBeNull();
    await recordInstance(server, "http://example.test");
    expect(await findRunningInstance()).toMatchObject({ url: "http://example.test" });

    // Another server on the port written down by one that crashed.
    await recordInstance({ ...server, port: server.port, instance: "crashed" }, "http://example.test");
    expect(await findRunningInstance()).toBeNull();
  });

  it("only forgets its own note", async () => {
    await recordInstance(server, "http://example.test");
    await forgetInstance({ ...server, instance: "another" });
    expect(await findRunningInstance()).toMatchObject({ url: "http://example.test" });
    await forgetInstance(server);
    expect(await findRunningInstance()).toBeNull();
  });

  it("skips ports in use, and fails to start on one", async () => {
    const free = await findFreePort(HOST, server.port, 20);
    expect(free).toBeGreaterThan(server.port);
    expect(await findFreePort(HOST, server.port, 1)).toBeNull();
    await expect(startServer({ host: HOST, port: server.port, analyseGames: false })).rejects.toThrow("EADDRINUSE");
  });
});
