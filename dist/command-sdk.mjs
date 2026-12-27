import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);
var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/command-sdk/main.ts
import { createInterface } from "node:readline";

// src/command-sdk/data.ts
import { mkdirSync } from "node:fs";
import path from "node:path";
var DATA_FILE = "data.sqlite";
function openDatabase(stateDir) {
  mkdirSync(stateDir, { recursive: true, mode: 448 });
  const { DatabaseSync: Database } = process.getBuiltinModule(
    "node:sqlite"
  );
  const db = new Database(path.join(stateDir, DATA_FILE));
  db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;");
  return db;
}
__name(openDatabase, "openDatabase");
var KV_SCHEMA = `
  CREATE TABLE IF NOT EXISTS kv (
    ns          TEXT    NOT NULL,
    key         TEXT    NOT NULL,
    value       TEXT    NOT NULL,
    updated_at  INTEGER NOT NULL,
    PRIMARY KEY (ns, key)
  );
`;
function kvOf(db, ns) {
  if (typeof ns !== "string" || ns === "") {
    throw new Error("a kv namespace is a non-empty string");
  }
  db.exec(KV_SCHEMA);
  const read = /* @__PURE__ */ __name((key) => db.prepare("SELECT value FROM kv WHERE ns = ? AND key = ?").get(ns, checkKey(key))?.value, "read");
  const write = /* @__PURE__ */ __name((key, value) => {
    if (value === void 0) {
      throw new Error("a kv value is any JSON value, not undefined");
    }
    db.prepare(
      `INSERT INTO kv (ns, key, value, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (ns, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(ns, checkKey(key), JSON.stringify(value), Date.now());
  }, "write");
  const update = /* @__PURE__ */ __name((key, change) => {
    db.exec("BEGIN IMMEDIATE");
    try {
      const text = read(key);
      const [next, result] = change(text === void 0 ? void 0 : JSON.parse(text));
      write(key, next);
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }, "update");
  return {
    ns,
    get: /* @__PURE__ */ __name((key) => {
      const text = read(key);
      return text === void 0 ? void 0 : JSON.parse(text);
    }, "get"),
    set: write,
    delete: /* @__PURE__ */ __name((key) => Number(db.prepare("DELETE FROM kv WHERE ns = ? AND key = ?").run(ns, checkKey(key)).changes) > 0, "delete"),
    list: /* @__PURE__ */ __name((options = {}) => {
      const prefix = options.prefix ?? "";
      const limit = options.limit ?? -1;
      const rows = db.prepare(
        `SELECT key, value FROM kv WHERE ns = ? AND substr(key, 1, ?) = ?
           ORDER BY key LIMIT ?`
      ).all(ns, prefix.length, prefix, limit);
      return rows.map((row) => ({ key: row.key, value: JSON.parse(row.value) }));
    }, "list"),
    incr: /* @__PURE__ */ __name((key, by = 1) => update(key, (current) => {
      const start = current ?? 0;
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(by)) {
        throw new Error(`${key} doesn't hold an integer (or by isn't one)`);
      }
      const value = start + by;
      return [value, value];
    }), "incr"),
    append: /* @__PURE__ */ __name((key, value) => update(key, (current) => {
      const list = current ?? [];
      if (!Array.isArray(list)) {
        throw new Error(`${key} doesn't hold a list`);
      }
      const next = [...list, value === void 0 ? null : value];
      return [next, next.length];
    }), "append")
  };
}
__name(kvOf, "kvOf");
function checkKey(key) {
  if (typeof key !== "string" || key === "") {
    throw new Error("a kv key is a non-empty string");
  }
  return key;
}
__name(checkKey, "checkKey");

// src/command-sdk/rooms.ts
var ROOM_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
var RoomError = class extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
  code;
  static {
    __name(this, "RoomError");
  }
  name = "RoomError";
  get status() {
    return this.code === "no_room" ? 404 : this.code === "not_member" ? 403 : this.code === "exists" ? 422 : 400;
  }
};
var SCHEMA = `
  CREATE TABLE IF NOT EXISTS tc_rooms (
    name        TEXT    PRIMARY KEY,
    meta        TEXT,
    expires_at  INTEGER,
    created_at  INTEGER NOT NULL,
    created_by  INTEGER
  );
  CREATE TABLE IF NOT EXISTS tc_room_members (
    room      TEXT    NOT NULL,
    user      INTEGER NOT NULL,
    added_at  INTEGER NOT NULL,
    PRIMARY KEY (room, user)
  );
`;
var UNITS = { s: 1e3, m: 6e4, h: 36e5, d: 864e5 };
function durationMs(value) {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) {
      throw new RoomError("bad_request", "expires must be a positive duration");
    }
    return value;
  }
  const match = /^(\d+)([smhd])$/.exec(value);
  if (match === null) {
    throw new RoomError("bad_request", 'expires must be a duration such as "30m", "2h" or "7d"');
  }
  return Number(match[1]) * UNITS[match[2]];
}
__name(durationMs, "durationMs");
function checkName(name) {
  if (typeof name !== "string" || !ROOM_NAME.test(name)) {
    throw new RoomError(
      "bad_request",
      "a room's name is 1-64 of a-z, 0-9 and -, starting with a letter or digit"
    );
  }
  return name;
}
__name(checkName, "checkName");
function checkUsers(users) {
  if (!Array.isArray(users) || users.some((user) => !Number.isSafeInteger(user) || user <= 0)) {
    throw new RoomError("bad_request", "members are Telegram user ids");
  }
  return [...new Set(users)];
}
__name(checkUsers, "checkUsers");
function presenceOf(connections) {
  const byGroup = /* @__PURE__ */ new Map();
  for (const connection of connections) {
    let people = byGroup.get(connection.group);
    if (people === void 0) {
      people = /* @__PURE__ */ new Map();
      byGroup.set(connection.group, people);
    }
    const seen = people.get(connection.user);
    if (seen === void 0) {
      people.set(connection.user, {
        user: connection.user,
        conns: [connection.conn],
        since: connection.since
      });
    } else {
      seen.conns.push(connection.conn);
      seen.since = Math.min(seen.since, connection.since);
    }
  }
  return (group) => [...byGroup.get(group)?.values() ?? []];
}
__name(presenceOf, "presenceOf");
function roomsOf(host) {
  const now = host.now ?? Date.now;
  let ready;
  const db = /* @__PURE__ */ __name(() => {
    const database = host.db();
    if (ready !== database) {
      database.exec(SCHEMA);
      ready = database;
    }
    return database;
  }, "db");
  const sweep = /* @__PURE__ */ __name(() => {
    const database = db();
    const expired = database.prepare("SELECT name FROM tc_rooms WHERE expires_at IS NOT NULL AND expires_at <= ?").all(now()).map((row) => row.name);
    for (const name of expired) {
      drop(name);
    }
    return expired;
  }, "sweep");
  const drop = /* @__PURE__ */ __name((name) => {
    const database = db();
    database.prepare("DELETE FROM tc_room_members WHERE room = ?").run(name);
    return Number(database.prepare("DELETE FROM tc_rooms WHERE name = ?").run(name).changes) > 0;
  }, "drop");
  const evictExpired = /* @__PURE__ */ __name(async () => {
    for (const name of sweep()) {
      await host.relay("evict", { group: name }).catch(() => void 0);
    }
  }, "evictExpired");
  const read = /* @__PURE__ */ __name((name) => {
    const database = db();
    const row = database.prepare("SELECT * FROM tc_rooms WHERE name = ?").get(name);
    if (row === void 0 || row.expires_at !== null && row.expires_at <= now()) {
      return void 0;
    }
    const members = database.prepare("SELECT user FROM tc_room_members WHERE room = ? ORDER BY added_at, user").all(name).map((member) => Number(member.user));
    return {
      name: row.name,
      members,
      meta: row.meta === null ? null : JSON.parse(row.meta),
      expires: row.expires_at === null ? null : Number(row.expires_at),
      createdAt: Number(row.created_at),
      createdBy: row.created_by === null ? null : Number(row.created_by)
    };
  }, "read");
  const need = /* @__PURE__ */ __name((name) => {
    const room = read(checkName(name));
    if (room === void 0) {
      throw new RoomError("no_room", `there is no room ${name}`);
    }
    return room;
  }, "need");
  const expiryOf = /* @__PURE__ */ __name((expires) => expires === void 0 || expires === null ? null : now() + durationMs(expires), "expiryOf");
  const connected = /* @__PURE__ */ __name(async (group) => {
    const answer = await host.relay("connections", group === void 0 ? {} : { group });
    return presenceOf(answer.connections);
  }, "connected");
  const inTransaction = /* @__PURE__ */ __name((fn) => {
    const database = db();
    database.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      database.exec("COMMIT");
      return result;
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    }
  }, "inTransaction");
  const rooms = {
    create(name, options = {}) {
      checkName(name);
      const members = checkUsers(options.members ?? []);
      const expires = expiryOf(options.expires);
      const meta = options.meta === void 0 ? null : JSON.stringify(options.meta);
      sweep();
      return inTransaction(() => {
        const database = db();
        if (database.prepare("SELECT 1 FROM tc_rooms WHERE name = ?").get(name) !== void 0) {
          throw new RoomError("exists", `there is a room ${name} already`);
        }
        const at = now();
        database.prepare(
          "INSERT INTO tc_rooms (name, meta, expires_at, created_at, created_by) VALUES (?, ?, ?, ?, ?)"
        ).run(name, meta, expires, at, host.user() ?? null);
        const insert = database.prepare(
          "INSERT OR IGNORE INTO tc_room_members (room, user, added_at) VALUES (?, ?, ?)"
        );
        for (const user of members) {
          insert.run(name, user, at);
        }
        return read(name);
      });
    },
    async add(name, users) {
      const list = checkUsers(users);
      need(name);
      const insert = db().prepare(
        "INSERT OR IGNORE INTO tc_room_members (room, user, added_at) VALUES (?, ?, ?)"
      );
      for (const user of list) {
        insert.run(name, user, now());
      }
      return need(name);
    },
    async remove(name, users) {
      const list = checkUsers(users);
      need(name);
      const remove = db().prepare("DELETE FROM tc_room_members WHERE room = ? AND user = ?");
      for (const user of list) {
        remove.run(name, user);
      }
      for (const user of list) {
        await host.relay("evict", { group: name, user });
      }
      return need(name);
    },
    async get(name) {
      await evictExpired();
      const room = read(checkName(name));
      if (room === void 0) {
        return void 0;
      }
      return { ...room, connected: (await connected(name))(name) };
    },
    async list() {
      await evictExpired();
      const names = db().prepare("SELECT name FROM tc_rooms ORDER BY created_at, name").all().map((row) => row.name);
      const presence = await connected();
      return names.map((name) => read(name)).filter((room) => room !== void 0).map((room) => ({ ...room, connected: presence(room.name) }));
    },
    async mine(user) {
      const who = user ?? host.user();
      if (who === void 0) {
        return [];
      }
      await evictExpired();
      const names = db().prepare(
        "SELECT m.room AS name FROM tc_room_members m JOIN tc_rooms r ON r.name = m.room WHERE m.user = ? ORDER BY r.created_at, m.room"
      ).all(who).map((row) => row.name);
      if (names.length === 0) {
        return [];
      }
      const presence = await connected();
      return names.map((name) => read(name)).filter((room) => room !== void 0).map((room) => ({ ...room, connected: presence(room.name) }));
    },
    update(name, change) {
      need(name);
      const database = db();
      if (change.meta !== void 0) {
        database.prepare("UPDATE tc_rooms SET meta = ? WHERE name = ?").run(JSON.stringify(change.meta), name);
      }
      if (change.expires !== void 0) {
        database.prepare("UPDATE tc_rooms SET expires_at = ? WHERE name = ?").run(expiryOf(change.expires), name);
      }
      return need(name);
    },
    async send(name, data, target = {}) {
      need(name);
      const answer = await host.relay("send", {
        group: name,
        data,
        ...target.to !== void 0 && { user: target.to },
        ...target.conn !== void 0 && { conn: target.conn }
      });
      return answer.delivered;
    },
    async close(name) {
      checkName(name);
      const dropped = drop(name);
      await host.relay("evict", { group: name });
      return dropped;
    },
    async join(name) {
      try {
        await evictExpired();
        const room = need(name);
        const user = host.user();
        if (user === void 0 || !room.members.includes(user)) {
          throw new RoomError("not_member", `you are not in ${name}`);
        }
        const issued = await host.relay("admit", { group: name });
        return {
          room: name,
          members: room.members,
          meta: room.meta,
          ticket: issued.ticket,
          expiresAt: issued.expiresAt
        };
      } catch (error) {
        if (error instanceof RoomError) {
          await host.answer({ error: { code: error.code, message: error.message } }, error.status);
          return void 0;
        }
        throw error;
      }
    },
    async serve() {
      const body = host.body();
      if (body?.op === "join") {
        return rooms.join(body.room);
      }
      if (body?.op === "mine") {
        return { rooms: await rooms.mine() };
      }
      await host.answer(
        { error: { code: "bad_request", message: 'op must be "join" or "mine"' } },
        400
      );
      return void 0;
    }
  };
  return rooms;
}
__name(roomsOf, "roomsOf");

// src/command-sdk/main.ts
function jobWire(job) {
  const { chat, thread, ...rest } = job;
  return {
    ...rest,
    ...chat !== void 0 && { chatId: chat },
    ...thread !== void 0 && { threadId: thread }
  };
}
__name(jobWire, "jobWire");
var CallFailed = class extends Error {
  static {
    __name(this, "CallFailed");
  }
  name = "CallFailed";
};
function connect(input = process.stdin, output = process.stdout) {
  const lines = createInterface({ input, crlfDelay: Number.POSITIVE_INFINITY });
  const waiting = /* @__PURE__ */ new Map();
  let next = 1;
  let closed = false;
  let database;
  const inFlight = /* @__PURE__ */ new Set();
  return new Promise((resolveClient, rejectClient) => {
    let invocation;
    lines.on("line", (line) => {
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        return;
      }
      if (invocation === void 0) {
        invocation = message;
        resolveClient(makeClient(invocation));
        return;
      }
      if (typeof message.id !== "number") {
        return;
      }
      const entry = waiting.get(message.id);
      if (entry === void 0) {
        return;
      }
      waiting.delete(message.id);
      if (message.ok === true) {
        entry.resolve(message.result);
      } else {
        entry.reject(new CallFailed(String(message.error ?? "the call failed")));
      }
    });
    lines.on("close", () => {
      closed = true;
      if (invocation === void 0) {
        rejectClient(new Error("no call came from the switchboard (is this run by teleclaude?)"));
      }
      for (const entry of waiting.values()) {
        entry.reject(new CallFailed("the switchboard closed the connection"));
      }
      waiting.clear();
    });
  });
  function call(name, args = {}) {
    if (closed) {
      return Promise.reject(new CallFailed("the client is closed"));
    }
    const id = next++;
    const pending = new Promise((resolve, reject) => {
      waiting.set(id, { resolve, reject });
      output.write(`${JSON.stringify({ id, call: name, args })}
`);
    });
    inFlight.add(pending);
    const forget = /* @__PURE__ */ __name(() => inFlight.delete(pending), "forget");
    pending.then(forget, forget);
    return pending;
  }
  __name(call, "call");
  function makeClient(invocation) {
    const db = /* @__PURE__ */ __name(() => {
      database ??= openDatabase(invocation.stateDir);
      return database;
    }, "db");
    const kv = /* @__PURE__ */ __name((ns = "default") => kvOf(db(), ns), "kv");
    const storage = /* @__PURE__ */ __name(async (scope, use) => use(kv(scope === "user" ? `user:${invocation.user.id}` : "command")), "storage");
    return {
      db,
      kv,
      invocation,
      answer: /* @__PURE__ */ __name(async (body, status) => {
        await call("answer", {
          ...body !== void 0 && { body },
          ...status !== void 0 && { status }
        });
      }, "answer"),
      app: {
        push: /* @__PURE__ */ __name((channel, type, data, options = {}) => call("appPush", {
          channel,
          type,
          ...data !== void 0 && { data },
          ...options.user !== void 0 && { user: options.user },
          ...options.access !== void 0 && { access: options.access }
        }), "push"),
        relay: relayOf(call)
      },
      rooms: roomsOf({
        db,
        user: /* @__PURE__ */ __name(() => invocation.user?.id, "user"),
        body: /* @__PURE__ */ __name(() => invocation.app?.body, "body"),
        relay: /* @__PURE__ */ __name((op, args) => call("relay", { op, ...args }), "relay"),
        answer: /* @__PURE__ */ __name(async (body, status) => {
          await call("answer", { body, status });
        }, "answer")
      }),
      send: /* @__PURE__ */ __name((text, options = {}) => call("send", { text, ...options }), "send"),
      reply: /* @__PURE__ */ __name((text, options = {}) => call("send", { text, ...options, reply: true }), "reply"),
      edit: /* @__PURE__ */ __name((message, options) => call("edit", { message, ...options }), "edit"),
      react: /* @__PURE__ */ __name(async (message, emoji) => {
        await call("react", { message, ...emoji !== void 0 && { emoji } });
      }, "react"),
      media: /* @__PURE__ */ __name((files, options = {}) => call("media", { files, ...options }), "media"),
      delete: /* @__PURE__ */ __name((messages) => call("delete", Array.isArray(messages) ? { messages } : { message: messages }), "delete"),
      history: /* @__PURE__ */ __name((last) => call("history", last === void 0 ? {} : { last }), "history"),
      push: /* @__PURE__ */ __name((to, task, options = {}) => call("push", { to, task, ...options }), "push"),
      storage: {
        get: /* @__PURE__ */ __name((key, scope) => storage(scope, (store) => {
          const value = store.get(key);
          if (value === void 0) {
            throw new CallFailed(`not_found: no key ${key}`);
          }
          return { value, found: true };
        }), "get"),
        set: /* @__PURE__ */ __name((key, value, scope) => storage(scope, (store) => {
          store.set(key, value);
          return {};
        }), "set"),
        delete: /* @__PURE__ */ __name((key, scope) => storage(scope, (store) => {
          store.delete(key);
          return {};
        }), "delete"),
        list: /* @__PURE__ */ __name((options = {}) => {
          const { scope, ...rest } = options;
          return storage(scope, (store) => ({ items: store.list(rest) }));
        }, "list"),
        incr: /* @__PURE__ */ __name((key, by, scope) => storage(scope, (store) => ({ value: store.incr(key, by) })), "incr"),
        append: /* @__PURE__ */ __name((key, value, scope) => storage(scope, (store) => ({ length: store.append(key, value) })), "append")
      },
      stickers: /* @__PURE__ */ __name((action) => call("stickers", action), "stickers"),
      owner: {
        send: /* @__PURE__ */ __name((text, options = {}) => call("send", { text, ...options, to: "owner" }), "send")
      },
      chatAction: /* @__PURE__ */ __name(async (action, options = {}) => {
        await call("chatAction", action === null ? { stop: true } : { action, ...options });
      }, "chatAction"),
      log: /* @__PURE__ */ __name(async (text) => {
        await call("log", { text });
      }, "log"),
      inline: {
        answer: /* @__PURE__ */ __name((results, options = {}) => call("inline", { op: "answer", results, ...options }), "answer"),
        editText: /* @__PURE__ */ __name(async (text, options = {}) => {
          await call("inline", { op: "editText", text, ...options });
        }, "editText"),
        editMarkup: /* @__PURE__ */ __name(async (buttons) => {
          await call("inline", { op: "editMarkup", buttons });
        }, "editMarkup")
      },
      pick: /* @__PURE__ */ __name(async (holder) => {
        await call("pick", { holder });
      }, "pick"),
      dialog: {
        start: /* @__PURE__ */ __name((options = {}) => call("dialog", { op: "start", ...options }), "start"),
        set: /* @__PURE__ */ __name(async (state) => {
          await call("dialog", { op: "set", state });
        }, "set"),
        end: /* @__PURE__ */ __name(() => call("dialog", { op: "end" }), "end")
      },
      restart: /* @__PURE__ */ __name(async (options = {}) => {
        await call("restart", options);
      }, "restart"),
      reloadConfig: /* @__PURE__ */ __name(() => call("reloadConfig"), "reloadConfig"),
      timers: {
        set: /* @__PURE__ */ __name((timer) => call("timer", { op: "set", timer }), "set"),
        list: /* @__PURE__ */ __name(() => call("timer", { op: "list" }), "list"),
        cancel: /* @__PURE__ */ __name((timer) => call("timer", { op: "cancel", ...timer }), "cancel")
      },
      jobs: {
        list: /* @__PURE__ */ __name(() => call("jobs", { op: "list" }), "list"),
        create: /* @__PURE__ */ __name((job) => call("jobs", { op: "create", job: jobWire(job) }), "create"),
        update: /* @__PURE__ */ __name((job) => call("jobs", { op: "update", job: jobWire(job) }), "update"),
        remove: /* @__PURE__ */ __name((name) => call("jobs", { op: "remove", name }), "remove")
      },
      call,
      settled: /* @__PURE__ */ __name(async () => {
        const errors = [];
        while (inFlight.size > 0) {
          for (const outcome of await Promise.allSettled([...inFlight])) {
            if (outcome.status === "rejected") {
              errors.push(outcome.reason);
            }
          }
        }
        return errors;
      }, "settled"),
      close: /* @__PURE__ */ __name(() => {
        closed = true;
        database?.close();
        database = void 0;
        lines.close();
        if ("unref" in input && typeof input.unref === "function") {
          input.unref();
        }
      }, "close")
    };
  }
  __name(makeClient, "makeClient");
}
__name(connect, "connect");
function relayOf(call) {
  const relay = /* @__PURE__ */ __name((op, options) => {
    const { to, ...rest } = options;
    return call("relay", { op, ...rest, ...to !== void 0 && { user: to } });
  }, "relay");
  return {
    admit: /* @__PURE__ */ __name((options) => relay("admit", options), "admit"),
    evict: /* @__PURE__ */ __name((options) => relay("evict", options), "evict"),
    connections: /* @__PURE__ */ __name((options = {}) => relay("connections", options), "connections"),
    send: /* @__PURE__ */ __name((options) => relay("send", options), "send")
  };
}
__name(relayOf, "relayOf");
var HANDLER_OF = {
  command: "command",
  button: "button",
  inline: "inline",
  "inline-chosen": "inlineChosen",
  pick: "pick",
  "dialog-message": "dialogMessage",
  "dialog-end": "dialogEnd",
  restarted: "restarted",
  job: "job",
  timer: "timer",
  "app-request": "appRequest"
};
async function dispatch(client, handler) {
  const chosen = typeof handler === "function" ? handler : handler[HANDLER_OF[client.invocation.kind] ?? "command"];
  if (chosen !== void 0) {
    const returned = await chosen(client);
    if (client.invocation.kind === "app-request" && returned !== void 0) {
      try {
        await client.answer(returned);
      } catch (error) {
        if (!/answered already/.test(error.message)) {
          throw error;
        }
      }
    }
  } else if (client.invocation.kind === "inline") {
    await client.inline.answer([]);
  }
}
__name(dispatch, "dispatch");
async function run(handler) {
  const client = await connect();
  try {
    await dispatch(client, handler);
  } catch (error) {
    process.exitCode = 1;
    process.stderr.write(`${error.stack ?? String(error)}
`);
  }
  for (const error of await client.settled()) {
    process.exitCode = 1;
    process.stderr.write(
      `a call the handler did not await failed: ${error.stack ?? String(error)}
`
    );
  }
  client.close();
}
__name(run, "run");
export {
  CallFailed,
  RoomError,
  connect,
  dispatch,
  run
};
//# sourceMappingURL=command-sdk.mjs.map
