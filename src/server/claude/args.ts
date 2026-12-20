import { CHESS_MCP_SERVER_NAME } from "../mcp/tools.ts";

export interface ClaudeTurnOptions {
  /** Claude session id (a UUID), one per game. */
  readonly sessionId: string;
  /** False for the first turn of the session (creates it), true afterwards (resumes it). */
  readonly resume: boolean;
  /** Path to a JSON file with our MCP server (kept out of argv because it holds a token). */
  readonly mcpConfigPath: string;
  readonly systemPrompt: string;
  readonly model?: string;
}

/**
 * Arguments for one headless Claude Code turn. The prompt is written to stdin, not passed here.
 *
 * Isolation: `--tools ""` removes every built-in tool (Bash, file access, web); only our MCP server
 * is loaded and only its tools are pre-approved; anything else is denied without prompting.
 * Never add `--bare`: it disables subscription (OAuth) auth.
 */
export function buildClaudeArgs(options: ClaudeTurnOptions): string[] {
  return [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--tools",
    "",
    "--strict-mcp-config",
    "--mcp-config",
    options.mcpConfigPath,
    "--allowedTools",
    `mcp__${CHESS_MCP_SERVER_NAME}__*`,
    "--permission-mode",
    "dontAsk",
    "--setting-sources",
    "",
    "--disable-slash-commands",
    // Passed on every turn: the recorded prompt is dropped when a conversation is compacted.
    "--system-prompt",
    options.systemPrompt,
    ...(options.resume ? ["--resume", options.sessionId] : ["--session-id", options.sessionId]),
    ...(options.model === undefined ? [] : ["--model", options.model]),
  ];
}
