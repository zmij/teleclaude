/**
 * The input part of the runner (docs/design/harness-adapters.md): what goes to the harness
 * session. It keeps the prompts that wait (the owner's messages, the runner's own prompts), the
 * ones written into a running turn that the harness hasn't taken in yet, and the switchboard's
 * queued marks on the owner's messages (#214); it writes each prompt to the harness session,
 * as a new turn or into the running one.
 *
 * When a prompt may go, and what the owner is told meanwhile, is the conversation's: it asks
 * for the next prompt once the session is free for it. Nothing here logs what anyone wrote.
 */

import type { QueuedMessageRef } from "../shared/protocol.js";
import type { HarnessSession } from "./harness/events.js";

/**
 * One of the owner's messages: its chat and id, and `bot` when it came from
 * another bot's chat than the runner's own (#287), whose ids those are.
 */
export type OwnerRef = QueuedMessageRef & { bot?: string };

/** A prompt waiting for the harness; `ref` names the owner's Telegram message it came from (#214). */
export interface QueuedPrompt {
  text: string;
  ref?: OwnerRef;
  /**
   * The owner's own words: it goes to the harness even while a turn runs, and the harness takes
   * it in where it can (claude: at the turn's next tool call), or runs it next. The runner's own
   * prompts wait for the end.
   */
  live?: true;
  /** The album (chat and `media_group_id`) it is one file of: one mark for all of them. */
  group?: string;
}

/** A waiting prompt as the state file keeps it: plain text when it has no message. */
export type SavedPrompt = string | { text: string; ref: OwnerRef };

/** Owner messages waiting for a turn; more are refused. */
export const MAX_QUEUED = 20;

/** A saved prompt from the state file, as far as it is sound. */
export function savedPromptOf(value: unknown): SavedPrompt | undefined {
  if (typeof value === "string") {
    return value;
  }
  if (value === null || typeof value !== "object") {
    return undefined;
  }
  const raw = value as { text?: unknown; ref?: unknown };
  const ref = raw.ref as Record<string, unknown> | null | undefined;
  if (
    typeof raw.text !== "string" ||
    ref === null ||
    typeof ref !== "object" ||
    !Number.isSafeInteger(ref.chatId) ||
    !Number.isSafeInteger(ref.messageId)
  ) {
    return typeof raw.text === "string" ? raw.text : undefined;
  }
  return {
    text: raw.text,
    ref: {
      chatId: ref.chatId as number,
      messageId: ref.messageId as number,
      ...(Number.isSafeInteger(ref.threadId) && { threadId: ref.threadId as number }),
      ...(Number.isSafeInteger(ref.fromId) && { fromId: ref.fromId as number }),
      ...(typeof ref.bot === "string" && ref.bot !== "" && { bot: ref.bot }),
    },
  };
}

function savedPrompt(prompt: QueuedPrompt): SavedPrompt {
  return prompt.ref === undefined ? prompt.text : { text: prompt.text, ref: prompt.ref };
}

function queuedPrompt(saved: SavedPrompt): QueuedPrompt {
  const prompt: QueuedPrompt =
    typeof saved === "string" ? { text: saved } : { text: saved.text, ref: saved.ref };
  // Words, not a command for the harness: they go into a running turn, as when they came.
  return prompt.text.startsWith("/") ? prompt : { ...prompt, live: true };
}

export interface InputDeps {
  /**
   * The switchboard marks a waiting message of the owner's queued (#214), with Send now and
   * Cancel; resolves once it did.
   */
  hold?(ref: OwnerRef): Promise<void>;
  /**
   * A marked message is about to go: resolves with the ones that may (empty: it was cancelled),
   * or undefined when the switchboard could not be asked (it goes anyway).
   */
  release?(refs: OwnerRef[]): Promise<OwnerRef[] | undefined>;
  /** What must survive a restart changed (see {@link SessionInput.saved}). */
  changed(): void;
  log(line: string): void;
  debug(line: string): void;
}

/** The prompts for the harness session, and how they go to it. */
export class SessionInput {
  readonly #deps: InputDeps;
  readonly #queue: QueuedPrompt[] = [];
  /**
   * Prompts written while a turn ran that the harness has not taken in yet: should it end
   * first, they go again.
   */
  readonly #unseen: string[] = [];
  /** The prompt that started the running turn, until the harness echoes it. */
  #turnPrompt: string | undefined;
  /** The switchboard's mark on a waiting prompt (resolved once marked). */
  readonly #holds = new WeakMap<QueuedPrompt, Promise<void>>();
  /** Asking the switchboard whether the head may go. */
  #releasing = false;

  constructor(deps: InputDeps) {
    this.#deps = deps;
  }

  /** How many prompts wait. */
  get length(): number {
    return this.#queue.length;
  }

  /** The prompt that goes next. */
  get head(): QueuedPrompt | undefined {
    return this.#queue[0];
  }

  /** Asking the switchboard whether the head may go: nothing goes meanwhile. */
  get releasing(): boolean {
    return this.#releasing;
  }

  /** Prompts written into a running turn and not taken in yet. */
  get unseen(): number {
    return this.#unseen.length;
  }

  /** What the previous run left waiting (from the state file). */
  restore(saved: readonly SavedPrompt[]): void {
    for (const entry of saved.slice(0, MAX_QUEUED)) {
      const prompt = queuedPrompt(entry);
      this.#queue.push(prompt);
      if (prompt.ref !== undefined) {
        // Marked queued by the previous run: the switchboard is asked before it goes.
        this.#holds.set(prompt, Promise.resolve());
      }
    }
  }

  /** What waits, as the state file keeps it: the unseen first, as they go again. */
  saved(): SavedPrompt[] {
    // A message keeps its ids only while marked queued: the next run asks before it goes.
    return [
      ...this.#unseen,
      ...this.#queue.map((prompt) => (this.#holds.has(prompt) ? savedPrompt(prompt) : prompt.text)),
    ];
  }

  /** Whether a file of album `group` waits already. */
  waitsFor(group: string): boolean {
    return this.#queue.some((queued) => queued.group === group);
  }

  // The changes the caller makes it keeps (it saves them when it is done): add, first, clear,
  // mark, forget, edit. What changes by itself here is saved here.

  /** Adds a prompt at the end. */
  add(prompt: QueuedPrompt): void {
    this.#queue.push(prompt);
  }

  /** Puts prompts first: they go next. */
  first(...prompts: QueuedPrompt[]): void {
    this.#queue.unshift(...prompts);
  }

  /** Drops every waiting prompt; returns how many there were. */
  clear(): number {
    const count = this.#queue.length;
    this.#queue.length = 0;
    return count;
  }

  /**
   * Has the switchboard mark a prompt that waits, unless its album is marked already (by its
   * first file); it is asked about before it goes. Whether it was marked now.
   */
  mark(prompt: QueuedPrompt): boolean {
    const hold = this.#deps.hold;
    const group = prompt.group;
    const marked =
      group !== undefined &&
      this.#queue.some(
        (queued) => queued !== prompt && queued.group === group && this.#holds.has(queued),
      );
    if (prompt.ref === undefined || hold === undefined || marked || !this.#queue.includes(prompt)) {
      return false;
    }
    this.#holds.set(prompt, hold(prompt.ref));
    return true;
  }

  /**
   * The waiting prompt from the owner's message `ref`, with the rest of its album, taken out of
   * the queue; undefined when none waits.
   */
  takeOut(match: (ref: OwnerRef) => boolean): QueuedPrompt[] | undefined {
    const entry = this.#queue.find((prompt) => prompt.ref !== undefined && match(prompt.ref));
    if (entry === undefined) {
      return undefined;
    }
    // An album's buttons stand for all its files that wait.
    const album = this.#queue.filter(
      (queued) => queued === entry || (entry.group !== undefined && queued.group === entry.group),
    );
    for (const queued of album) {
      this.#queue.splice(this.#queue.indexOf(queued), 1);
    }
    return album;
  }

  /** The owner's prompt dropped for good (cancelled): its mark is gone. */
  forget(prompt: QueuedPrompt): void {
    this.#holds.delete(prompt);
  }

  /** The waiting prompt from the owner's message `ref`, edited: it goes as it is now. */
  edit(match: (ref: OwnerRef) => boolean, text: string): boolean {
    const entry = this.#queue.find((prompt) => prompt.ref !== undefined && match(prompt.ref));
    if (entry === undefined) {
      return false;
    }
    entry.text = text;
    return true;
  }

  /**
   * Takes the head out to go now. A marked one is asked about first: then nothing goes now,
   * and `again` runs once the switchboard answered (a cancelled one, with its album, is gone
   * by then).
   */
  next(again: () => void): QueuedPrompt | undefined {
    const head = this.#queue[0];
    if (head === undefined || this.#releasing) {
      return undefined;
    }
    const held = this.#holds.get(head);
    const release = this.#deps.release;
    if (held !== undefined && head.ref !== undefined && release !== undefined) {
      // Marked queued: the switchboard says whether it was cancelled meanwhile (#214).
      this.#releasing = true;
      const ref = head.ref;
      void (async () => {
        let released: OwnerRef[] | undefined;
        try {
          await held;
          released = await release([ref]);
        } catch (error) {
          // Not asked: it goes, rather than wait for good.
          this.#deps.log(`checking a waiting message failed: ${(error as Error).message}`);
        } finally {
          this.#releasing = false;
          this.#holds.delete(head);
        }
        if (released !== undefined && released.length === 0) {
          // Cancelled meanwhile: with the rest of its album.
          const gone = this.#queue.filter(
            (queued) =>
              queued === head || (head.group !== undefined && queued.group === head.group),
          );
          for (const queued of gone) {
            this.#queue.splice(this.#queue.indexOf(queued), 1);
          }
          if (gone.length > 0) {
            this.#deps.changed();
          }
        }
        again();
      })();
      return undefined;
    }
    this.#queue.shift();
    return head;
  }

  /** Writes a prompt into the running turn: unseen until the harness takes it in. */
  intoTurn(session: HarnessSession, text: string): void {
    this.#unseen.push(text);
    this.#deps.changed();
    this.#deps.debug(`owner message to the session mid-turn (${this.#queue.length} still queued)`);
    session.send(text);
  }

  /** Writes a prompt that starts a turn. */
  newTurn(session: HarnessSession, text: string): void {
    this.#turnPrompt = text;
    this.#deps.debug(`owner message to the session (${this.#queue.length} still queued)`);
    session.send(text);
  }

  /** The harness took in a user message as it is (claude's replay). */
  taken(text: string): void {
    if (text === this.#turnPrompt) {
      this.#turnPrompt = undefined;
      return;
    }
    const index = this.#unseen.indexOf(text);
    if (index !== -1) {
      this.#unseen.splice(index, 1);
      this.#deps.changed();
    }
  }

  /** The turn ended: its own prompt is done with. */
  turnEnded(): void {
    this.#turnPrompt = undefined;
  }

  /**
   * The harness's process went: what it was given and had not taken in goes to the next one,
   * first, as the owner's words.
   */
  requeueUnseen(): void {
    this.#turnPrompt = undefined;
    if (this.#unseen.length > 0) {
      this.#queue.unshift(...this.#unseen.map((text): QueuedPrompt => ({ text, live: true })));
      this.#unseen.length = 0;
    }
  }
}
