import { realpath, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

/** Where Claude Code keeps the sessions of a working directory (~/.claude/projects/<path with dashes>). */
export async function claudeProjectDir(cwd: string): Promise<string> {
  const resolved = await realpath(cwd);
  return join(homedir(), ".claude", "projects", resolved.replace(/[^a-zA-Z0-9]/g, "-"));
}

/** Removes the sessions a test script created under a throwaway working directory. */
export async function removeClaudeSessions(cwd: string): Promise<void> {
  try {
    await rm(await claudeProjectDir(cwd), { recursive: true, force: true });
  } catch {
    // The working directory is already gone or was never used.
  }
}
