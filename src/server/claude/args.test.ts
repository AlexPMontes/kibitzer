import { describe, expect, it } from "vitest";
import { buildClaudeArgs } from "./args.ts";

const base = { sessionId: "s-1", mcpConfigPath: "/tmp/mcp.json", systemPrompt: "coach" };

function valueOf(args: string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  return index === -1 ? undefined : args[index + 1];
}

describe("buildClaudeArgs", () => {
  it("creates the session on the first turn and resumes it afterwards", () => {
    const first = buildClaudeArgs({ ...base, resume: false });
    expect(valueOf(first, "--session-id")).toBe("s-1");
    expect(first).not.toContain("--resume");

    const later = buildClaudeArgs({ ...base, resume: true });
    expect(valueOf(later, "--resume")).toBe("s-1");
    expect(later).not.toContain("--session-id");
  });

  it("isolates Claude: no built-in tools, only our MCP server and tools, no user settings", () => {
    const args = buildClaudeArgs({ ...base, resume: false });
    expect(valueOf(args, "--tools")).toBe("");
    expect(args).toContain("--strict-mcp-config");
    expect(valueOf(args, "--mcp-config")).toBe("/tmp/mcp.json");
    expect(valueOf(args, "--allowedTools")).toBe("mcp__chess__*");
    expect(valueOf(args, "--permission-mode")).toBe("dontAsk");
    expect(valueOf(args, "--setting-sources")).toBe("");
    expect(args).toContain("--disable-slash-commands");
    expect(valueOf(args, "--system-prompt")).toBe("coach");
  });

  it("never uses --bare, which would disable subscription auth", () => {
    expect(buildClaudeArgs({ ...base, resume: false })).not.toContain("--bare");
    expect(buildClaudeArgs({ ...base, resume: true })).not.toContain("--bare");
  });

  it("passes the model only when given", () => {
    expect(buildClaudeArgs({ ...base, resume: false })).not.toContain("--model");
    expect(valueOf(buildClaudeArgs({ ...base, resume: false, model: "sonnet" }), "--model")).toBe("sonnet");
  });
});
