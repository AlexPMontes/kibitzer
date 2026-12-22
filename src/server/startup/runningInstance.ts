import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { z } from "zod";
import { kibitzerHome } from "../paths.ts";
import type { RunningServer } from "../app.ts";

const HEALTH_TIMEOUT_MS = 1_000;

const InstanceFile = z.object({ port: z.number().int(), instance: z.string(), url: z.string() });
const Health = z.object({ instance: z.string() });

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

/** Address of the Kibitzer already using this data, or null. A note left by a crash does not count. */
export async function findRunningInstance(): Promise<string | null> {
  const noted = await readInstance();
  if (noted === null) return null;
  try {
    const response = await fetch(`http://127.0.0.1:${noted.port}/health`, {
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
    });
    return Health.parse(await response.json()).instance === noted.instance ? noted.url : null;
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
