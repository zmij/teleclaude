import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);
var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/command-sdk/main.ts
import { createInterface } from "node:readline";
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
    const storage = /* @__PURE__ */ __name((op, args, scope) => call("storage", { op, ...args, ...scope !== void 0 && { scope } }), "storage");
    const appStorage = /* @__PURE__ */ __name((op, ns, args, options = {}) => call("appStorage", {
      op,
      ns,
      ...args,
      ...options.user !== void 0 && { user: options.user },
      ...options.chat !== void 0 && { chat: options.chat },
      ...options.thread !== void 0 && { thread: options.thread },
      ...options.chatInstance !== void 0 && { chatInstance: options.chatInstance }
    }), "appStorage");
    return {
      invocation,
      answer: /* @__PURE__ */ __name(async (body, status) => {
        await call("answer", {
          ...body !== void 0 && { body },
          ...status !== void 0 && { status }
        });
      }, "answer"),
      app: {
        storage: {
          get: /* @__PURE__ */ __name((ns, key, options) => appStorage("get", ns, { key }, options), "get"),
          set: /* @__PURE__ */ __name((ns, key, value, options) => appStorage("set", ns, { key, value }, options), "set"),
          delete: /* @__PURE__ */ __name((ns, key, options) => appStorage("delete", ns, { key }, options), "delete"),
          list: /* @__PURE__ */ __name((ns, options = {}) => {
            const { prefix, limit, ...whose } = options;
            return appStorage(
              "list",
              ns,
              { ...prefix !== void 0 && { prefix }, ...limit !== void 0 && { limit } },
              whose
            );
          }, "list"),
          incr: /* @__PURE__ */ __name((ns, key, by, options) => appStorage("incr", ns, { key, ...by !== void 0 && { by } }, options), "incr"),
          append: /* @__PURE__ */ __name((ns, key, value, options) => appStorage("append", ns, { key, value }, options), "append")
        },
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
        get: /* @__PURE__ */ __name((key, scope) => storage("get", { key }, scope), "get"),
        set: /* @__PURE__ */ __name((key, value, scope) => storage("set", { key, value }, scope), "set"),
        delete: /* @__PURE__ */ __name((key, scope) => storage("delete", { key }, scope), "delete"),
        list: /* @__PURE__ */ __name((options = {}) => {
          const { scope, ...rest } = options;
          return storage("list", rest, scope);
        }, "list"),
        incr: /* @__PURE__ */ __name((key, by, scope) => storage("incr", { key, ...by !== void 0 && { by } }, scope), "incr"),
        append: /* @__PURE__ */ __name((key, value, scope) => storage("append", { key, value }, scope), "append")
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
