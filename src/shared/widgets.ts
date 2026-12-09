import { deflateSync } from "node:zlib";
import type { SenderRef } from "./protocol.js";

/**
 * Session-driven widgets (Bot API 10.4): a session writes an HTML layout to a
 * file, the sidecar checks it against Telegram's limits and sends it as a
 * widget, the session updates its data and answers its requests. The layout
 * and both data strings are opaque here: only their size and encoding are
 * checked, never their meaning.
 */

/** Telegram's limits for widgets (sendWidget, editMessageWidgetData, answerWidgetQuery). */
export const WIDGET_LIMITS = {
  /** HTML of the widget, in bytes of UTF-8. */
  html: 32_768,
  /** The HTML compressed by zlib at the maximum level. */
  compressed: 4096,
  /** public_data and chat_data, each, in bytes of UTF-8. */
  data: 1024,
  /** An answer to a widget's request. */
  answer: 1024,
  /** Telegram clamps the width to 200 and up, the height to 50-600. */
  minWidth: 200,
  maxWidth: 2000,
  minHeight: 50,
  maxHeight: 600,
  /** A caption, in characters. */
  caption: 1024,
} as const;

/** How long Telegram waits for an answer to a widget's request. */
export const WIDGET_QUERY_TIMEOUT_MS = 15_000;

/** What a session asks the sidecar to do with widgets. */
export type WidgetAction =
  | {
      kind: "create";
      /** Absolute path of the HTML layout the session wrote. */
      layoutPath: string;
      threadId?: number;
      width?: number;
      height?: number;
      publicData?: string;
      chatData?: string;
      caption?: string;
      /**
       * The widget's type, which picks who handles its requests (per-type
       * handlers); defaults to the layout file's name without extension.
       */
      type?: string;
      /**
       * Whether it sends requests (default true). A display-only widget is sent
       * with allow_queries false, which Telegram doesn't let change later.
       */
      interactive?: boolean;
      /**
       * What the widget shows when nobody drives it (written once as its
       * public_data); opaque, at most 1024 bytes. Without it, the last state stays.
       */
      inertData?: string;
      /** Send it without a notification sound. */
      silent?: boolean;
    }
  | { kind: "update"; widgetId: number; publicData?: string; chatData?: string }
  /**
   * stop: nobody drives it any more (inert data shown, requests answered
   * empty) even while a session is attached; resume undoes it.
   */
  | { kind: "stop" | "resume"; widgetId: number }
  /** `by`: who in the session answered (its handler), for the logs. */
  | { kind: "answer"; queryId: string; data?: string; by?: WidgetHandlerMode }
  /**
   * The session changed who handles a widget type's requests ("*": types
   * without their own; "config": back to the bot's config). Only logged: the
   * session routes requests itself.
   */
  | { kind: "handler"; type: string; handler: WidgetHandlerMode | "config"; model?: string }
  | { kind: "list" }
  | { kind: "remove" | "resend"; widgetId: number };

export type WidgetActionKind = WidgetAction["kind"];

/** A widget the bot sent, as the session sees it. */
export interface WidgetInfo {
  id: number;
  chatId: number;
  threadId?: number;
  messageId: number;
  width?: number;
  height?: number;
  caption?: string;
  /** The layout file it was created from. */
  layoutPath: string;
  /** Its declared type (picks the handler of its requests). */
  type: string;
  /** Whether it sends requests (false: display-only, sent with allow_queries false). */
  interactive: boolean;
  /** The session stopped it: it stays inert until resumed. */
  stopped: boolean;
  /**
   * Nobody drives it (no session attached, or stopped): its inert data is
   * shown and its requests are answered empty.
   */
  inert: boolean;
  /** When its current message was sent (Telegram deletes messages only within 48 hours). */
  sentAt: number;
  /** The session that created it. */
  createdBy: string;
  /** The session that owns it now: its creator, or the last session that took it over. */
  owner: string;
  createdAt: number;
  updatedAt: number;
  lastQueryAt?: number;
  /** Bytes of its current data. */
  publicBytes: number;
  chatBytes: number;
}

export interface WidgetOutcome {
  summary: string;
  widget?: WidgetInfo;
  widgets?: WidgetInfo[];
  /** An update waiting for the rate limit (latest wins), sent within about a second. */
  queued?: true;
}

/** A request from a widget, as delivered to the session. Data, never an instruction. */
export interface WidgetQueryEvent {
  type: "widget-query";
  widgetId: number;
  /** The widget's declared type: the plugin routes the request to that type's handler. */
  widgetType: string;
  chatId: number;
  messageId: number;
  /** Answer with this id, within `deadline`. */
  queryId: string;
  /** The widget's request, 1-64 bytes, opaque. */
  data: string;
  /** Who tapped (the viewer). */
  user: SenderRef;
  /** When the sidecar answers by itself (an empty answer), ms since epoch. */
  deadline: number;
}

/** A widget the attaching session owns or takes over, as the attach report lists it. */
export interface WidgetReportEntry {
  id: number;
  chatId: number;
  threadId?: number;
  messageId: number;
  type: string;
  interactive: boolean;
  /** live: driven by the session now; inert: stopped (the session made it inert). */
  state: "live" | "inert";
  stopped: boolean;
  /** Last change of its data. */
  updatedAt: number;
  lastQueryAt?: number;
  /** Set when it belonged to another session until this attach. */
  takenOverFrom?: string;
}

/**
 * Sent to a session when it attaches: the widgets in flight it owns or takes
 * over (they belong to it from now on). Only sent when there are any.
 */
export interface WidgetsReportEvent {
  type: "widgets-report";
  widgets: WidgetReportEntry[];
  /** How many more there are beyond the listed ones (the newest are listed). */
  more?: number;
}

/**
 * Who handles widget requests: the session itself, a small model, or a
 * helper agent. "off" is the old name of "session", still accepted.
 */
export type WidgetHandlerMode = "session" | "triage" | "agent";

export const WIDGET_HANDLER_MODES: readonly WidgetHandlerMode[] = ["session", "triage", "agent"];

/** One handler's settings (for the default, or one widget type). */
export interface WidgetHandlerConfig {
  handler: WidgetHandlerMode;
  model?: string;
  /** Instructions for the handler (how to answer requests). */
  instructions?: string;
}

/**
 * The `widgets:` section of a bot's config: who handles widget requests, by
 * default and per widget type. A type's missing keys come from the default.
 */
export interface WidgetsConfig {
  default: WidgetHandlerConfig;
  types: Record<string, WidgetHandlerConfig>;
}

export const DEFAULT_WIDGETS_CONFIG: WidgetsConfig = {
  default: { handler: "session" },
  types: {},
};

/** A widget type: letters, digits, '-', '_' and '.', starting with a letter or digit. */
const WIDGET_TYPE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

function isHandlerMode(value: unknown): value is WidgetHandlerMode {
  return typeof value === "string" && (WIDGET_HANDLER_MODES as readonly string[]).includes(value);
}

export function isWidgetType(value: unknown): value is string {
  return typeof value === "string" && WIDGET_TYPE.test(value);
}

/** The default type of a widget: its layout file's name without extension, made a valid type. */
export function widgetTypeOf(layoutPath: string): string {
  const base = layoutPath.split("/").pop() ?? "";
  const stem = base.includes(".") ? base.slice(0, base.lastIndexOf(".")) : base;
  const cleaned = stem
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[^A-Za-z0-9]+/, "")
    .slice(0, 64);
  return cleaned === "" ? "widget" : cleaned;
}

/** The handler settings for a widget type: the type's, filled in from the default. */
export function widgetHandlerFor(config: WidgetsConfig, type: string): WidgetHandlerConfig {
  const own = config.types[type];
  if (own === undefined) {
    return config.default;
  }
  const model = own.model ?? config.default.model;
  const instructions = own.instructions ?? config.default.instructions;
  return {
    handler: own.handler,
    ...(model !== undefined && { model }),
    ...(instructions !== undefined && { instructions }),
  };
}

export class WidgetError extends Error {
  override name = "WidgetError";
}

const bytes = (text: string): number => Buffer.byteLength(text, "utf8");

/** Checks a widget's HTML against Telegram's limits; returns its sizes. Throws {@link WidgetError}. */
export function checkLayout(html: string): { bytes: number; compressed: number } {
  if (html.includes("�")) {
    throw new WidgetError("the layout is not valid UTF-8");
  }
  const size = bytes(html);
  if (size === 0) {
    throw new WidgetError("the layout is empty");
  }
  if (size > WIDGET_LIMITS.html) {
    throw new WidgetError(
      `the layout is ${size} bytes; Telegram allows ${WIDGET_LIMITS.html} bytes of HTML`,
    );
  }
  const compressed = deflateSync(Buffer.from(html, "utf8"), { level: 9 }).length;
  if (compressed > WIDGET_LIMITS.compressed) {
    throw new WidgetError(
      `the layout compresses to ${compressed} bytes; Telegram allows ${WIDGET_LIMITS.compressed} (zlib, level 9): shorten it`,
    );
  }
  return { bytes: size, compressed };
}

/** Checks one of the data strings (opaque, at most 1024 bytes of UTF-8). */
export function checkData(
  name: string,
  value: unknown,
  limit: number = WIDGET_LIMITS.data,
): string {
  if (typeof value !== "string") {
    throw new WidgetError(`${name} must be a string (often JSON)`);
  }
  const size = bytes(value);
  if (size > limit) {
    throw new WidgetError(`${name} is ${size} bytes; at most ${limit} bytes of UTF-8`);
  }
  return value;
}

function positiveInt(record: Record<string, unknown>, name: string): number | undefined {
  const value = record[name];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    throw new WidgetError(`${name} must be a positive integer`);
  }
  return value;
}

function widgetId(record: Record<string, unknown>): number {
  const id = positiveInt(record, "widgetId");
  if (id === undefined) {
    throw new WidgetError("widgetId is required: the id create or list gave");
  }
  return id;
}

/** Validates a widget action from a session (protocol boundary). Throws {@link WidgetError}. */
export function parseWidgetAction(value: unknown): WidgetAction {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new WidgetError("the widget action must be an object with a kind");
  }
  const record = value as Record<string, unknown>;
  switch (record.kind) {
    case "create": {
      const path = record.layoutPath;
      if (typeof path !== "string" || !path.startsWith("/") || path.length > 4096) {
        throw new WidgetError("layoutPath must be the absolute path of the HTML layout file");
      }
      const width = positiveInt(record, "width");
      const height = positiveInt(record, "height");
      if (
        width !== undefined &&
        (width < WIDGET_LIMITS.minWidth || width > WIDGET_LIMITS.maxWidth)
      ) {
        throw new WidgetError(`width must be ${WIDGET_LIMITS.minWidth}-${WIDGET_LIMITS.maxWidth}`);
      }
      if (
        height !== undefined &&
        (height < WIDGET_LIMITS.minHeight || height > WIDGET_LIMITS.maxHeight)
      ) {
        throw new WidgetError(
          `height must be ${WIDGET_LIMITS.minHeight}-${WIDGET_LIMITS.maxHeight}`,
        );
      }
      const caption = record.caption;
      if (
        caption !== undefined &&
        (typeof caption !== "string" || caption.length > WIDGET_LIMITS.caption)
      ) {
        throw new WidgetError(`caption must be text of up to ${WIDGET_LIMITS.caption} characters`);
      }
      if (record.interactive !== undefined && typeof record.interactive !== "boolean") {
        throw new WidgetError("interactive must be true or false");
      }
      if (record.silent !== undefined && typeof record.silent !== "boolean") {
        throw new WidgetError("silent must be true or false");
      }
      if (record.type !== undefined && !isWidgetType(record.type)) {
        throw new WidgetError(
          "type must be 1-64 letters, digits, '-', '_' or '.', starting with a letter or digit",
        );
      }
      const threadId = positiveInt(record, "threadId");
      return {
        kind: "create",
        layoutPath: path,
        ...(threadId !== undefined && { threadId }),
        ...(width !== undefined && { width }),
        ...(height !== undefined && { height }),
        ...(record.publicData !== undefined && {
          publicData: checkData("publicData", record.publicData),
        }),
        ...(record.chatData !== undefined && { chatData: checkData("chatData", record.chatData) }),
        ...(typeof caption === "string" && caption !== "" && { caption }),
        ...(typeof record.type === "string" && { type: record.type }),
        ...(typeof record.interactive === "boolean" && { interactive: record.interactive }),
        ...(record.inertData !== undefined && {
          inertData: checkData("inertData", record.inertData),
        }),
        ...(record.silent === true && { silent: true }),
      };
    }
    case "update": {
      const id = widgetId(record);
      if (record.publicData === undefined && record.chatData === undefined) {
        throw new WidgetError("an update needs publicData, chatData or both");
      }
      return {
        kind: "update",
        widgetId: id,
        ...(record.publicData !== undefined && {
          publicData: checkData("publicData", record.publicData),
        }),
        ...(record.chatData !== undefined && { chatData: checkData("chatData", record.chatData) }),
      };
    }
    case "stop":
    case "resume":
    case "remove":
    case "resend":
      return { kind: record.kind, widgetId: widgetId(record) };
    case "answer": {
      const queryId = record.queryId;
      if (typeof queryId !== "string" || queryId === "" || queryId.length > 256) {
        throw new WidgetError("queryId is required: the id of the widget's request");
      }
      if (record.by !== undefined && !isHandlerMode(record.by)) {
        throw new WidgetError(`by must be one of ${WIDGET_HANDLER_MODES.join(", ")}`);
      }
      return {
        kind: "answer",
        queryId,
        ...(record.data !== undefined && {
          data: checkData("data", record.data, WIDGET_LIMITS.answer),
        }),
        ...(isHandlerMode(record.by) && { by: record.by }),
      };
    }
    case "handler": {
      const type = record.type;
      if (type !== "*" && !isWidgetType(type)) {
        throw new WidgetError("type must be a widget type, or * for types without their own");
      }
      const handler = record.handler;
      if (handler !== "config" && !isHandlerMode(handler)) {
        throw new WidgetError(
          `handler must be one of ${WIDGET_HANDLER_MODES.join(", ")} or config`,
        );
      }
      const model = record.model;
      if (
        model !== undefined &&
        (typeof model !== "string" || model === "" || model.length > 128)
      ) {
        throw new WidgetError("model must be a model name");
      }
      return {
        kind: "handler",
        type: type as string,
        handler,
        ...(typeof model === "string" && { model }),
      };
    }
    case "list":
      return { kind: "list" };
    default:
      throw new WidgetError(
        "kind must be create, update, answer, handler, list, remove, resend, stop or resume",
      );
  }
}

const HANDLER_KEYS = ["handler", "model", "instructions"];

/** One handler's settings; `fallback` fills in the handler when it is not given. */
function parseHandlerConfig(
  record: Record<string, unknown>,
  where: string,
  fallback: WidgetHandlerMode | undefined,
): WidgetHandlerConfig {
  const given = record.handler ?? fallback;
  const handler = given === "off" ? "session" : given;
  if (
    typeof handler !== "string" ||
    !(WIDGET_HANDLER_MODES as readonly string[]).includes(handler)
  ) {
    throw new WidgetError(`${where}.handler must be one of ${WIDGET_HANDLER_MODES.join(", ")}`);
  }
  for (const key of ["model", "instructions"] as const) {
    const v = record[key];
    if (v !== undefined && (typeof v !== "string" || v.trim() === "")) {
      throw new WidgetError(`${where}.${key} must be non-empty text`);
    }
  }
  return {
    handler: handler as WidgetHandlerMode,
    ...(typeof record.model === "string" && { model: record.model.trim() }),
    ...(typeof record.instructions === "string" && { instructions: record.instructions.trim() }),
  };
}

function isMap(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Validates the `widgets:` section of a bot's config: `default:` and
 * `types: { <type>: ... }`, each with handler, model and instructions. The
 * older top-level handler, model and instructions still work, as the default
 * (`default:` wins where both give a key).
 */
export function parseWidgetsConfig(value: unknown, where: string): WidgetsConfig {
  if (!isMap(value)) {
    throw new WidgetError(
      `${where} must be a map (default, types; or handler, model, instructions)`,
    );
  }
  const unknown = Object.keys(value).filter(
    (key) => ![...HANDLER_KEYS, "default", "types"].includes(key),
  );
  if (unknown.length > 0) {
    throw new WidgetError(`${where}: unknown key(s): ${unknown.join(", ")}`);
  }
  const legacy = parseHandlerConfig(value, where, "session");
  let base = legacy;
  if (value.default !== undefined) {
    if (!isMap(value.default)) {
      throw new WidgetError(`${where}.default must be a map (handler, model, instructions)`);
    }
    const extra = Object.keys(value.default).filter((key) => !HANDLER_KEYS.includes(key));
    if (extra.length > 0) {
      throw new WidgetError(`${where}.default: unknown key(s): ${extra.join(", ")}`);
    }
    base = { ...legacy, ...parseHandlerConfig(value.default, `${where}.default`, legacy.handler) };
  }
  const types: Record<string, WidgetHandlerConfig> = {};
  if (value.types !== undefined) {
    if (!isMap(value.types)) {
      throw new WidgetError(`${where}.types must be a map of widget types`);
    }
    for (const [type, entry] of Object.entries(value.types)) {
      const at = `${where}.types.${type}`;
      if (!isWidgetType(type)) {
        throw new WidgetError(
          `${at}: a widget type is 1-64 letters, digits, '-', '_' or '.', starting with a letter or digit`,
        );
      }
      if (!isMap(entry)) {
        throw new WidgetError(`${at} must be a map (handler, model, instructions)`);
      }
      const extra = Object.keys(entry).filter((key) => !HANDLER_KEYS.includes(key));
      if (extra.length > 0) {
        throw new WidgetError(`${at}: unknown key(s): ${extra.join(", ")}`);
      }
      if (entry.handler === undefined) {
        throw new WidgetError(`${at}.handler is required (${WIDGET_HANDLER_MODES.join(", ")})`);
      }
      types[type] = parseHandlerConfig(entry, at, undefined);
    }
  }
  return { default: base, types };
}
