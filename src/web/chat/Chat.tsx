import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import Markdown, { type Components } from "react-markdown";
import { isChatBusy, type ChatMessage, type ToolPart } from "../../shared/chat.ts";
import { moveLabel, playerName, type Game } from "../../shared/game.ts";
import { MOVE_LINK_PREFIX, moveMarkersToMarkdown, parseAlternativeLink } from "../../shared/moveLinks.ts";
import { playVariation, variationText } from "../../shared/variation.ts";
import { CHAT_MODELS, type ChatModel } from "../../shared/protocol.ts";
import { useBoardView } from "../board/useBoardView.ts";
import { useAppStore } from "../store.ts";
import styles from "./Chat.module.css";

/** "claude-opus-5-5" → "Opus 5.5"; unknown shapes are shown as they are. */
export function modelLabel(model: string | null): string | null {
  if (!model) return null;
  const match = /^claude-([a-z]+)-(\d+)(?:-(\d+))?(?:-\d{8})?$/.exec(model);
  if (!match) return model;
  const [, family = "", major, minor] = match;
  return `${family.charAt(0).toUpperCase()}${family.slice(1)} ${major}${minor ? `.${minor}` : ""}`;
}

function plyLabel(game: Game, ply: number): string {
  const move = game.plies[ply - 1];
  return move ? moveLabel(move) : "start";
}

function toolLabel(game: Game, part: ToolPart): string {
  const input = (part.input ?? {}) as Record<string, unknown>;
  switch (part.name) {
    case "go_to_move":
      return typeof input.ply === "number" ? `Board → ${plyLabel(game, input.ply)}` : "Board → move";
    case "show_variation": {
      const variation = variationInput(part);
      if (!variation) return "Variation";
      try {
        return `Variation ${variationText(playVariation(game, variation.fromPly, variation.moves))}`;
      } catch {
        return `Variation ${variation.moves.join(" ")}`;
      }
    }
    case "draw_arrows": {
      const arrows = Array.isArray(input.arrows) ? (input.arrows as { from?: unknown; to?: unknown }[]) : [];
      const list = arrows.map((arrow) => `${String(arrow.from)}→${String(arrow.to)}`).join(", ");
      return list ? `Arrows ${list}` : "Drew arrows";
    }
    case "clear_arrows":
      return "Cleared the arrows";
    case "get_current_position":
      return "Looked at the board";
    case "get_game_context":
      return "Read the game";
    case "evaluate_position":
    case "describe_position": {
      const where =
        input.ply === 0
          ? "start position"
          : typeof input.ply === "number"
            ? `after ${plyLabel(game, input.ply)}`
            : input.fen
              ? "a position"
              : "this position";
      const moves = Array.isArray(input.moves) && input.moves.length > 0 ? ` → ${input.moves.join(" ")}` : "";
      return `${part.name === "evaluate_position" ? "Stockfish" : "Board facts"}: ${where}${moves}`;
    }
    case "is_legal_move":
      return typeof input.move === "string" ? `Checked that ${input.move} is legal` : "Checked a move";
    case "ping":
      return "Checked the board";
    default:
      return part.input == null ? part.name : `${part.name} ${JSON.stringify(part.input)}`;
  }
}

/** The line Claude asked show_variation to play, if its input has the right shape. */
function variationInput(part: ToolPart): { fromPly: number; moves: string[] } | null {
  const input = (part.input ?? {}) as Record<string, unknown>;
  const moves = input.moves;
  if (typeof input.from_ply !== "number" || !Array.isArray(moves)) return null;
  if (!moves.every((move): move is string => typeof move === "string")) return null;
  return { fromPly: input.from_ply, moves };
}

const TOOL_STATE_ICON: Record<ToolPart["state"], string> = { running: "…", done: "✓", error: "✕" };

/** Markdown links from move markers become move buttons; Claude cannot produce other links. */
function markdownComponents(currentPly: number, navigate: (ply: number) => void): Components {
  return {
    a({ href, children }) {
      if (href?.startsWith(MOVE_LINK_PREFIX)) {
        const ply = Number(href.slice(MOVE_LINK_PREFIX.length));
        return (
          <button
            type="button"
            className={ply === currentPly ? `${styles.move} ${styles.currentMove}` : styles.move}
            onClick={() => navigate(ply)}
          >
            {children}
          </button>
        );
      }
      const alternative = parseAlternativeLink(href ?? "");
      if (alternative) {
        return (
          <button
            type="button"
            className={`${styles.move} ${styles.alternative}`}
            onClick={() => useAppStore.getState().showAlternative(alternative.ply, alternative.uci)}
            title="Not played in the game: see it on the board"
          >
            {children}
          </button>
        );
      }
      // Unverified moves, and any other link: plain text, never navigable.
      return (
        <span className={styles.unverifiedMove} title="Not a move of this game at that point (unverified)">
          {children}
        </span>
      );
    },
  };
}

/**
 * Shown whenever a reply is running but no text is streaming: before the first word and while
 * Claude works between a tool result and its next sentence. The seconds show it is not stuck.
 */
function Thinking({ startedAt }: { startedAt: number | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);
  const seconds = startedAt === null ? null : Math.max(0, Math.floor((now - startedAt) / 1_000));
  return (
    <p className={styles.thinking}>
      <span className={styles.pulse} aria-hidden="true" />
      Thinking…{seconds !== null && seconds > 0 && <span className={styles.elapsed}> {seconds} s</span>}
    </p>
  );
}

const MODEL_NAMES: Record<ChatModel, string> = { sonnet: "Sonnet", opus: "Opus" };

interface MessageProps {
  readonly game: Game;
  readonly message: ChatMessage;
  readonly components: Components;
}

function Message({ game, message, components }: MessageProps) {
  const isUser = message.role === "user";
  return (
    <article className={isUser ? styles.userMessage : styles.assistantMessage}>
      {message.parts.map((part, index) =>
        part.type === "text" ? (
          isUser ? (
            <p key={index} className={styles.userText}>{part.text}</p>
          ) : (
            <div key={index} className={styles.markdown}>
              <Markdown skipHtml components={components}>
                {moveMarkersToMarkdown(part.text, game, message.status === "streaming")}
              </Markdown>
            </div>
          )
        ) : part.name === "show_variation" && part.state === "done" && variationInput(part) ? (
          // A variation Claude showed can be played again on the board.
          <button
            key={part.toolUseId}
            type="button"
            className={`${styles.tool} ${styles.done} ${styles.replay}`}
            onClick={() => {
              const variation = variationInput(part)!;
              useAppStore.getState().showVariation(variation.fromPly, variation.moves);
            }}
            title="Show this variation on the board"
          >
            <span className={styles.toolIcon}>▶</span>
            {toolLabel(game, part)}
          </button>
        ) : (
          <div key={part.toolUseId} className={`${styles.tool} ${styles[part.state]}`}>
            <span className={styles.toolIcon}>{TOOL_STATE_ICON[part.state]}</span>
            {toolLabel(game, part)}
          </div>
        ),
      )}
      {message.status === "streaming" && message.parts.at(-1)?.type !== "text" && (
        <Thinking startedAt={message.startedAt} />
      )}
      {message.status === "cancelled" && <p className={styles.note}>Stopped.</p>}
      {message.status === "failed" && <p className={styles.error}>{message.error ?? "Something went wrong."}</p>}
    </article>
  );
}

export function Chat({ game }: { game: Game }) {
  const chat = useAppStore((state) => state.chat);
  const notice = useAppStore((state) => state.chatNotice);
  const status = useAppStore((state) => state.status);
  const view = useBoardView(game);
  // In a variation no game move is the current one.
  const ply = view.inVariation ? -1 : view.ply;
  const sendChat = useAppStore((state) => state.sendChat);
  const cancelChat = useAppStore((state) => state.cancelChat);
  const navigate = useAppStore((state) => state.navigate);
  const selectedModel = useAppStore((state) => state.model);
  const setModel = useAppStore((state) => state.setModel);
  const newChat = useAppStore((state) => state.newChat);
  const summarize = useAppStore((state) => state.summarize);
  const analysed = {
    done: useAppStore((state) => state.analysis?.positions.filter((position) => position !== null).length ?? 0),
    total: useAppStore((state) => state.analysis?.positions.length ?? 0),
  };
  const components = useMemo(() => markdownComponents(ply, navigate), [ply, navigate]);
  const [draft, setDraft] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const busy = isChatBusy(chat);

  // Follow the conversation while it streams, unless the user scrolled up to read.
  const lastMessage = chat.messages.at(-1);
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 120;
    if (nearBottom) list.scrollTop = list.scrollHeight;
  }, [lastMessage]);

  const submit = () => {
    if (busy) return;
    if (sendChat(draft)) setDraft("");
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  };

  const white = playerName(game, "white");
  const black = playerName(game, "black");
  const lastModel = modelLabel(chat.model);

  return (
    <section className={styles.chat}>
      <header className={styles.header}>
        <span className={styles.connection} data-status={status} />
        <span className={styles.context}>
          <strong>Claude Code</strong> · viewing {white} vs {black} ·{" "}
          {view.inVariation && view.move ? `variation ${moveLabel(view.move)}` : plyLabel(game, view.ply)}
        </span>
        <div
          className={styles.models}
          role="radiogroup"
          aria-label="Model"
          title={lastModel ? `Last reply: ${lastModel}. The choice applies from the next message.` : "Applies from the next message."}
        >
          {CHAT_MODELS.map((option) => (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={option === selectedModel}
              className={option === selectedModel ? styles.modelSelected : styles.model}
              onClick={() => setModel(option)}
            >
              {MODEL_NAMES[option]}
            </button>
          ))}
        </div>
        <button
          type="button"
          className={styles.newChat}
          onClick={newChat}
          disabled={busy || status !== "open" || chat.messages.length === 0}
          title="Start a new conversation with Claude about this game"
        >
          New chat
        </button>
      </header>

      <div ref={listRef} className={styles.messages}>
        {chat.messages.length === 0 ? (
          <div className={styles.empty}>
            <p>Ask about the game. Claude can move the board for you.</p>
            <p className={styles.example}>“Take me to White's 12th move and explain it.”</p>
            <button
              type="button"
              className={styles.summarize}
              onClick={summarize}
              disabled={busy || status !== "open" || analysed.done < analysed.total}
              title="Claude sums up the game: how it was decided and its 3 or 4 decisive moments"
            >
              Summarize this game
            </button>
            {analysed.done < analysed.total && (
              <p className={styles.summarizeNote}>
                Available when Stockfish finishes ({analysed.done}/{analysed.total})
              </p>
            )}
          </div>
        ) : (
          chat.messages.map((message) => <Message key={message.id} game={game} message={message} components={components} />)
        )}
      </div>

      {notice && <p className={styles.notice}>{notice}</p>}

      <div className={styles.composer}>
        <textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder={status === "open" ? "Ask Claude about this game…" : "Waiting for the local server…"}
          rows={2}
          disabled={status !== "open"}
        />
        {busy ? (
          <button type="button" className={styles.stop} onClick={cancelChat}>
            Stop
          </button>
        ) : (
          <button type="button" onClick={submit} disabled={draft.trim() === "" || status !== "open"}>
            Send
          </button>
        )}
      </div>
    </section>
  );
}
