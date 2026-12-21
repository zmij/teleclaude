import { describe, expect, it } from "vitest";
import type { FolderProvider } from "../runner-sdk/index.js";
import {
  parseChoicePage,
  parseCustodyAllow,
  parseCustodyPlans,
  parseResolved,
  parseSpawnOptions,
  parseSpawnQuery,
} from "../shared/spawn-query.js";
import { answerSpawnQuery, type SpawnQueryDeps } from "./spawn-query.js";

const long = "t".repeat(300);

function provider(overrides: Partial<FolderProvider> = {}): FolderProvider {
  return {
    kind: "worktree",
    offer: async () => ({
      label: "Worktree",
      about: long,
      scope: "github:a/b",
      options: [
        { id: "existing", label: "Existing worktree", about: "…", takes: "list" },
        {
          id: "issue",
          label: long,
          about: "…",
          takes: "list",
          typed: { ask: "#?", placeholder: "1" },
        },
      ],
    }),
    list: async (_option, page) => ({
      items: Array.from({ length: page.limit + 3 }, (_, i) => ({
        id: `${i}`,
        label: `#${i} ${long}`,
        detail: long,
      })),
      more: false,
      total: 40,
    }),
    resolve: async (option, input) =>
      option === "big"
        ? { spec: { blob: "x".repeat(5000) }, summary: "big" }
        : option === "no"
          ? { error: "not that one" }
          : { spec: { option, ...input }, summary: long, suggestName: "issue-1" },
    prepare: async () => ({ path: "/x", created: true, label: "x", kept: {} }),
    state: async () => "empty",
    remove: async () => {},
    ...overrides,
  };
}

function deps(providers: [string, FolderProvider][]): SpawnQueryDeps {
  return {
    providers: () => providers,
    folder: "/work/front",
    root: "/work/spawns",
    lifetime: "persistent",
    roles: ["dev"],
    model: { name: "opus", provider: "anthropic" },
    models: () => [{ provider: "anthropic", available: true, models: ["opus", "sonnet"] }],
    log: () => {},
  };
}

describe("answerSpawnQuery", () => {
  it("answers options with the runner's defaults and its providers' offers, within bounds", async () => {
    const failing = provider({
      offer: async () => {
        throw new Error("git broke");
      },
    });
    const answer = await answerSpawnQuery(
      deps([
        ["github", provider()],
        ["gitlab", failing],
      ]),
      { what: "options" },
    );
    const options = parseSpawnOptions(answer);
    expect(options).toMatchObject({
      folder: "/work/front",
      lifetime: "persistent",
      roles: ["dev"],
      model: { name: "opus", provider: "anthropic" },
    });
    expect(options.kinds).toHaveLength(1);
    expect(options.kinds[0]?.about.length).toBe(200);
    expect(options.kinds[0]?.options[1]?.label.length).toBe(64);
  });

  it("pages a provider's list, clipped to the limit and the bounds", async () => {
    const answer = await answerSpawnQuery(deps([["github", provider()]]), {
      what: "list",
      extension: "github",
      kind: "worktree",
      option: "existing",
      offset: 8,
      limit: 8,
    });
    const page = parseChoicePage(answer, 8);
    expect(page.items).toHaveLength(8);
    expect(page.items[0]?.label.length).toBe(64);
    expect(page.more).toBe(true);
    expect(page.total).toBe(40);
  });

  it("resolves a pick, passing the owner's edit; refuses a spec past 4 KB", async () => {
    const base = { what: "resolve", extension: "github", kind: "worktree" } as const;
    const resolved = parseResolved(
      await answerSpawnQuery(deps([["github", provider()]]), {
        ...base,
        option: "issue",
        id: "292",
        edit: "feat/292-mine",
      }),
    );
    expect(resolved).toMatchObject({
      spec: { option: "issue", id: "292", edit: "feat/292-mine" },
      suggestName: "issue-1",
    });
    expect("summary" in resolved && resolved.summary.length).toBe(200);
    expect(
      await answerSpawnQuery(deps([["github", provider()]]), { ...base, option: "big" }),
    ).toEqual({ error: "the folder's spec is not JSON of up to 4 KB" });
    expect(
      await answerSpawnQuery(deps([["github", provider()]]), { ...base, option: "no" }),
    ).toEqual({ error: "not that one" });
  });

  it("lists a folder's conversations, and none without the listing", async () => {
    const asked: [string, { offset: number; limit: number }][] = [];
    const listing = {
      ...deps([]),
      conversations: async (folder: string, page: { offset: number; limit: number }) => {
        asked.push([folder, page]);
        return { items: [{ id: "aaaaaaaa-1", label: "2026-12-15 14:02" }], more: false, total: 1 };
      },
    };
    const query = { what: "sessions", folder: "/work/front", offset: 0, limit: 8 };
    expect(await answerSpawnQuery(listing, query)).toEqual({
      items: [{ id: "aaaaaaaa-1", label: "2026-12-15 14:02" }],
      more: false,
      total: 1,
    });
    expect(asked).toEqual([["/work/front", { offset: 0, limit: 8 }]]);
    expect(await answerSpawnQuery(deps([]), query)).toEqual({ items: [], more: false, total: 0 });
    await expect(answerSpawnQuery(listing, { ...query, folder: "relative" })).rejects.toThrow(
      /absolute/,
    );
  });

  it("passes an option's across on", async () => {
    const across = provider({
      offer: async () => ({
        label: "Worktree",
        about: "a",
        options: [{ id: "existing", label: "Existing", about: "…", takes: "list", across: true }],
      }),
    });
    const options = parseSpawnOptions(
      await answerSpawnQuery(deps([["github", across]]), { what: "options" }),
    );
    expect(options.kinds[0]?.options[0]?.across).toBe(true);
  });

  it("refuses a query for an extension it does not run, and a bad query", async () => {
    await expect(
      answerSpawnQuery(deps([]), {
        what: "list",
        extension: "github",
        kind: "worktree",
        option: "existing",
        offset: 0,
        limit: 8,
      }),
    ).rejects.toThrow(/no github extension/);
    await expect(answerSpawnQuery(deps([]), { what: "list" })).rejects.toThrow();
  });
});

describe("the custody queries (the /plans dialogue)", () => {
  it("are checked, then handed to the custodian's answerer", async () => {
    expect(parseSpawnQuery({ what: "custody-plans" })).toEqual({ what: "custody-plans" });
    expect(() => parseSpawnQuery({ what: "custody-delete", plan: "../x" })).toThrow(/plan/);
    expect(() =>
      parseSpawnQuery({ what: "custody-allow", plan: "max", capability: "shell", on: true }),
    ).toThrow(/model tool/);
    const seen: unknown[] = [];
    const answer = await answerSpawnQuery(
      {
        ...deps([]),
        custody: async (query) => {
          seen.push(query);
          return { ok: true };
        },
      },
      { what: "custody-delete", plan: "max" },
    );
    expect(answer).toEqual({ ok: true });
    expect(seen).toEqual([{ what: "custody-delete", plan: "max" }]);
    await expect(answerSpawnQuery(deps([]), { what: "custody-plans" })).rejects.toThrow(
      /custodian/,
    );
  });

  it("checks the answers: plans without a secret, an allow list", () => {
    expect(
      parseCustodyPlans({
        plans: [{ name: "max", provider: "claude", kind: "setup-token", token: "never" }],
        warnings: ["w", 3],
      }),
    ).toEqual({
      plans: [{ name: "max", provider: "claude", kind: "setup-token" }],
      warnings: ["w"],
    });
    expect(() => parseCustodyPlans({ plans: [{ name: "a b", provider: "claude" }] })).toThrow();
    expect(parseCustodyAllow({ allow: ["images.generate"] })).toEqual(["images.generate"]);
    expect(() => parseCustodyAllow({ allow: ["shell"] })).toThrow();
  });
});

describe("the choices exchange's parsers", () => {
  it("checks queries", () => {
    expect(parseSpawnQuery({ what: "options" })).toEqual({ what: "options" });
    expect(() =>
      parseSpawnQuery({
        what: "list",
        extension: "github",
        kind: "worktree",
        option: "existing",
        offset: 0,
        limit: 21,
      }),
    ).toThrow(/limit/);
    expect(() =>
      parseSpawnQuery({ what: "resolve", extension: "../x", kind: "worktree", option: "a" }),
    ).toThrow(/extension/);
  });

  it("refuses answers past the bounds", () => {
    expect(() =>
      parseChoicePage({ items: [{ id: "1", label: "x".repeat(65) }], more: false }, 8),
    ).toThrow(/label/);
    expect(() =>
      parseChoicePage({ items: [{ id: "1", label: "x", path: "relative" }], more: false }, 8),
    ).toThrow(/absolute/);
    expect(() => parseChoicePage({ items: [], more: false, asOf: "yesterday" }, 8)).toThrow(/asOf/);
    expect(() => parseResolved({ spec: "x".repeat(5000), summary: "s" })).toThrow(/4 KB/);
    expect(parseResolved({ error: "nope" })).toEqual({ error: "nope" });
    expect(() =>
      parseSpawnOptions({
        folder: "/w",
        root: "/w/s",
        lifetime: "forever",
        roles: [],
        model: { provider: "anthropic" },
        models: [],
        kinds: [],
      }),
    ).toThrow(/lifetime/);
  });
});

describe("answerSpawnQuery: spawns", () => {
  const deps = (spawns?: SpawnQueryDeps["spawns"]): SpawnQueryDeps => ({
    providers: () => [],
    folder: "/w",
    root: "/w/spawns",
    lifetime: "persistent",
    roles: [],
    model: { provider: "anthropic" },
    models: () => [],
    ...(spawns !== undefined && { spawns }),
    log: () => {},
  });

  it("lists the runner's sessions for the /sessions dialogue", async () => {
    const sessions = {
      sessions: [
        { name: "main", own: true as const, running: true, provider: "anthropic", folder: "/w" },
      ],
    };
    expect(
      await answerSpawnQuery(
        deps(() => sessions),
        { what: "spawns" },
      ),
    ).toEqual(sessions);
    await expect(answerSpawnQuery(deps(), { what: "spawns" })).rejects.toThrow(/lists no sessions/);
  });

  it("lists the folders ended spawns left for /spawn clean; none without the hook", async () => {
    const folders = {
      folders: [{ name: "fix", folder: "/w/spawns/fix", state: "clean" as const }],
    };
    expect(
      await answerSpawnQuery({ ...deps(), leftovers: async () => folders }, { what: "leftovers" }),
    ).toEqual(folders);
    expect(await answerSpawnQuery(deps(), { what: "leftovers" })).toEqual({ folders: [] });
  });
});
