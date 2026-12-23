import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { WebSocket } from "ws";
import { z } from "zod";
import { kibitzerHome } from "../paths.ts";
import type { ClientMessage } from "../../shared/protocol.ts";
import type { RunningServer } from "../app.ts";

const HEALTH_TIMEOUT_MS = 1_000;
const QUIT_TIMEOUT_MS = 5_000;

const InstanceFile = z.object({ port: z.number().int(), instance: z.string(), url: z.string() });
/** Versions up to 0.2.2 did not say which one they were. */
const Health = z.object({ instance: z.string(), version: z.string().nullable().default(null) });

export interface RunningInstance {
  readonly url: string;
  readonly port: number;
  readonly version: string | null;
}

const instancePath = () => join(kibitzerHome(), "server.json");

/** Notes down where this server is, so a second Kibitzer finds it instead of sharing its files. */
export async function recordInstance({ port, instance }: RunningServer, url: string): Promise<void> {
  await mkdir(dirname(instancePath()), { recursive: true });
  await writeFile(instancePath(), JSON.stringify({ port, instance, url }));
}

async function readInstance(): Promise<z.infer<typeof InstanceFile> | null> {
  try {
    return InstanceFile.parse(JSON.parse(await readFile(instancePath(), "utf8")));
  } catch {
    return null;
  }
}

export async function forgetInstance({ instance }: RunningServer): Promise<void> {
  if ((await readInstance())?.instance === instance) await rm(instancePath(), { force: true });
}

/** The Kibitzer already using this data, or null. A note left by a crash does not count. */
export async function findRunningInstance(): Promise<RunningInstance | null> {
  const noted = await readInstance();
  if (noted === null) return null;
  try {
    const response = await fetch(`http://127.0.0.1:${noted.port}/health`, {
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
    });
    const { instance, version } = Health.parse(await response.json());
    return instance === noted.instance ? { url: noted.url, port: noted.port, version } : null;
  } catch {
    return null;
  }
}

function isPortFree(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once("error", () => resolve(false));
    probe.listen(port, host, () => probe.close(() => resolve(true)));
  });
}

/** The first free port among `count` from `first`, or null. */
export async function findFreePort(host: string, first: number, count: number): Promise<number | null> {
  for (let port = first; port < first + count && port <= 65_535; port++) {
    if (await isPortFree(host, port)) return port;
  }
  return null;
}

/** Turns off a running Kibitzer, as its button does. False if it cannot be, or does not close in time. */
export async function quitInstance(host: string, port: number): Promise<boolean> {
  const deadline = Date.now() + QUIT_TIMEOUT_MS;
  const socket = new WebSocket(`ws://${host}:${port}/ws`, { handshakeTimeout: HEALTH_TIMEOUT_MS });
  const asked = await new Promise<boolean>((resolve) => {
    socket.once("error", () => resolve(false));
    socket.once("close", () => resolve(false));
    socket.once("message", (data) => {
      const { canQuit } = JSON.parse(String(data)) as { canQuit?: boolean };
      if (canQuit) socket.send(JSON.stringify({ type: "app.quit" } satisfies ClientMessage));
      resolve(canQuit === true);
    });
  });
  if (!asked) {
    socket.terminate();
    return false;
  }
  while (!(await isPortFree(host, port))) {
    if (Date.now() > deadline) {
      socket.terminate();
      return false;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return true;
}
