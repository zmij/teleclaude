import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CHAT_COLUMNS,
  ChatMigrations,
  configMentions,
  migratedTo,
  migrationNotice,
  migrationOfMessage,
  migrationPort,
  UNMOVED_CHAT_COLUMNS,
} from "./chat-migration.js";
import type { TgMessage } from "./routing.js";
import { MessageStore } from "./store.js";
import type { TelegramPort } from "./telegram.js";

const OLD = -4242;
const NEW = -1004242;

interface Column {
  name: string;
  type: string;
  notnull: number;
  dflt_value: unknown;
  pk: number;
}

describe("moving a chat's rows (rekeyChat)", () => {
  let dir: string;
  let file: string;
  let store: MessageStore;
  let db: DatabaseSync;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-migration-"));
    file = path.join(dir, "bot.sqlite");
    store = MessageStore.open(file);
    db = new DatabaseSync(file);
  });

  afterEach(async () => {
    db.close();
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  const columnsOf = (table: string) =>
    db.prepare(`PRAGMA table_info("${table}")`).all() as unknown as Column[];

  /** A row of `table` with `column` set to `chat` and every other required column filled. */
  function insert(table: string, column: string, chat: number, seed: number): void {
    const values: Record<string, unknown> = {};
    for (const c of columnsOf(table)) {
      if (c.name === column) {
        values[c.name] = chat;
      } else if (
        c.pk === 1 &&
        c.type === "INTEGER" &&
        columnsOf(table).filter((x) => x.pk > 0).length === 1
      ) {
        // The rowid: SQLite picks it.
      } else if (c.notnull === 1 || c.pk > 0) {
        values[c.name] = c.type === "INTEGER" ? seed : `v${seed}`;
      }
    }
    const names = Object.keys(values);
    db.prepare(
      `INSERT INTO "${table}" (${names.map((n) => `"${n}"`).join(", ")}) VALUES (${names.map(() => "?").join(", ")})`,
    ).run(...(Object.values(values) as (string | number)[]));
  }

  const countIn = (table: string, column: string, chat: number) =>
    (
      db.prepare(`SELECT COUNT(*) AS n FROM "${table}" WHERE "${column}" = ?`).get(chat) as {
        n: number;
      }
    ).n;

  it("moves the rows of every table keyed by a chat, and the JSON that names it", () => {
    for (const [index, { table, column }] of CHAT_COLUMNS.entries()) {
      insert(table, column, OLD, index + 1);
    }
    store.sessions.noteMade("identity-1", [`${OLD}:7`, `${OLD}1:7`]);
    db.prepare("INSERT INTO timers (id, setter, due, set_at, spec) VALUES (?, ?, ?, ?, ?)").run(
      "t1",
      "session:x",
      1,
      1,
      JSON.stringify({ do: { kind: "send", text: "hi", chatId: OLD }, note: `${OLD}` }),
    );
    db.prepare(
      "INSERT INTO identity_settings (identity, settings, updated_at) VALUES (?, ?, ?)",
    ).run("identity-1", JSON.stringify({ topicWatches: [{ chatId: OLD, threadId: 3 }] }), 1);

    const moved = store.moveChat(OLD, NEW);

    for (const { table, column } of CHAT_COLUMNS) {
      expect({ table, column, old: countIn(table, column, OLD) }).toEqual({
        table,
        column,
        old: 0,
      });
      expect({ table, column, new: countIn(table, column, NEW) }).toEqual({
        table,
        column,
        new: 1,
      });
    }
    expect(moved.messages).toBe(1);
    expect(store.sessions.madeBy(`${NEW}:7`)).toBe("identity-1");
    // Another chat whose id starts with the same digits is left alone.
    expect(store.sessions.madeBy(`${OLD}1:7`)).toBe("identity-1");
    const spec = JSON.parse(
      (db.prepare("SELECT spec FROM timers WHERE id = 't1'").get() as { spec: string }).spec,
    );
    expect(spec).toEqual({ do: { kind: "send", text: "hi", chatId: NEW }, note: `${OLD}` });
    expect(
      JSON.parse(
        (db.prepare("SELECT settings FROM identity_settings").get() as { settings: string })
          .settings,
      ),
    ).toEqual({ topicWatches: [{ chatId: NEW, threadId: 3 }] });

    // Again: nothing left to move.
    expect(store.moveChat(OLD, NEW)).toEqual({});
  });

  it("keeps the new chat's row where both have one under the same key", () => {
    db.prepare("INSERT INTO topics (chat_id, thread_id, name, updated_at) VALUES (?, ?, ?, 1)").run(
      NEW,
      1,
      "new",
    );
    db.prepare("INSERT INTO topics (chat_id, thread_id, name, updated_at) VALUES (?, ?, ?, 1)").run(
      OLD,
      1,
      "old",
    );
    db.prepare("INSERT INTO topics (chat_id, thread_id, name, updated_at) VALUES (?, ?, ?, 1)").run(
      OLD,
      2,
      "only old",
    );
    expect(store.moveChat(OLD, NEW)).toEqual({ topics: 1 });
    expect(
      db.prepare("SELECT chat_id, thread_id, name FROM topics ORDER BY thread_id").all(),
    ).toEqual([
      { chat_id: NEW, thread_id: 1, name: "new" },
      { chat_id: NEW, thread_id: 2, name: "only old" },
    ]);
  });

  it("moves apps' per-chat storage, topics included, and leaves other chats' and scopes' alone", () => {
    const put = (scopeKey: string, key: string, value: string) =>
      db
        .prepare(
          "INSERT INTO app_storage (app, ns, scope_key, key, value, bytes, updated_at) VALUES ('game', 'board', ?, ?, ?, 1, 1)",
        )
        .run(scopeKey, key, value);
    put(`c${OLD}`, "turn", '"old"');
    put(`c${OLD}/57`, "turn", '"old topic"');
    put(`c${OLD}`, "score", '"old score"');
    put(`c${NEW}`, "score", '"new score"');
    put(`c${OLD}9`, "turn", '"another chat"');
    put(String(-OLD), "turn", '"a person"');
    expect(store.moveChat(OLD, NEW)).toEqual({ app_storage: 2 });
    expect(
      db.prepare("SELECT scope_key, key, value FROM app_storage ORDER BY scope_key, key").all(),
    ).toEqual([
      { scope_key: String(-OLD), key: "turn", value: '"a person"' },
      { scope_key: `c${NEW}`, key: "score", value: '"new score"' },
      { scope_key: `c${NEW}`, key: "turn", value: '"old"' },
      { scope_key: `c${NEW}/57`, key: "turn", value: '"old topic"' },
      { scope_key: `c${OLD}9`, key: "turn", value: '"another chat"' },
    ]);
  });

  it("knows every column of the store that holds a chat id", () => {
    const listed = new Set(
      [...CHAT_COLUMNS, ...UNMOVED_CHAT_COLUMNS].map(({ table, column }) => `${table}.${column}`),
    );
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as {
      name: string;
    }[];
    const found = tables.flatMap(({ name }) =>
      columnsOf(name)
        .filter((c) => c.type === "INTEGER" && /(^|_)chat(_id)?$/.test(c.name))
        .map((c) => `${name}.${c.name}`),
    );
    expect(found.filter((column) => !listed.has(column))).toEqual([]);
  });
});

describe("a migration's report", () => {
  const chat = (id: number) => ({ id, type: "group" as const, title: "Family" });

  it("reads both service messages", () => {
    const base = { message_id: 1, date: 1 };
    expect(
      migrationOfMessage({ ...base, chat: chat(OLD), migrate_to_chat_id: NEW } as TgMessage),
    ).toEqual({ from: OLD, to: NEW });
    expect(
      migrationOfMessage({ ...base, chat: chat(NEW), migrate_from_chat_id: OLD } as TgMessage),
    ).toEqual({ from: OLD, to: NEW });
    expect(
      migrationOfMessage({ ...base, chat: chat(OLD), text: "hi" } as TgMessage),
    ).toBeUndefined();
  });

  it("reads Telegram's error for a send to the old id", () => {
    expect(migratedTo({ error_code: 400, parameters: { migrate_to_chat_id: NEW } })).toBe(NEW);
    expect(migratedTo({ error_code: 400, description: "chat not found" })).toBeUndefined();
    expect(migratedTo(new Error("network"))).toBeUndefined();
  });

  it("lists the config entries that name the old id", () => {
    const config = {
      name: "bot",
      ownerId: 1,
      allowedChats: new Set([OLD, -100]),
      sandboxes: { profiles: new Map([["kids", { chats: [-7, OLD] }]]) },
      watches: [{ chatId: String(OLD), threadId: 2 }],
      dms: { users: new Map([[OLD, { route: "x" }]]) },
    };
    expect(configMentions(config, OLD)).toEqual([
      "allowed-chats",
      "sandboxes.profiles.kids.chats[1]",
      "watches[0].chat-id",
      "dms.users[-4242]",
    ]);
    expect(configMentions(config, -999)).toEqual([]);
    const text = migrationNotice({ from: OLD, to: NEW }, "Family", { messages: 3 }, [
      "allowed-chats",
    ]);
    expect(text).toContain(`The group “Family” became a supergroup`);
    expect(text).toContain("• allowed-chats");
  });
});

describe("handling a migration once", () => {
  it("moves and tells the owner once per pair, however many times it is reported", async () => {
    const move = vi.fn(() => ({ messages: 2 }));
    const told: string[] = [];
    const migrations = new ChatMigrations({
      move,
      title: () => "Family",
      configMentions: () => [],
      tellOwner: async (text) => {
        told.push(text);
      },
      log: () => {},
    });
    await Promise.all([
      migrations.handle({ from: OLD, to: NEW }),
      migrations.handle({ from: OLD, to: NEW }, "Family"),
    ]);
    await migrations.handle({ from: OLD, to: NEW });
    expect(move).toHaveBeenCalledTimes(1);
    expect(told).toHaveLength(1);
    expect(migrations.movedTo(OLD)).toBe(NEW);
  });
});

describe("a send to a group that became a supergroup", () => {
  it("is tried once more to the new id, after the move", async () => {
    const calls: { method: string; chat: unknown }[] = [];
    const upgraded = Object.assign(new Error("Bad Request: group chat was upgraded"), {
      error_code: 400,
      parameters: { migrate_to_chat_id: NEW },
    });
    const port = {
      async send(chatId: number) {
        calls.push({ method: "send", chat: chatId });
        if (chatId === OLD) {
          throw upgraded;
        }
        return [5];
      },
      async callApi(method: string, params: Record<string, unknown>) {
        calls.push({ method, chat: params.chat_id });
        if (params.chat_id === OLD) {
          throw upgraded;
        }
        return true;
      },
    } as unknown as TelegramPort;
    const seen: unknown[] = [];
    const wrapped = migrationPort(port, async (migration) => {
      seen.push(migration);
    });
    expect(await wrapped.send(OLD, "hi")).toEqual([5]);
    expect(await wrapped.callApi("pinChatMessage", { chat_id: OLD, message_id: 3 })).toBe(true);
    expect(calls).toEqual([
      { method: "send", chat: OLD },
      { method: "send", chat: NEW },
      { method: "pinChatMessage", chat: OLD },
      { method: "pinChatMessage", chat: NEW },
    ]);
    expect(seen).toEqual([
      { from: OLD, to: NEW },
      { from: OLD, to: NEW },
    ]);
    // Other errors go as they came.
    await expect(wrapped.send(-1, "x")).resolves.toEqual([5]);
  });
});
