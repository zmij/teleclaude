/**
 * The `collect` response policy (docs/design/fan-out.md, "Response
 * policies"): the answers of a role's holders to what reached all of them,
 * gathered into one reply. Pure: the server records the answers, passes,
 * skips and the deadline, and posts (or edits) what {@link Collection.render}
 * gives.
 *
 * Each answer is kept as it would be posted: plain text and Telegram
 * entities (parsed from its markdown or HTML once), so the combined reply is
 * put together from text and entities, never re-escaped, the way the
 * attribution line is put in front of a post (attribution.ts).
 */

import {
  FormatError,
  type Formatted,
  formatText,
  stripHtml,
  type TextFormat,
  type TgEntity,
} from "../shared/format.js";
import { attributionLine, withAttribution } from "./attribution.js";

/** Telegram's longest text message, in characters (UTF-16 code units). */
export const TELEGRAM_TEXT_LIMIT = 4096;

/** One holder a collection waits on. */
export interface CollectRecipient {
  sessionId: string;
  /** Its identity, when it has one: an answer from it under another harness session still counts. */
  identity?: string;
  name: string;
}

/** What became of an answer given to {@link Collection.answer}. */
export type CollectOutcome = "kept" | "passed" | "not-a-recipient";

/** An answer: its text as posted (text and entities), and the names of the files that came with it. */
export interface CollectContent {
  formatted: Formatted;
  files?: readonly string[];
}

interface Answer {
  name: string;
  model?: string;
  formatted: Formatted;
  files: string[];
}

/**
 * An answer's text as it would be posted: its markdown or HTML parsed into
 * text and entities. Formatting that is not valid falls back to its text
 * (HTML without its tags), as a post's does.
 */
export function answerText(source: string, format: TextFormat | undefined): Formatted {
  try {
    const parsed = formatText(source, format);
    return { text: parsed.text, entities: parsed.entities };
  } catch (error) {
    if (error instanceof FormatError) {
      return { text: format === "html" ? stripHtml(source) : source, entities: [] };
    }
    throw error;
  }
}

/** Two formatted texts one after the other, with `between` (plain) in the middle. */
export function joinFormatted(first: Formatted, between: string, second: Formatted): Formatted {
  if (first.text === "") {
    return second;
  }
  if (second.text === "") {
    return first;
  }
  const shift = first.text.length + between.length;
  return {
    text: `${first.text}${between}${second.text}`,
    entities: [
      ...first.entities,
      ...second.entities.map((entity) => ({ ...entity, offset: entity.offset + shift })),
    ],
  };
}

/** A formatted text with its leading and trailing white space taken off (entities moved with it). */
function trimFormatted(formatted: Formatted): Formatted {
  const start = formatted.text.length - formatted.text.trimStart().length;
  const end = formatted.text.trimEnd().length;
  if (start === 0 && end === formatted.text.length) {
    return formatted;
  }
  return slice(formatted, start, Math.max(start, end));
}

/** Part of a formatted text, its entities cut to the part. */
function slice(formatted: Formatted, start: number, end: number): Formatted {
  return {
    text: formatted.text.slice(start, end),
    entities: formatted.entities.flatMap((entity) => {
      const from = Math.max(entity.offset, start);
      const to = Math.min(entity.offset + entity.length, end);
      return to > from ? [{ ...entity, offset: from - start, length: to - from }] : [];
    }),
  };
}

/**
 * One collection: who it waits on, and the answers, passes and skips so far.
 * Answers are kept in the order they came, so a reply that has grown past
 * one message only changes at its end. Once its deadline passed
 * ({@link Collection.expire}), the holders still awaited did not answer in time.
 */
export class Collection {
  readonly id: string;
  readonly role: string;
  readonly #recipients: CollectRecipient[];
  readonly #answers = new Map<string, Answer>();
  readonly #passed = new Set<string>();
  readonly #skipped = new Map<string, string>();
  readonly #late = new Set<string>();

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
        !this.#skipped.has(recipient.sessionId) &&
        !this.#late.has(recipient.sessionId),
    );
  }

  /** Whether any holder answered with text or files. */
  get answered(): boolean {
    return this.#answers.size > 0;
  }

  /** Whether every recipient answered, passed or was skipped, or the deadline passed. */
  get complete(): boolean {
    return this.waiting.length === 0;
  }

  /**
   * A holder's answer: kept, or a pass when it has neither text nor files. A
   * second answer from the same holder adds to its first; a pass after an
   * answer changes nothing. An answer from a holder counted as skipped (it
   * came back) is kept.
   */
  answer(
    session: { sessionId: string; identity?: string; model?: string },
    content: CollectContent,
  ): CollectOutcome {
    const recipient = this.recipientOf(session.sessionId, session.identity);
    if (recipient === undefined) {
      return "not-a-recipient";
    }
    const key = recipient.sessionId;
    const formatted = trimFormatted(content.formatted);
    const files = [...(content.files ?? [])];
    const earlier = this.#answers.get(key);
    if (formatted.text === "" && files.length === 0) {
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
      formatted:
        earlier === undefined ? formatted : joinFormatted(earlier.formatted, "\n\n", formatted),
      files: [...(earlier?.files ?? []), ...files],
    });
    return "kept";
  }

  /** Replaces the names of a holder's files (as the sender gets them). */
  renameFiles(sessionId: string, names: readonly string[]): void {
    const answer = this.#answers.get(this.recipientOf(sessionId)?.sessionId ?? "");
    if (answer !== undefined) {
      answer.files = [...names];
    }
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
      this.#skipped.has(recipient.sessionId) ||
      this.#late.has(recipient.sessionId)
    ) {
      return false;
    }
    this.#skipped.set(recipient.sessionId, reason);
    return true;
  }

  /** The deadline passed: the holders still awaited did not answer in time. Their names. */
  expire(): string[] {
    const late = this.waiting;
    for (const recipient of late) {
      this.#late.add(recipient.sessionId);
    }
    return late.map((recipient) => recipient.name);
  }

  /**
   * The last line: "2 of 3 answered; beta passed; waiting for qa; dev
   * skipped (away)", or with the deadline passed "…; qa did not answer in time".
   */
  progressLine(): string {
    const total = this.#recipients.length;
    const done = this.#answers.size + this.#passed.size;
    const named = (keys: ReadonlySet<string>): string[] =>
      this.#recipients
        .filter((recipient) => keys.has(recipient.sessionId))
        .map((recipient) => recipient.name);
    const parts = [
      done === total && total > 0 ? `All ${total} answered` : `${done} of ${total} answered`,
    ];
    const passed = named(this.#passed);
    if (passed.length > 0) {
      parts.push(`${passed.join(", ")} passed`);
    }
    const waiting = this.waiting.map((recipient) => recipient.name);
    if (waiting.length > 0) {
      parts.push(`waiting for ${waiting.join(", ")}`);
    }
    const late = named(this.#late);
    if (late.length > 0) {
      parts.push(`${late.join(", ")} did not answer in time`);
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
      .map((block) => block.text)
      .join("\n\n");
  }

  /**
   * The combined reply in messages of at most `limit` characters, as text
   * and entities: each answer under its holder's attribution line (in
   * italics), with its files named, in the order they came, then the
   * progress line. An answer too long for one message goes on in the next,
   * split where no entity is cut (only an entity longer than a message is,
   * into two that both keep its formatting).
   */
  render(limit = TELEGRAM_TEXT_LIMIT): Formatted[] {
    const chunks: Formatted[] = [];
    let current: Formatted | undefined;
    for (const block of this.#blocks()) {
      if (current !== undefined && current.text.length + 2 + block.text.length <= limit) {
        current = joinFormatted(current, "\n\n", block);
        continue;
      }
      if (current !== undefined) {
        chunks.push(current);
        current = undefined;
      }
      if (block.text.length <= limit) {
        current = block;
        continue;
      }
      const parts = splitKeepingEntities(block, limit);
      chunks.push(...parts.slice(0, -1));
      current = parts.at(-1);
    }
    if (current !== undefined) {
      chunks.push(current);
    }
    return chunks;
  }

  /** Each answer (attribution, text, files), then the progress line. */
  #blocks(): Formatted[] {
    const blocks: Formatted[] = [];
    for (const answer of this.#answers.values()) {
      const files =
        answer.files.length === 0
          ? answer.formatted
          : joinFormatted(answer.formatted, "\n", {
              text: `Files: ${answer.files.join(", ")}`,
              entities: [],
            });
      blocks.push(
        withAttribution(
          files.text === "" ? { text: "", entities: [] } : files,
          attributionLine(answer.name, answer.model, false),
        ),
      );
    }
    blocks.push({ text: this.progressLine(), entities: [] });
    return blocks;
  }
}

/** Whether a position falls strictly inside an entity (a cut there would split it). */
function insideEntity(entities: readonly TgEntity[], at: number): boolean {
  return entities.some((entity) => entity.offset < at && at < entity.offset + entity.length);
}

/** Whether a position is between the two halves of a surrogate pair. */
function insidePair(text: string, at: number): boolean {
  const code = text.charCodeAt(at - 1);
  return code >= 0xd800 && code <= 0xdbff;
}

/**
 * Splits a formatted text into parts of at most `max` characters, at a line
 * end, else a space, else any place, that is not inside an entity; the line
 * end or space it breaks at is dropped. Only where one entity is longer than
 * the room left is it cut, into two entities that both keep its formatting.
 */
export function splitKeepingEntities(formatted: Formatted, max: number): Formatted[] {
  const { text, entities } = formatted;
  const parts: Formatted[] = [];
  let start = 0;
  while (text.length - start > max) {
    const end = start + max;
    const fits = (at: number): boolean =>
      at > start && !insideEntity(entities, at) && !insidePair(text, at);
    let cut = -1;
    for (const separator of ["\n", " "]) {
      for (
        let at = text.lastIndexOf(separator, end);
        at > start;
        at = text.lastIndexOf(separator, at - 1)
      ) {
        if (fits(at)) {
          cut = at;
          break;
        }
      }
      if (cut > start + max / 4) {
        break;
      }
      cut = -1;
    }
    if (cut < 0) {
      for (let at = end; at > start; at--) {
        if (fits(at)) {
          cut = at;
          break;
        }
      }
    }
    if (cut <= start) {
      // One entity fills the whole room: it is cut, both halves keep it.
      cut = insidePair(text, end) ? end - 1 : end;
    }
    parts.push(slice(formatted, start, cut));
    start = cut;
    if (text[start] === "\n" || text[start] === " ") {
      start++;
    }
  }
  parts.push(slice(formatted, start, text.length));
  return parts;
}
