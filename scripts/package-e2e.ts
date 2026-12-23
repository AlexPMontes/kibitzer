/**
 * Packs Kibitzer as npm would publish it, installs it in an empty folder with an empty home, and
 * uses it as a new user without Claude logged in: page, game analysis, second start and Ctrl+C.
 * Run: npm run e2e:package
 */
import { execFileSync, spawn, type ChildProcess, type ExecFileSyncOptions } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocket } from "ws";
import { ServerMessage } from "../src/shared/protocol.ts";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "kibitzer-package-")));
const home = join(dir, "home");
const app = join(dir, "app");
mkdirSync(home);
mkdirSync(app);
// Only what a new user's terminal has: no Kibitzer or Claude settings of this one.
const WINDOWS = process.platform === "win32";
const keep = WINDOWS ? ["SystemRoot", "ComSpec", "PATHEXT", "TEMP", "TMP"] : [];
const env: NodeJS.ProcessEnv = {
  ...Object.fromEntries(keep.map((name) => [name, process.env[name]])),
  HOME: home,
  USERPROFILE: home,
  APPDATA: join(home, "AppData/Roaming"),
  LOCALAPPDATA: join(home, "AppData/Local"),
  PATH: process.env.PATH ?? "",
  npm_config_cache: join(dir, "npm-cache"),
};
const PORT = "4968";
const PGN = '[White "Ann"]\n[Black "Bob"]\n[Result "1-0"]\n\n1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0';

function check(what: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "✓" : "✗"} ${what}${detail ? ` (${detail})` : ""}`);
  if (!ok) throw new Error(`failed: ${what}`);
}

/** Runs npm through Node: on Windows `npm` is a .cmd file, which cannot be started directly. */
function npm(args: string[], options: ExecFileSyncOptions): string {
  const script = process.env.npm_execpath;
  if (!script) throw new Error("Run this with: npm run e2e:package");
  return String(execFileSync(process.execPath, [script, ...args], options) ?? "");
}

function childrenOf(pid: number): number[] {
  const list = WINDOWS
    ? execFileSync(
        "powershell.exe",
        ["-NoProfile", "-Command", `(Get-CimInstance Win32_Process -Filter "ParentProcessId=${pid}").ProcessId`],
        { encoding: "utf8" },
      )
    : execFileSync("pgrep", ["-P", String(pid)], { encoding: "utf8" });
  return list.split(/\s+/).filter(Boolean).map(Number);
}

function start(...args: string[]): { child: ChildProcess; output: () => string; exited: Promise<number | null> } {
  // The installed file itself, not through npx: signals must reach Kibitzer's own process.
  const script = join(app, "node_modules/kibitzer/bin/kibitzer.js");
  const child = spawn(process.execPath, [script, "--no-open", ...args], { cwd: app, env });
  let text = "";
  child.stdout.on("data", (chunk) => (text += chunk));
  child.stderr.on("data", (chunk) => (text += chunk));
  return { child, output: () => text, exited: new Promise((resolve) => child.on("exit", resolve)) };
}

async function until(what: string, test: () => boolean, ms: number): Promise<void> {
  const deadline = Date.now() + ms;
  while (!test()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

let first: ReturnType<typeof start> | null = null;
try {
  npm(["pack", "--pack-destination", dir], { stdio: ["ignore", "ignore", "inherit"] });
  const tarball = readdirSync(dir).find((name) => name.endsWith(".tgz"))!;
  npm(["init", "-y"], { cwd: app, env, stdio: "ignore" });
  npm(["install", "--no-audit", "--no-fund", join(dir, tarball)], { cwd: app, env, stdio: "ignore" });
  const installed = readdirSync(join(app, "node_modules")).filter((name) => !name.startsWith("."));
  check("installs nothing but Kibitzer", installed.join() === "kibitzer", installed.join());
  const help = npm(["exec", "--", "kibitzer", "--help"], { cwd: app, env });
  check("npx finds the command", help.includes("Usage: kibitzer"));

  const startedAt = Date.now();
  first = start("--port", PORT);
  await until("the server", () => first!.output().includes("Running at"), 15_000);
  console.log(first.output().replace(/^/gm, "  | "));
  check("starts", true, `${Date.now() - startedAt} ms`);
  check("says that the chat needs Claude", /not logged in|was not found/.test(first.output()));

  const url = `http://127.0.0.1:${PORT}`;
  const page = await (await fetch(url)).text();
  const files = [...page.matchAll(/(?:src|href)="\.?(\/[^"]+)"/g)].map((match) => match[1]!);
  const statuses = await Promise.all(files.map(async (file) => (await fetch(url + file)).status));
  check(
    "serves the page and its files",
    files.length >= 2 && statuses.every((status) => status === 200),
    files.join(" "),
  );

  const socket = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { origin: url });
  const messages: ServerMessage[] = [];
  socket.on("message", (data) => messages.push(ServerMessage.parse(JSON.parse(String(data)))));
  await until("the greeting", () => messages.length > 0, 5_000);
  socket.send(JSON.stringify({ type: "game.import", pgn: PGN }));
  await until("the game", () => messages.some((message) => message.type === "game.opened"), 10_000);
  // Some positions (the final mate) need no engine and come with the game.
  const analysed = () => {
    const plies = new Set<number>();
    for (const message of messages) {
      if (message.type === "game.opened") {
        message.analysis.positions.forEach((position, ply) => position !== null && plies.add(ply));
      }
      if (message.type === "analysis.position" && message.gameId !== "sample") plies.add(message.ply);
    }
    return plies.size;
  };
  await until("the analysis", () => analysed() === 8, 20_000);
  check("analyses a game with the packaged Stockfish", true, `${analysed()} positions`);

  socket.send(JSON.stringify({ type: "chat.send", text: "Hello" }));
  const chatError = () =>
    /claude auth login|was not found/.test(JSON.stringify(messages.filter((m) => m.type.startsWith("chat."))));
  await until("the chat's error", chatError, 30_000);
  check("the chat says how to log in", true);

  const second = start();
  check(
    "a second start finds the first",
    (await second.exited) === 0 && second.output().includes(`already running at ${url}`),
  );

  const other = start("--port", PORT, "--auto-quit");
  check("takes the icon's option", (await other.exited) === 0);

  const children = childrenOf(first.child.pid!);
  first.child.kill("SIGINT");
  const exitCode = await first.exited;
  // Windows has no signals: there this ends Kibitzer at once, like closing its window.
  if (WINDOWS) console.log("- Ctrl+C is not tried on Windows");
  else check("closes with Ctrl+C", exitCode === 0);
  const isAlive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  // On a busy computer the engines take a moment longer than the server to go.
  await until("the engines to close", () => !children.some(isAlive), 2_000);
  check("leaves no process behind", children.length > 0, `${children.length} engines closed`);
  first = null;
} finally {
  if (first) console.log(first.output());
  first?.child.kill("SIGKILL");
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
