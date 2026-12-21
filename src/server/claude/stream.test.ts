import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseStreamLine, type ClaudeStreamEvent } from "./stream.ts";

const fixture = readFileSync(
  join(import.meta.dirname, "../../../test/fixtures/claude-turn-tool-call.jsonl"),
  "utf8",
);
const events: ClaudeStreamEvent[] = fixture.split("\n").flatMap(parseStreamLine);

describe("parseStreamLine on a recorded turn", () => {
  it("reads the init message", () => {
    const init = events.find((e) => e.kind === "init");
    expect(init).toMatchObject({ kind: "init", apiKeySource: "none", permissionMode: "dontAsk" });
    expect(init?.kind === "init" && init.tools).toEqual(["mcp__chess__go_to_move", "mcp__chess__ping"]);
  });

  it("reads tool calls and their results", () => {
    expect(events.filter((e) => e.kind === "tool_use").map((e) => e.kind === "tool_use" && e.name)).toEqual([
      "mcp__chess__ping",
      "mcp__chess__go_to_move",
    ]);
    expect(events).toContainEqual(
      expect.objectContaining({ kind: "tool_use", name: "mcp__chess__go_to_move", input: { ply: 12 } }),
    );
    expect(events).toContainEqual(expect.objectContaining({ kind: "tool_result", text: "pong", isError: false }));
  });

  it("streams text deltas that add up to the final result", () => {
    const streamed = events.flatMap((e) => (e.kind === "text_delta" ? [e.text] : [])).join("");
    const result = events.find((e) => e.kind === "result");
    expect(result).toMatchObject({ kind: "result", isError: false, subtype: "success", errors: [] });
    expect(result?.kind === "result" && result.usage.output_tokens).toBeGreaterThan(0);
    expect(streamed.trim()).toBe(result?.kind === "result" ? result.text?.trim() : null);
  });
});

describe("parseStreamLine edge cases", () => {
  it("reads an error result with a null result (session not found)", () => {
    const line = JSON.stringify({
      type: "result",
      subtype: "error_during_execution",
      is_error: true,
      result: null,
      errors: ["No conversation found with session ID: x"],
      session_id: "x",
      duration_ms: 0,
      usage: { input_tokens: 0, output_tokens: 0 },
    });
    expect(parseStreamLine(line)).toEqual([
      expect.objectContaining({ kind: "result", isError: true, text: null, errors: ["No conversation found with session ID: x"] }),
    ]);
  });

  it("reports a tool call as soon as it starts streaming", () => {
    const starts = events.filter((e) => e.kind === "tool_start");
    const uses = events.filter((e) => e.kind === "tool_use");
    expect(starts.length).toBeGreaterThan(0);
    expect(starts.map((e) => e.id)).toEqual(uses.map((e) => e.id));
    expect(events.findIndex((e) => e.kind === "tool_start")).toBeLessThan(events.findIndex((e) => e.kind === "tool_use"));
  });

  it("ignores blank, invalid and unknown lines", () => {
    expect(parseStreamLine("")).toEqual([]);
    expect(parseStreamLine("not json")).toEqual([]);
    expect(parseStreamLine(JSON.stringify({ type: "system", subtype: "status" }))).toEqual([]);
  });
});
