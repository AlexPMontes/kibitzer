import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "vitest";

// Tests never read or write the user's real ~/.kibitzer (settings, chats, saved games).
const home = mkdtempSync(join(tmpdir(), "kibitzer-test-home-"));
process.env.KIBITZER_HOME = home;

afterAll(() => {
  rmSync(home, { recursive: true, force: true });
});
