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

// src/command-sdk/main.ts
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
        }), "push")
      },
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
        answer: /* @__PURE__ */ __name((results, options = {}) => call("inline", { op: "answer", results, ...options }), "answer")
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
  connect,
  dispatch,
  run
};
//# sourceMappingURL=command-sdk.mjs.map
