import type { DatabaseSync } from "node:sqlite";
import type { TgMessage } from "./routing.js";
import type { TelegramPort } from "./telegram.js";

/**
 * A group's migration to a supergroup (#438). Telegram gives a basic group a
 * new `-100…` id when it becomes a supergroup (topics turned on, say): the old
 * chat gets a service message with `migrate_to_chat_id`, the new one a service
 * message with `migrate_from_chat_id`, and a send to the old id fails with a
 * 400 whose parameters carry `migrate_to_chat_id`.
 *
 * Whichever comes first moves the store's rows of the old chat to the new id
 * (one transaction, {@link rekeyChat}) and tells the owner, once, which config
 * entries still name the old id; the config is never rewritten. A send that
 * failed is tried once more to the new id ({@link migrationPort}). Nothing
 * about the old id is kept after the move.
 */

/** An old chat id and the supergroup's new one. */
export interface ChatMigration {
  from: number;
  to: number;
}

function chatId(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value !== 0
    ? value
    : undefined;
}

/** The migration a service message reports, if it is one. */
export function migrationOfMessage(message: TgMessage): ChatMigration | undefined {
  const to = chatId(message.migrate_to_chat_id);
  if (to !== undefined) {
    return { from: message.chat.id, to };
  }
  const from = chatId(message.migrate_from_chat_id);
  return from === undefined ? undefined : { from, to: message.chat.id };
}

/** The new id a send error names: Telegram's 400 for a group that became a supergroup. */
export function migratedTo(error: unknown): number | undefined {
  const record = (error ?? {}) as {
    error_code?: unknown;
    parameters?: { migrate_to_chat_id?: unknown };
  };
  return record.error_code === 400 ? chatId(record.parameters?.migrate_to_chat_id) : undefined;
}

/**
 * The store's columns that hold a chat id, rekeyed by a migration. `keyed`:
 * the column is part of a unique key, so a row the new chat already has wins
 * and the old one is dropped.
 */
export const CHAT_COLUMNS: readonly { table: string; column: string; keyed?: true }[] = [
  { table: "messages", column: "chat_id" },
  { table: "polls", column: "chat_id" },
  { table: "reactions", column: "chat_id" },
  { table: "reaction_counts", column: "chat_id", keyed: true },
  { table: "reaction_subscriptions", column: "chat_id", keyed: true },
  { table: "topics", column: "chat_id", keyed: true },
  { table: "buttons", column: "chat_id" },
  { table: "button_presses", column: "chat_id" },
  { table: "bot_membership", column: "chat_id", keyed: true },
  { table: "member_events", column: "chat_id" },
  { table: "member_watches", column: "chat_id", keyed: true },
  { table: "admin_actions", column: "chat_id" },
  { table: "admin_actions", column: "confirm_chat" },
  { table: "all_watches", column: "chat_id", keyed: true },
  { table: "access_requests", column: "last_chat_id" },
  { table: "boosts", column: "chat_id", keyed: true },
  { table: "dialogs", column: "chat_id" },
  { table: "dialog_messages", column: "chat_id", keyed: true },
  { table: "dm_topics", column: "chat_id", keyed: true },
  { table: "fan_outs", column: "chat_id" },
  { table: "join_requests", column: "chat_id", keyed: true },
  { table: "moved_messages", column: "chat_id", keyed: true },
  { table: "one_shot_links", column: "chat_id" },
  { table: "one_shot_links", column: "sent_chat_id" },
  { table: "restart_notes", column: "chat_id" },
  { table: "welcomes", column: "chat_id", keyed: true },
  { table: "welcome_messages", column: "chat_id", keyed: true },
  { table: "widgets", column: "chat_id" },
  // Where a Telegram launch opened an app from: its server code posts there.
  { table: "app_sessions", column: "chat_id" },
  // The chat an app's link was posted in: launches from it open the app from there.
  { table: "app_chat_links", column: "chat_id" },
];

/**
 * Chat columns left as they are: `usage_daily` (and `image_usage_daily`) is the record of where tokens
 * went on past days (merging its rows into the new chat's would add up
 * counts under a key that did not exist then). Secretary mode's business
 * chats (and the chats an envoy backfill read) are private chats of the owner's account, never
 * groups: no group migration moves them.
 */
export const UNMOVED_CHAT_COLUMNS: readonly { table: string; column: string }[] = [
  { table: "usage_daily", column: "chat_id" },
  { table: "image_usage_daily", column: "chat_id" },
  { table: "business_connections", column: "user_chat_id" },
  { table: "business_messages", column: "chat_id" },
  { table: "business_message_edits", column: "chat_id" },
  { table: "envoy_backfilled", column: "chat_id" },
];

/** JSON columns whose values may name a chat (a timer's action, a session's topic watches). */
export const CHAT_JSON_COLUMNS: readonly { table: string; key: string; column: string }[] = [
  { table: "timers", key: "id", column: "spec" },
  { table: "identity_settings", key: "identity", column: "settings" },
];

/** A copy of a JSON value with every number equal to `from` made `to`, or undefined when none is. */
function replaceNumber(value: unknown, from: number, to: number): unknown {
  if (value === from) {
    return to;
  }
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((item) => {
      const replaced = replaceNumber(item, from, to);
      changed ||= replaced !== undefined;
      return replaced ?? item;
    });
    return changed ? next : undefined;
  }
  if (value !== null && typeof value === "object") {
    let changed = false;
    const next: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      const replaced = replaceNumber(item, from, to);
      changed ||= replaced !== undefined;
      next[key] = replaced ?? item;
    }
    return changed ? next : undefined;
  }
  return undefined;
}

/**
 * Moves the rows of chat `from` to chat `to`, in one transaction, and returns
 * how many rows moved per table (tables with none left out). Where the new
 * chat already has a row under the same key, the new chat's row is kept.
 * Moving the same pair again moves nothing.
 */
export function rekeyChat(db: DatabaseSync, from: number, to: number): Record<string, number> {
  const moved: Record<string, number> = {};
  const count = (table: string, changes: number | bigint): void => {
    if (Number(changes) > 0) {
      moved[table] = (moved[table] ?? 0) + Number(changes);
    }
  };
  if (from === to) {
    return moved;
  }
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const { table, column, keyed } of CHAT_COLUMNS) {
      const update = db
        .prepare(`UPDATE OR IGNORE "${table}" SET "${column}" = ? WHERE "${column}" = ?`)
        .run(to, from);
      count(table, update.changes);
      if (keyed) {
        // What the new chat already had: the old chat's duplicates go.
        db.prepare(`DELETE FROM "${table}" WHERE "${column}" = ?`).run(from);
      }
    }
    // Who made a message: keyed `<chat>:<message>`.
    const prefix = `${from}:`;
    const made = db
      .prepare("UPDATE OR IGNORE made_by SET key = ? || substr(key, ?) WHERE substr(key, 1, ?) = ?")
      .run(`${to}:`, prefix.length + 1, prefix.length, prefix);
    count("made_by", made.changes);
    db.prepare("DELETE FROM made_by WHERE substr(key, 1, ?) = ?").run(prefix.length, prefix);
    // Apps' per-chat storage: scope keys `c<chat>` and `c<chat>/<topic>` (chatScopeKey).
    const scope = `c${from}`;
    const inChat = "(scope_key = ? OR substr(scope_key, 1, ?) = ?)";
    const kept = db
      .prepare(
        `UPDATE OR IGNORE app_storage SET scope_key = ? || substr(scope_key, ?) WHERE ${inChat}`,
      )
      .run(`c${to}`, scope.length + 1, scope, scope.length + 1, `${scope}/`);
    count("app_storage", kept.changes);
    db.prepare(`DELETE FROM app_storage WHERE ${inChat}`).run(scope, scope.length + 1, `${scope}/`);
    for (const { table, key, column } of CHAT_JSON_COLUMNS) {
      const rows = db
        .prepare(`SELECT "${key}" AS k, "${column}" AS v FROM "${table}" WHERE "${column}" LIKE ?`)
        .all(`%${from}%`) as { k: string; v: string }[];
      const write = db.prepare(`UPDATE "${table}" SET "${column}" = ? WHERE "${key}" = ?`);
      for (const row of rows) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(row.v);
        } catch {
          continue;
        }
        const replaced = replaceNumber(parsed, from, to);
        if (replaced !== undefined) {
          count(table, write.run(JSON.stringify(replaced), row.k).changes);
        }
      }
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return moved;
}

/** The title the store last saw for either chat, if any. */
export function storedChatTitle(db: DatabaseSync, ...chats: number[]): string | undefined {
  for (const chat of chats) {
    const membership = db
      .prepare("SELECT title FROM bot_membership WHERE chat_id = ? AND title IS NOT NULL")
      .get(chat) as { title: string } | undefined;
    if (membership !== undefined) {
      return membership.title;
    }
    const message = db
      .prepare(
        "SELECT chat_title FROM messages WHERE chat_id = ? AND chat_title IS NOT NULL ORDER BY id DESC LIMIT 1",
      )
      .get(chat) as { chat_title: string } | undefined;
    if (message !== undefined) {
      return message.chat_title;
    }
  }
  return undefined;
}

function kebab(key: string): string {
  return key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/**
 * Where a parsed config names a chat id: each place as a path of its keys
 * (in the config's kebab-case), such as `sandboxes.kids.chats[0]`. A walk
 * over plain objects, arrays, maps and sets; anything else is left alone.
 */
export function configMentions(config: unknown, id: number): string[] {
  const found: string[] = [];
  const seen = new Set<unknown>();
  const walk = (value: unknown, path: string): void => {
    if (value === id || (typeof value === "string" && value.trim() === String(id))) {
      found.push(path || "(top)");
      return;
    }
    if (value === null || typeof value !== "object" || seen.has(value)) {
      return;
    }
    seen.add(value);
    if (Array.isArray(value)) {
      for (const [index, item] of value.entries()) {
        walk(item, `${path}[${index}]`);
      }
    } else if (value instanceof Map) {
      for (const [key, item] of value) {
        if (key === id) {
          found.push(`${path}[${String(key)}]`);
        }
        walk(item, path === "" ? String(key) : `${path}.${String(key)}`);
      }
    } else if (value instanceof Set) {
      if (value.has(id)) {
        found.push(path);
      }
      for (const item of value) {
        if (item !== null && typeof item === "object") {
          walk(item, `${path}[]`);
        }
      }
    } else if (Object.getPrototypeOf(value) === Object.prototype) {
      for (const [key, item] of Object.entries(value)) {
        walk(item, path === "" ? kebab(key) : `${path}.${kebab(key)}`);
      }
    }
  };
  walk(config, "");
  return found;
}

/** The owner's notice about a migration. */
export function migrationNotice(
  migration: ChatMigration,
  title: string | undefined,
  moved: Record<string, number>,
  mentions: readonly string[],
): string {
  const name = title === undefined ? "A group" : `The group “${title}”`;
  const rows = Object.values(moved).reduce((sum, n) => sum + n, 0);
  const lines = [
    `${name} became a supergroup: its chat id changed from ${migration.from} to ${migration.to}.`,
    rows > 0
      ? `What the bot kept of it (history, polls, watches and the rest) moved to the new id.`
      : "The bot had nothing stored for it.",
  ];
  if (mentions.length > 0) {
    lines.push(
      "",
      `The bot's config still names the old id; change it to ${migration.to} there:`,
      ...mentions.map((where) => `• ${where}`),
    );
  }
  return lines.join("\n");
}

/**
 * A port whose sends to a chat that became a supergroup call `migrated` (the
 * move, once per pair) and are tried once more to the new id.
 */
export function migrationPort(
  port: TelegramPort,
  migrated: (migration: ChatMigration) => Promise<void>,
): TelegramPort {
  /** Runs `go` with the chat; on the migration error, once more with the new one. */
  async function retried<R>(chat: unknown, go: (chat: number | undefined) => Promise<R>) {
    try {
      return await go(undefined);
    } catch (error) {
      const to = migratedTo(error);
      if (to === undefined || typeof chat !== "number" || chat === to) {
        throw error;
      }
      await migrated({ from: chat, to });
      return go(to);
    }
  }
  type Method = (...args: unknown[]) => Promise<unknown>;
  /** The chat a method's call names: its first argument, or its parameters' `chat_id`. */
  const byFirst = new Set(["send", "sendMedia", "sendPhotoFile", "sendTyping"]);
  const byParams = new Set(["sendPoll", "callApi", "callApiWithFiles"]);
  return new Proxy(port, {
    get(target, property) {
      const value = Reflect.get(target, property, target) as unknown;
      if (typeof value !== "function") {
        return value;
      }
      const method = (value as Method).bind(target);
      if (typeof property === "string" && byFirst.has(property)) {
        return (...args: unknown[]) =>
          retried(args[0], (to) => method(...(to === undefined ? args : [to, ...args.slice(1)])));
      }
      if (typeof property === "string" && byParams.has(property)) {
        const at = property === "sendPoll" ? 0 : 1;
        return (...args: unknown[]) => {
          const params = args[at] as Record<string, unknown> | undefined;
          return retried(params?.chat_id, (to) => {
            if (to === undefined) {
              return method(...args);
            }
            const next = [...args];
            next[at] = { ...params, chat_id: to };
            return method(...next);
          });
        };
      }
      return method;
    },
  });
}

/**
 * Handles each migration once: the two service messages and a failed send
 * may all report the same one. The store's move is idempotent anyway; the
 * set keeps the owner's notice to one. Held in memory only: after a restart a
 * late report moves nothing and tells the owner again, which is harmless.
 */
export class ChatMigrations {
  /** Old chat id → new, for the migrations handled since the switchboard started. */
  readonly #handled = new Map<number, number>();
  readonly #deps: ChatMigrationDeps;

  constructor(deps: ChatMigrationDeps) {
    this.#deps = deps;
  }

  /**
   * The new id of a chat whose migration was handled: a send retried to it is
   * recorded there, not under the old id the caller named.
   */
  movedTo(from: number): number | undefined {
    return this.#handled.get(from);
  }

  /** Moves the chat's rows and tells the owner, the first time this pair is seen. */
  async handle(migration: ChatMigration, title?: string): Promise<void> {
    if (this.#handled.get(migration.from) === migration.to || migration.from === migration.to) {
      return;
    }
    const deps = this.#deps;
    const name = title ?? deps.title(migration);
    // Marked before the move, so a second report while the notice goes is not a second notice;
    // a failed move is unmarked, so the next report tries again.
    this.#handled.set(migration.from, migration.to);
    let moved: Record<string, number>;
    try {
      moved = deps.move(migration);
    } catch (error) {
      this.#handled.delete(migration.from);
      throw error;
    }
    deps.log(
      `chat ${migration.from} became supergroup ${migration.to}: moved ${JSON.stringify(moved)}`,
    );
    try {
      await deps.tellOwner(
        migrationNotice(migration, name, moved, deps.configMentions(migration.from)),
      );
    } catch (error) {
      deps.log(
        `telling the owner about chat ${migration.from}'s migration failed: ${(error as Error).message}`,
      );
    }
  }
}

export interface ChatMigrationDeps {
  move: (migration: ChatMigration) => Record<string, number>;
  title: (migration: ChatMigration) => string | undefined;
  configMentions: (id: number) => string[];
  tellOwner: (text: string) => Promise<void>;
  log: (line: string) => void;
}
