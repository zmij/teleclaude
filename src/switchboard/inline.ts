/**
 * Inline mode (#184, docs/design/inline-mode.md): answers `@bot <query>` typed
 * in any chat from the `inline:` config, without a model. The first word of
 * the query picks a handler by keyword; the rest is its argument.
 *
 * - Access is by user (a query names no chat): the owner gets every handler,
 *   people with DM access the handlers open to them, people with group-only
 *   access nothing unless `group-users`, strangers only the handlers open to
 *   anyone (`access: any`: no session, no model, never triage), else an empty
 *   answer; bots nothing.
 * - Answers are always personal (`is_personal`) and cached here per user,
 *   query and offset for `cache`, the same time Telegram is told.
 * - The query is untrusted and never reaches the session; logs carry the
 *   handler, user id, chat type and outcome, the query text only at debug.
 * - `discovery: triage`: a query whose first word is no keyword, unchanged for
 *   a second, goes to the small triage model (an attached session's plugin,
 *   never its model), which may pick one of the person's keywords; the query
 *   is then answered as if it began with it. A few times a minute per person,
 *   the pick cached per query.
 */

import { INLINE_DEADLINE_MS } from "../shared/code-commands.js";
import type {
  InlineConfig,
  InlineDiscovery,
  InlineHandler,
  InlineHandlerType,
} from "../shared/inline.js";
import { MAX_INLINE_RESULTS } from "../shared/inline.js";
import type { SenderAccess } from "../shared/protocol.js";
import type { Logger } from "../shared/telemetry/logger.js";
import type { InlineSender, InlineUpdate } from "./telegram.js";

/** A result list for answerInlineQuery (results are Bot API InlineQueryResult objects). */
export interface InlineAnswer {
  results: Record<string, unknown>[];
  /** Seconds Telegram may cache it (per user: answers are always personal). */
  cacheTime: number;
  /** The offset of the next page; absent or "" when there is none. */
  nextOffset?: string;
  /** The button above the results (InlineQueryResultsButton). */
  button?: { text: string; web_app: { url: string } };
}

/** An app a person may open, for the `apps` handler. */
export interface InlineApp {
  id: string;
  title: string;
  /** Its direct link (t.me/<bot>?startapp=…); absent when none is set up. */
  link?: string;
  /** Open to anyone (the app's `access: any`): the only apps offered to people without access. */
  anyone?: boolean;
}

/** What the `apps` handler needs from the bot's Mini Apps. */
export interface InlineApps {
  /** Whether Mini App launches are set up, so the launcher opens inside Telegram. */
  readonly launches: boolean;
  /** The bot's launcher: the list of apps the person may open. */
  launcherUrl(): string;
  /** The apps a person may open. */
  openable(userId: number): Promise<InlineApp[]>;
}

/** A sticker of a set, as getStickerSet returns it (the parts read here). */
export interface InlineSticker {
  fileId: string;
  emoji?: string;
}

/** An inline query for a `command` handler's run. People's data. */
export interface InlineCommandQuery {
  from: InlineSender;
  /** The query after the keyword. */
  argument: string;
  offset: string;
  chatType?: string;
}

/** A posted result of a `command` handler, for its inline-chosen run. */
export interface InlineCommandChosen {
  from: InlineSender;
  /** The id the handler gave the result (without the keyword). */
  result: string;
  /** The query after the keyword. */
  argument: string;
  inlineMessageId?: string;
}

type CommandHandler = Extract<InlineHandler, { type: "command" }>;

export interface InlineDeps {
  config: InlineConfig;
  ownerId: number;
  accessOf: (userId: number) => SenderAccess;
  botUsername: () => string;
  /** answerInlineQuery, always personal. */
  answer: (queryId: string, answer: InlineAnswer) => Promise<void>;
  /** The bot's Mini Apps, when it has any (`apps:`). */
  apps?: () => InlineApps | undefined;
  /** The stickers of a set the bot made, by its short name (without _by_<bot>). */
  stickerSet?: (pack: string) => Promise<InlineSticker[]>;
  /**
   * Runs a `command` handler's code for a query; resolves with its answer
   * (result ids as it gave them), rejects when it gave none in time.
   */
  command?: (handler: CommandHandler, query: InlineCommandQuery) => Promise<InlineAnswer>;
  /** Runs a `command` handler's code for a posted result (feedback on). */
  chosen?: (handler: CommandHandler, chosen: InlineCommandChosen) => void;
  /**
   * `discovery: triage`: the triage model's keyword for a query, one of those
   * offered, or undefined for none; rejects when no session can run it or no
   * answer came within `timeoutMs`.
   */
  discover?: (
    ask: { query: string; keywords: { keyword: string; description?: string }[] },
    timeoutMs: number,
  ) => Promise<string | undefined>;
  /** Waits (the quiet second before discovery); setTimeout by default. */
  sleep?: (ms: number) => Promise<void>;
  events: Logger;
  now?: () => number;
}

/** Counts since start-up, for the `inline` status. Never query text. */
export interface InlineCounts {
  /** Answers per handler (keyword), and for the menu and empty answers. */
  answered: Record<string, number>;
  /** Chosen results per handler (only with inline feedback on). */
  chosen: Record<string, number>;
  /** Queries from people without inline access, answered empty. */
  strangers: number;
  /** Queries from people without access answered by a handler open to anyone (`access: any`). */
  strangersServed: number;
  /** Different people with access who sent queries. */
  people: number;
}

export interface InlineSummary {
  handlers: {
    keyword: string;
    type: InlineHandlerType;
    access: string;
    description?: string;
  }[];
  default?: string;
  /** true: the keyword menu; a keyword: that handler answers the empty query. */
  menu: boolean | string;
  discovery: InlineDiscovery;
  groupUsers: boolean;
  cacheSeconds: number;
  counts: InlineCounts;
}

/** How long strangers' empty answers are cached (Telegram's default). */
export const STRANGER_CACHE_SECONDS = 300;
/** How long a sticker set's list is kept before asking Telegram again. */
export const STICKER_SET_TTL_MS = 5 * 60_000;
/** At most this many answers are kept in the cache. */
const MAX_CACHED = 2000;
/** An answer that failed (Telegram refused a lookup) is cached this briefly. */
const FAILED_CACHE_SECONDS = 5;
/** Discovery runs once the person stops typing: the same query unchanged this long. */
export const DISCOVERY_QUIET_MS = 1000;
/** Discovery runs at most this many times a minute per person ("a few times a minute"). */
export const DISCOVERY_PER_MINUTE = 3;
/** The triage model's pick comes within the inline time limit, or the query answers as unmatched. */
export const DISCOVERY_DEADLINE_MS = INLINE_DEADLINE_MS;

const EMPTY = "(empty)";
const MENU = "(menu)";

interface Computed {
  answer: InlineAnswer;
  /** The handler that answered, MENU, or EMPTY. */
  handler: string;
  outcome: "answered" | "empty" | "no-access" | "failed";
  /** Kept in our cache (apps answers aren't: they follow publishes and access changes at once). */
  cache: boolean;
  /** From someone without access, answered by a handler open to anyone. */
  stranger?: true;
}

/** Who asks: the owner, someone with inline access, someone without (a stranger), or a bot. */
type Person = "owner" | "access" | "none" | "bot";

export class InlineService {
  readonly #d: InlineDeps;
  readonly #cache = new Map<
    string,
    { answer: InlineAnswer; handler: string; outcome: Computed["outcome"]; until: number }
  >();
  readonly #sets = new Map<string, { stickers: InlineSticker[]; at: number }>();
  readonly #answered = new Map<string, number>();
  readonly #chosen = new Map<string, number>();
  readonly #people = new Set<number>();
  #strangers = 0;
  #strangersServed = 0;
  /** Each person's latest query (a counter), so discovery skips a query typed over. */
  readonly #latest = new Map<number, number>();
  /** The triage model's picks, per person and query (undefined: none of the keywords). */
  readonly #picks = new Map<string, { keyword: string | undefined; until: number }>();
  /** When discovery ran for each person in the last minute. */
  readonly #discoveries = new Map<number, number[]>();

  constructor(deps: InlineDeps) {
    this.#d = deps;
  }

  get config(): InlineConfig {
    return this.#d.config;
  }

  async onUpdate(update: InlineUpdate): Promise<void> {
    if (update.kind === "chosen") {
      this.#onChosen(update);
      return;
    }
    const started = this.#now();
    const computed = await this.compute(
      update.from.id,
      update.query,
      update.offset,
      update.from.isBot,
      { from: update.from, ...(update.chatType !== undefined && { chatType: update.chatType }) },
    );
    if (computed.outcome === "no-access") {
      this.#strangers++;
    } else {
      if (computed.stranger === true) {
        // Not kept per person: a public bot's strangers are many.
        this.#strangersServed++;
      } else {
        this.#people.add(update.from.id);
      }
      this.#answered.set(computed.handler, (this.#answered.get(computed.handler) ?? 0) + 1);
    }
    try {
      await this.#d.answer(update.id, computed.answer);
    } catch (error) {
      this.#d.events.warn("inline.answer_failed", "Telegram refused an inline answer", {
        handler: computed.handler,
        user_id: update.from.id,
        error: (error as Error).message,
      });
      return;
    }
    if (computed.outcome === "no-access") {
      // Counted, not logged per query.
      return;
    }
    const attributes = {
      handler: computed.handler,
      user_id: update.from.id,
      ...(computed.stranger === true && { stranger: true }),
      chat_type: update.chatType,
      outcome: computed.outcome,
      results: computed.answer.results.length,
      ms: this.#now() - started,
    };
    if (this.#d.events.enabled("debug")) {
      this.#d.events.debug("inline.answered", "answered an inline query", {
        ...attributes,
        query_start: update.query.slice(0, 32),
      });
    } else {
      this.#d.events.info("inline.answered", "answered an inline query", attributes);
    }
  }

  /** The answer to one query; exported for tests. */
  async compute(
    userId: number,
    query: string,
    offset: string,
    isBot = false,
    context?: { from: InlineSender; chatType?: string },
  ): Promise<Computed> {
    const person: Person = isBot ? "bot" : this.#person(userId);
    // Strangers get only handlers open to anyone; with none, nothing hints that the bot does more.
    if (person === "bot" || (person === "none" && !this.#openToAnyone())) {
      return refused();
    }
    const stranger = person === "none";
    const normalized = query.trim().replace(/\s+/g, " ");
    const key = `${userId}\u0000${normalized}\u0000${offset}`;
    const now = this.#now();
    // Only for discovery, which never runs for strangers: not kept for them.
    const sequence = stranger ? 0 : (this.#latest.get(userId) ?? 0) + 1;
    if (!stranger) {
      this.#latest.set(userId, sequence);
    }
    const cached = this.#cache.get(key);
    if (cached !== undefined && cached.until > now) {
      return {
        answer: cached.answer,
        handler: cached.handler,
        outcome: cached.outcome,
        cache: true,
        ...(stranger && { stranger: true as const }),
      };
    }
    const computed = await this.#compute(
      userId,
      person,
      normalized,
      offset,
      context ?? { from: { id: userId, isBot } },
      sequence,
    );
    if (
      stranger &&
      (computed.handler === EMPTY ||
        (computed.handler === MENU && computed.answer.results.length === 0))
    ) {
      // Nothing open to them matched: the same answer as a stranger's anywhere.
      return refused();
    }
    if (stranger) {
      computed.stranger = true;
    }
    if (computed.cache && computed.answer.cacheTime > 0) {
      if (this.#cache.size >= MAX_CACHED) {
        this.#evict(now);
      }
      this.#cache.set(key, {
        answer: computed.answer,
        handler: computed.handler,
        outcome: computed.outcome,
        until: now + computed.answer.cacheTime * 1000,
      });
    }
    return computed;
  }

  /** Drops every cached answer (after a config or access change). */
  clearCache(): void {
    this.#cache.clear();
    this.#sets.clear();
    this.#picks.clear();
  }

  summary(): InlineSummary {
    const config = this.#d.config;
    return {
      handlers: [...config.handlers.values()].map((handler) => ({
        keyword: handler.keyword,
        type: handler.type,
        access:
          typeof handler.access === "string"
            ? handler.access
            : `${handler.access.users.length} listed people`,
        ...(handler.description !== undefined && { description: handler.description }),
      })),
      ...(config.default !== undefined && { default: config.default }),
      menu: config.menu,
      discovery: config.discovery,
      groupUsers: config.groupUsers,
      cacheSeconds: Math.round(config.cacheMs / 1000),
      counts: {
        answered: Object.fromEntries(this.#answered),
        chosen: Object.fromEntries(this.#chosen),
        strangers: this.#strangers,
        strangersServed: this.#strangersServed,
        people: this.#people.size,
      },
    };
  }

  async #compute(
    userId: number,
    person: Person,
    query: string,
    offset: string,
    context: { from: InlineSender; chatType?: string },
    sequence: number,
  ): Promise<Computed> {
    const config = this.#d.config;
    const cacheTime = Math.round(config.cacheMs / 1000);
    const empty = (): Computed => ({
      answer: { results: [], cacheTime },
      handler: EMPTY,
      outcome: "empty",
      cache: true,
    });
    if (query === "" && typeof config.menu !== "string") {
      return config.menu ? this.#menu(userId, person, cacheTime) : empty();
    }
    // `menu: <keyword>`: the empty query runs that handler, as if its keyword was typed.
    const word =
      query === "" ? (config.menu as string) : (query.split(" ")[0] as string).toLowerCase();
    let handler = config.handlers.get(word);
    let argument = query.slice(word.length).trim();
    // Not kept when discovery did not settle it (typed over, over the rate, no
    // answer): the same query may find its keyword next time.
    let settled = true;
    // Never for strangers: the triage model is a model.
    if (
      handler === undefined &&
      query !== "" &&
      person !== "none" &&
      config.discovery === "triage" &&
      this.#d.discover !== undefined
    ) {
      const found = await this.#discover(userId, person, query, sequence);
      if (found === "superseded") {
        // A newer query from the same person gets its own answer.
        return {
          answer: { results: [], cacheTime: 0 },
          handler: EMPTY,
          outcome: "empty",
          cache: false,
        };
      }
      if (found === "unsettled") {
        settled = false;
      } else if (found !== undefined) {
        // Answered as if the query began with the keyword.
        handler = config.handlers.get(found);
        argument = query;
      }
    }
    if (handler === undefined && query !== "" && config.default !== undefined) {
      handler = config.handlers.get(config.default);
      argument = query;
    }
    if (handler === undefined || !this.#allows(handler, userId, person)) {
      return settled
        ? empty()
        : { answer: { results: [], cacheTime: 0 }, handler: EMPTY, outcome: "empty", cache: false };
    }
    try {
      const answer = await this.#run(handler, userId, person, argument, offset, cacheTime, context);
      return {
        answer: settled ? answer : { ...answer, cacheTime: 0 },
        handler: handler.keyword,
        outcome: answer.results.length === 0 && answer.button === undefined ? "empty" : "answered",
        // Apps answers follow publishes and access changes at once; a command's
        // is kept only as long as it says.
        cache: settled && handler.type !== "apps",
      };
    } catch (error) {
      this.#d.events.warn("inline.handler_failed", "an inline handler failed", {
        handler: handler.keyword,
        user_id: userId,
        error: (error as Error).message,
      });
      return {
        // A command's next query may well work (it was busy, or slow once).
        answer: { results: [], cacheTime: handler.type === "command" ? 0 : FAILED_CACHE_SECONDS },
        handler: handler.keyword,
        outcome: "failed",
        cache: false,
      };
    }
  }

  async #run(
    handler: InlineHandler,
    userId: number,
    person: Person,
    argument: string,
    offset: string,
    cacheTime: number,
    context: { from: InlineSender; chatType?: string },
  ): Promise<InlineAnswer> {
    switch (handler.type) {
      case "command": {
        const run = this.#d.command;
        if (run === undefined) {
          throw new Error("this switchboard runs no code commands for inline queries");
        }
        const answer = await run(handler, {
          from: context.from,
          argument,
          offset,
          ...(context.chatType !== undefined && { chatType: context.chatType }),
        });
        return {
          ...answer,
          // The keyword goes first, so a posted result finds its handler again.
          results: answer.results.map((result) => ({
            ...result,
            id: resultId(handler.keyword, String(result.id)),
          })),
        };
      }
      case "static": {
        const needle = argument.toLowerCase();
        const results = handler.results
          .map((result, index) => ({ result, index }))
          .filter(
            ({ result }) =>
              needle === "" ||
              result.title.toLowerCase().includes(needle) ||
              (result.description?.toLowerCase().includes(needle) ?? false),
          )
          .map(({ result, index }) => ({
            type: "article",
            id: resultId(handler.keyword, String(index)),
            title: result.title,
            ...(result.description !== undefined && { description: result.description }),
            ...(result.thumbnail !== undefined && { thumbnail_url: result.thumbnail }),
            input_message_content: {
              message_text: result.message.text,
              ...(result.message.entities.length > 0 && { entities: result.message.entities }),
            },
            ...(result.url !== undefined && {
              reply_markup: {
                inline_keyboard: [[{ text: result.button ?? "Open", url: result.url }]],
              },
            }),
          }));
        return { results, cacheTime };
      }
      case "apps": {
        const apps = this.#d.apps?.();
        if (apps === undefined) {
          return { results: [], cacheTime };
        }
        // Someone without access is offered only the apps open to anyone.
        const openable = (await apps.openable(userId)).filter(
          (app) => person !== "none" || app.anyone === true,
        );
        if (openable.length === 0) {
          return { results: [], cacheTime };
        }
        const needle = argument.toLowerCase();
        const share = handler.offer !== "open";
        const results = share
          ? openable
              .filter(
                (app) =>
                  app.link !== undefined &&
                  (needle === "" ||
                    app.id.toLowerCase().includes(needle) ||
                    app.title.toLowerCase().includes(needle)),
              )
              .slice(0, MAX_INLINE_RESULTS)
              .map((app) => ({
                type: "article",
                id: resultId(handler.keyword, app.id),
                title: app.title,
                description: "Post a link that opens this app",
                input_message_content: { message_text: `📱 ${app.title}` },
                reply_markup: { inline_keyboard: [[{ text: "Open", url: app.link as string }]] },
              }))
          : [];
        const open = handler.offer !== "share" && apps.launches;
        return {
          results,
          cacheTime,
          ...(open && { button: { text: "Open apps", web_app: { url: apps.launcherUrl() } } }),
        };
      }
      case "stickers": {
        const stickers = await this.#stickers(handler.pack);
        const matching = stickers
          .map((sticker, index) => ({ sticker, index }))
          .filter(({ sticker }) => sticker.emoji !== undefined && argument.includes(sticker.emoji));
        const list =
          matching.length > 0 ? matching : stickers.map((sticker, index) => ({ sticker, index }));
        const start = /^\d{1,6}$/.test(offset) ? Number(offset) : 0;
        const page = list.slice(start, start + handler.limit);
        const next = start + handler.limit;
        return {
          results: page.map(({ sticker, index }) => ({
            type: "sticker",
            id: resultId(handler.keyword, String(index)),
            sticker_file_id: sticker.fileId,
          })),
          cacheTime,
          nextOffset: next < list.length ? String(next) : "",
        };
      }
    }
  }

  /**
   * `discovery: triage` for a query whose first word is no keyword: after a
   * quiet second, the triage model's pick among the keywords the person may
   * use (cached per person and query), `undefined` when it picked none,
   * `superseded` when a newer query came meanwhile, `unsettled` when it did
   * not run or gave no answer in time.
   */
  async #discover(
    userId: number,
    person: Person,
    query: string,
    sequence: number,
  ): Promise<string | undefined | "superseded" | "unsettled"> {
    const config = this.#d.config;
    const offered = [...config.handlers.values()].filter((handler) =>
      this.#allows(handler, userId, person),
    );
    if (offered.length === 0) {
      return undefined;
    }
    const key = `${userId}\u0000${query.toLowerCase()}`;
    const known = this.#picks.get(key);
    if (known !== undefined && known.until > this.#now()) {
      return known.keyword;
    }
    await (this.#d.sleep ?? delay)(DISCOVERY_QUIET_MS);
    if (this.#latest.get(userId) !== sequence) {
      return "superseded";
    }
    const now = this.#now();
    const recent = (this.#discoveries.get(userId) ?? []).filter((at) => now - at < 60_000);
    if (recent.length >= DISCOVERY_PER_MINUTE) {
      this.#discoveries.set(userId, recent);
      this.#d.events.info("inline.discovery_limited", "inline discovery is over its rate", {
        user_id: userId,
      });
      return "unsettled";
    }
    recent.push(now);
    this.#discoveries.set(userId, recent);
    const started = this.#now();
    let picked: string | undefined;
    try {
      picked = await (this.#d.discover as NonNullable<InlineDeps["discover"]>)(
        {
          query,
          keywords: offered.map((handler) => ({
            keyword: handler.keyword,
            ...(handler.description !== undefined && { description: handler.description }),
          })),
        },
        DISCOVERY_DEADLINE_MS,
      );
    } catch (error) {
      this.#d.events.info("inline.discovery_failed", "inline discovery gave no keyword", {
        user_id: userId,
        error: (error as Error).message,
        ms: this.#now() - started,
      });
      return "unsettled";
    }
    // Only a keyword that was offered: the model's answer is checked, never trusted.
    const keyword =
      picked !== undefined && offered.some((handler) => handler.keyword === picked)
        ? picked
        : undefined;
    this.#d.events.info("inline.discovered", "the triage model mapped an inline query", {
      user_id: userId,
      keyword: keyword ?? "(none)",
      ms: this.#now() - started,
    });
    if (this.#picks.size >= MAX_CACHED) {
      for (const [old, entry] of this.#picks) {
        if (entry.until <= now || this.#picks.size >= MAX_CACHED) {
          this.#picks.delete(old);
        }
      }
    }
    this.#picks.set(key, { keyword, until: this.#now() + config.cacheMs });
    return keyword;
  }

  #menu(userId: number, person: Person, cacheTime: number): Computed {
    const bot = this.#d.botUsername();
    const results = [...this.#d.config.handlers.values()]
      .filter((handler) => this.#allows(handler, userId, person))
      .slice(0, MAX_INLINE_RESULTS)
      .map((handler) => ({
        type: "article",
        id: resultId("", `menu-${handler.keyword}`),
        title: handler.keyword,
        ...(handler.description !== undefined && { description: handler.description }),
        input_message_content: { message_text: `Try @${bot} ${handler.keyword}` },
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: `@${bot} ${handler.keyword}`,
                switch_inline_query_current_chat: `${handler.keyword} `,
              },
            ],
          ],
        },
      }));
    return {
      answer: { results, cacheTime },
      handler: MENU,
      outcome: results.length === 0 ? "empty" : "answered",
      cache: true,
    };
  }

  #person(userId: number): Person {
    if (userId === this.#d.ownerId) {
      return "owner";
    }
    switch (this.#d.accessOf(userId)) {
      case "owner":
        return "owner";
      case "dm":
      case "both":
        return "access";
      case "group":
        return this.#d.config.groupUsers ? "access" : "none";
      default:
        return "none";
    }
  }

  /** Whether any handler is open to anyone (`access: any`). */
  #openToAnyone(): boolean {
    for (const handler of this.#d.config.handlers.values()) {
      if (handler.access === "any") {
        return true;
      }
    }
    return false;
  }

  #allows(handler: InlineHandler, userId: number, person: Person): boolean {
    if (person === "bot") {
      return false;
    }
    if (person === "owner" || handler.access === "any") {
      return true;
    }
    if (person === "none" || handler.access === "owner") {
      return false;
    }
    return handler.access === "access" || handler.access.users.includes(userId);
  }

  async #stickers(pack: string): Promise<InlineSticker[]> {
    const load = this.#d.stickerSet;
    if (load === undefined) {
      return [];
    }
    const now = this.#now();
    const known = this.#sets.get(pack);
    if (known !== undefined && now - known.at < STICKER_SET_TTL_MS) {
      return known.stickers;
    }
    const stickers = await load(pack);
    this.#sets.set(pack, { stickers, at: now });
    return stickers;
  }

  #onChosen(update: Extract<InlineUpdate, { kind: "chosen" }>): void {
    const handler = handlerOf(update.resultId);
    this.#chosen.set(handler, (this.#chosen.get(handler) ?? 0) + 1);
    this.#d.events.info("inline.chosen", "someone posted an inline result", {
      handler,
      user_id: update.from.id,
    });
    const config = this.#d.config.handlers.get(handler);
    if (config?.type !== "command" || this.#d.chosen === undefined) {
      return;
    }
    // Only for someone the handler is still open to (access may have changed since).
    const person: Person = update.from.isBot ? "bot" : this.#person(update.from.id);
    if (!this.#allows(config, update.from.id, person)) {
      return;
    }
    const query = update.query.trim().replace(/\s+/g, " ");
    const word = (query.split(" ")[0] ?? "").toLowerCase();
    this.#d.chosen(config, {
      from: update.from,
      result: update.resultId.slice(handler.length + 1),
      argument: word === handler ? query.slice(word.length).trim() : query,
      ...(update.inlineMessageId !== undefined && { inlineMessageId: update.inlineMessageId }),
    });
  }

  #evict(now: number): void {
    for (const [key, entry] of this.#cache) {
      if (entry.until <= now) {
        this.#cache.delete(key);
      }
    }
    // Still full: drop the oldest (Maps keep insertion order).
    for (const key of this.#cache.keys()) {
      if (this.#cache.size < MAX_CACHED) {
        break;
      }
      this.#cache.delete(key);
    }
  }

  #now(): number {
    return (this.#d.now ?? Date.now)();
  }
}

/** A stranger's answer when nothing open to anyone matched: empty, cached long. */
function refused(): Computed {
  return {
    answer: { results: [], cacheTime: STRANGER_CACHE_SECONDS },
    handler: EMPTY,
    outcome: "no-access",
    cache: false,
  };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms).unref());
}

/** A result id: `<keyword>:<suffix>`, at most 64 bytes, so a chosen result names its handler. */
function resultId(keyword: string, suffix: string): string {
  return Buffer.from(`${keyword}:${suffix}`).subarray(0, 64).toString();
}

/** The handler a result id names; the menu's ids (empty keyword) count as the menu. */
function handlerOf(id: string): string {
  const keyword = id.slice(0, Math.max(0, id.indexOf(":")));
  return keyword === "" ? MENU : keyword;
}
