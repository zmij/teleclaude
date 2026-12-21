/**
 * Client spans of a JSON-RPC conversation with a child process over its stdio (docs/observability.md#traces):
 * `codex app-server`, which the runner asks whether Codex makes images on a plan (and with what
 * token) and the custodian asks for a plan's limits. One span for the process, from its start to
 * its end (`codex app-server`), the child of the span current when it started; inside it one per
 * request (named by its method), from the request to its answer.
 *
 * Only method names, request ids, error codes and how it ended go on them: never the params, the
 * results (a token, an account), or an error's message.
 */
import type { Span, Tracer } from "./traces.js";

/** A child process spoken to in lines: what `spawnCodex` gives (src/bridge/budget.ts). */
export interface LineProcess {
  write(line: string): void;
  onLine(listener: (line: string) => void): void;
  /** Called once when it exits or can't start. */
  onExit(listener: (error?: Error) => void): void;
  kill(): void;
}

type Json = Record<string, unknown>;

function messageOf(line: string): Json | undefined {
  try {
    const value: unknown = JSON.parse(line);
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Json)
      : undefined;
  } catch {
    return undefined;
  }
}

/** A JSON-RPC id as a map key: numbers and strings apart. */
function idKey(id: unknown): string | undefined {
  return typeof id === "number" || typeof id === "string" ? `${typeof id}:${id}` : undefined;
}

/** An error's code, short and safe for a span: a JSON-RPC code, or a system error's. */
function codeOf(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | undefined)?.code;
  if (typeof code === "number" && Number.isInteger(code)) {
    return String(code);
  }
  return typeof code === "string" && /^[A-Za-z0-9_]{1,40}$/.test(code) ? code : undefined;
}

/** How many methods the process span lists, at most. */
const MAX_METHODS = 32;

/**
 * `start`, with each process it starts traced: the process's client span (`name`, with
 * `rpc.system` `jsonrpc`, the methods asked as `rpc.methods`, how many requests and how it ended)
 * and a client span per request (`rpc.method`, `rpc.jsonrpc.request_id`; an error answer's
 * `rpc.jsonrpc.error_code` as `error.type`; a request the process ended or was killed before
 * answering, `ended`). Not tracing: `start` itself.
 */
export function tracedLineProcess<A extends unknown[]>(
  tracer: Tracer,
  start: (...args: A) => LineProcess,
  name: string,
): (...args: A) => LineProcess {
  if (!tracer.enabled) {
    return start;
  }
  return (...args) => {
    const child = start(...args);
    const span = tracer.start(name, {
      kind: "client",
      attributes: { "rpc.system": "jsonrpc", "teleclaude.process": name },
    });
    const pending = new Map<string, Span>();
    const methods = new Set<string>();
    let requests = 0;
    let ended = false;
    const lineListeners: ((line: string) => void)[] = [];
    const exitListeners: ((error?: Error) => void)[] = [];
    const end = (outcome: string, error?: string): void => {
      if (ended) {
        return;
      }
      ended = true;
      for (const request of pending.values()) {
        request.setAttributes({ "teleclaude.outcome": "ended", "error.type": "ended" });
        request.fail("ended");
        request.end();
      }
      pending.clear();
      span.setAttributes({
        "rpc.methods": [...methods].join(","),
        "teleclaude.requests": requests,
        "teleclaude.outcome": outcome,
      });
      if (error !== undefined) {
        span.setAttribute("error.type", error);
        span.fail(error);
      }
      span.end();
    };
    child.onLine((line) => {
      const message = messageOf(line);
      const key = message === undefined ? undefined : idKey(message.id);
      const request = key === undefined ? undefined : pending.get(key);
      if (message !== undefined && key !== undefined && request !== undefined) {
        pending.delete(key);
        if (message.error !== undefined) {
          const code = codeOf(message.error as Json) ?? "error";
          request.setAttributes({
            "teleclaude.outcome": "error",
            "error.type": code,
            ...(code !== "error" && { "rpc.jsonrpc.error_code": Number(code) }),
          });
          request.fail(code);
        } else {
          request.setAttribute("teleclaude.outcome", "ok");
        }
        request.end();
      }
      for (const listener of lineListeners) {
        listener(line);
      }
    });
    child.onExit((error) => {
      const code = error === undefined ? undefined : (codeOf(error) ?? error.name ?? "Error");
      end(code === undefined ? "exited" : "failed", code);
      for (const listener of exitListeners) {
        listener(error);
      }
    });
    return {
      write: (line) => {
        const message = messageOf(line);
        const method =
          typeof message?.method === "string" ? message.method.slice(0, 80) : undefined;
        const key = message === undefined ? undefined : idKey(message.id);
        if (method !== undefined && !ended) {
          if (methods.size < MAX_METHODS) {
            methods.add(method);
          }
          if (key !== undefined) {
            requests += 1;
            pending.get(key)?.end();
            pending.set(
              key,
              tracer.start(method, {
                kind: "client",
                parent: span,
                attributes: {
                  "rpc.system": "jsonrpc",
                  "rpc.method": method,
                  "rpc.jsonrpc.request_id": String(message?.id),
                },
              }),
            );
          }
        }
        child.write(line);
      },
      onLine: (listener) => {
        lineListeners.push(listener);
      },
      onExit: (listener) => {
        exitListeners.push(listener);
      },
      kill: () => {
        end("done");
        child.kill();
      },
    };
  };
}
