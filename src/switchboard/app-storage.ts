import {
  APPEND_MAX_ENTRIES,
  chatOfScopeKey,
  checkStorageKey,
  INCR_MAX_STEP,
  STORAGE_LIST_LIMIT,
  type StorageChat,
  type StorageNamespace,
  type StorageOp,
  type StorageResult,
} from "../shared/apps.js";
import type { AppStore } from "./app-store.js";

/**
 * Mini App storage operations (#155): get, set, delete, list, incr and
 * append on a declared namespace, with its limits (keys per scope, bytes per
 * value) and the app's cap on all its storage. Deterministic, answered by
 * the switchboard alone; used by the storage API, storage routes and the
 * session's `apps` storage action. Runs synchronously on the store, so one
 * operation is never interleaved with another.
 */

export interface StorageTarget {
  app: string;
  ns: string;
  spec: StorageNamespace;
  /** `""` for app scope, the user id for user scope, chatScopeKey for chat scope; undefined: list every scope. */
  scopeKey: string | undefined;
  /** Bytes the app's storage may hold in all. */
  capBytes: number;
  now: number;
}

export interface StorageRequest {
  op: StorageOp;
  key?: unknown;
  value?: unknown;
  by?: unknown;
  prefix?: unknown;
  limit?: unknown;
}

export type StorageAnswer =
  | { ok: true; result: StorageResult }
  | { ok: false; status: number; code: string; message: string };

const PREFIX = /^[A-Za-z0-9._~-]{0,128}$/;

function refuse(status: number, code: string, message: string): StorageAnswer {
  return { ok: false, status, code, message };
}

/** Whose a listed key is, in a list across every scope: the person, or the chat. */
function whose(
  scope: StorageNamespace["scope"],
  scopeKey: string,
): { user?: number } & Partial<StorageChat> {
  if (scopeKey === "") {
    return {};
  }
  if (scope === "chat") {
    return chatOfScopeKey(scopeKey) ?? {};
  }
  return { user: Number(scopeKey) };
}

/** Runs one storage operation. */
export function runStorage(
  store: AppStore,
  target: StorageTarget,
  request: StorageRequest,
): StorageAnswer {
  const { app, ns } = target;
  if (request.op === "list") {
    const prefix = request.prefix ?? "";
    if (typeof prefix !== "string" || !PREFIX.test(prefix)) {
      return refuse(400, "bad_request", "prefix must be up to 128 of A-Z, a-z, 0-9, ., _, ~ and -");
    }
    const limit = request.limit ?? STORAGE_LIST_LIMIT;
    if (
      typeof limit !== "number" ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > STORAGE_LIST_LIMIT
    ) {
      return refuse(400, "bad_request", `limit must be from 1 to ${STORAGE_LIST_LIMIT}`);
    }
    const rows = store.storageList(app, ns, target.scopeKey, prefix, limit);
    return {
      ok: true,
      result: {
        items: rows.map((row) => ({
          key: row.key,
          value: JSON.parse(row.json) as unknown,
          ...(target.scopeKey === undefined && whose(target.spec.scope, row.scopeKey)),
        })),
      },
    };
  }
  const keyError = checkStorageKey(request.key);
  if (keyError !== undefined) {
    return refuse(400, "bad_request", keyError);
  }
  const key = request.key as string;
  if (target.scopeKey === undefined) {
    return refuse(
      400,
      "bad_request",
      target.spec.scope === "chat"
        ? `${ns} is per chat: say which chat's key`
        : `${ns} is per person: say whose key`,
    );
  }
  const scopeKey = target.scopeKey;
  const existing = store.storageGet(app, ns, scopeKey, key);
  const current = existing === undefined ? undefined : (JSON.parse(existing.json) as unknown);
  switch (request.op) {
    case "get":
      return existing === undefined
        ? refuse(404, "not_found", `no key ${key}`)
        : { ok: true, result: { value: current, found: true } };
    case "delete":
      store.storageDelete(app, ns, scopeKey, key);
      return { ok: true, result: {} };
    case "set":
      return write(store, target, key, existing, request.value, {});
    case "incr": {
      const by = request.by ?? 1;
      if (typeof by !== "number" || !Number.isSafeInteger(by) || Math.abs(by) > INCR_MAX_STEP) {
        return refuse(
          400,
          "bad_request",
          `by must be an integer from -${INCR_MAX_STEP} to ${INCR_MAX_STEP}`,
        );
      }
      const start = current ?? 0;
      if (typeof start !== "number" || !Number.isSafeInteger(start)) {
        return refuse(400, "bad_request", `${key} doesn't hold an integer`);
      }
      const value = start + by;
      if (!Number.isSafeInteger(value)) {
        return refuse(400, "bad_request", `${key} would overflow`);
      }
      return write(store, target, key, existing, value, { value });
    }
    case "append": {
      const list = current ?? [];
      if (!Array.isArray(list)) {
        return refuse(400, "bad_request", `${key} doesn't hold a list`);
      }
      if (list.length >= APPEND_MAX_ENTRIES) {
        return refuse(413, "too_large", `${key} holds ${APPEND_MAX_ENTRIES} entries already`);
      }
      if (request.value === undefined) {
        return refuse(400, "bad_request", "append needs a value");
      }
      const next = [...list, request.value];
      return write(store, target, key, existing, next, { length: next.length });
    }
  }
}

function write(
  store: AppStore,
  target: StorageTarget,
  key: string,
  existing: { bytes: number } | undefined,
  value: unknown,
  result: StorageResult,
): StorageAnswer {
  const { app, ns, spec } = target;
  const scopeKey = target.scopeKey as string;
  if (value === undefined) {
    return refuse(400, "bad_request", "set needs a value (any JSON)");
  }
  const json = JSON.stringify(value);
  const size = Buffer.byteLength(json);
  if (size > spec.maxValue) {
    return refuse(
      413,
      "too_large",
      `the value is ${size} bytes; ${ns} keeps at most ${spec.maxValue}`,
    );
  }
  if (existing === undefined && store.storageKeys(app, ns, scopeKey) >= spec.maxKeys) {
    return refuse(413, "too_large", `${ns} holds ${spec.maxKeys} keys already`);
  }
  const bytes = Buffer.byteLength(key) + size;
  const total = store.storageBytes(app) - (existing?.bytes ?? 0) + bytes;
  if (total > target.capBytes) {
    return refuse(413, "too_large", `the app's storage is full (${target.capBytes} bytes)`);
  }
  store.storagePut(app, ns, scopeKey, key, json, bytes, target.now);
  return { ok: true, result };
}
