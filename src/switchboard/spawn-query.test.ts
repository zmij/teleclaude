import { describe, expect, it } from "vitest";
import type { ChoiceItem } from "../runner-sdk/index.js";
import type { SpawnQuery, SpawnQueryEvent } from "../shared/spawn-query.js";
import {
  collapse,
  type MergedItem,
  type MergedPage,
  type QueryLink,
  SpawnQueries,
  slicesOf,
} from "./spawn-query.js";

function link(connection: number, name: string, overrides: Partial<QueryLink> = {}): QueryLink {
  return {
    connection,
    hosted: `h${connection}`,
    identity: `id-${name}`,
    name,
    host: "box",
    user: "me",
    spawnProtocol: 3,
    ...overrides,
  };
}

/** Runners that answer by connection: a list of items each, an options scope, or silence. */
function runners(
  lists: Record<number, ChoiceItem[] | "silent" | { delayMs: number; items: ChoiceItem[] }>,
  scopes: Record<number, string> = {},
) {
  const asked: { connection: number; query: SpawnQuery }[] = [];
  let queries!: SpawnQueries;
  queries = new SpawnQueries({
    queryMs: 200,
    write: (connection: number, event: SpawnQueryEvent) => {
      asked.push({ connection, query: event.query });
      const source = lists[connection];
      if (source === "silent") {
        return;
      }
      const reply = (answer: unknown) => queries.answer(connection, event.request, { answer });
      if (event.query.what === "options") {
        reply({
          folder: "/w",
          root: "/w/spawns",
          lifetime: "persistent",
          roles: [],
          model: { provider: "anthropic" },
          models: [],
          kinds: [
            {
              extension: "github",
              kind: "worktree",
              label: "Worktree",
              about: "…",
              scope: scopes[connection] ?? "github:a/b",
              options: [],
            },
          ],
        });
        return;
      }
      if (event.query.what !== "list") {
        return;
      }
      const { offset, limit } = event.query;
      const items = Array.isArray(source) ? source : (source?.items ?? []);
      const answer = {
        items: items.slice(offset, offset + limit),
        more: offset + limit < items.length,
        total: items.length,
      };
      if (source !== undefined && !Array.isArray(source)) {
        setTimeout(() => reply(answer), source.delayMs);
      } else {
        reply(answer);
      }
    },
  });
  return { queries, asked };
}

const items = (prefix: string, count: number, dir = `/w/${prefix}`): ChoiceItem[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `${dir}${i}`,
    label: `${prefix}${i}`,
    path: `${dir}${i}`,
  }));

const query = { extension: "github", kind: "worktree", option: "existing" };

describe("slicesOf", () => {
  it("covers the runners' lists one after another, each by its own offset", () => {
    expect(slicesOf([5, 10], 0, 8)).toEqual([
      { index: 0, offset: 0, limit: 5 },
      { index: 1, offset: 0, limit: 3 },
    ]);
    expect(slicesOf([5, 10], 8, 8)).toEqual([{ index: 1, offset: 3, limit: 7 }]);
    expect(slicesOf([5, undefined, 10], 0, 8)).toEqual([
      { index: 0, offset: 0, limit: 5 },
      { index: 2, offset: 0, limit: 3 },
    ]);
    expect(slicesOf([3], 8, 8)).toEqual([]);
  });
});

describe("collapse", () => {
  it("keeps one item per folder on a host, the targeted runner's", () => {
    const item = (runner: string, path: string): MergedItem => ({
      id: path,
      label: path,
      path,
      runner,
      runnerName: runner,
    });
    const hostOf = () => "me@box";
    expect(
      collapse([item("b", "/x"), item("a", "/x"), item("b", "/y")], hostOf, "a").map(
        (i) => `${i.runner}${i.path}`,
      ),
    ).toEqual(["a/x", "b/y"]);
    expect(collapse([item("b", "/x"), item("c", "/x")], hostOf, "a")).toHaveLength(1);
  });
});

describe("SpawnQueries", () => {
  it("refuses an older runner, and a runner that does not answer", async () => {
    const { queries } = runners({ 1: "silent" });
    await expect(queries.options(link(1, "old", { spawnProtocol: 1 }))).rejects.toThrow(/older/);
    await expect(queries.options(link(1, "front"))).rejects.toThrow(/did not answer/);
  });

  it("refuses a page longer than asked", async () => {
    const queries = new SpawnQueries({
      write: (connection, event) =>
        queries.answer(connection, event.request, {
          answer: { items: items("a", 9), more: false },
        }),
    });
    await expect(queries.list(link(1, "front"), { ...query, offset: 0, limit: 8 })).rejects.toThrow(
      /up to 8/,
    );
  });

  it("finds the runners with the same extension, kind and scope", async () => {
    const { queries } = runners({ 1: [], 2: [], 3: [], 4: "silent" }, { 3: "github:other/repo" });
    const alike = await queries.alike(
      link(1, "front"),
      [
        link(2, "mac"),
        link(3, "elsewhere"),
        link(4, "silent"),
        link(5, "old", { spawnProtocol: 2 }),
      ],
      "github",
      "worktree",
    );
    expect(alike.map((l) => l.name)).toEqual(["front", "mac"]);
  });

  it("pages a list merged across runners, the targeted one first", async () => {
    const { queries, asked } = runners({ 1: items("a", 5), 2: items("b", 10) });
    const links = [link(1, "front"), link(2, "mac")];
    const first = await queries.listAcross({ links, ...query, page: 0 });
    expect(first.items.map((i) => i.label)).toEqual([
      "a0",
      "a1",
      "a2",
      "a3",
      "a4",
      "b0",
      "b1",
      "b2",
    ]);
    expect(first.items[5]).toMatchObject({ runner: "id-mac", runnerName: "mac" });
    expect(first).toMatchObject({ page: 0, pages: 2, more: true });
    asked.length = 0;
    const second = await queries.listAcross({ links, ...query, page: 1, sources: first.sources });
    expect(second.items.map((i) => i.label)).toEqual(["b3", "b4", "b5", "b6", "b7", "b8", "b9"]);
    expect(second).toMatchObject({ page: 1, pages: 2, more: false });
    // Only the runner the page covers was asked, by its own offset.
    expect(asked).toEqual([
      { connection: 2, query: { what: "list", ...query, offset: 3, limit: 7 } },
    ]);
  });

  it("shows page one without a slow runner, and again when it answers", async () => {
    const { queries } = runners({
      1: items("a", 2),
      2: { delayMs: 60, items: items("b", 3) },
      3: "silent",
    });
    const late: MergedPage[] = [];
    const first = await queries.listAcross({
      links: [link(1, "front"), link(2, "mac"), link(3, "gone")],
      ...query,
      page: 0,
      firstWaitMs: 20,
      onLate: (page) => late.push(page),
    });
    expect(first.items.map((i) => i.label)).toEqual(["a0", "a1"]);
    expect(first.sources.map((s) => s.state)).toEqual(["ok", "listing", "listing"]);
    expect(first.pages).toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve, 300));
    const last = late.at(-1);
    expect(last?.items.map((i) => i.label)).toEqual(["a0", "a1", "b0", "b1", "b2"]);
    expect(last?.sources.map((s) => s.state)).toEqual(["ok", "ok", "failed"]);
    expect(last?.sources[2]?.note).toMatch(/did not answer/);
    expect(last?.pages).toBe(1);
  });

  it("collapses the same worktree listed by two runners of one user on one host", async () => {
    const shared = items("w", 2, "/repo/wt");
    const { queries } = runners({ 1: shared, 2: [...shared, ...items("x", 1)] });
    const page = await queries.listAcross({
      links: [link(1, "front"), link(2, "back")],
      ...query,
      page: 0,
    });
    expect(page.items.map((i) => `${i.runnerName}:${i.label}`)).toEqual([
      "front:w0",
      "front:w1",
      "back:x0",
    ]);
  });
});

describe("SpawnQueries for the /sessions dialogue", () => {
  it("tells a runner older than protocol 5 that it is too old, without asking it", async () => {
    const written: unknown[] = [];
    const queries = new SpawnQueries({ write: (_connection, event) => written.push(event) });
    const old = link(1, "old", { spawnProtocol: 4 });
    await expect(queries.spawns(old)).rejects.toThrow(/too old/);
    await expect(queries.control(old, { name: "x", action: "stop" })).rejects.toThrow(/too old/);
    expect(written).toEqual([]);
  });

  it("lists a runner's sessions and carries a control as a spawn-control event", async () => {
    const written: { connection: number; event: unknown }[] = [];
    const queries: SpawnQueries = new SpawnQueries({
      write: (connection, event) => {
        written.push({ connection, event });
        const answer =
          event.type === "spawn-query"
            ? {
                sessions: [
                  { name: "main", own: true, running: true, provider: "anthropic", folder: "/w" },
                  {
                    name: "fix",
                    lifetime: "transient",
                    running: false,
                    stopped: true,
                    model: "sonnet",
                    provider: "anthropic",
                    folder: "/w/spawns/fix",
                  },
                ],
              }
            : { ok: true, ended: "abcdefgh12" };
        queries.answer(connection, event.request, { answer });
      },
    });
    const runner = link(2, "front", { spawnProtocol: 5 });
    const sessions = await queries.spawns(runner);
    expect(sessions.map((entry) => [entry.name, entry.own, entry.stopped])).toEqual([
      ["main", true, undefined],
      ["fix", undefined, true],
    ]);
    expect(await queries.control(runner, { name: "fix", action: "end" })).toEqual({
      ok: true,
      ended: "abcdefgh12",
    });
    expect(written[1]).toMatchObject({
      connection: 2,
      event: { type: "spawn-control", control: { name: "fix", action: "end" } },
    });
  });

  it("refuses an answer that is not a control's", async () => {
    const queries: SpawnQueries = new SpawnQueries({
      write: (connection, event) =>
        queries.answer(connection, event.request, { answer: { ok: "yes" } }),
    });
    await expect(
      queries.control(link(1, "front", { spawnProtocol: 5 }), { name: "x", action: "stop" }),
    ).rejects.toThrow(/ok must be a boolean/);
  });
});
