import { describe, expect, it } from "vitest";
import { checkClaude, describeClaude, type RunClaudeCommand } from "./claudeStatus.ts";

const KEY = { ANTHROPIC_API_KEY: "test-key" };

/** A `claude` that is logged in with a subscription or not, and also accepts an API key. */
function claude({ subscription }: { subscription: boolean }): RunClaudeCommand {
  return async (args, env) =>
    args[0] === "--version"
      ? "2.1.354 (Claude Code)\n"
      : JSON.stringify({ loggedIn: subscription || env.ANTHROPIC_API_KEY !== undefined });
}

describe("checkClaude", () => {
  it("uses the subscription of a logged-in user", async () => {
    const status = await checkClaude({ PATH: "/bin" }, claude({ subscription: true }));
    expect(status).toEqual({ state: "ready", version: "2.1.354", usesApiKey: false, env: { PATH: "/bin" } });
    expect(describeClaude(status)).toEqual(["✓ Claude Code 2.1.354, logged in"]);
  });

  it("leaves out an API key that would be billed instead of the subscription", async () => {
    const status = await checkClaude({ PATH: "/bin", ...KEY }, claude({ subscription: true }));
    expect(status).toMatchObject({ state: "ready", usesApiKey: false });
    expect(status.env).toEqual({ PATH: "/bin" });
  });

  it("uses the API key when there is no login, and says that it is billed", async () => {
    const status = await checkClaude(KEY, claude({ subscription: false }));
    expect(status).toMatchObject({ state: "ready", usesApiKey: true, env: KEY });
    expect(describeClaude(status).join("\n")).toContain("billed per use");
  });

  it("does not touch the environment of someone who uses another server", async () => {
    const env = { ...KEY, ANTHROPIC_BASE_URL: "https://gateway.example" };
    const status = await checkClaude(env, claude({ subscription: true }));
    expect(status).toMatchObject({ usesApiKey: true, env });
  });

  it("tells a missing command, a logged-out one and one that does not answer apart", async () => {
    expect((await checkClaude({}, async () => null)).state).toBe("missing");
    expect((await checkClaude({}, claude({ subscription: false }))).state).toBe("logged-out");
    const old: RunClaudeCommand = async (args) => (args[0] === "--version" ? "1.0.0" : "unknown command");
    expect((await checkClaude({}, old)).state).toBe("unknown");
    expect(await checkClaude(KEY, old)).toMatchObject({ state: "unknown", usesApiKey: true, env: KEY });
  });
});
