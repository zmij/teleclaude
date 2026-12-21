/**
 * The owner's backfill through the envoy, on the switchboard's side (docs/envoy.md#backfill,
 * docs/design/user-login.md#1-history-backfill-of-private-chats): started only by the owner
 * (`/envoy`'s button, or `/envoy backfill`), never by a session. It asks the envoy for the chats'
 * history on the account's link, imports each page it tells into secretary mode's record (the
 * same record chat automation fills, marked `envoy`, one record per message, `secretary.exclude`
 * applied), and keeps one message in the owner's chat up to date with how far it got.
 *
 * It also downloads a backfilled voice or video note's file through the envoy, for the
 * transcriber (the record names such a file `envoy:<account>:<chat>:<message>`).
 *
 * A run is a span (`envoy backfill`), from its start to its end; the envoy's backfill span is its
 * child. What the messages say never goes into a log line, a span or the progress message.
 */
import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import { parseDuration } from "../shared/config.js";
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
  progressDone(): void;
  log(line: string): void;
  tracer?: Tracer;
  now(): number;
  /** A new run's or download's id (tests fix it). */
  newId?: () => string;
}

/** A run under way. */
interface Run {
  id: string;
  account: string;
  chats: number;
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
 * `/envoy backfill`'s words: an optional span back (`3m`, `1y`: as the config's durations) and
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
        error: `${word} is no chat of secretary mode's record: name a chat by its user id, or by an @username the record knows. Usage: /envoy backfill [3m] [@chat or id ...]`,
      };
    }
    chats.push(id);
  }
  return { ...(sinceMs !== undefined && { sinceMs }), chats };
}

export class EnvoyBackfills {
  readonly #deps: EnvoyBackfillDeps;
  #run: Run | undefined;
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

  /** The run under way, as a line for `/envoy`; none: none. */
  running(): string | undefined {
    const run = this.#run;
    return run === undefined ? undefined : this.#line(run);
  }

  #line(run: Run): string {
    const wait = run.waiting === undefined ? "" : ` · ⏳ Telegram asked to wait ${run.waiting} s`;
    return `📥 Backfill of ${run.chats} chat(s), ${sinceText(run.since)}: ${run.done + run.failed} done${run.failed > 0 ? ` (${run.failed} failed)` : ""}, ${run.imported} message(s) new in the record, ${run.present} there already${run.excluded > 0 ? `, ${run.excluded} excluded` : ""}${wait}`;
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
    if (this.#run !== undefined) {
      return "a backfill is under way already";
    }
    const unique = [...new Set(chats)];
    if (unique.length === 0) {
      return "there are no chats to backfill: secretary mode's record has none yet (name them: /envoy backfill <chat> ...)";
    }
    const id = this.#id();
    const tracer = this.#deps.tracer;
    const span = tracer?.start("envoy backfill", {
      kind: "internal",
      parent: null,
      attributes: {
        "teleclaude.envoy.account": account,
        "teleclaude.envoy.backfill.chats": unique.length,
        "teleclaude.envoy.backfill.since": options.since !== undefined,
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
      ...(span !== undefined && { span }),
    };
    this.#deps.log(`envoy backfill: ${unique.length} chat(s) of account ${account} asked`);
    this.#show(this.#run);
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
    this.#show(run, text);
    this.#deps.progressDone();
    this.#deps.log(
      `envoy backfill of account ${run.account}: ${outcome} (${run.imported} new, ${run.present} present, ${run.excluded} excluded, ${run.failed} chat(s) failed)`,
    );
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
