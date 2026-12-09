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
      /** Deliver its requests to the session (default true). */
      subscribe?: boolean;
      /**
       * What the widget shows when nobody drives it (written once as its
       * public_data); opaque, at most 1024 bytes. Without it, the last state stays.
       */
      inertData?: string;
    }
  | { kind: "update"; widgetId: number; publicData?: string; chatData?: string }
  | { kind: "subscribe" | "unsubscribe"; widgetId: number }
  | { kind: "answer"; queryId: string; data?: string }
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
  /** Whether its requests are delivered to the session. */
  subscribed: boolean;
  /**
   * Nobody drives it (no session attached, or unsubscribed): its inert data
   * is shown and its requests are answered empty.
   */
  inert: boolean;
  /** When its current message was sent (Telegram deletes messages only within 48 hours). */
  sentAt: number;
  /** The session that created it (requests go to the attached session). */
  createdBy: string;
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

/** Who handles widget requests: the session itself, a small model, or a helper agent. */
export type WidgetHandlerMode = "off" | "triage" | "agent";

export const WIDGET_HANDLER_MODES: readonly WidgetHandlerMode[] = ["off", "triage", "agent"];

/** The `widgets:` section of a bot's config: defaults for handling widget requests. */
export interface WidgetsConfig {
  handler: WidgetHandlerMode;
  model?: string;
  /** Instructions for the handler (how to answer requests). */
  instructions?: string;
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
      if (record.subscribe !== undefined && typeof record.subscribe !== "boolean") {
        throw new WidgetError("subscribe must be true or false");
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
        ...(typeof record.subscribe === "boolean" && { subscribe: record.subscribe }),
        ...(record.inertData !== undefined && {
          inertData: checkData("inertData", record.inertData),
        }),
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
    case "subscribe":
    case "unsubscribe":
    case "remove":
    case "resend":
      return { kind: record.kind, widgetId: widgetId(record) };
    case "answer": {
      const queryId = record.queryId;
      if (typeof queryId !== "string" || queryId === "" || queryId.length > 256) {
        throw new WidgetError("queryId is required: the id of the widget's request");
      }
      return {
        kind: "answer",
        queryId,
        ...(record.data !== undefined && {
          data: checkData("data", record.data, WIDGET_LIMITS.answer),
        }),
      };
    }
    case "list":
      return { kind: "list" };
    default:
      throw new WidgetError(
        "kind must be create, update, subscribe, unsubscribe, answer, list, remove or resend",
      );
  }
}

/** Validates the `widgets:` section of a bot's config. */
export function parseWidgetsConfig(value: unknown, where: string): WidgetsConfig {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new WidgetError(`${where} must be a map (handler, model, instructions)`);
  }
  const record = value as Record<string, unknown>;
  const unknown = Object.keys(record).filter(
    (key) => !["handler", "model", "instructions"].includes(key),
  );
  if (unknown.length > 0) {
    throw new WidgetError(`${where}: unknown key(s): ${unknown.join(", ")}`);
  }
  const handler = record.handler ?? "off";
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
