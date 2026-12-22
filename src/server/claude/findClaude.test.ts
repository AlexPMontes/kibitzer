import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findClaude } from "./findClaude.ts";

let dir: string;
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), "kibitzer-claude-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function write(path: string, content = ""): string {
  const file = join(dir, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  return file;
}

/** What `npm install -g @anthropic-ai/claude-code` leaves in npm's folder on Windows. */
function npmInstall(folder: string, bin: string): string {
  const root = `${folder}/node_modules/@anthropic-ai/claude-code`;
  write(`${folder}/claude.cmd`);
  write(`${root}/package.json`, JSON.stringify({ bin: { claude: bin } }));
  return write(`${root}/${bin}`);
}

const onWindows = (...folders: string[]) =>
  findClaude({ Path: folders.map((folder) => join(dir, folder)).join(";") }, "win32");

describe("finding Claude Code", () => {
  it("leaves it to the system outside Windows", () => {
    expect(findClaude({ PATH: dir }, "linux")).toEqual({ file: "claude", args: [] });
  });

  it("finds the program of the native installer", () => {
    const file = write("bin/claude.exe");
    expect(onWindows("empty", "bin")).toEqual({ file, args: [] });
  });

  it("finds the program behind npm's claude.cmd, never the .cmd itself", () => {
    const file = npmInstall("npm", "bin/claude.exe");
    expect(onWindows("npm")).toEqual({ file, args: [] });
  });

  it("runs old versions, which are a script, with Node", () => {
    const file = npmInstall("npm", "cli.js");
    expect(onWindows("npm")).toEqual({ file: process.execPath, args: [file] });
  });

  it("takes the first one in PATH", () => {
    const file = npmInstall("npm", "bin/claude.exe");
    write("bin/claude.exe");
    expect(onWindows("npm", "bin").file).toBe(file);
  });

  it("does not run a claude.cmd it does not know", () => {
    write("other/claude.cmd");
    expect(onWindows("other")).toEqual({ file: "claude", args: [] });
  });
});
