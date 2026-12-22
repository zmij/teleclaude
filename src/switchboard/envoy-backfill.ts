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
 * A run is a span (`envoy backfill`), from its start to its end; the envoy's backfill span is its
 * child. What the messages say never goes into a log line, a span or the progress message; chat
 * ids go on a lazy run's span only with the bot's `include-user-ids`.
 */
import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import { type LazyBackfill, parseDuration } from "../shared/config.js";
import type { EnvoyLinkEvent, HistoryMessage, HistoryStep } from "../shared/envoy.js";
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
  /** Shows the run's progress in the owner's chat: the first call sends, the next edit it. */
  progress(html: string, threadId: number | undefined): Promise<void>;
  /** Forgets the progress message (the next run sends a new one). */
  /** The owner's run ended: its closing line (HTML), as the progress message shows it. */
  progressDone(html: string): void;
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
}

const esc = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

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
  #queued: { account: string; chats: number[]; since?: number; threadId?: number } | undefined;
  /** The chats a lazy backfill waits to take, by account. */
  readonly #pending = new Map<string, Set<number>>();
  /** The chats a lazy backfill took since the switchboard started (`account chat`): never again. */
  readonly #taken = new Set<string>();
  /** The last lazy failure the owner was told of: the same one isn't told again in a row. */
  #lastLazyFailure: string | undefined;
  readonly #downloads = new Map<
    string,
    { account: string; resolve: () => void; reject: (error: Error) => void }
  >();

  constructor(deps: EnvoyBackfillDeps) {
    this.#deps = deps;
  }

  #id(): string {
    return (this.#deps.newId ?? (() => randomUUID().replaceAll("-", "")))();
  }

  /** The run under way (and one waiting for it), as a line for the dialogues; none: none. */
  running(): string | undefined {
    const run = this.#run;
    if (run === undefined) {
      return undefined;
    }
    const queued = this.#queued;
    return queued === undefined
      ? this.#line(run)
      : `${this.#line(run)}\n⏳ Your backfill of ${queued.chats.length} chat(s) starts after it.`;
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
    options: { since?: number | undefined; threadId?: number | undefined } = {},
  ): string | undefined {
    if (this.#deps.secretary() === undefined) {
      return "a backfill imports into secretary mode's record, and this bot keeps none: set secretary: in its config first (docs/secretary.md)";
    }
    const unique = [...new Set(chats)];
    if (unique.length === 0) {
      return "there are no chats to backfill: secretary mode's record has none yet (name them: /backfill <chat> ...)";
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
  lazy(account: string, chatId: number): void {
    const setting = this.#deps.lazySetting?.() ?? { on: false };
    if (!setting.on || this.#deps.secretary() === undefined) {
      return;
    }
    const key = `${account} ${chatId}`;
    if (this.#taken.has(key) || this.#deps.backfilled?.since(account, chatId) !== undefined) {
      return;
    }
    this.#taken.add(key);
    const chats = this.#pending.get(account) ?? new Set<number>();
    chats.add(chatId);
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
      const error = this.#begin(account, [...chats], { since }, true);
      if (error === undefined) {
        return;
      }
      this.#lazyFailed(`${chats.size} chat(s) waited, and the backfill didn't start: ${error}`);
    }
  }

  /** Tells the owner a lazy run failed, unless the last failure they heard of was this one. */
  #lazyFailed(text: string): void {
    this.#deps.log(`envoy lazy backfill: ${text}`);
    const reason = text.replace(/^\d+ /, "");
    if (this.#lastLazyFailure === reason) {
      return;
    }
    this.#lastLazyFailure = reason;
    void this.#deps
      .notify?.(`⚡ Lazy backfill: ${esc(text)}`)
      .catch((error: unknown) =>
        this.#deps.log(
          `envoy lazy backfill: telling the owner failed: ${(error as Error).message}`,
        ),
      );
  }

  #begin(
    account: string,
    unique: number[],
    options: { since?: number | undefined; threadId?: number | undefined },
    lazy: boolean,
  ): string | undefined {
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
      imported: 0,
      present: 0,
      excluded: 0,
      fromCache: 0,
      fetched: 0,
      waited: 0,
      unhanded: new Set(),
      ...(span !== undefined && { span }),
    };
    this.#deps.log(
      `envoy ${lazy ? "lazy " : ""}backfill: ${unique.length} chat(s) of account ${account} asked`,
    );
    if (!lazy) {
      this.#show(this.#run);
    }
    return undefined;
  }

  /** Stops the run under way (the envoy is told); false when there is none. */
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
    const html = end === undefined ? this.#line(run) : `${this.#line(run)}\n\n${end}`;
    void this.#deps.progress(html, run.threadId).catch((error: unknown) => {
      this.#deps.log(`envoy backfill: the progress message failed: ${(error as Error).message}`);
    });
  }

  #end(run: Run, outcome: string, text: string): void {
    if (this.#run !== run) {
      return;
    }
    this.#run = undefined;
    delete run.waiting;
    // A chat read only in part: what was imported of it is handed on too.
    this.#handOn(run, [...run.unhanded]);
    run.span?.setAttribute("teleclaude.outcome", outcome);
    run.span?.setAttribute("teleclaude.envoy.backfill.imported", run.imported);
    run.span?.setAttribute("teleclaude.envoy.backfill.present", run.present);
    run.span?.setAttribute("teleclaude.envoy.backfill.excluded", run.excluded);
    run.span?.setAttribute("teleclaude.envoy.backfill.cached", run.fromCache);
    run.span?.setAttribute("teleclaude.envoy.backfill.fetched", run.fetched);
    if (run.waited > 0) {
      run.span?.setAttribute("teleclaude.telegram.flood_wait_s", run.waited);
    }
    if (outcome !== "done") {
      run.span?.setAttribute("error.type", outcome);
      run.span?.fail(outcome);
    }
    run.span?.end();
    if (run.lazy) {
      if (outcome !== "done" && outcome !== "cancelled") {
        this.#lazyFailed(
          `a run of ${run.chats} chat(s) ended: ${text.replace(/^❌ It ended: /, "")}`,
        );
      } else if (run.failed > 0) {
        this.#lazyFailed(`${run.failed} of ${run.chats} chat(s) couldn't be read`);
      } else {
        this.#lastLazyFailure = undefined;
      }
    } else {
      this.#show(run, text);
      this.#deps.progressDone(text);
    }
    this.#deps.log(
      `envoy ${run.lazy ? "lazy " : ""}backfill of account ${run.account}: ${outcome} (${run.imported} new, ${run.present} present, ${run.excluded} excluded, ${run.failed} chat(s) failed)`,
    );
    this.#pump();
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
          this.#handOn(run, [step.chatId]);
        }
        this.#show(run);
        return;
      case "chat-failed":
        run.failed += 1;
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
    const request = this.#id();
    const done = new Promise<void>((resolve, reject) => {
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
    await done;
    return (await stat(file)).size;
  }

  /** How a download ended (`account-media`). */
  downloaded(account: string, request: string, ok: boolean, error?: string): void {
    const download = this.#downloads.get(request);
    if (download?.account !== account) {
      return;
    }
    this.#downloads.delete(request);
    if (ok) {
      download.resolve();
    } else {
      download.reject(new Error(error ?? "the envoy couldn't download it"));
    }
  }
}
