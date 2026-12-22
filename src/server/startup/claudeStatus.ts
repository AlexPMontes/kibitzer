import { execFile } from "node:child_process";
import { findClaude } from "../claude/findClaude.ts";

export interface ClaudeStatus {
  /**
   * `unknown`: the command is there, but it did not say whether the user is logged in (an old
   * version, for example).
   */
  readonly state: "ready" | "missing" | "logged-out" | "unknown";
  readonly version: string | null;
  /** Claude will use the API key in ANTHROPIC_API_KEY, which is billed per use. */
  readonly usesApiKey: boolean;
  /** Environment to launch `claude` with. */
  readonly env: NodeJS.ProcessEnv;
}

/** Runs `claude` with some arguments. Null when the command does not exist. */
export type RunClaudeCommand = (args: readonly string[], env: NodeJS.ProcessEnv) => Promise<string | null>;

const TIMEOUT_MS = 5_000;

const runClaudeCommand: RunClaudeCommand = (args, env) =>
  new Promise((resolve) => {
    // `auth status` exits with 1 when logged out, and still prints its answer.
    const claude = findClaude(env);
    execFile(
      claude.file,
      [...claude.args, ...args],
      { env, timeout: TIMEOUT_MS, windowsHide: true },
      (error, stdout) => {
        resolve(error?.code === "ENOENT" ? null : stdout);
      },
    );
  });

function isLoggedIn(status: string | null): boolean | null {
  try {
    const { loggedIn } = JSON.parse(status ?? "") as { loggedIn?: unknown };
    return typeof loggedIn === "boolean" ? loggedIn : null;
  } catch {
    return null;
  }
}

/**
 * Whether Claude Code is installed and logged in, and the environment to launch it with.
 *
 * With ANTHROPIC_API_KEY set, `claude -p` uses that key even when the user is logged in with a
 * subscription, so someone who has it for other projects would be billed per use without knowing.
 * The key is left out whenever the user is logged in. With ANTHROPIC_BASE_URL the environment is
 * not touched: the key is then for that server, which must not get the user's login instead.
 */
export async function checkClaude(
  env: NodeJS.ProcessEnv = process.env,
  run: RunClaudeCommand = runClaudeCommand,
): Promise<ClaudeStatus> {
  const hasKey = Boolean(env.ANTHROPIC_API_KEY);
  const { ANTHROPIC_API_KEY: _key, ...withoutKey } = env;
  const loginEnv = env.ANTHROPIC_BASE_URL ? env : withoutKey;
  const [versionText, status] = await Promise.all([run(["--version"], env), run(["auth", "status"], loginEnv)]);
  if (versionText === null) return { state: "missing", version: null, usesApiKey: false, env };

  const version = /\d+\.\d+\.\d+/.exec(versionText)?.[0] ?? null;
  const loggedIn = isLoggedIn(status);
  if (loggedIn === true) {
    return { state: "ready", version, usesApiKey: hasKey && loginEnv === env, env: loginEnv };
  }
  if (hasKey) return { state: loggedIn === null ? "unknown" : "ready", version, usesApiKey: true, env };
  return { state: loggedIn === null ? "unknown" : "logged-out", version, usesApiKey: false, env };
}

/** What to tell the user at start-up, one line each. */
export function describeClaude({ state, version, usesApiKey }: ClaudeStatus): string[] {
  const name = version === null ? "Claude Code" : `Claude Code ${version}`;
  const billed = usesApiKey ? ["! The chat uses the API key in ANTHROPIC_API_KEY, which is billed per use."] : [];
  switch (state) {
    case "missing":
      return [
        "! Claude Code was not found, so the chat will not work. The board and Stockfish will.",
        "  Install it from https://claude.com/claude-code, run `claude` once to log in, and start Kibitzer again.",
      ];
    case "logged-out":
      return [
        `! ${name} is not logged in, so the chat will not work yet. The board and Stockfish will.`,
        "  Run `claude auth login` in another terminal. There is no need to restart Kibitzer.",
      ];
    case "ready":
      return [usesApiKey ? `✓ ${name}` : `✓ ${name}, logged in`, ...billed];
    case "unknown":
      return [
        `! ${name} did not say whether it is logged in. If the chat fails, update it with \`claude update\`.`,
        ...billed,
      ];
  }
}
