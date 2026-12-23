import { join } from "node:path";
import { parseArgs } from "node:util";
import { startServer } from "./app.ts";
import { kibitzerVersion, packageRoot } from "./paths.ts";
import { checkClaude, describeClaude } from "./startup/claudeStatus.ts";
import { openBrowser } from "./startup/openBrowser.ts";
import {
  findFreePort,
  findRunningInstance,
  forgetInstance,
  quitInstance,
  recordInstance,
} from "./startup/runningInstance.ts";

const HOST = "127.0.0.1";
const DEFAULT_PORT = 4848;
const PORTS_TO_TRY = 20;
const SHUTDOWN_TIMEOUT_MS = 3_000;
const REPEATED_SIGNAL_MS = 500;
const UNUSED_MS = 5 * 60_000;

const HELP = `Kibitzer ${kibitzerVersion()}: review your chess games with Stockfish and your own Claude.

Usage: kibitzer [options]

  --port <number>  Port to use (default: ${DEFAULT_PORT}, or the next free one)
  --no-open        Do not open the browser
  --auto-quit      Quit 5 minutes after its last tab is closed (what the icon does)
  --version        Show the version
  --help           Show this help`;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function readOptions() {
  try {
    const { values } = parseArgs({
      options: {
        port: { type: "string" },
        "no-open": { type: "boolean", default: false },
        "auto-quit": { type: "boolean", default: false },
        version: { type: "boolean", default: false },
        help: { type: "boolean", default: false },
      },
    });
    const port = values.port === undefined ? null : Number(values.port);
    if (port !== null && !(Number.isInteger(port) && port > 0 && port <= 65_535)) {
      throw new Error(`"${values.port}" is not a valid port.`);
    }
    return { ...values, port };
  } catch (error) {
    return fail(`${(error as Error).message}\n\n${HELP}`);
  }
}

async function choosePort(asked: number | null): Promise<number> {
  const port = await findFreePort(HOST, asked ?? DEFAULT_PORT, asked === null ? PORTS_TO_TRY : 1);
  if (port !== null) return port;
  return fail(
    asked === null
      ? `Ports ${DEFAULT_PORT} to ${DEFAULT_PORT + PORTS_TO_TRY - 1} are all in use. Choose another one with --port.`
      : `Port ${asked} is in use by another program. Choose another one with --port.`,
  );
}

const options = readOptions();
if (options.help) {
  console.log(HELP);
  process.exit(0);
}
if (options.version) {
  console.log(kibitzerVersion());
  process.exit(0);
}

const open = (url: string) => {
  if (!options["no-open"]) openBrowser(url);
};

const running = await findRunningInstance();
// After an update the old version may still be open: this one takes its place.
const replaced = running !== null && running.version !== kibitzerVersion() && (await quitInstance(HOST, running.port));
if (replaced) console.log("Closed the version that was open.");
else if (running !== null) {
  console.log(`Kibitzer is already running at ${running.url}`);
  open(running.url);
  process.exit(0);
}

console.log(`Kibitzer ${kibitzerVersion()}`);
const [claude, port] = await Promise.all([checkClaude(), choosePort(options.port)]);
for (const line of describeClaude(claude)) console.log(line);

const server = await startServer({
  host: HOST,
  port,
  webRoot: join(packageRoot(), "dist/web"),
  claudeEnv: claude.env,
  onQuit: () => void shutDown(),
  ...(options["auto-quit"] ? { quitWhenUnusedMs: UNUSED_MS } : {}),
});
let closingSince: number | null = null;
const url = `http://${HOST}:${server.port}`;
await recordInstance(server, url);
console.log(`Running at ${url} (Ctrl+C to quit)`);
open(url);

async function shutDown(): Promise<void> {
  // Pressing Ctrl+C again does not wait. Through npx one press arrives twice, almost at once.
  if (closingSince !== null) {
    if (Date.now() - closingSince > REPEATED_SIGNAL_MS) process.exit(1);
    return;
  }
  closingSince = Date.now();
  setTimeout(() => process.exit(1), SHUTDOWN_TIMEOUT_MS).unref();
  try {
    await forgetInstance(server);
    await server.close();
    process.exit(0);
  } catch (error) {
    console.error("Kibitzer did not close cleanly", error);
    process.exit(1);
  }
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => void shutDown());
