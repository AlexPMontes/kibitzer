import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { buildClaudeArgs } from "./args.ts";
import { FINISH_PROMPT, finishingEvents, mayBeUnfinished } from "./finish.ts";
import { writeMcpConfig } from "./mcpConfig.ts";
import { runClaudeTurn } from "./runTurn.ts";
import type { SessionStore, StoredSession } from "./sessionStore.ts";
import type { ClaudeStreamEvent, ClaudeUsage } from "./stream.ts";

export type TurnStatus = "completed" | "cancelled" | "failed";

export interface TurnOutcome {
  readonly status: TurnStatus;
  /** Human-readable reason when the turn failed. */
  readonly error: string | null;
  readonly text: string;
  readonly usage: ClaudeUsage | null;
}

export interface ClaudeChatOptions {
  readonly sessions: SessionStore;
  /** Neutral, stable working directory for Claude (see `claudeWorkingDirectory`). */
  readonly cwd: string;
  readonly mcp: { readonly url: string; readonly token: string };
  readonly systemPrompt: string;
  readonly model?: string;
  /** Environment of the `claude` process (see `checkClaude`). Default: this process's. */
  readonly env?: NodeJS.ProcessEnv;
  readonly executable?: string;
  /** Injected in tests. */
  readonly runTurn?: typeof runClaudeTurn;
}

export class TurnInProgressError extends Error {
  constructor(gameId: string) {
    super(`A message for game ${gameId} is already being answered`);
  }
}

export const CLAUDE_NOT_FOUND_MESSAGE =
  "Claude Code (the `claude` command) was not found. Install it and log in with your subscription: https://claude.com/claude-code";

export const CLAUDE_LOGGED_OUT_MESSAGE =
  "Claude Code is not logged in. Run `claude auth login` in a terminal, then send your message again.";

/** Claude Code's own message says to run /login, which only exists in its interactive mode. */
const LOGGED_OUT = /^Not logged in\b/;

interface Attempt {
  readonly sawInit: boolean;
  /** Whether text or tool calls already reached the caller (then a retry would duplicate them). */
  readonly forwardedOutput: boolean;
  readonly result: Extract<ClaudeStreamEvent, { kind: "result" }> | null;
  readonly deltas: string;
  readonly usedTools: boolean;
  /** What Claude wrote after its last tool call. */
  readonly textAfterTools: string;
  readonly stderr: string;
  readonly exitCode: number | null;
  readonly spawnError: NodeJS.ErrnoException | null;
}

interface TurnInput {
  readonly prompt: string;
  readonly mcpConfigPath: string;
  readonly signal: AbortSignal;
  readonly onEvent: (event: ClaudeStreamEvent) => void;
  readonly model: string | undefined;
}

const SESSION_IN_USE = /Session ID \S+ is already in use/;
const SESSION_NOT_FOUND = /No conversation found with session ID/;

/**
 * Chat with headless Claude Code, one persistent Claude session per game and one turn at a time.
 * Each turn is a separate `claude -p` process: `--session-id` creates the session on the first
 * turn and `--resume` continues it afterwards.
 */
export class ClaudeChat {
  readonly #options: ClaudeChatOptions;
  readonly #active = new Map<string, AbortController>();

  constructor(options: ClaudeChatOptions) {
    this.#options = options;
  }

  isBusy(gameId: string): boolean {
    return this.#active.has(gameId);
  }

  /** Stops the turn in progress for `gameId`. Returns false if there was none. */
  cancel(gameId: string): boolean {
    const controller = this.#active.get(gameId);
    controller?.abort();
    return controller !== undefined;
  }

  /** Forgets this game's Claude session: the next message starts a new conversation. */
  async resetSession(gameId: string): Promise<void> {
    if (this.#active.has(gameId)) throw new TurnInProgressError(gameId);
    await this.#options.sessions.set(gameId, { claudeSessionId: randomUUID(), started: false });
  }

  /** `model` overrides the default model for this message only. */
  async send(
    gameId: string,
    prompt: string,
    onEvent: (event: ClaudeStreamEvent) => void,
    model?: string,
  ): Promise<TurnOutcome> {
    if (this.#active.has(gameId)) throw new TurnInProgressError(gameId);
    const controller = new AbortController();
    this.#active.set(gameId, controller);
    try {
      await mkdir(this.#options.cwd, { recursive: true });
      const mcpConfig = await writeMcpConfig(this.#options.mcp.url, this.#options.mcp.token);
      try {
        const { sessions } = this.#options;
        let session = (await sessions.get(gameId)) ?? { claudeSessionId: randomUUID(), started: false };
        const turn = { prompt, mcpConfigPath: mcpConfig.path, signal: controller.signal, onEvent, model };
        let attempt = await this.#attempt(session, turn);
        session = await this.#recordStart(gameId, session, attempt);

        const retry = controller.signal.aborted || attempt.forwardedOutput ? null : retrySession(session, attempt);
        if (retry) {
          await sessions.set(gameId, retry);
          session = retry;
          attempt = await this.#attempt(session, turn);
          session = await this.#recordStart(gameId, session, attempt);
        }
        const outcome = toOutcome(attempt, controller.signal.aborted);
        if (outcome.status !== "completed" || !mayBeUnfinished(attempt.usedTools, attempt.textAfterTools)) {
          return outcome;
        }
        const finishing = finishingEvents(onEvent, attempt.textAfterTools.trim() === "" ? "" : "\n\n");
        const finish = await this.#attempt(session, {
          ...turn,
          prompt: FINISH_PROMPT,
          onEvent: finishing.onEvent,
        });
        const finished = toOutcome(finish, controller.signal.aborted);
        return finishing.end() && finished.status === "completed" ? outcome : finished;
      } finally {
        await mcpConfig.dispose();
      }
    } finally {
      this.#active.delete(gameId);
    }
  }

  async #recordStart(gameId: string, session: StoredSession, attempt: Attempt): Promise<StoredSession> {
    const next = attempt.sawInit && !session.started ? { ...session, started: true } : session;
    // Also persists brand-new sessions, so the id survives a crash mid-turn.
    await this.#options.sessions.set(gameId, next);
    return next;
  }

  async #attempt(session: StoredSession, turn: TurnInput): Promise<Attempt> {
    const { prompt, mcpConfigPath, signal, onEvent } = turn;
    const model = turn.model ?? this.#options.model;
    const { env, executable } = this.#options;
    const empty = {
      sawInit: false,
      forwardedOutput: false,
      result: null,
      deltas: "",
      stderr: "",
      usedTools: false,
      textAfterTools: "",
    };
    // Cancelled while preparing the turn: don't start Claude at all.
    if (signal.aborted) return { ...empty, exitCode: null, spawnError: null };
    let sawInit = false;
    let forwardedOutput = false;
    let result: Attempt["result"] = null;
    let deltas = "";
    let usedTools = false;
    let textAfterTools = "";
    try {
      const { stderr, exitCode } = await (this.#options.runTurn ?? runClaudeTurn)({
        args: buildClaudeArgs({
          sessionId: session.claudeSessionId,
          resume: session.started,
          mcpConfigPath,
          systemPrompt: this.#options.systemPrompt,
          ...(model === undefined ? {} : { model }),
        }),
        cwd: this.#options.cwd,
        prompt,
        signal,
        ...(env === undefined ? {} : { env }),
        ...(executable === undefined ? {} : { executable }),
        onEvent: (event) => {
          if (event.kind === "init") sawInit = true;
          if (event.kind === "text_delta") {
            deltas += event.text;
            textAfterTools += event.text;
          }
          if (event.kind === "tool_start" || event.kind === "tool_use") {
            usedTools = true;
            textAfterTools = "";
          }
          if (event.kind === "text_delta" || event.kind === "tool_start" || event.kind === "tool_use") {
            forwardedOutput = true;
          }
          if (event.kind === "result") result = event;
          onEvent(event);
        },
      });
      return {
        sawInit,
        forwardedOutput,
        result,
        deltas,
        usedTools,
        textAfterTools,
        stderr,
        exitCode,
        spawnError: null,
      };
    } catch (error) {
      const spawnError = error as NodeJS.ErrnoException;
      return {
        sawInit,
        forwardedOutput,
        result,
        deltas,
        usedTools,
        textAfterTools,
        stderr: "",
        exitCode: null,
        spawnError,
      };
    }
  }
}

/** A session to retry with when Claude rejected ours before answering, or null. */
function retrySession(session: StoredSession, attempt: Attempt): StoredSession | null {
  const failure = [attempt.stderr, ...(attempt.result?.errors ?? [])].join("\n");
  // We thought it was new, but Claude already has it (e.g. we crashed after it was created).
  if (!session.started && SESSION_IN_USE.test(failure)) return { ...session, started: true };
  // Claude's history was deleted: start a new conversation for this game.
  if (session.started && SESSION_NOT_FOUND.test(failure)) {
    return { claudeSessionId: randomUUID(), started: false };
  }
  return null;
}

function toOutcome(attempt: Attempt, cancelled: boolean): TurnOutcome {
  const { result } = attempt;
  const text = result?.text ?? attempt.deltas;
  const usage = result?.usage ?? null;
  if (cancelled) return { status: "cancelled", error: null, text: attempt.deltas, usage };
  if (attempt.spawnError) {
    const error =
      attempt.spawnError.code === "ENOENT"
        ? CLAUDE_NOT_FOUND_MESSAGE
        : `Could not start Claude Code: ${attempt.spawnError.message}`;
    return { status: "failed", error, text: "", usage: null };
  }
  if (result && !result.isError && attempt.exitCode === 0) {
    return { status: "completed", error: null, text, usage };
  }
  const error =
    result?.errors.join("\n") ||
    (result?.isError ? result.text : null) ||
    attempt.stderr.trim() ||
    `Claude Code exited with code ${attempt.exitCode}`;
  return { status: "failed", error: LOGGED_OUT.test(error) ? CLAUDE_LOGGED_OUT_MESSAGE : error, text, usage };
}
