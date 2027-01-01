/**
 * The owner's backfill through the envoy, on the switchboard's side (docs/envoy.md#backfill,
 * docs/design/user-login.md#1-history-backfill-of-private-chats): started by the owner (the
 * `/backfill` dialogue, or `/backfill [span] [chat ...]`), or by the owner's lazy backfill setting
 * when a person first writes in a chat (docs/envoy.md#lazy-backfill), never by a session. It asks the envoy for the chats'
 * history on the account's link, imports each page it tells into secretary mode's record (the
 * same record chat automation fills, marked `envoy`, one record per message, `secretary.exclude`
 * applied), and keeps one message in the owner's chat up to date with how far it got.
 *
 * It also downloads a backfilled voice or video note's file through the envoy, for the
 * transcriber (the record names such a file `envoy:<account>:<chat>:<message>`).
 *
 * One run at a time (the envoy runs one per account). The history is read in batches: a page of
 * up to 100 messages per `messages.getHistory`, each imported and acknowledged before the envoy
 * asks for the next, so a run stopped between pages resumes from the envoy's cache. Lazy
 * triggers are batched the same way: the chats that become due while a run is under way wait,
 * and the next run takes every one waiting (one run in flight, one trailing; no timer, no cap). A
 * manual run asked while a lazy one runs waits for it, ahead of the lazy chats. A lazy run is
 * quiet: no progress message; the owner hears of it only when it fails.
 *
 * Each chat a run read is recorded with how far back it read it (the store's
 * `envoy_backfilled`), so a lazy backfill never runs twice for a chat.
 *
 * What a run imported is handed on to the extensions (`secretary-imported`: the knowledge
 * extension reads it for concerns, docs/knowledge.md#secretary-chats) chat by chat, as each chat
 * is done, and at the run's end for a chat it read only part of. The hand-off is a span of its
 * own (`envoy backfill hand-off`, a child of the run's), and the extensions are told inside it,
 * so the work they start from it is traced under the run. They batch what they are handed: the
 * knowledge extension reads one import at a time, and what it is handed meanwhile waits as one.
 *
 * The owner's run may transcribe the voice and video notes it imports (the dialogue's toggle;
 * docs/envoy.md#transcribing-the-notes): each note a page brings that has no stored transcript (and
 * that the transcriber takes) joins the run's queue as the page is imported, and the queue feeds
 * the bot's transcriber one note at a time, beside the reading, which never waits for it. The
 * transcriber runs one note at a time anyway; feeding it one at a time keeps the run's queue here,
 * where Stop can drop it (the note in flight finishes), and lets a live note in between. A note
 * goes the way the secretary role's request takes it (a stored transcript reused, a failure
 * stored); a failure is counted and the queue goes on. The reading's end ends the run for the
 * owner (the dialogue's closing line); the progress message goes on showing the queue until it
 * drains. A chat's hand-off to the extensions waits for its queued notes, so the knowledge
 * extension reads the chat with its transcripts.
 *
 * A run is a span (`envoy backfill`), from its start to its end (with transcription, when its
 * queue drains: the transcriptions' spans are its children); the envoy's backfill span is its
 * child. What the messages say never goes into a log line, a span or the progress message; chat
 * ids go on a lazy run's span only with the bot's `include-user-ids`.
 */
import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import { type LazyBackfill, parseDuration } from "../shared/config.js";
import type {
  EnvoyLinkEvent,
  HistoryLookup,
  HistoryMessage,
  HistoryStep,
} from "../shared/envoy.js";
import { type ExcludeFilter, excludedBy } from "../shared/exclude.js";
import type { Span, Tracer } from "../shared/telemetry/traces.js";
import type { ImportedMessage } from "./business-store.js";

export interface EnvoyBackfillDeps {
  /** Pushes an event to the account's envoy link; false when it isn't linked. */
  send(account: string, event: EnvoyLinkEvent): boolean;
  /** Imports messages into the record; returns how many were new. */
  importHistory(account: string, messages: readonly ImportedMessage[], at: number): number;
  /** secretary mode's excludes; undefined: the bot keeps no secretary record (no `secretary:`). */
  secretary(): { exclude?: ExcludeFilter | undefined } | undefined;
  /**
   * Shows a run's progress in the owner's chat: a run's first call sends its message, the next
   * edit it.
   */
  progress(html: string, threadId: number | undefined, run: string): Promise<void>;
  /** The owner's run's reading ended: its closing line (HTML), for the dialogues following it. */
  progressDone(html: string): void;
  /** The run is over, its transcription too: its progress message is no longer edited. */
  progressClosed?: (run: string) => void;
  log(line: string): void;
  tracer?: Tracer;
  now(): number;
  /** A new run's or download's id (tests fix it). */
  newId?: () => string;
  /** The lazy backfill's setting now (the config's, else the owner's); none: off. */
  lazySetting?: () => LazyBackfill;
  /** The chats a backfill read, and how far back (the store's `envoy_backfilled`). */
  backfilled?: {
    since(account: string, chatId: number): number | null | undefined;
    record(account: string, chatId: number, since: number | undefined, at: number): void;
  };
  /** Tells the owner of a lazy run's failure (one message per run). */
  notify?: (html: string) => Promise<void>;
  /** Chat ids may go on spans (`include-user-ids`). */
  includeUserIds?: boolean;
  /**
   * Hands imported history on (the extensions' `secretary-imported`): these chats' messages sent
   * from `since` (none: all) to `until` are in the record now.
   */
  imported?: (chats: number[], since: number | undefined, until: number) => void;
  /** Transcribing the notes a run imports; none: the bot has no transcriber (no `transcribe:`). */
  transcription?: {
    /**
     * Whether a recorded note wants a transcript: the record keeps its file and no transcript
     * (nor a failed attempt), and the transcriber takes its kind and length.
     */
    wants(chatId: number, messageId: number): boolean;
    /**
     * Transcribes it as the secretary role's request does: a stored transcript reused, the
     * transcript or a failed run's error stored; rejects when it fails.
     */
    transcribe(chatId: number, messageId: number): Promise<void>;
  };
}

/** A run's notes to transcribe, and how their transcription stands. */
interface NoteQueue {
  pending: { chatId: number; messageId: number }[];
  /** A note of the run is with the transcriber. */
  inFlight: boolean;
  /** How many notes were queued in all. */
  queued: number;
  done: number;
  failed: number;
  /** Queued notes dropped by a stop. */
  dropped: number;
  /** The notes of each chat not finished yet (queued or in flight). */
  open: Map<number, number>;
  /** Chats whose hand-off waits for their notes. */
  held: Set<number>;
}

/** A run under way. */
interface Run {
  id: string;
  account: string;
  chats: number;
  /** Started by the lazy backfill (quiet), not by the owner. */
  lazy: boolean;
  since?: number;
  threadId?: number;
  done: number;
  failed: number;
  /** The chats that couldn't be read and why (the envoy's reason: a code or its message). */
  failures: { chatId: number; error: string }[];
  imported: number;
  present: number;
  excluded: number;
  fromCache: number;
  fetched: number;
  waited: number;
  waiting?: number;
  /** Chats with messages new in the record not handed on yet. */
  unhanded: Set<number>;
  span?: Span;
  /** Its notes' transcription (the owner's choice); none: it transcribes nothing. */
  notes?: NoteQueue;
  /** The reading ended: its closing line (the transcription may go on). */
  ended?: string;
}

/** Whether a run's notes are all finished (or it transcribes none). */
const drained = (run: Run): boolean =>
  run.notes === undefined || (run.notes.pending.length === 0 && !run.notes.inFlight);

const esc = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** How many failed chats the owner's message names; the rest are counted. */
const SHOWN_FAILURES = 5;

/**
 * The chats a run couldn't read, for the owner (HTML): each chat's id, a link that opens it,
 * and the envoy's reason. Empty when none failed.
 */
export function failuresHtml(failures: readonly { chatId: number; error: string }[]): string {
  if (failures.length === 0) {
    return "";
  }
  const lines = failures
    .slice(0, SHOWN_FAILURES)
    .map(
      (failure) =>
        `• <a href="tg://user?id=${failure.chatId}">${failure.chatId}</a>: ${esc(failure.error)}`,
    );
  const more = failures.length - lines.length;
  if (more > 0) {
    lines.push(`• and ${more} more (the bot's log names them)`);
  }
  return `Not read:\n${lines.join("\n")}`;
}

/** How long ago, in days, for the progress line. */
function sinceText(since: number | undefined): string {
  return since === undefined
    ? "all of their history"
    : `since ${new Date(since).toISOString().slice(0, 10)}`;
}

/**
 * `/backfill`'s words: an optional span back (`3m`, `1y`: as the config's durations) and
 * chats by user id or `@username` (a username the record knows). None: all of the history of
 * chat automation's chats.
 */
export function parseBackfillArgs(
  text: string,
  byUsername: (username: string) => number | undefined,
): { sinceMs?: number; chats: number[] } | { error: string } {
  let sinceMs: number | undefined;
  const chats: number[] = [];
  for (const word of text
    .trim()
    .split(/\s+/)
    .filter((each) => each !== "")) {
    if (/^\d+[hdwmy]$/i.test(word) && sinceMs === undefined && chats.length === 0) {
      sinceMs = parseDuration(word, "the span back");
      continue;
    }
    if (/^\d+$/.test(word)) {
      const id = Number(word);
      if (!Number.isSafeInteger(id) || id <= 0) {
        return { error: `${word} is not a user id` };
      }
      chats.push(id);
      continue;
    }
    const username = /^@?([A-Za-z0-9_]{4,32})$/.exec(word)?.[1];
    const id = username === undefined ? undefined : byUsername(username);
    if (id === undefined) {
      return {
        error: `${word} is no chat of secretary mode's record: name a chat by its user id, or by an @username the record knows. Usage: /backfill [3m] [@chat or id ...]`,
      };
    }
    chats.push(id);
  }
  return { ...(sinceMs !== undefined && { sinceMs }), chats };
}

export class EnvoyBackfills {
  readonly #deps: EnvoyBackfillDeps;
  #run: Run | undefined;
  /** A run the owner asked for while a lazy one runs: it starts next. */
  #queued:
    | { account: string; chats: number[]; since?: number; threadId?: number; transcribe?: boolean }
    | undefined;
  /** The runs whose notes are being transcribed, oldest first (the reading may have ended). */
  readonly #transcribing: Run[] = [];
  /** A note is with the transcriber. */
  #feeding = false;
  /**
   * The chats a lazy backfill waits to take, by account, each with the person's message that
   * started it (the envoy's one lookup when its session doesn't know them).
   */
  readonly #pending = new Map<string, Map<number, number | undefined>>();
  /** The chats a lazy backfill took since the switchboard started (`account chat`): never again. */
  readonly #taken = new Set<string>();
  /** The last lazy failure the owner was told of: the same one isn't told again in a row. */
  #lastLazyFailure: string | undefined;
  readonly #downloads = new Map<
    string,
    {
      account: string;
      resolve: (file: { mime?: string; fileName?: string }) => void;
      reject: (error: Error) => void;
    }
  >();

  constructor(deps: EnvoyBackfillDeps) {
    this.#deps = deps;
  }

  #id(): string {
    return (this.#deps.newId ?? (() => randomUUID().replaceAll("-", "")))();
  }

  /**
   * The run under way (and one waiting for it), and the transcription of runs that ended reading,
   * as lines for the dialogues; none: none.
   */
  running(): string | undefined {
    const lines: string[] = [];
    for (const run of this.#transcribing) {
      if (run !== this.#run) {
        lines.push(`${this.#line(run)}\n${this.#notesLine(run)}`);
      }
    }
    const run = this.#run;
    if (run !== undefined) {
      lines.push(
        run.notes === undefined ? this.#line(run) : `${this.#line(run)}\n${this.#notesLine(run)}`,
      );
      const queued = this.#queued;
      if (queued !== undefined) {
        lines.push(`⏳ Your backfill of ${queued.chats.length} chat(s) starts after it.`);
      }
    }
    return lines.length === 0 ? undefined : lines.join("\n");
  }

  /** Whether the notes of a run whose reading ended are still being transcribed. */
  get transcribing(): boolean {
    return this.#transcribing.some((run) => run !== this.#run);
  }

  /** Whether runs can transcribe their notes (the bot has a transcriber). */
  get canTranscribe(): boolean {
    return this.#deps.transcription !== undefined;
  }

  /** How a run's notes' transcription stands, as a line. */
  #notesLine(run: Run): string {
    const notes = run.notes;
    if (notes === undefined) {
      return "";
    }
    const left = notes.pending.length + (notes.inFlight ? 1 : 0);
    return `🎙 Notes: ${left} queued, ${notes.done} transcribed${notes.failed > 0 ? `, ${notes.failed} failed` : ""}${notes.dropped > 0 ? `, ${notes.dropped} dropped` : ""}`;
  }

  /** Whether the run under way is the owner's (a lazy one isn't). */
  get ownRun(): boolean {
    return this.#run !== undefined && !this.#run.lazy;
  }

  /** How many chats wait for a lazy run. */
  waiting(): number {
    let count = 0;
    for (const chats of this.#pending.values()) {
      count += chats.size;
    }
    return count;
  }

  #line(run: Run): string {
    const head = run.lazy ? "⚡ Lazy backfill" : "📥 Backfill";
    const wait = run.waiting === undefined ? "" : ` · ⏳ Telegram asked to wait ${run.waiting} s`;
    return `${head} of ${run.chats} chat(s), ${sinceText(run.since)}: ${run.done + run.failed} done${run.failed > 0 ? ` (${run.failed} failed)` : ""}, ${run.imported} message(s) new in the record, ${run.present} there already${run.excluded > 0 ? `, ${run.excluded} excluded` : ""}${wait}`;
  }

  /**
   * Starts a backfill of these chats (the other users' ids); an error's text when it can't start
   * (no secretary record, one under way, the envoy not linked).
   */
  start(
    account: string,
    chats: readonly number[],
    options: {
      since?: number | undefined;
      threadId?: number | undefined;
      /** Transcribe the notes it imports, beside the reading. */
      transcribe?: boolean | undefined;
    } = {},
  ): string | undefined {
    if (this.#deps.secretary() === undefined) {
      return "a backfill imports into secretary mode's record, and this bot keeps none: set secretary: in its config first (docs/secretary.md)";
    }
    const unique = [...new Set(chats)];
    if (unique.length === 0) {
      return "there are no chats to backfill: secretary mode's record has none yet (name them: /backfill <chat> ...)";
    }
    if (options.transcribe === true && this.#deps.transcription === undefined) {
      return "transcribing the notes needs a transcriber, and this bot has none: set transcribe: in its config (docs/transcription.md)";
    }
    if (this.#run !== undefined) {
      if (!this.#run.lazy || this.#queued !== undefined) {
        return "a backfill is under way already";
      }
      // A lazy run is under way: the owner's starts after it, ahead of the lazy chats.
      this.#queued = {
        account,
        chats: unique,
        ...(options.since !== undefined && { since: options.since }),
        ...(options.threadId !== undefined && { threadId: options.threadId }),
        ...(options.transcribe === true && { transcribe: true }),
      };
      this.#deps.log(`envoy backfill: ${unique.length} chat(s) wait for the lazy run under way`);
      return undefined;
    }
    return this.#begin(account, unique, options, false);
  }

  /**
   * A person wrote in a chat through secretary mode: with the lazy backfill on, a chat no backfill
   * read yet waits for the next lazy run, which starts at once when none is under way.
   */
  lazy(account: string, chatId: number, messageId?: number): void {
    const setting = this.#deps.lazySetting?.() ?? { on: false };
    if (!setting.on || this.#deps.secretary() === undefined) {
      return;
    }
    const key = `${account} ${chatId}`;
    if (this.#taken.has(key) || this.#deps.backfilled?.since(account, chatId) !== undefined) {
      return;
    }
    this.#taken.add(key);
    const chats = this.#pending.get(account) ?? new Map<number, number | undefined>();
    chats.set(chatId, messageId);
    this.#pending.set(account, chats);
    this.#pump();
  }

  /** Starts what waits, when no run is under way: the owner's run first, then the lazy chats. */
  #pump(): void {
    if (this.#run !== undefined) {
      return;
    }
    const queued = this.#queued;
    if (queued !== undefined) {
      this.#queued = undefined;
      const error = this.#begin(queued.account, queued.chats, queued, false);
      if (error === undefined) {
        return;
      }
      this.#deps.log(`envoy backfill: the backfill that waited didn't start: ${error}`);
      void this.#deps.notify?.(`📥 Your backfill that waited didn't start: ${esc(error)}`);
    }
    for (const [account, chats] of this.#pending) {
      this.#pending.delete(account);
      const setting = this.#deps.lazySetting?.() ?? { on: false };
      if (!setting.on || chats.size === 0) {
        continue;
      }
      const since = setting.spanMs === undefined ? undefined : this.#deps.now() - setting.spanMs;
      const lookups = [...chats]
        .filter((entry): entry is [number, number] => entry[1] !== undefined)
        .map(([chatId, messageId]) => ({ chatId, messageId }));
      const error = this.#begin(account, [...chats.keys()], { since, lookups }, true);
      if (error === undefined) {
        return;
      }
      this.#lazyFailed(`${chats.size} chat(s) waited, and the backfill didn't start: ${error}`);
    }
  }

  /** Tells the owner a lazy run failed, unless the last failure they heard of was this one. */
  #lazyFailed(text: string, details = ""): void {
    this.#deps.log(`envoy lazy backfill: ${text}`);
    const reason = `${text.replace(/^\d+ /, "")}\n${details}`;
    if (this.#lastLazyFailure === reason) {
      return;
    }
    this.#lastLazyFailure = reason;
    void this.#deps
      .notify?.(`⚡ Lazy backfill: ${esc(text)}${details === "" ? "" : `\n${details}`}`)
      .catch((error: unknown) =>
        this.#deps.log(
          `envoy lazy backfill: telling the owner failed: ${(error as Error).message}`,
        ),
      );
  }

  #begin(
    account: string,
    unique: number[],
    options: {
      since?: number | undefined;
      threadId?: number | undefined;
      transcribe?: boolean | undefined;
      /** A lazy run's chats with the messages that started them (the owner's runs have none). */
      lookups?: HistoryLookup[] | undefined;
    },
    lazy: boolean,
  ): string | undefined {
    // A lazy run is quiet: it transcribes nothing.
    const transcribe =
      !lazy && options.transcribe === true && this.#deps.transcription !== undefined;
    const id = this.#id();
    const tracer = this.#deps.tracer;
    const span = tracer?.start("envoy backfill", {
      kind: "internal",
      parent: null,
      attributes: {
        "teleclaude.envoy.account": account,
        "teleclaude.envoy.backfill.chats": unique.length,
        "teleclaude.envoy.backfill.since": options.since !== undefined,
        "teleclaude.envoy.backfill.lazy": lazy,
        "teleclaude.envoy.backfill.transcribe": transcribe,
        ...(lazy &&
          this.#deps.includeUserIds === true && {
            "teleclaude.envoy.backfill.chat_ids": unique.map(String),
          }),
      },
    });
    const event: EnvoyLinkEvent = {
      type: "envoy-history",
      account,
      run: id,
      chats: unique,
      ...(options.since !== undefined && { since: options.since }),
      ...(lazy &&
        options.lookups !== undefined &&
        options.lookups.length > 0 && { lookups: options.lookups }),
    };
    // Sent in the run's span: the envoy's span of it is its child.
    const sent =
      span === undefined || tracer === undefined
        ? this.#deps.send(account, event)
        : tracer.run(span, () => this.#deps.send(account, event));
    if (!sent) {
      span?.setAttribute("teleclaude.outcome", "not-linked");
      span?.fail("not-linked");
      span?.end();
      return "the envoy isn't linked to this bot now: is it running?";
    }
    this.#run = {
      id,
      account,
      chats: unique.length,
      lazy,
      ...(options.since !== undefined && { since: options.since }),
      ...(options.threadId !== undefined && { threadId: options.threadId }),
      done: 0,
      failed: 0,
      failures: [],
      imported: 0,
      present: 0,
      excluded: 0,
      fromCache: 0,
      fetched: 0,
      waited: 0,
      unhanded: new Set(),
      ...(span !== undefined && { span }),
      ...(transcribe && {
        notes: {
          pending: [],
          inFlight: false,
          queued: 0,
          done: 0,
          failed: 0,
          dropped: 0,
          open: new Map(),
          held: new Set(),
        },
      }),
    };
    if (this.#run.notes !== undefined) {
      this.#transcribing.push(this.#run);
    }
    this.#deps.log(
      `envoy ${lazy ? "lazy " : ""}backfill: ${unique.length} chat(s) of account ${account} asked${transcribe ? ", its notes transcribed" : ""}`,
    );
    if (!lazy) {
      this.#show(this.#run);
    }
    return undefined;
  }

  /**
   * Drops the notes the runs that ended reading still wait to transcribe (the one in flight
   * finishes); false when none were being transcribed.
   */
  stopTranscribing(): boolean {
    const draining = this.#transcribing.filter((run) => run !== this.#run);
    for (const run of draining) {
      this.#drop(run);
    }
    return draining.length > 0;
  }

  /**
   * Stops the run under way (the envoy is told) and drops the notes it queued (the one in flight
   * finishes); false when there is none.
   */
  stop(): boolean {
    const run = this.#run;
    if (run === undefined) {
      return false;
    }
    this.#deps.send(run.account, { type: "envoy-history-cancel", run: run.id });
    this.#end(run, "cancelled", "✖ Stopped by you.");
    return true;
  }

  #show(run: Run, end?: string): void {
    if (run.lazy) {
      return;
    }
    const line =
      run.notes === undefined ? this.#line(run) : `${this.#line(run)}\n${this.#notesLine(run)}`;
    const html = end === undefined ? line : `${line}\n\n${end}`;
    void this.#deps.progress(html, run.threadId, run.id).catch((error: unknown) => {
      this.#deps.log(`envoy backfill: the progress message failed: ${(error as Error).message}`);
    });
  }

  /** The reading ended (the run counts as done); its notes' transcription may go on. */
  #end(run: Run, outcome: string, text: string): void {
    if (this.#run !== run) {
      return;
    }
    this.#run = undefined;
    delete run.waiting;
    if (outcome === "cancelled" || outcome === "link-closed") {
      // Stopped, or the envoy (which fetches the notes' files) is gone: the queued notes go.
      this.#drop(run);
    }
    run.ended = text;
    // A chat read only in part: what was imported of it is handed on too (after its notes).
    this.#handOnOrHold(run, [...run.unhanded]);
    run.span?.setAttribute("teleclaude.outcome", outcome);
    run.span?.setAttribute("teleclaude.envoy.backfill.imported", run.imported);
    run.span?.setAttribute("teleclaude.envoy.backfill.present", run.present);
    run.span?.setAttribute("teleclaude.envoy.backfill.excluded", run.excluded);
    run.span?.setAttribute("teleclaude.envoy.backfill.cached", run.fromCache);
    run.span?.setAttribute("teleclaude.envoy.backfill.fetched", run.fetched);
    run.span?.setAttribute("teleclaude.envoy.backfill.failed", run.failed);
    if (run.waited > 0) {
      run.span?.setAttribute("teleclaude.telegram.flood_wait_s", run.waited);
    }
    if (outcome !== "done") {
      run.span?.setAttribute("error.type", outcome);
      run.span?.fail(outcome);
    }
    if (run.lazy) {
      if (outcome !== "done" && outcome !== "cancelled") {
        this.#lazyFailed(
          `a run of ${run.chats} chat(s) ended: ${text.replace(/^❌ It ended: /, "")}`,
        );
      } else if (run.failed > 0) {
        this.#lazyFailed(
          `${run.failed} of ${run.chats} chat(s) couldn't be read`,
          failuresHtml(run.failures),
        );
      } else {
        this.#lastLazyFailure = undefined;
      }
    } else {
      const failures = failuresHtml(run.failures);
      const ended = failures === "" ? text : `${text}\n${failures}`;
      const closing = drained(run)
        ? ended
        : `${ended}\n🎙 The notes are still being transcribed: the progress message shows how it goes.`;
      this.#show(run, closing);
      this.#deps.progressDone(closing);
    }
    this.#deps.log(
      `envoy ${run.lazy ? "lazy " : ""}backfill of account ${run.account}: ${outcome} (${run.imported} new, ${run.present} present, ${run.excluded} excluded, ${run.failed} chat(s) failed${run.failures.length > 0 ? `: ${run.failures.map((failure) => failure.chatId).join(", ")}` : ""})`,
    );
    if (drained(run)) {
      this.#finish(run);
    }
    this.#pump();
  }

  /** The run is over, its transcription too: its span ends, its progress message is left. */
  #finish(run: Run): void {
    const at = this.#transcribing.indexOf(run);
    if (at >= 0) {
      this.#transcribing.splice(at, 1);
    }
    const notes = run.notes;
    if (notes !== undefined) {
      run.span?.setAttribute("teleclaude.envoy.backfill.notes.queued", notes.queued);
      run.span?.setAttribute("teleclaude.envoy.backfill.notes.transcribed", notes.done);
      run.span?.setAttribute("teleclaude.envoy.backfill.notes.failed", notes.failed);
      run.span?.setAttribute("teleclaude.envoy.backfill.notes.dropped", notes.dropped);
      this.#deps.log(
        `envoy backfill of account ${run.account}: its notes: ${notes.done} transcribed, ${notes.failed} failed, ${notes.dropped} dropped of ${notes.queued} queued`,
      );
    }
    run.span?.end();
    this.#deps.progressClosed?.(run.id);
  }

  /** Drops the notes a run still queues (the one in flight finishes); their chats are handed on. */
  #drop(run: Run): void {
    const notes = run.notes;
    if (notes === undefined || notes.pending.length === 0) {
      return;
    }
    const dropped = notes.pending.splice(0);
    notes.dropped += dropped.length;
    for (const note of dropped) {
      this.#noteFinished(run, note.chatId);
    }
    this.#deps.log(`envoy backfill: ${dropped.length} note(s) dropped from the transcription`);
    if (run.ended !== undefined) {
      this.#show(run, run.ended);
      if (drained(run)) {
        this.#finish(run);
      }
    }
  }

  /** One of a chat's notes is finished (transcribed, failed or dropped). */
  #noteFinished(run: Run, chatId: number): void {
    const notes = run.notes as NoteQueue;
    const left = (notes.open.get(chatId) ?? 1) - 1;
    if (left > 0) {
      notes.open.set(chatId, left);
      return;
    }
    notes.open.delete(chatId);
    if (notes.held.delete(chatId)) {
      this.#handOn(run, [chatId]);
    }
  }

  /** Hands these chats on now, or, for a chat whose notes are still queued, once they are done. */
  #handOnOrHold(run: Run, chats: number[]): void {
    const now: number[] = [];
    for (const chat of chats) {
      if (run.notes?.open.has(chat) === true) {
        run.unhanded.delete(chat);
        run.notes.held.add(chat);
      } else {
        now.push(chat);
      }
    }
    this.#handOn(run, now);
  }

  /** Queues the notes of a page just imported that want a transcript, and feeds the transcriber. */
  #queueNotes(run: Run, messages: readonly HistoryMessage[]): void {
    const notes = run.notes;
    const transcription = this.#deps.transcription;
    if (notes === undefined || transcription === undefined) {
      return;
    }
    for (const message of messages) {
      if (message.note === undefined || !transcription.wants(message.chatId, message.messageId)) {
        continue;
      }
      notes.pending.push({ chatId: message.chatId, messageId: message.messageId });
      notes.queued += 1;
      notes.open.set(message.chatId, (notes.open.get(message.chatId) ?? 0) + 1);
    }
    this.#feed();
  }

  /**
   * Gives the transcriber the next queued note when none of the runs' is with it: the oldest
   * run's first. Never awaited: the reading goes on meanwhile.
   */
  #feed(): void {
    const transcription = this.#deps.transcription;
    if (this.#feeding || transcription === undefined) {
      return;
    }
    const run = this.#transcribing.find((each) => (each.notes?.pending.length ?? 0) > 0);
    const notes = run?.notes;
    const note = notes?.pending.shift();
    if (run === undefined || notes === undefined || note === undefined) {
      return;
    }
    this.#feeding = true;
    notes.inFlight = true;
    const go = async (): Promise<void> => transcription.transcribe(note.chatId, note.messageId);
    // In the run's span: the transcription's span is its child.
    const tracer = this.#deps.tracer;
    const job = run.span === undefined || tracer === undefined ? go() : tracer.run(run.span, go);
    void job
      .then(
        () => {
          notes.done += 1;
        },
        (error: unknown) => {
          notes.failed += 1;
          this.#deps.log(`envoy backfill: transcribing a note failed: ${(error as Error).message}`);
        },
      )
      .finally(() => {
        this.#feeding = false;
        notes.inFlight = false;
        this.#noteFinished(run, note.chatId);
        if (run.ended === undefined) {
          this.#show(run);
        } else {
          this.#show(run, run.ended);
          if (drained(run)) {
            this.#finish(run);
          }
        }
        this.#feed();
      });
  }

  /**
   * A step the envoy told (`account-history`). A page is imported before this resolves, so the
   * envoy sends the next page after; a step of no run under way is refused (the envoy stops).
   */
  async step(account: string, runId: string, step: HistoryStep): Promise<void> {
    const run = this.#run;
    if (run === undefined || run.id !== runId || run.account !== account) {
      throw new Error("no such backfill under way");
    }
    switch (step.kind) {
      case "messages": {
        delete run.waiting;
        const exclude = this.#deps.secretary()?.exclude;
        const kept: HistoryMessage[] = [];
        for (const message of step.messages) {
          const excluded = excludedBy(exclude, {
            chatId: message.chatId,
            chatUsername: message.chatUsername,
            fromBot: !message.outgoing && message.from?.bot === true,
            kind: message.kind,
          });
          if (excluded === undefined) {
            kept.push(message);
          } else {
            run.excluded += 1;
          }
        }
        const added = this.#deps.importHistory(account, kept, this.#deps.now());
        if (added > 0) {
          for (const message of kept) {
            run.unhanded.add(message.chatId);
          }
        }
        run.imported += added;
        run.present += kept.length - added;
        this.#queueNotes(run, kept);
        if (step.cached) {
          run.fromCache += step.messages.length;
        } else {
          run.fetched += step.messages.length;
        }
        return;
      }
      case "chat-done":
        run.done += 1;
        this.#deps.backfilled?.record(account, step.chatId, run.since, this.#deps.now());
        if (run.unhanded.has(step.chatId)) {
          this.#handOnOrHold(run, [step.chatId]);
        }
        this.#show(run);
        return;
      case "chat-failed":
        run.failed += 1;
        run.failures.push({ chatId: step.chatId, error: step.error });
        this.#deps.log(`envoy backfill: chat ${step.chatId} couldn't be read: ${step.error}`);
        this.#show(run);
        return;
      case "flood-wait":
        run.waiting = step.seconds;
        run.waited += step.seconds;
        this.#show(run);
        return;
      case "done":
        this.#end(run, "done", "✅ Done.");
        return;
      case "failed":
        this.#end(run, "failed", `❌ It ended: ${esc(step.error)}`);
        return;
    }
  }

  /**
   * Hands these chats' imported history on to the extensions, in a span of its own under the
   * run's: the work they start from it is traced under it.
   */
  #handOn(run: Run, chats: number[]): void {
    const imported = this.#deps.imported;
    for (const chat of chats) {
      run.unhanded.delete(chat);
    }
    if (imported === undefined || chats.length === 0) {
      return;
    }
    const tracer = this.#deps.tracer;
    const span = tracer?.start("envoy backfill hand-off", {
      kind: "producer",
      ...(run.span !== undefined && { parent: run.span }),
      attributes: {
        "teleclaude.envoy.account": run.account,
        "teleclaude.envoy.backfill.chats": chats.length,
        "teleclaude.envoy.backfill.lazy": run.lazy,
        ...(run.lazy &&
          this.#deps.includeUserIds === true && {
            "teleclaude.envoy.backfill.chat_ids": chats.map(String),
          }),
      },
    });
    const until = this.#deps.now();
    try {
      if (span === undefined || tracer === undefined) {
        imported(chats, run.since, until);
      } else {
        tracer.run(span, () => imported(chats, run.since, until));
      }
    } catch (error) {
      span?.fail((error as Error).message);
      this.#deps.log(
        `envoy backfill: handing on what was imported failed: ${(error as Error).message}`,
      );
    } finally {
      span?.end();
    }
  }

  /** The account's link closed: its run and downloads end. */
  linkClosed(account: string, why?: string): void {
    const run = this.#run;
    if (run?.account === account) {
      this.#end(
        run,
        "link-closed",
        `❌ It ended: ${esc(why ?? "the envoy's link to this bot closed")}`,
      );
    }
    for (const [request, download] of this.#downloads) {
      if (download.account === account) {
        this.#downloads.delete(request);
        download.reject(new Error(why ?? "the envoy's link to this bot closed"));
      }
    }
  }

  /**
   * Downloads a backfilled note's file into `file` (absolute; the envoy creates it) through the
   * account's envoy; resolves to its size once the envoy says it is done.
   */
  async download(
    account: string,
    chatId: number,
    messageId: number,
    file: string,
  ): Promise<number> {
    return (await this.downloadFile(account, chatId, messageId, file)).size;
  }

  /**
   * Downloads the file of a backfilled message (a note, a photo, a document and so on) into
   * `file` (absolute; the envoy creates it) through the account's envoy; resolves to its size, and
   * its MIME type and file name as the envoy reports them (an older envoy reports neither, and
   * downloads notes only).
   */
  async downloadFile(
    account: string,
    chatId: number,
    messageId: number,
    file: string,
  ): Promise<{ size: number; mime?: string; fileName?: string }> {
    const request = this.#id();
    const done = new Promise<{ mime?: string; fileName?: string }>((resolve, reject) => {
      this.#downloads.set(request, { account, resolve, reject });
    });
    const sent = this.#deps.send(account, {
      type: "envoy-media",
      account,
      request,
      chatId,
      messageId,
      file,
    });
    if (!sent) {
      this.#downloads.delete(request);
      throw new Error(`the envoy (account ${account}) isn't linked to this bot now`);
    }
    const reported = await done;
    return { size: (await stat(file)).size, ...reported };
  }

  /** How a download ended (`account-media`), with the file's MIME type and name when told. */
  downloaded(
    account: string,
    request: string,
    ok: boolean,
    error?: string,
    file: { mime?: string; fileName?: string } = {},
  ): void {
    const download = this.#downloads.get(request);
    if (download?.account !== account) {
      return;
    }
    this.#downloads.delete(request);
    if (ok) {
      download.resolve(file);
    } else {
      download.reject(new Error(error ?? "the envoy couldn't download it"));
    }
  }
}
