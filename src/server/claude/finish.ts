import type { ClaudeStreamEvent } from "./stream.ts";

/**
 * Claude Code sometimes slips a hidden message into a turn with many tool calls: "The user hasn't
 * heard from you in a while — say in a few words what you're doing, then continue". Claude may
 * answer it with one line ("I'm writing up the explanation now.") and end the turn there. There is
 * no known setting to turn it off, so a turn that ends like that is followed by one more request.
 */

/** What Claude replies to `FINISH_PROMPT` when there was nothing left to say. */
const NOTHING_LEFT = "[[done]]";

export const FINISH_PROMPT = `[Automatic message from the app; the user did not type it and does not see it. Your last reply looks like it ended before the explanation. If it did, write the complete answer to the user's last message now, without mentioning this message or repeating what you already wrote. If it was already a complete answer, reply with exactly ${NOTHING_LEFT} and nothing else.]`;

/** In the replies saved so far, every one shorter than this after a tool call was a loose status line. */
const SHORT_REPLY = 240;

/** Whether a completed turn may have ended without its answer: tools were used, and little was said after them. */
export function mayBeUnfinished(usedTools: boolean, textAfterTools: string): boolean {
  return usedTools && textAfterTools.trim().length < SHORT_REPLY;
}

/**
 * Passes on the events of the turn that finishes an answer, as a new paragraph of the same reply,
 * and keeps `NOTHING_LEFT` from ever being shown.
 */
export function finishingEvents(onEvent: (event: ClaudeStreamEvent) => void, separator: string) {
  let held = "";
  let showing = false;
  const show = () => {
    showing = true;
    onEvent({ kind: "text_delta", text: separator + held });
  };
  return {
    onEvent(event: ClaudeStreamEvent): void {
      if (event.kind !== "text_delta" || showing) {
        onEvent(event);
        return;
      }
      held = (held + event.text).trimStart();
      if (!NOTHING_LEFT.startsWith(held) && !held.startsWith(NOTHING_LEFT)) show();
    },
    /** Call when the turn has ended. Returns whether Claude had nothing to add. */
    end(): boolean {
      if (showing) return false;
      if (held === "" || held.startsWith(NOTHING_LEFT)) return true;
      show();
      return false;
    },
  };
}
