import type { DatabaseSync } from "node:sqlite";
import type { ExtensionStorage } from "../../src/extension-sdk/index.js";
import type { GithubHandoff } from "../../src/switchboard/store.js";
import { MAX_WATCH_ITEMS } from "./watch.js";

const USER_COLUMNS = [
  "user_id",
  "github_id",
  "login",
  "avatar",
  "access_token",
  "access_expires_at",
  "refresh_token",
  "refresh_expires_at",
  "state",
  "created_at",
  "last_used_at",
] as const;
const ACTION_COLUMNS = [
  "id",
  "at",
  "user_id",
  "login",
  "app",
  "repo",
  "action",
  "target",
  "outcome",
] as const;

/** What an import kept, for the log. */
export interface HandoffCounts {
  users: number;
  actions: number;
  repos: number;
}

/**
 * Imports what the bot's store handed over when GitHub moved here (schema 50,
 * src/switchboard/handoff.ts): sign-ins and the approval audit into the extension's
 * users database, each repository's cursor and item states into its storage.
 * What the extension already has wins: a row or key there is kept. Throws on a
 * file it can't read, so the file stays for the next start.
 */
export function importHandoff(
  data: unknown,
  storage: ExtensionStorage,
  users: () => DatabaseSync,
): HandoffCounts {
  const handoff = data as Partial<GithubHandoff> | null;
  if (handoff === null || typeof handoff !== "object" || handoff.version !== 1) {
    throw new Error("the GitHub handoff file isn't one this version reads");
  }
  const counts: HandoffCounts = { users: 0, actions: 0, repos: 0 };
  const rows = (value: unknown) => (Array.isArray(value) ? value : []);
  const userRows = rows(handoff.users);
  const actionRows = rows(handoff.actions);
  if (userRows.length + actionRows.length > 0) {
    const db = users();
    const insert = (table: string, columns: readonly string[]) =>
      db.prepare(
        `INSERT OR IGNORE INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
      );
    const putUser = insert("github_users", USER_COLUMNS);
    const putAction = insert("github_actions", ACTION_COLUMNS);
    db.exec("BEGIN");
    try {
      for (const row of userRows) {
        counts.users += Number(putUser.run(...USER_COLUMNS.map((c) => value(row, c))).changes);
      }
      for (const row of actionRows) {
        counts.actions += Number(
          putAction.run(...ACTION_COLUMNS.map((c) => value(row, c))).changes,
        );
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  const repos = new Set<string>();
  for (const cursor of rows(handoff.cursors) as GithubHandoff["cursors"]) {
    const key = `cursor:${cursor.target}`;
    if (storage.get(key) === undefined) {
      storage.set(key, {
        ...(cursor.since !== null && { since: cursor.since }),
        ...(cursor.url !== null && { url: cursor.url }),
        ...(cursor.etag !== null && { etag: cursor.etag }),
        baselineAt: cursor.baseline_at,
        ...(cursor.polled_at !== null && { polledAt: cursor.polled_at }),
      });
      repos.add(cursor.target);
    }
  }
  const items = new Map<string, [string, [string, number]][]>();
  for (const row of rows(handoff.items) as GithubHandoff["items"]) {
    const list = items.get(row.target) ?? [];
    list.push([row.item, [row.state, row.updated_at]]);
    items.set(row.target, list);
  }
  for (const [target, list] of items) {
    const key = `items:${target}`;
    if (storage.get(key) === undefined) {
      const newest = list.sort((a, b) => b[1][1] - a[1][1]).slice(0, MAX_WATCH_ITEMS);
      storage.set(key, Object.fromEntries(newest));
      repos.add(target);
    }
  }
  counts.repos = repos.size;
  return counts;
}

function value(row: unknown, column: string): string | number | null {
  const found = (row as Record<string, unknown>)[column];
  return typeof found === "string" || typeof found === "number" ? found : null;
}
