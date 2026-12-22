import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { findClaude } from "./findClaude.ts";
import { parseStreamLine, type ClaudeStreamEvent } from "./stream.ts";

export interface RunTurnOptions {
  readonly args: readonly string[];
  readonly cwd: string;
  /** Default: this process's environment. */
  readonly env?: NodeJS.ProcessEnv;
  /** User message, written to stdin (keeps it out of argv and avoids variadic-flag parsing). */
  readonly prompt: string;
  readonly onEvent: (event: ClaudeStreamEvent) => void;
  /** Every raw stdout line, for debugging and recording fixtures. */
  readonly onRawLine?: (line: string) => void;
  readonly signal?: AbortSignal;
  readonly executable?: string;
}

export interface RunTurnResult {
  readonly exitCode: number | null;
  readonly stderr: string;
}

const FORCE_KILL_AFTER_MS = 1_000;

/** Runs one headless Claude Code turn and streams its parsed events. */
export function runClaudeTurn(options: RunTurnOptions): Promise<RunTurnResult> {
  return new Promise((resolve, reject) => {
    const claude = options.executable ? { file: options.executable, args: [] } : findClaude(options.env);
    const child = spawn(claude.file, [...claude.args, ...options.args], {
      cwd: options.cwd,
      ...(options.env === undefined ? {} : { env: options.env }),
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });

    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });

    const lines = createInterface({ input: child.stdout });
    lines.on("line", (line) => {
      options.onRawLine?.(line);
      for (const event of parseStreamLine(line)) options.onEvent(event);
    });

    const abort = () => {
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), FORCE_KILL_AFTER_MS).unref();
    };
    // Stop pressed before the process existed: stop it right away.
    if (options.signal?.aborted) abort();
    else options.signal?.addEventListener("abort", abort, { once: true });

    child.on("error", reject);
    child.on("close", (exitCode) => {
      options.signal?.removeEventListener("abort", abort);
      resolve({ exitCode, stderr });
    });

    child.stdin.end(options.prompt);
  });
}
