import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/** A program and the arguments that go before Claude's own. */
export interface ClaudeCommand {
  readonly file: string;
  readonly args: readonly string[];
}

const isFile = (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;

/** What npm's `claude.cmd` in `dir` runs: the program of the package installed next to it. */
function behindShim(dir: string): ClaudeCommand | null {
  const root = join(dir, "node_modules/@anthropic-ai/claude-code");
  try {
    const { bin } = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { bin?: { claude?: unknown } };
    if (typeof bin?.claude !== "string") return null;
    const file = join(root, bin.claude);
    if (!isFile(file)) return null;
    // Old versions of Claude Code are a script; the new ones, a program.
    return /\.[cm]?js$/.test(file) ? { file: process.execPath, args: [file] } : { file, args: [] };
  } catch {
    return null;
  }
}

/**
 * How to start `claude`.
 *
 * On Windows, npm installs it as `claude.cmd`, which only cmd.exe can run. Going through cmd.exe is
 * not an option: it cuts the system prompt at its first line break and would interpret what is in
 * the arguments. So this finds the program behind it, looking in PATH in order as Windows does.
 */
export function findClaude(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): ClaudeCommand {
  const byName = { file: "claude", args: [] };
  if (platform !== "win32") return byName;
  // Usually spelled "Path", and a copy of process.env is no longer case-insensitive.
  const path = Object.entries(env).find(([name]) => name.toUpperCase() === "PATH")?.[1] ?? "";
  for (const entry of path.split(";")) {
    const dir = entry.replace(/^"(.*)"$/, "$1");
    if (!dir) continue;
    const program = join(dir, "claude.exe");
    if (isFile(program)) return { file: program, args: [] };
    const command = isFile(join(dir, "claude.cmd")) ? behindShim(dir) : null;
    if (command) return command;
  }
  return byName;
}
