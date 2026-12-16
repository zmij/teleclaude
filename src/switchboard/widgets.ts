import { readFile, stat } from "node:fs/promises";
import type { SenderRef } from "../shared/protocol.js";
import { type RouteNames, routeNames } from "../shared/routes.js";
import { Logger } from "../shared/telemetry/logger.js";
import {
  checkLayout,
  WIDGET_LIMITS,
  WIDGET_QUERY_TIMEOUT_MS,
  type WidgetAction,
  WidgetError,
  type WidgetOutcome,
  type WidgetQueryEvent,
  type WidgetReportEntry,
  type WidgetRoute,
  type WidgetsReportEvent,
  widgetTypeOf,
} from "../shared/widgets.js";
import type { Access } from "./routing.js";
import { checkReplyLink, type TgWidgetQuery } from "./telegram.js";
import { type StoredWidget, type WidgetStore, widgetInfo } from "./widget-store.js";

/** How long before Telegram's 15 s the switchboard answers a request nobody answered. */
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
  /** The session a widget type's requests go to, by name (the config's `widgets:` `session:`). */
  sessionOf?: (widget: { type: string; chatId: number; messageId: number }) => RouteNames;
  log: (line: string) => void;
  /** Structured events (ids, kinds, sizes and timings; never the data itself). */
  events?: Logger;
  /** Counts requests by route and answers by who answered (metrics). */
  metrics?: WidgetMetrics;
  now?: () => number;
  autoAnswerMs?: number;
  updateIntervalMs?: number;
  inertAfterMs?: number;
}

/**
 * Where a widget's request went: to the attached session (whose handler
 * answers it), or answered empty at once, and why.
 */
export type WidgetQueryRoute =
  | "session"
  | "unknown-widget"
  | "display-only"
  | "inert"
  | "stopped"
  | "no-driver"
  | "not-allowed"
  | "undelivered";

/** Who answered a request: the session's handler, or the switchboard on its own (empty). */
export type WidgetAnswerer = WidgetRoute | "unknown" | "auto-empty";

export interface WidgetMetrics {
  query(route: WidgetQueryRoute): void;
  answer(by: WidgetAnswerer, seconds: number): void;
}

interface PendingQuery {
  widgetId: number;
  widgetType: string;
  receivedAt: number;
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
  readonly #events: Logger;

  constructor(deps: WidgetServiceDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
    // Without a structured logger, events still reach the plain log.
    this.#events =
      deps.events ?? new Logger({ level: "info", sinks: [(record) => deps.log(record.body)] });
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
          this.#events.info("widget.taken_over", "the attached session took over a widget", {
            widget_id: widget.id,
            widget_type: widget.type,
            owner: session,
            previous_owner: previous,
          });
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
        this.#events.info(
          resume ? "widget.resumed" : "widget.stopped",
          resume ? "a widget was resumed" : "a widget was stopped",
          { widget_id: widget.id, widget_type: widget.type, by: createdBy },
        );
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
        return this.#answer(action.queryId, action.data, action.by);
      case "handler": {
        const types = action.type === "*" ? "types without their own" : `type ${action.type}`;
        this.#events.info("widget.handler", "a session changed a widget type's handler", {
          widget_type: action.type,
          route: action.route,
          ...(action.model !== undefined && { model: action.model }),
          by: createdBy,
        });
        return {
          summary: `noted: requests of widgets of ${types} ${action.route === "config" ? "follow the bot's config" : `go to ${action.route}`}`,
        };
      }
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
    const route: WidgetQueryRoute =
      widget === undefined
        ? "unknown-widget"
        : !widget.interactive
          ? "display-only"
          : widget.stopped
            ? "stopped"
            : widget.inert
              ? "inert"
              : this.#driver === undefined
                ? "no-driver"
                : !allowed
                  ? "not-allowed"
                  : "session";
    const queryAttributes = {
      ...(widget !== undefined && { widget_id: widget.id, widget_type: widget.type }),
      ...(query.chat !== undefined && { chat_id: query.chat.id }),
      ...(query.message_id !== undefined && { message_id: query.message_id }),
      user_id: query.from.id,
      ...(query.from.username !== undefined && { username: query.from.username }),
      query_id: query.id,
      data_bytes: Buffer.byteLength(query.data ?? ""),
    };
    const routed = (to: WidgetQueryRoute): void => {
      this.#deps.metrics?.query(to);
      this.#events.info(
        "widget.query",
        to === "session"
          ? "a widget request went to the attached session"
          : `a widget request was answered empty (${to})`,
        { ...queryAttributes, route: to, ...(to === "session" && { session: this.#driver }) },
      );
    };
    if (widget === undefined || route !== "session") {
      routed(route);
      await this.#answerQuietly(query.id, undefined);
      return;
    }
    const autoAnswerMs = Math.min(
      this.#deps.autoAnswerMs ?? WIDGET_AUTO_ANSWER_MS,
      WIDGET_QUERY_TIMEOUT_MS - 1000,
    );
    const timer = setTimeout(() => {
      if (!this.#stopped && this.#pending.delete(query.id)) {
        const seconds = (this.#now() - now) / 1000;
        this.#deps.metrics?.answer("auto-empty", seconds);
        this.#events.info(
          "widget.auto_answered",
          "nobody answered a widget request in time; answered empty",
          {
            widget_id: widget.id,
            widget_type: widget.type,
            query_id: query.id,
            latency_ms: Math.round(seconds * 1000),
          },
        );
        void this.#answerQuietly(query.id, undefined);
      }
    }, autoAnswerMs);
    timer.unref();
    this.#pending.set(query.id, {
      widgetId: widget.id,
      widgetType: widget.type,
      receivedAt: now,
      timer,
    });
    const name = [query.from.first_name, query.from.last_name].filter(Boolean).join(" ");
    const tag = this.#deps.senderAccess?.(query.from.id);
    const user: SenderRef = {
      id: query.from.id,
      ...(name !== "" && { name }),
      ...(query.from.username !== undefined && { username: query.from.username }),
      ...(tag !== undefined && { access: tag }),
    };
    const session = this.#deps.sessionOf?.({
      type: widget.type,
      chatId: widget.chatId,
      messageId: widget.messageId,
    });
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
      ...routeNames(session),
    });
    routed(delivered ? "session" : "undelivered");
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
        "widgets go only to the owner's chat and chats where an allowed user addressed the bot, and groups the bot is in",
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
      ...(action.silent === true && { disable_notification: true }),
      ...(action.replyTo !== undefined && {
        reply_parameters: { message_id: action.replyTo, allow_sending_without_reply: true },
      }),
    })) as { message_id?: number };
    if (typeof sent?.message_id !== "number") {
      throw new WidgetError("Telegram did not return the widget's message");
    }
    let replyFallback: string | undefined;
    checkReplyLink(sent, action.replyTo, (reason) => {
      replyFallback = reason;
    });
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
    this.#events.info("widget.created", "sent a widget", {
      widget_id: id,
      widget_type: widget.type,
      chat_id: chatId,
      ...(action.threadId !== undefined && { thread_id: action.threadId }),
      message_id: sent.message_id,
      interactive,
      html_bytes: sizes.bytes,
      silent: action.silent === true,
      by: createdBy,
    });
    return {
      summary:
        `sent widget ${id} of type ${widget.type} (message #${sent.message_id}; ${sizes.bytes} bytes, ` +
        `${sizes.compressed} compressed)${interactive ? "" : "; display-only: it sends no requests"}` +
        (action.replyTo !== undefined && replyFallback === undefined
          ? `; a reply to message #${action.replyTo}`
          : ""),
      widget: widgetInfo(widget),
      ...(replyFallback !== undefined && { replyFallback }),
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
              this.#failed("update", widget, error),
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
    return this.#send(widget.id, merged).then(
      () => ({
        summary: `updated widget ${widget.id}`,
        widget: widgetInfo(this.#widget(widget.id)),
      }),
      (error: unknown) => {
        this.#failed("update", widget, error);
        throw error;
      },
    );
  }

  /** A Telegram call for a widget failed: a warning with the method's role and the error. */
  #failed(
    operation: "send" | "update" | "answer" | "delete" | "inert" | "live",
    widget: Pick<StoredWidget, "id" | "type"> | undefined,
    error: unknown,
  ): void {
    this.#events.warn("widget.failed", `a widget ${operation} failed`, {
      operation,
      ...(widget !== undefined && { widget_id: widget.id, widget_type: widget.type }),
      error: (error as Error).message,
    });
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
    // Updates can come every second: one event each only at debug.
    this.#events.debug("widget.updated", "sent a widget's new data", {
      widget_id: id,
      widget_type: widget.type,
      ...(data.publicData !== undefined && { public_bytes: Buffer.byteLength(data.publicData) }),
      ...(data.chatData !== undefined && { chat_bytes: Buffer.byteLength(data.chatData) }),
    });
  }

  async #answer(
    queryId: string,
    data: string | undefined,
    by: WidgetRoute | undefined,
  ): Promise<WidgetOutcome> {
    const pending = this.#pending.get(queryId);
    if (pending === undefined) {
      this.#events.info("widget.answer_late", "an answer came for no open widget request", {
        query_id: queryId,
        answered_by: by ?? "unknown",
      });
      throw new WidgetError(
        "no open request with that id: it was answered already, or the switchboard answered it empty after about 12 s",
      );
    }
    this.#settle(queryId);
    const widget = { id: pending.widgetId, type: pending.widgetType };
    try {
      await this.#deps.callApi("answerWidgetQuery", {
        widget_query_id: queryId,
        ...(data !== undefined && { data }),
      });
    } catch (error) {
      this.#failed("answer", widget, error);
      throw error;
    }
    const seconds = (this.#now() - pending.receivedAt) / 1000;
    this.#deps.metrics?.answer(by ?? "unknown", seconds);
    this.#events.info("widget.answered", "a widget request was answered", {
      widget_id: pending.widgetId,
      widget_type: pending.widgetType,
      query_id: queryId,
      answered_by: by ?? "unknown",
      latency_ms: Math.round(seconds * 1000),
      data_bytes: Buffer.byteLength(data ?? ""),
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
      this.#failed("delete", widget, error);
    }
    this.#deps.store.remove(widget.id, this.#now());
    this.#events.info("widget.removed", "removed a widget", {
      widget_id: widget.id,
      widget_type: widget.type,
      chat_id: widget.chatId,
      message_id: widget.messageId,
    });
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
      this.#events.warn("widget.failed", "sending a widget failed", {
        operation: "send",
        chat_id: params.chat_id as number,
        error: (error as Error).message,
      });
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
    this.#events.info("widget.resent", "sent a widget again", {
      widget_id: widget.id,
      widget_type: widget.type,
      chat_id: widget.chatId,
      message_id: sent.message_id,
      previous_message_id: widget.messageId,
    });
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
        this.#failed("inert", widget, error);
      }
    }
    this.#events.info("widget.inert", "a widget went inert", {
      widget_id: widget.id,
      widget_type: widget.type,
      reason: widget.stopped ? "stopped" : "no-driver",
    });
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
      this.#failed("live", widget, error);
    }
    this.#events.info("widget.live", "a widget is live again", {
      widget_id: widget.id,
      widget_type: widget.type,
      ...(this.#driver !== undefined && { session: this.#driver }),
    });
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
      this.#failed("answer", undefined, error);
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
