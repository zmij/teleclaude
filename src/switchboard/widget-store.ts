import type { DatabaseSync } from "node:sqlite";
import { type WidgetInfo, widgetTypeOf } from "../shared/widgets.js";

/**
 * Widgets the bot sent (schema 15): the layout, both data strings as last
 * sent, who created it and whether its requests go to the session. Kept so
 * widgets survive a switchboard restart and can be sent again. Schema 17 adds
 * their type, whether they are interactive and their owner
 * ({@link upgradeWidgets}); `subscribed` 0 now means stopped.
 */
export const WIDGETS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS widgets (
    id           INTEGER PRIMARY KEY,
    chat_id      INTEGER NOT NULL,
    thread_id    INTEGER,
    message_id   INTEGER NOT NULL,
    layout_path  TEXT    NOT NULL,
    html         TEXT    NOT NULL,
    width        INTEGER,
    height       INTEGER,
    caption      TEXT,
    public_data  TEXT    NOT NULL DEFAULT '',
    chat_data    TEXT    NOT NULL DEFAULT '',
    inert_data   TEXT,                 -- what the widget shows with nobody driving it (public_data)
    inert        INTEGER NOT NULL DEFAULT 0,
    sent_at      INTEGER NOT NULL,     -- when its current message was sent (deleting: 48 h)
    subscribed   INTEGER NOT NULL DEFAULT 1,
    created_by   TEXT    NOT NULL,
    created_at   INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL,
    last_query_at INTEGER,
    removed_at   INTEGER
  );
  CREATE INDEX IF NOT EXISTS widgets_by_message ON widgets (chat_id, message_id);
`;

/**
 * 16 → 17: a widget's declared type (its layout file's name for older ones),
 * whether it is interactive (all older ones were sent with allow_queries) and
 * the session owning it (the one that made it, until another session takes it over).
 */
export function upgradeWidgets(db: DatabaseSync): void {
  const columns = db.prepare("PRAGMA table_info(widgets)").all() as { name: string }[];
  if (columns.some((column) => column.name === "widget_type")) {
    return;
  }
  db.exec(`
    ALTER TABLE widgets ADD COLUMN widget_type TEXT NOT NULL DEFAULT 'widget';
    ALTER TABLE widgets ADD COLUMN interactive INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE widgets ADD COLUMN owner TEXT;
    UPDATE widgets SET owner = created_by;
  `);
  const rows = db.prepare("SELECT id, layout_path FROM widgets").all() as {
    id: number;
    layout_path: string;
  }[];
  const setType = db.prepare("UPDATE widgets SET widget_type = ? WHERE id = ?");
  for (const row of rows) {
    setType.run(widgetTypeOf(row.layout_path), row.id);
  }
}

/** A stored widget, with what is needed to send it again. */
export interface StoredWidget extends WidgetInfo {
  html: string;
  publicData: string;
  chatData: string;
  inertData?: string;
}

interface WidgetRow {
  id: number;
  chat_id: number;
  thread_id: number | null;
  message_id: number;
  layout_path: string;
  html: string;
  width: number | null;
  height: number | null;
  caption: string | null;
  public_data: string;
  chat_data: string;
  inert_data: string | null;
  inert: number;
  sent_at: number;
  subscribed: number;
  widget_type: string;
  interactive: number;
  owner: string | null;
  created_by: string;
  created_at: number;
  updated_at: number;
  last_query_at: number | null;
}

function toWidget(row: WidgetRow): StoredWidget {
  return {
    id: row.id,
    chatId: row.chat_id,
    ...(row.thread_id !== null && { threadId: row.thread_id }),
    messageId: row.message_id,
    layoutPath: row.layout_path,
    html: row.html,
    ...(row.width !== null && { width: row.width }),
    ...(row.height !== null && { height: row.height }),
    ...(row.caption !== null && { caption: row.caption }),
    publicData: row.public_data,
    chatData: row.chat_data,
    ...(row.inert_data !== null && { inertData: row.inert_data }),
    inert: row.inert === 1,
    sentAt: row.sent_at,
    publicBytes: Buffer.byteLength(row.public_data, "utf8"),
    chatBytes: Buffer.byteLength(row.chat_data, "utf8"),
    type: row.widget_type,
    interactive: row.interactive === 1,
    stopped: row.subscribed === 0,
    createdBy: row.created_by,
    owner: row.owner ?? row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.last_query_at !== null && { lastQueryAt: row.last_query_at }),
  };
}

/** The session-facing view of a widget: no layout or data, only their sizes. */
export function widgetInfo(widget: StoredWidget): WidgetInfo {
  const { html: _html, publicData: _public, chatData: _chat, inertData: _inert, ...info } = widget;
  return info;
}

export class WidgetStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  add(
    widget: Omit<
      StoredWidget,
      "id" | "publicBytes" | "chatBytes" | "lastQueryAt" | "inert" | "stopped" | "owner"
    >,
  ): number {
    const result = this.#db
      .prepare(
        `INSERT INTO widgets (chat_id, thread_id, message_id, layout_path, html, width, height, caption,
                              public_data, chat_data, inert_data, sent_at, widget_type, interactive,
                              owner, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        widget.chatId,
        widget.threadId ?? null,
        widget.messageId,
        widget.layoutPath,
        widget.html,
        widget.width ?? null,
        widget.height ?? null,
        widget.caption ?? null,
        widget.publicData,
        widget.chatData,
        widget.inertData ?? null,
        widget.sentAt,
        widget.type,
        widget.interactive ? 1 : 0,
        widget.createdBy,
        widget.createdBy,
        widget.createdAt,
        widget.updatedAt,
      );
    return Number(result.lastInsertRowid);
  }

  /** A widget that has not been removed. */
  get(id: number): StoredWidget | undefined {
    const row = this.#db
      .prepare("SELECT * FROM widgets WHERE id = ? AND removed_at IS NULL")
      .get(id) as WidgetRow | undefined;
    return row === undefined ? undefined : toWidget(row);
  }

  /** The widget in a message, if the bot sent one there. */
  byMessage(chatId: number, messageId: number): StoredWidget | undefined {
    const row = this.#db
      .prepare(
        "SELECT * FROM widgets WHERE chat_id = ? AND message_id = ? AND removed_at IS NULL ORDER BY id DESC LIMIT 1",
      )
      .get(chatId, messageId) as WidgetRow | undefined;
    return row === undefined ? undefined : toWidget(row);
  }

  /** Widgets not removed, newest first; optionally in one chat. */
  list(chatId?: number): StoredWidget[] {
    const rows = (chatId === undefined
      ? this.#db.prepare("SELECT * FROM widgets WHERE removed_at IS NULL ORDER BY id DESC").all()
      : this.#db
          .prepare(
            "SELECT * FROM widgets WHERE chat_id = ? AND removed_at IS NULL ORDER BY id DESC",
          )
          .all(chatId)) as unknown as WidgetRow[];
    return rows.map(toWidget);
  }

  setData(id: number, data: { publicData?: string; chatData?: string }, at: number): void {
    if (data.publicData !== undefined) {
      this.#db
        .prepare("UPDATE widgets SET public_data = ?, updated_at = ? WHERE id = ?")
        .run(data.publicData, at, id);
    }
    if (data.chatData !== undefined) {
      this.#db
        .prepare("UPDATE widgets SET chat_data = ?, updated_at = ? WHERE id = ?")
        .run(data.chatData, at, id);
    }
  }

  /** A stopped widget stays inert while a session is attached, until resumed. */
  setStopped(id: number, stopped: boolean): void {
    this.#db.prepare("UPDATE widgets SET subscribed = ? WHERE id = ?").run(stopped ? 0 : 1, id);
  }

  /** The session that owns the widget from now on (after a take-over). */
  setOwner(id: number, owner: string): void {
    this.#db.prepare("UPDATE widgets SET owner = ? WHERE id = ?").run(owner, id);
  }

  /** After a resend: the widget lives in a new message. */
  moveTo(id: number, messageId: number, at: number): void {
    this.#db
      .prepare("UPDATE widgets SET message_id = ?, sent_at = ?, updated_at = ? WHERE id = ?")
      .run(messageId, at, at, id);
  }

  setInert(id: number, inert: boolean): void {
    this.#db.prepare("UPDATE widgets SET inert = ? WHERE id = ?").run(inert ? 1 : 0, id);
  }

  touchQuery(id: number, at: number): void {
    this.#db.prepare("UPDATE widgets SET last_query_at = ? WHERE id = ?").run(at, id);
  }

  remove(id: number, at: number): void {
    this.#db.prepare("UPDATE widgets SET removed_at = ? WHERE id = ?").run(at, id);
  }
}
