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
        rejectClient(new Error("no call came from the sidecar (is this run by teleclaude?)"));
      }
      for (const entry of waiting.values()) {
        entry.reject(new CallFailed("the sidecar closed the connection"));
      }
      waiting.clear();
    });
  });
  function call(name, args = {}) {
    if (closed) {
      return Promise.reject(new CallFailed("the client is closed"));
    }
    const id = next++;
    return new Promise((resolve, reject) => {
      waiting.set(id, { resolve, reject });
      output.write(`${JSON.stringify({ id, call: name, args })}
`);
    });
  }
  __name(call, "call");
  function makeClient(invocation) {
    const storage = /* @__PURE__ */ __name((op, args, scope) => call("storage", { op, ...args, ...scope !== void 0 && { scope } }), "storage");
    return {
      invocation,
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
      call,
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
async function run(handler) {
  const client = await connect();
  try {
    await handler(client);
  } catch (error) {
    process.exitCode = 1;
    process.stderr.write(`${error.stack ?? String(error)}
`);
  } finally {
    client.close();
  }
}
__name(run, "run");
export {
  CallFailed,
  connect,
  run
};
//# sourceMappingURL=command-sdk.mjs.map
