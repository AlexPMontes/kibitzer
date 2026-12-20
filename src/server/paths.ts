import { homedir } from "node:os";
import { join } from "node:path";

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
