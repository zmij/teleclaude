// A fake GitHub for the extension's tests (never bundled: index.ts doesn't import it).
import type { HttpGet, HttpResponse, ReleaseState, RepoState } from "./poll.js";

/** A GitHub release as the API returns it (only the fields the poller reads). */
export function release(
  id: number,
  fields: {
    tag?: string;
    name?: string | null;
    body?: string | null;
    published?: number | null;
    draft?: boolean;
    prerelease?: boolean;
  } = {},
): Record<string, unknown> {
  const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
  const tag = fields.tag ?? `v0.1.${id}`;
  const published = fields.published === undefined ? T0 : fields.published;
  return {
    id,
    tag_name: tag,
    name: fields.name === undefined ? `teleclaude ${tag}` : fields.name,
    body: fields.body === undefined ? `- notes of ${tag}` : fields.body,
    author: { login: "github-actions[bot]" },
    html_url: `https://github.com/a/b/releases/tag/${tag}`,
    draft: fields.draft === true,
    prerelease: fields.prerelease === true,
    published_at: published === null ? null : iso(published),
  };
}

export function memoryReleaseState(): ReleaseState {
  let cursor: ReturnType<ReleaseState["cursor"]>;
  return {
    cursor: () => cursor,
    setCursor: (next) => {
      cursor = next;
    },
  };
}

export const T0 = Date.parse("2026-12-10T12:00:00Z");
export const MIN = 60_000;

/** A GitHub issue as the API returns it (only the fields the poller reads). */
export function issue(
  number: number,
  fields: {
    state?: "open" | "closed";
    created?: number;
    updated?: number;
    closed?: number;
    pr?: boolean;
    merged?: number;
    reason?: string;
    title?: string;
    draft?: boolean;
  } = {},
): Record<string, unknown> {
  const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
  return {
    number,
    title: fields.title ?? `Item ${number}`,
    user: { login: "someone" },
    state: fields.state ?? "open",
    state_reason: fields.reason ?? null,
    labels: [{ name: "bug" }],
    html_url: `https://github.com/a/b/issues/${number}`,
    created_at: iso(fields.created ?? T0),
    updated_at: iso(fields.updated ?? fields.created ?? T0),
    closed_at: fields.closed !== undefined ? iso(fields.closed) : null,
    ...(fields.pr === true && {
      draft: fields.draft === true,
      pull_request: { merged_at: fields.merged !== undefined ? iso(fields.merged) : null },
    }),
  };
}

export function response(
  status: number,
  body: unknown = [],
  headers: Record<string, string> = {},
): HttpResponse {
  return {
    status,
    header: (name) => headers[name.toLowerCase()],
    json: async () => body,
  };
}

/** A fake GitHub: answers queued responses and records the requests. */
export function fakeHttp(): {
  http: HttpGet;
  queue: HttpResponse[];
  requests: { url: string; headers: Record<string, string> }[];
} {
  const queue: HttpResponse[] = [];
  const requests: { url: string; headers: Record<string, string> }[] = [];
  return {
    queue,
    requests,
    http: async (url, headers) => {
      requests.push({ url, headers });
      const next = queue.shift();
      if (next === undefined) {
        throw new Error("no response queued");
      }
      return next;
    },
  };
}

export function memoryState(): RepoState & { items: Map<string, string> } {
  const items = new Map<string, string>();
  let cursor: ReturnType<RepoState["cursor"]>;
  return {
    items,
    cursor: () => cursor,
    setCursor: (next) => {
      cursor = next;
    },
    states: (numbers) =>
      new Map(numbers.filter((n) => items.has(n)).map((n) => [n, items.get(n) as string])),
    setStates: (list) => {
      for (const { item, state } of list) {
        items.set(item, state);
      }
    },
  };
}
