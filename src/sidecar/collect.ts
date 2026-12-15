/**
 * The `collect` response policy (docs/design/fan-out.md, "Response
 * policies"): the answers of a role's holders to what reached all of them,
 * gathered into one reply. Pure: the server records the answers, passes and
 * skips, and posts (or edits) what {@link Collection.render} gives.
 */

import { attributionLine } from "./attribution.js";

/** Telegram's longest text message, in characters (UTF-16 code units). */
export const TELEGRAM_TEXT_LIMIT = 4096;

/** A role's response policy: `each` holder answers, or the sidecar `collect`s the answers. */
export type ResponsePolicy = "each" | "collect";

/** One holder a collection waits on. */
export interface CollectRecipient {
  sessionId: string;
  /** Its identity, when it has one: an answer from it under another harness session still counts. */
  identity?: string;
  name: string;
}

/** What became of an answer given to {@link Collection.answer}. */
export type CollectOutcome = "kept" | "passed" | "not-a-recipient";

/** A piece of a rendered reply: plain text, or an attribution line (shown in italics). */
export interface CollectSegment {
  text: string;
  italic?: boolean;
}

/** One message of a rendered reply: its segments, and the same as plain text and as HTML. */
export interface CollectChunk {
  segments: CollectSegment[];
  plain: string;
  html: string;
}

interface Answer {
  name: string;
  model?: string;
  text: string;
}

/**
 * One collection: who it waits on, and the answers, passes and skips so far.
 * Answers are kept in the order they came, so a reply that has grown past
 * one message only changes at its end.
 */
export class Collection {
  readonly id: string;
  readonly role: string;
  readonly #recipients: CollectRecipient[];
  readonly #answers = new Map<string, Answer>();
  readonly #passed = new Set<string>();
  readonly #skipped = new Map<string, string>();

  constructor(id: string, role: string, recipients: readonly CollectRecipient[]) {
    this.id = id;
    this.role = role;
    this.#recipients = [...recipients];
  }

  /** The recipient a session is, by its harness session or identity. */
  recipientOf(sessionId: string, identity?: string): CollectRecipient | undefined {
    return (
      this.#recipients.find((recipient) => recipient.sessionId === sessionId) ??
      (identity === undefined
        ? undefined
        : this.#recipients.find((recipient) => recipient.identity === identity))
    );
  }

  /** The recipients still waited on. */
  get waiting(): CollectRecipient[] {
    return this.#recipients.filter(
      (recipient) =>
        !this.#answers.has(recipient.sessionId) &&
        !this.#passed.has(recipient.sessionId) &&
        !this.#skipped.has(recipient.sessionId),
    );
  }

  /** Whether any holder answered with text. */
  get answered(): boolean {
    return this.#answers.size > 0;
  }

  /** Whether every recipient answered, passed or was skipped. */
  get complete(): boolean {
    return this.waiting.length === 0;
  }

  /**
   * A holder's answer: kept, or a pass when its text is empty. A second
   * answer from the same holder adds to its first; a pass after an answer
   * changes nothing. An answer from a holder counted as skipped (it came
   * back) is kept.
   */
  answer(
    session: { sessionId: string; identity?: string; model?: string },
    text: string,
  ): CollectOutcome {
    const recipient = this.recipientOf(session.sessionId, session.identity);
    if (recipient === undefined) {
      return "not-a-recipient";
    }
    const key = recipient.sessionId;
    const trimmed = text.trim();
    const earlier = this.#answers.get(key);
    if (trimmed === "") {
      if (earlier === undefined) {
        this.#passed.add(key);
        this.#skipped.delete(key);
      }
      return "passed";
    }
    this.#passed.delete(key);
    this.#skipped.delete(key);
    if (earlier !== undefined) {
      this.#answers.delete(key);
    }
    const model = session.model ?? earlier?.model;
    this.#answers.set(key, {
      name: recipient.name,
      ...(model !== undefined && { model }),
      text: earlier === undefined ? trimmed : `${earlier.text}\n\n${trimmed}`,
    });
    return "kept";
  }

  /**
   * A holder that can no longer answer (it detached, or ran out of its usage
   * limits) before it did: counted as skipped. True when that changed anything.
   */
  skip(sessionId: string, reason: string): boolean {
    const recipient = this.recipientOf(sessionId);
    if (
      recipient === undefined ||
      this.#answers.has(recipient.sessionId) ||
      this.#passed.has(recipient.sessionId) ||
      this.#skipped.has(recipient.sessionId)
    ) {
      return false;
    }
    this.#skipped.set(recipient.sessionId, reason);
    return true;
  }

  /** The last line: "2 of 3 answered; beta passed; waiting for qa; dev skipped (away)". */
  progressLine(): string {
    const total = this.#recipients.length;
    const done = this.#answers.size + this.#passed.size;
    const names = (keys: Iterable<string>): string[] =>
      this.#recipients
        .filter((recipient) => [...keys].includes(recipient.sessionId))
        .map((recipient) => recipient.name);
    const parts = [
      done === total && total > 0 ? `All ${total} answered` : `${done} of ${total} answered`,
    ];
    const passed = names(this.#passed);
    if (passed.length > 0) {
      parts.push(`${passed.join(", ")} passed`);
    }
    const waiting = this.waiting.map((recipient) => recipient.name);
    if (waiting.length > 0) {
      parts.push(`waiting for ${waiting.join(", ")}`);
    }
    const skipped = this.#recipients
      .filter((recipient) => this.#skipped.has(recipient.sessionId))
      .map((recipient) => `${recipient.name} skipped (${this.#skipped.get(recipient.sessionId)})`);
    parts.push(...skipped);
    return `${parts.join("; ")}.`;
  }

  /** The combined text as one plain string (for a session: no length limit). */
  text(): string {
    return this.#blocks()
      .map((block) => block.map((segment) => segment.text).join("\n"))
      .join("\n\n");
  }

  /**
   * The combined reply in messages of at most `limit` characters: each answer
   * under its holder's attribution line, in the order they came, then the
   * progress line. An answer too long for one message goes on in the next.
   */
  render(limit = TELEGRAM_TEXT_LIMIT): CollectChunk[] {
    return chunk(this.#blocks(), limit).map((segments) => ({
      segments,
      plain: segments.map((segment) => segment.text).join(""),
      html: segments
        .map((segment) =>
          segment.italic === true ? `<i>${escapeHtml(segment.text)}</i>` : escapeHtml(segment.text),
        )
        .join(""),
    }));
  }

  /** Each answer as [attribution, text], then [progress]. */
  #blocks(): CollectSegment[][] {
    const blocks: CollectSegment[][] = [];
    for (const answer of this.#answers.values()) {
      blocks.push([
        { text: attributionLine(answer.name, answer.model, false), italic: true },
        { text: answer.text },
      ]);
    }
    blocks.push([{ text: this.progressLine() }]);
    return blocks;
  }
}

/**
 * Packs blocks (lines joined by a line break, blocks by a blank line) into
 * messages of at most `limit` characters; a block too long for one message
 * is split, at a line break when there is one in reach.
 */
function chunk(blocks: readonly CollectSegment[][], limit: number): CollectSegment[][] {
  const chunks: CollectSegment[][] = [];
  let current: CollectSegment[] = [];
  let length = 0;
  const flush = (): void => {
    if (current.length > 0) {
      chunks.push(current);
    }
    current = [];
    length = 0;
  };
  const add = (segment: CollectSegment): void => {
    current.push(segment);
    length += segment.text.length;
  };
  for (const block of blocks) {
    // A block, with its separators: "\n\n" before it (not first), "\n" between its lines.
    const lines = block.map((segment, index) =>
      index === 0 ? segment : { ...segment, text: `\n${segment.text}` },
    );
    const size = lines.reduce((sum, segment) => sum + segment.text.length, 0);
    const gap = length === 0 ? 0 : 2;
    if (length + gap + size <= limit) {
      if (gap > 0) {
        add({ text: "\n\n" });
      }
      for (const line of lines) {
        add(line);
      }
      continue;
    }
    if (size <= limit) {
      flush();
      for (const line of lines) {
        add(line);
      }
      continue;
    }
    // Too long for any one message: it goes on across messages.
    if (length > 0) {
      flush();
    }
    for (const line of lines) {
      let rest = length === 0 && line.text.startsWith("\n") ? line.text.slice(1) : line.text;
      while (rest.length > 0) {
        const room = limit - length;
        if (rest.length <= room) {
          add({ ...line, text: rest });
          rest = "";
          continue;
        }
        const cut = splitAt(rest, room);
        if (cut > 0) {
          add({ ...line, text: rest.slice(0, cut) });
        }
        rest = rest.slice(cut).replace(/^\n/, "");
        flush();
      }
    }
  }
  flush();
  return chunks;
}

/** Where to cut a text to fit `room`: at the last line break in reach, else at `room`. */
function splitAt(text: string, room: number): number {
  if (room <= 0) {
    return 0;
  }
  const breakAt = text.lastIndexOf("\n", room);
  return breakAt > room / 2 ? breakAt : room;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
