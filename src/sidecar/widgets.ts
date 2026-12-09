import { readFile, stat } from "node:fs/promises";
import type { SenderRef } from "../shared/protocol.js";
import {
  checkLayout,
  WIDGET_LIMITS,
  WIDGET_QUERY_TIMEOUT_MS,
  type WidgetAction,
  WidgetError,
  type WidgetOutcome,
  type WidgetQueryEvent,
  type WidgetReportEntry,
  type WidgetsReportEvent,
  widgetTypeOf,
} from "../shared/widgets.js";
import type { Access } from "./routing.js";
import type { TgWidgetQuery } from "./telegram.js";
import { type StoredWidget, type WidgetStore, widgetInfo } from "./widget-store.js";

/** How long before Telegram's 15 s the sidecar answers a request nobody answered. */
export const WIDGET_AUTO_ANSWER_MS = 12_000;
/** The least time between two data changes sent for one widget (latest wins). */
export const WIDGET_UPDATE_INTERVAL_MS = 1000;
/**
 * How long widgets wait after their driver went away (no session attached)
 * before going inert, so a restart or a quick reattach doesn't flicker them.
 */
export const WIDGET_INERT_AFTER_MS = 30_000;
/** At most this many widgets are listed in the report a session gets when it attaches. */
export const WIDGET_REPORT_LIMIT = 50;
/** Telegram lets bots delete their messages only this long after sending them. */
export const DELETE_WINDOW_MS = 48 * 60 * 60 * 1000;

export interface WidgetServiceDeps {
  /** Calls a Bot API method by name (sendWidget, editMessageWidgetData, answerWidgetQuery, deleteMessage). */
  callApi: (method: string, params: Record<string, unknown>) => Promise<unknown>;
  store: WidgetStore;
  /** Whether sessions may send to a chat (the same rule as send). */
  canSendTo: (chatId: number) => boolean;
  /** The access rules (owner, allowed users), to decide whether a viewer's request counts. */
  accessOf: (userId: number) => Access;
  /** A viewer's access tag, as other events carry it. */
  senderAccess?: (userId: number) => SenderRef["access"];
  /** Delivers an event to the attached session (false when none is attached). */
  notify: (event: WidgetQueryEvent | WidgetsReportEvent) => boolean;
  log: (line: string) => void;
  now?: () => number;
  autoAnswerMs?: number;
  updateIntervalMs?: number;
  inertAfterMs?: number;
}

interface PendingQuery {
  widgetId: number;
  timer: NodeJS.Timeout;
}

interface PendingUpdate {
  publicData?: string;
  chatData?: string;
  timer: NodeJS.Timeout;
}

/**
 * Widgets a session drives. The layout and the data are opaque: the service
 * checks sizes and encoding, sends, updates (throttled, latest wins), and
 * pushes each request of an interactive widget to the attached session (no
 * subscription), answering by itself (empty) when nobody does in time, so a
 * widget never hangs on a request. Widgets belong to the session that created
 * them; a session that attaches takes over the others and is told about all
 * of them in one report.
 */
export class WidgetService {
  readonly #deps: WidgetServiceDeps;
  readonly #now: () => number;
  readonly #pending = new Map<string, PendingQuery>();
  readonly #updates = new Map<number, PendingUpdate>();
  readonly #lastSent = new Map<number, number>();
  /** The attached session (`session <label>`) driving widgets, if any. */
  #driver: string | undefined;
  #inertTimer: NodeJS.Timeout | undefined;
  #stopped = false;

  constructor(deps: WidgetServiceDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
    // Until a session attaches, nobody drives the stored widgets: after the
    // grace period they go inert (a restart that reattaches in time changes nothing).
    this.setDriver(undefined);
  }

  /**
   * The attached session (`session <label>`) came or went. One that attaches
   * owns every widget from then on (taking over the others'), makes those not
   * stopped live again at once and is sent a report of them; when none is
   * attached, widgets go inert after a grace period.
   */
  setDriver(session: string | undefined): void {
    clearTimeout(this.#inertTimer);
    this.#inertTimer = undefined;
    if (this.#stopped) {
      return;
    }
    if (session !== undefined) {
      this.#driver = session;
      const widgets = this.#deps.store.list();
      const entries: WidgetReportEntry[] = [];
      for (const widget of widgets) {
        const previous = widget.owner;
        if (previous !== session) {
          this.#deps.store.setOwner(widget.id, session);
          this.#deps.log(`widget ${widget.id}: taken over by the attached session`);
        }
        if (!widget.stopped) {
          void this.#makeLive(widget);
        }
        entries.push({
          id: widget.id,
          chatId: widget.chatId,
          ...(widget.threadId !== undefined && { threadId: widget.threadId }),
          messageId: widget.messageId,
          type: widget.type,
          interactive: widget.interactive,
          state: widget.stopped ? "inert" : "live",
          stopped: widget.stopped,
          updatedAt: widget.updatedAt,
          ...(widget.lastQueryAt !== undefined && { lastQueryAt: widget.lastQueryAt }),
          ...(previous !== session && { takenOverFrom: previous }),
        });
      }
      if (entries.length > 0) {
        const listed = entries.slice(0, WIDGET_REPORT_LIMIT);
        this.#deps.notify({
          type: "widgets-report",
          widgets: listed,
          ...(entries.length > listed.length && { more: entries.length - listed.length }),
        });
      }
      return;
    }
    this.#inertTimer = setTimeout(() => {
      this.#inertTimer = undefined;
      this.#driver = undefined;
      try {
        for (const widget of this.#deps.store.list()) {
          void this.#makeInert(widget);
        }
      } catch (error) {
        this.#deps.log(`making widgets inert failed: ${(error as Error).message}`);
      }
    }, this.#deps.inertAfterMs ?? WIDGET_INERT_AFTER_MS);
    this.#inertTimer.unref();
  }

  async run(chatId: number, action: WidgetAction, createdBy: string): Promise<WidgetOutcome> {
    switch (action.kind) {
      case "create":
        return this.#create(chatId, action, createdBy);
      case "update":
        return this.#update(this.#widget(action.widgetId), action);
      case "stop":
      case "resume": {
        const widget = this.#widget(action.widgetId);
        const resume = action.kind === "resume";
        this.#deps.store.setStopped(widget.id, !resume);
        const current = this.#widget(widget.id);
        if (resume && this.#driver !== undefined) {
          await this.#makeLive(current);
        } else if (!resume) {
          await this.#makeInert(current);
        }
        return {
          summary: resume
            ? `widget ${widget.id} is live again${widget.interactive ? ": its requests come to the session" : ""}`
            : `widget ${widget.id} is stopped: it shows its inert data${widget.interactive ? ", and its requests are answered empty" : ""}, until resumed`,
          widget: widgetInfo(this.#widget(widget.id)),
        };
      }
      case "answer":
        return this.#answer(action.queryId, action.data);
      case "list": {
        const widgets = this.#deps.store.list().map(widgetInfo);
        return { summary: `${widgets.length} widget(s)`, widgets };
      }
      case "remove":
        return this.#remove(this.#widget(action.widgetId));
      case "resend":
        return this.#resend(this.#widget(action.widgetId));
    }
  }

  /** A request from a widget: to the session when it listens, else answered empty at once. */
  async onQuery(query: TgWidgetQuery): Promise<void> {
    const widget =
      query.chat !== undefined && query.message_id !== undefined
        ? this.#deps.store.byMessage(query.chat.id, query.message_id)
        : undefined;
    const access = this.#deps.accessOf(query.from.id);
    const allowed =
      query.from.id === access.ownerId ||
      access.dmUsers.has(query.from.id) ||
      access.groupUsers.has(query.from.id);
    const now = this.#now();
    if (widget !== undefined) {
      // Requests are recorded whether or not anyone answers them.
      this.#deps.store.touchQuery(widget.id, now);
    }
    if (
      widget === undefined ||
      !widget.interactive ||
      widget.inert ||
      widget.stopped ||
      this.#driver === undefined ||
      !allowed
    ) {
      await this.#answerQuietly(query.id, undefined);
      return;
    }
    const autoAnswerMs = Math.min(
      this.#deps.autoAnswerMs ?? WIDGET_AUTO_ANSWER_MS,
      WIDGET_QUERY_TIMEOUT_MS - 1000,
    );
    const timer = setTimeout(() => {
      if (!this.#stopped && this.#pending.delete(query.id)) {
        this.#deps.log(`widget ${widget.id}: nobody answered a request in time; answered empty`);
        void this.#answerQuietly(query.id, undefined);
      }
    }, autoAnswerMs);
    timer.unref();
    this.#pending.set(query.id, { widgetId: widget.id, timer });
    const name = [query.from.first_name, query.from.last_name].filter(Boolean).join(" ");
    const tag = this.#deps.senderAccess?.(query.from.id);
    const user: SenderRef = {
      id: query.from.id,
      ...(name !== "" && { name }),
      ...(query.from.username !== undefined && { username: query.from.username }),
      ...(tag !== undefined && { access: tag }),
    };
    const delivered = this.#deps.notify({
      type: "widget-query",
      widgetId: widget.id,
      widgetType: widget.type,
      chatId: widget.chatId,
      messageId: widget.messageId,
      queryId: query.id,
      data: query.data,
      user,
      deadline: now + autoAnswerMs,
    });
    if (!delivered) {
      this.#settle(query.id);
      await this.#answerQuietly(query.id, undefined);
    }
  }

  /** Stops timers (on shutdown). Pending requests expire on Telegram's side. */
  stop(): void {
    this.#stopped = true;
    clearTimeout(this.#inertTimer);
    for (const { timer } of this.#pending.values()) {
      clearTimeout(timer);
    }
    this.#pending.clear();
    for (const { timer } of this.#updates.values()) {
      clearTimeout(timer);
    }
    this.#updates.clear();
  }

  #widget(id: number): StoredWidget {
    const widget = this.#deps.store.get(id);
    if (widget === undefined) {
      throw new WidgetError(`no widget ${id}: list shows the widgets the bot has`);
    }
    return widget;
  }

  async #create(
    chatId: number,
    action: Extract<WidgetAction, { kind: "create" }>,
    createdBy: string,
  ): Promise<WidgetOutcome> {
    if (!this.#deps.canSendTo(chatId)) {
      throw new WidgetError(
        "widgets go only to the owner's chat and chats where an allowed user addressed the bot",
      );
    }
    const html = await readLayout(action.layoutPath);
    const sizes = checkLayout(html);
    const interactive = action.interactive ?? true;
    const sent = (await this.#sendWidget({
      chat_id: chatId,
      ...(action.threadId !== undefined && { message_thread_id: action.threadId }),
      html,
      ...(action.width !== undefined && { width: action.width }),
      ...(action.height !== undefined && { height: action.height }),
      ...(action.publicData !== undefined && { public_data: action.publicData }),
      ...(action.chatData !== undefined && { chat_data: action.chatData }),
      ...(action.caption !== undefined && { caption: action.caption }),
      // Telegram doesn't let this change after sending.
      allow_queries: interactive,
    })) as { message_id?: number };
    if (typeof sent?.message_id !== "number") {
      throw new WidgetError("Telegram did not return the widget's message");
    }
    const now = this.#now();
    const id = this.#deps.store.add({
      chatId,
      ...(action.threadId !== undefined && { threadId: action.threadId }),
      messageId: sent.message_id,
      layoutPath: action.layoutPath,
      html,
      ...(action.width !== undefined && { width: action.width }),
      ...(action.height !== undefined && { height: action.height }),
      ...(action.caption !== undefined && { caption: action.caption }),
      publicData: action.publicData ?? "",
      chatData: action.chatData ?? "",
      ...(action.inertData !== undefined && { inertData: action.inertData }),
      sentAt: now,
      type: action.type ?? widgetTypeOf(action.layoutPath),
      interactive,
      createdBy,
      createdAt: now,
      updatedAt: now,
    });
    this.#lastSent.set(id, now);
    const widget = this.#widget(id);
    return {
      summary:
        `sent widget ${id} of type ${widget.type} (message #${sent.message_id}; ${sizes.bytes} bytes, ` +
        `${sizes.compressed} compressed)${interactive ? "" : "; display-only: it sends no requests"}`,
      widget: widgetInfo(widget),
    };
  }

  #update(
    widget: StoredWidget,
    action: Extract<WidgetAction, { kind: "update" }>,
  ): WidgetOutcome | Promise<WidgetOutcome> {
    if (widget.inert) {
      // Nobody drives it: keep the data, show it when the widget is live again.
      this.#deps.store.setData(widget.id, action, this.#now());
      return {
        summary: `widget ${widget.id} is inert (stopped, or no session drove it): the data is kept and shown when it is live again`,
        widget: widgetInfo(this.#widget(widget.id)),
      };
    }
    const interval = this.#deps.updateIntervalMs ?? WIDGET_UPDATE_INTERVAL_MS;
    const pending = this.#updates.get(widget.id);
    const merged = {
      ...(pending?.publicData !== undefined && { publicData: pending.publicData }),
      ...(pending?.chatData !== undefined && { chatData: pending.chatData }),
      ...(action.publicData !== undefined && { publicData: action.publicData }),
      ...(action.chatData !== undefined && { chatData: action.chatData }),
    };
    const wait = (this.#lastSent.get(widget.id) ?? 0) + interval - this.#now();
    if (pending !== undefined || wait > 0) {
      if (pending !== undefined) {
        clearTimeout(pending.timer);
      }
      const timer = setTimeout(
        () => {
          if (this.#stopped) {
            return;
          }
          const queued = this.#updates.get(widget.id);
          this.#updates.delete(widget.id);
          if (queued !== undefined) {
            void this.#send(widget.id, queued).catch((error: unknown) =>
              this.#deps.log(
                `widget ${widget.id}: a queued update failed: ${(error as Error).message}`,
              ),
            );
          }
        },
        Math.max(wait, 0),
      );
      timer.unref();
      this.#updates.set(widget.id, { ...merged, timer });
      return {
        summary: `widget ${widget.id}: update queued (at most one a second; the latest wins)`,
        widget: widgetInfo(widget),
        queued: true,
      };
    }
    return this.#send(widget.id, merged).then(() => ({
      summary: `updated widget ${widget.id}`,
      widget: widgetInfo(this.#widget(widget.id)),
    }));
  }

  async #send(id: number, data: { publicData?: string; chatData?: string }): Promise<void> {
    const widget = this.#deps.store.get(id);
    if (widget === undefined) {
      return;
    }
    await this.#deps.callApi("editMessageWidgetData", {
      chat_id: widget.chatId,
      message_id: widget.messageId,
      ...(data.publicData !== undefined && { public_data: data.publicData }),
      ...(data.chatData !== undefined && { chat_data: data.chatData }),
    });
    const now = this.#now();
    this.#lastSent.set(id, now);
    this.#deps.store.setData(id, data, now);
  }

  async #answer(queryId: string, data: string | undefined): Promise<WidgetOutcome> {
    const pending = this.#pending.get(queryId);
    if (pending === undefined) {
      throw new WidgetError(
        "no open request with that id: it was answered already, or the sidecar answered it empty after about 12 s",
      );
    }
    this.#settle(queryId);
    await this.#deps.callApi("answerWidgetQuery", {
      widget_query_id: queryId,
      ...(data !== undefined && { data }),
    });
    return { summary: `answered the request to widget ${pending.widgetId}` };
  }

  async #remove(widget: StoredWidget): Promise<WidgetOutcome> {
    if (this.#now() - widget.sentAt >= DELETE_WINDOW_MS) {
      throw new WidgetError(
        `widget ${widget.id} was sent ${new Date(widget.sentAt).toISOString().slice(0, 16).replace("T", " ")} UTC, ` +
          "and Telegram lets bots delete messages only within 48 hours of sending them: it stays " +
          "(inert while nobody drives it); stop it to make it inert now",
      );
    }
    try {
      await this.#deps.callApi("deleteMessage", {
        chat_id: widget.chatId,
        message_id: widget.messageId,
      });
    } catch (error) {
      this.#deps.log(
        `widget ${widget.id}: deleting its message failed: ${(error as Error).message}`,
      );
    }
    this.#deps.store.remove(widget.id, this.#now());
    const pending = this.#updates.get(widget.id);
    if (pending !== undefined) {
      clearTimeout(pending.timer);
      this.#updates.delete(widget.id);
    }
    return { summary: `removed widget ${widget.id}` };
  }

  /** sendWidget, with Telegram's refusals turned into reasons a session can act on. */
  async #sendWidget(params: Record<string, unknown>): Promise<unknown> {
    try {
      return await this.#deps.callApi("sendWidget", params);
    } catch (error) {
      const text = (error as Error).message;
      if (text.includes("INPUT_MEDIA_WIDGET_NOT_ALLOWED")) {
        throw new WidgetError(
          "Telegram hasn't enabled widgets for this bot or chat yet (they are rolling out in steps; " +
            "in production only private chats with the bot): send an ordinary message instead",
        );
      }
      throw error;
    }
  }

  async #resend(widget: StoredWidget): Promise<WidgetOutcome> {
    const sent = (await this.#sendWidget({
      chat_id: widget.chatId,
      ...(widget.threadId !== undefined && { message_thread_id: widget.threadId }),
      html: widget.html,
      ...(widget.width !== undefined && { width: widget.width }),
      ...(widget.height !== undefined && { height: widget.height }),
      ...(widget.publicData !== "" && { public_data: widget.publicData }),
      ...(widget.chatData !== "" && { chat_data: widget.chatData }),
      ...(widget.caption !== undefined && { caption: widget.caption }),
      allow_queries: widget.interactive,
    })) as { message_id?: number };
    if (typeof sent?.message_id !== "number") {
      throw new WidgetError("Telegram did not return the widget's message");
    }
    const now = this.#now();
    this.#deps.store.moveTo(widget.id, sent.message_id, now);
    this.#lastSent.set(widget.id, now);
    return {
      summary: `sent widget ${widget.id} again (message #${sent.message_id})`,
      widget: widgetInfo(this.#widget(widget.id)),
    };
  }

  /** Nobody drives the widget: show its inert data once, answer its requests empty. */
  async #makeInert(widget: StoredWidget): Promise<void> {
    if (widget.inert) {
      return;
    }
    this.#deps.store.setInert(widget.id, true);
    const pending = this.#updates.get(widget.id);
    if (pending !== undefined) {
      // Keep what was queued, for when it is live again.
      clearTimeout(pending.timer);
      this.#updates.delete(widget.id);
      this.#deps.store.setData(widget.id, pending, this.#now());
    }
    if (widget.inertData !== undefined) {
      try {
        await this.#deps.callApi("editMessageWidgetData", {
          chat_id: widget.chatId,
          message_id: widget.messageId,
          public_data: widget.inertData,
        });
      } catch (error) {
        this.#deps.log(
          `widget ${widget.id}: showing its inert data failed: ${(error as Error).message}`,
        );
      }
    }
    this.#deps.log(`widget ${widget.id} is inert: nobody drives it`);
  }

  /** A driver is back: restore the widget's data (including changes kept while inert). */
  async #makeLive(widget: StoredWidget): Promise<void> {
    if (!widget.inert) {
      return;
    }
    this.#deps.store.setInert(widget.id, false);
    try {
      await this.#deps.callApi("editMessageWidgetData", {
        chat_id: widget.chatId,
        message_id: widget.messageId,
        public_data: widget.publicData,
        chat_data: widget.chatData,
      });
      this.#lastSent.set(widget.id, this.#now());
    } catch (error) {
      this.#deps.log(`widget ${widget.id}: restoring its data failed: ${(error as Error).message}`);
    }
  }

  #settle(queryId: string): void {
    const pending = this.#pending.get(queryId);
    if (pending !== undefined) {
      clearTimeout(pending.timer);
      this.#pending.delete(queryId);
    }
  }

  async #answerQuietly(queryId: string, data: string | undefined): Promise<void> {
    try {
      await this.#deps.callApi("answerWidgetQuery", {
        widget_query_id: queryId,
        ...(data !== undefined && { data }),
      });
    } catch (error) {
      this.#deps.log(`answering a widget request failed: ${(error as Error).message}`);
    }
  }
}

/** Reads a layout file the session wrote: a regular file of at most 32 KB. */
async function readLayout(path: string): Promise<string> {
  let info: Awaited<ReturnType<typeof stat>>;
  try {
    info = await stat(path);
  } catch (error) {
    throw new WidgetError(`cannot read the layout ${path}: ${(error as Error).message}`);
  }
  if (!info.isFile()) {
    throw new WidgetError(`${path} is not a file`);
  }
  if (info.size > WIDGET_LIMITS.html) {
    throw new WidgetError(
      `the layout is ${info.size} bytes; Telegram allows ${WIDGET_LIMITS.html} bytes of HTML`,
    );
  }
  const bytes = await readFile(path);
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  return text;
}
