import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

/** Where Kibitzer keeps its data. Overridable for tests and spikes. */
export function kibitzerHome(): string {
  return process.env.KIBITZER_HOME ?? join(homedir(), ".kibitzer");
}

/**
 * Working directory for the spawned Claude Code process. It must be neutral (never the repo, so no
 * development CLAUDE.md leaks in) and stable (Claude stores sessions per working directory, so
 * `--resume` only finds a session from the same directory).
 */
export function claudeWorkingDirectory(): string {
  return join(kibitzerHome(), "claude-cwd");
}

/**
 * The folder with Kibitzer's package.json. Found by walking up, because this code runs both from
 * `src/server` and bundled in `dist/server`.
 */
export function packageRoot(): string {
  let dir = import.meta.dirname;
  while (!existsSync(join(dir, "package.json"))) {
    const parent = dirname(dir);
    if (parent === dir) throw new Error("Kibitzer's package.json was not found: the installation is incomplete");
    dir = parent;
  }
  return dir;
}

export function kibitzerVersion(): string {
  const { version } = JSON.parse(readFileSync(join(packageRoot(), "package.json"), "utf8")) as { version: string };
  return version;
}
