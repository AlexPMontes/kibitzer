import { z } from "zod";

/** The parts of Claude Code's `stream-json` output that Kibitzer uses. */
export type ClaudeStreamEvent =
  | {
      readonly kind: "init";
      readonly sessionId: string;
      readonly model: string;
      readonly tools: readonly string[];
      readonly mcpServers: readonly { readonly name: string; readonly status: string }[];
      readonly apiKeySource: string;
      readonly permissionMode: string;
    }
  | { readonly kind: "text_delta"; readonly text: string }
  /** Claude started writing a tool call; its input arrives later with `tool_use`. */
  | { readonly kind: "tool_start"; readonly id: string; readonly name: string }
  | { readonly kind: "tool_use"; readonly id: string; readonly name: string; readonly input: unknown }
  | {
      readonly kind: "tool_result";
      readonly toolUseId: string;
      readonly isError: boolean;
      readonly text: string;
    }
  | {
      readonly kind: "result";
      readonly isError: boolean;
      /** e.g. "success", "error_during_execution", "error_max_turns". */
      readonly subtype: string;
      readonly errors: readonly string[];
      readonly text: string | null;
      readonly sessionId: string;
      readonly durationMs: number;
      readonly usage: ClaudeUsage;
      readonly permissionDenials: readonly unknown[];
    };

export type ClaudeUsage = z.infer<typeof Usage>;

const Usage = z.object({
  input_tokens: z.number(),
  output_tokens: z.number(),
  cache_creation_input_tokens: z.number().optional(),
  cache_read_input_tokens: z.number().optional(),
});

const InitMessage = z.object({
  type: z.literal("system"),
  subtype: z.literal("init"),
  session_id: z.string(),
  model: z.string(),
  tools: z.array(z.string()),
  mcp_servers: z.array(z.object({ name: z.string(), status: z.string() })),
  apiKeySource: z.string(),
  permissionMode: z.string(),
});

const TextDeltaMessage = z.object({
  type: z.literal("stream_event"),
  event: z.object({
    type: z.literal("content_block_delta"),
    delta: z.object({ type: z.literal("text_delta"), text: z.string() }),
  }),
});

const ToolStartMessage = z.object({
  type: z.literal("stream_event"),
  event: z.object({
    type: z.literal("content_block_start"),
    content_block: z.object({ type: z.literal("tool_use"), id: z.string(), name: z.string() }),
  }),
});

const ToolUseBlock = z.object({
  type: z.literal("tool_use"),
  id: z.string(),
  name: z.string(),
  input: z.unknown(),
});

const AssistantMessage = z.object({
  type: z.literal("assistant"),
  message: z.object({ content: z.array(z.object({ type: z.string() }).loose()) }),
});

const ToolResultBlock = z.object({
  type: z.literal("tool_result"),
  tool_use_id: z.string(),
  is_error: z.boolean().optional(),
  content: z.union([
    z.string(),
    z.array(z.object({ type: z.string(), text: z.string().optional() }).loose()),
  ]),
});

const UserMessage = z.object({
  type: z.literal("user"),
  message: z.object({
    content: z.union([z.string(), z.array(z.object({ type: z.string() }).loose())]),
  }),
});

const ResultMessage = z.object({
  type: z.literal("result"),
  subtype: z.string(),
  is_error: z.boolean(),
  result: z.string().nullish(),
  errors: z.array(z.string()).nullish(),
  session_id: z.string(),
  duration_ms: z.number(),
  usage: Usage,
  permission_denials: z.array(z.unknown()).optional(),
});

/** Parses one line of `stream-json` output. Unknown or irrelevant lines yield no events. */
export function parseStreamLine(line: string): ClaudeStreamEvent[] {
  if (line.trim() === "") return [];
  let json: unknown;
  try {
    json = JSON.parse(line);
  } catch {
    return [];
  }

  const delta = TextDeltaMessage.safeParse(json);
  if (delta.success) return [{ kind: "text_delta", text: delta.data.event.delta.text }];

  const toolStart = ToolStartMessage.safeParse(json);
  if (toolStart.success) {
    const block = toolStart.data.event.content_block;
    return [{ kind: "tool_start", id: block.id, name: block.name }];
  }

  const assistant = AssistantMessage.safeParse(json);
  if (assistant.success) {
    return assistant.data.message.content.flatMap((block): ClaudeStreamEvent[] => {
      const toolUse = ToolUseBlock.safeParse(block);
      return toolUse.success
        ? [{ kind: "tool_use", id: toolUse.data.id, name: toolUse.data.name, input: toolUse.data.input }]
        : [];
    });
  }

  const user = UserMessage.safeParse(json);
  if (user.success) {
    const content = user.data.message.content;
    if (typeof content === "string") return [];
    return content.flatMap((block): ClaudeStreamEvent[] => {
      const toolResult = ToolResultBlock.safeParse(block);
      if (!toolResult.success) return [];
      const { content: resultContent } = toolResult.data;
      const text =
        typeof resultContent === "string"
          ? resultContent
          : resultContent.map((part) => part.text ?? "").join("");
      return [
        {
          kind: "tool_result",
          toolUseId: toolResult.data.tool_use_id,
          isError: toolResult.data.is_error ?? false,
          text,
        },
      ];
    });
  }

  const init = InitMessage.safeParse(json);
  if (init.success) {
    return [
      {
        kind: "init",
        sessionId: init.data.session_id,
        model: init.data.model,
        tools: init.data.tools,
        mcpServers: init.data.mcp_servers,
        apiKeySource: init.data.apiKeySource,
        permissionMode: init.data.permissionMode,
      },
    ];
  }

  const result = ResultMessage.safeParse(json);
  if (result.success) {
    return [
      {
        kind: "result",
        isError: result.data.is_error,
        subtype: result.data.subtype,
        errors: result.data.errors ?? [],
        text: result.data.result ?? null,
        sessionId: result.data.session_id,
        durationMs: result.data.duration_ms,
        usage: result.data.usage,
        permissionDenials: result.data.permission_denials ?? [],
      },
    ];
  }

  return [];
}
