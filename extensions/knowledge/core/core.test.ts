import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { score } from "./match.js";
import { ConcernError, checkParty } from "./model.js";
import { canonicalReference, checkConcern } from "./references.js";
import { ftsQuery, Registry } from "./registry.js";

describe("canonical references", () => {
  const canon = (kind: string, uri: string) => canonicalReference({ kind, uri }).uri;

  it("puts issues in one form", () => {
    expect(canon("issue", "https://github.com/Zmij/TeleClaude/issues/42")).toBe(
      "zmij/teleclaude#42",
    );
    expect(canon("issue", "https://github.com/zmij/teleclaude/pull/007")).toBe("zmij/teleclaude#7");
    expect(canon("issue", "Zmij/teleclaude#42")).toBe("zmij/teleclaude#42");
    expect(canon("issue", "#12")).toBe("#12");
    expect(canon("issue", "proj-12")).toBe("PROJ-12");
    expect(() => canon("issue", "issue twelve")).toThrow(ConcernError);
    expect(() => canon("issue", "https://github.com/zmij/teleclaude")).toThrow(ConcernError);
  });

  it("normalises paths and refuses escapes", () => {
    expect(canon("file", "./src/switchboard//app.ts")).toBe("src/switchboard/app.ts");
    expect(canon("directory", "/src/switchboard/")).toBe("src/switchboard");
    expect(() => canon("file", "../etc/passwd")).toThrow(ConcernError);
    expect(() => canon("file", "src\\app.ts")).toThrow(ConcernError);
    expect(() => canon("directory", "https://example.com/x")).toThrow(ConcernError);
  });

  it("keeps symbols exact and names lower-cased", () => {
    expect(canon("symbol", "MessageStore.recordSent()")).toBe("MessageStore.recordSent");
    expect(canon("symbol", "ns::Type#method")).toBe("ns::Type#method");
    expect(() => canon("symbol", "two words")).toThrow(ConcernError);
    expect(canon("package", "@Scope/Name")).toBe("@scope/name");
    expect(canon("service", "Postgres")).toBe("postgres");
  });

  it("cleans URLs and repositories", () => {
    expect(canon("url", "HTTPS://Example.COM/a/#frag")).toBe("https://example.com/a");
    expect(() => canon("url", "https://user:pw@example.com/")).toThrow(ConcernError);
    expect(() => canon("url", "javascript:alert(1)")).toThrow(ConcernError);
    expect(canon("repository", "https://github.com/Zmij/teleclaude.git")).toBe("zmij/teleclaude");
    expect(canon("repository", "zmij/teleclaude")).toBe("zmij/teleclaude");
  });

  it("refuses unknown kinds", () => {
    expect(() => canonicalReference({ kind: "ticket", uri: "x" })).toThrow(ConcernError);
  });
});

describe("checkConcern", () => {
  it("takes a well-formed concern, one line, references unique", () => {
    expect(
      checkConcern({
        kind: "subject",
        text: "  Cancellation\n propagation ",
        references: [
          { kind: "issue", uri: "#1" },
          { kind: "issue", uri: "#01" },
        ],
      }),
    ).toEqual({
      kind: "subject",
      text: "Cancellation propagation",
      references: [{ kind: "issue", uri: "#1" }],
    });
  });

  it("refuses malformed ones", () => {
    expect(() => checkConcern({ kind: "Bad Kind", text: "x" })).toThrow(ConcernError);
    expect(() => checkConcern({ kind: "subject", text: "" })).toThrow(ConcernError);
    expect(() => checkConcern({ kind: "subject", text: "x".repeat(301) })).toThrow(ConcernError);
    expect(() =>
      checkConcern({ kind: "subject", text: "x", references: [{ kind: "file", uri: "../x" }] }),
    ).toThrow(ConcernError);
  });

  it("checks parties", () => {
    expect(checkParty({ kind: "person", id: "42", name: " Ann\n" })).toEqual({
      kind: "person",
      id: "42",
      name: "Ann",
    });
    expect(() => checkParty({ kind: "person", id: "" })).toThrow(ConcernError);
  });
});

describe("score", () => {
  it("weighs references by kind and directories by hierarchy", () => {
    const query = {
      concerns: [
        {
          kind: "intent",
          text: "unrelated words",
          references: [
            { kind: "symbol" as const, uri: "A.b" },
            { kind: "directory" as const, uri: "src/switchboard" },
          ],
        },
      ],
    };
    const symbol = score(query, {
      kind: "subject",
      text: "zzz",
      references: [{ kind: "symbol", uri: "A.b" }],
      parties: [],
    });
    const under = score(query, {
      kind: "subject",
      text: "zzz",
      references: [{ kind: "file", uri: "src/switchboard/app.ts" }],
      parties: [],
    });
    const repo = score(
      {
        concerns: [{ kind: "intent", text: "q", references: [{ kind: "repository", uri: "a/b" }] }],
      },
      {
        kind: "subject",
        text: "zzz",
        references: [{ kind: "repository", uri: "a/b" }],
        parties: [],
      },
    );
    expect(symbol.score).toBeGreaterThan(under.score);
    expect(under.evidence.references[0]?.how).toBe("under");
    expect(under.score).toBeGreaterThan(repo.score);
  });

  it("ranks the same kind higher but never excludes another", () => {
    const query = { concerns: [{ kind: "question", text: "release notes posting" }] };
    const same = score(query, {
      kind: "question",
      text: "release notes posting",
      references: [],
      parties: [],
    });
    const other = score(query, {
      kind: "decision",
      text: "release notes posting",
      references: [],
      parties: [],
    });
    expect(other.score).toBeGreaterThan(0);
    expect(same.score).toBeGreaterThan(other.score);
    expect(other.evidence.words).toEqual(["release", "notes", "posting"]);
  });

  it("counts a shared party less than the weakest reference", () => {
    const party = score(
      { concerns: [{ kind: "x", text: "q" }], parties: [{ kind: "person", id: "1" }] },
      { kind: "y", text: "zzz", references: [], parties: [{ kind: "person", id: "1" }] },
    );
    const repo = score(
      { concerns: [{ kind: "x", text: "q", references: [{ kind: "repository", uri: "a/b" }] }] },
      { kind: "y", text: "zzz", references: [{ kind: "repository", uri: "a/b" }], parties: [] },
    );
    expect(party.score).toBeGreaterThan(0);
    expect(party.score).toBeLessThan(repo.score);
  });
});

describe("ftsQuery", () => {
  it("quotes words only, so no query syntax passes", () => {
    expect(ftsQuery(['NEAR("x" OR y) AND -z*'])).toBe('"near" OR "or"');
    expect(ftsQuery(["!!"])).toBeUndefined();
  });
});

describe("Registry", () => {
  const open = () => new Registry(new DatabaseSync(":memory:"));
  const add = (
    registry: Registry,
    text: string,
    extra: Partial<Parameters<Registry["add"]>[0]> = {},
  ) =>
    registry.add({
      project: "default",
      conversation: "chat:1/0",
      origin: "extracted",
      concern: { kind: "subject", text },
      at: 1000,
      ...extra,
    });

  it("counts and moves a project's concerns of some kinds, in every state", () => {
    const registry = open();
    const bug = (text: string, extra: Partial<Parameters<Registry["add"]>[0]> = {}) =>
      add(registry, text, { concern: { kind: "bug", text }, ...extra });
    const live = bug("A crash on start");
    const ended = bug("A typo in the help");
    registry.end(ended.id, "fixed", 2000);
    const old = bug("Slow search");
    registry.supersede(old.id, {
      project: "default",
      conversation: "chat:1/0",
      origin: "extracted",
      concern: { kind: "bug", text: "Slow search on big chats" },
      at: 3000,
    });
    add(registry, "A flaky test", { concern: { kind: "code-defect", text: "A flaky test" } });
    add(registry, "Another app's crash", {
      project: "family",
      concern: { kind: "bug", text: "Another app's crash" },
    });
    add(registry, "Holiday photos");

    const counts = registry.kindCounts("default", ["bug", "code-defect", "none"]);
    expect(counts.get("bug")).toEqual({ live: 2, ended: 1, superseded: 1 });
    expect(counts.get("code-defect")).toEqual({ live: 1, ended: 0, superseded: 0 });
    expect(counts.get("none")).toEqual({ live: 0, ended: 0, superseded: 0 });

    expect(registry.renameKinds("default", ["bug", "code-defect"], "defect")).toBe(5);
    expect(registry.get(live.id)?.concern.kind).toBe("defect");
    expect(registry.get(ended.id)?.concern.kind).toBe("defect");
    expect(registry.get(old.id)?.concern.kind).toBe("defect");
    expect(registry.kindCounts("default", ["defect"]).get("defect")).toEqual({
      live: 3,
      ended: 1,
      superseded: 1,
    });
    // Other projects and kinds stay as they were.
    expect(registry.kindCounts("family", ["bug"]).get("bug")?.live).toBe(1);
    expect(registry.kindCounts("default", ["subject"]).get("subject")?.live).toBe(1);
    expect(registry.renameKinds("default", [], "defect")).toBe(0);
  });

  it("finds by text, with evidence, within its project only", () => {
    const registry = open();
    add(registry, "Cancellation propagation across nested pipeline executions");
    add(registry, "Release notes for the plugin", { project: "family" });
    add(registry, "Holiday photos");
    const matches = registry.find("default", {
      concerns: [{ kind: "question", text: "how does cancellation propagate in pipelines?" }],
    });
    expect(matches.map((m) => m.record.concern.text)).toEqual([
      "Cancellation propagation across nested pipeline executions",
    ]);
    expect(matches[0]?.evidence.words).toContain("cancellation");
    expect(registry.find("default", { concerns: [{ kind: "x", text: "release notes" }] })).toEqual(
      [],
    );
  });

  it("finds by references, hierarchically", () => {
    const registry = open();
    add(registry, "aaa", {
      concern: { kind: "intent", text: "aaa", references: [{ kind: "file", uri: "src/a/b.ts" }] },
    });
    add(registry, "bbb", {
      concern: { kind: "intent", text: "bbb", references: [{ kind: "directory", uri: "src" }] },
    });
    const matches = registry.find("default", {
      concerns: [{ kind: "q", text: "zzz", references: [{ kind: "directory", uri: "src/a" }] }],
    });
    expect(matches.map((m) => m.record.concern.text).sort()).toEqual(["aaa", "bbb"]);
  });

  it("supersedes, ends, and leaves both out of the live view", () => {
    const registry = open();
    const first = add(registry, "Use polling");
    const second = registry.supersede(first.id, {
      project: "default",
      conversation: "chat:1/0",
      origin: "extracted",
      concern: { kind: "subject", text: "Use webhooks" },
      at: 2000,
    });
    expect(registry.get(first.id)).toMatchObject({ state: "superseded", supersededBy: second?.id });
    expect(registry.end(second?.id ?? 0, "done", 3000)).toBe(true);
    expect(registry.end(second?.id ?? 0, "again", 3000)).toBe(false);
    expect(registry.live("default")).toEqual([]);
    expect(
      registry.find("default", { concerns: [{ kind: "x", text: "webhooks polling" }] }),
    ).toEqual([]);
  });

  it("keeps parties, observed over claimed, and filters by them", () => {
    const registry = open();
    const one = add(registry, "Alpha work", {
      parties: [{ kind: "person", id: "7", name: "Ann", claimed: true }],
    });
    add(registry, "Beta work", { parties: [{ kind: "session", id: "s-1" }] });
    registry.touch(one.id, { at: 5000, parties: [{ kind: "person", id: "7" }], messages: ["1:5"] });
    const record = registry.get(one.id);
    expect(record?.parties).toEqual([{ kind: "person", id: "7", name: "Ann" }]);
    expect(record?.messages).toEqual(["1:5"]);
    expect(record?.lastSeen).toBe(5000);
    // Seen in an older message (the history read back): first seen moves back.
    const firstSeen = record?.firstSeen ?? 0;
    expect(registry.earliest()).toBe(firstSeen);
    registry.touch(one.id, { at: firstSeen - 10 });
    expect(registry.get(one.id)).toMatchObject({ firstSeen: firstSeen - 10, lastSeen: 5000 });
    expect(registry.earliest()).toBe(firstSeen - 10);
    expect(
      registry.live("default", { party: { kind: "person", id: "7" } }).map((r) => r.id),
    ).toEqual([one.id]);
    const involved = registry.find(
      "default",
      { concerns: [] },
      { party: { kind: "session", id: "s-1" } },
    );
    expect(involved.map((m) => m.record.concern.text)).toEqual(["Beta work"]);
  });

  it("keeps the latest messages only", () => {
    const registry = open();
    const one = add(registry, "Busy", { messages: Array.from({ length: 60 }, (_, i) => `1:${i}`) });
    const messages = registry.get(one.id)?.messages ?? [];
    expect(messages).toHaveLength(50);
    expect(messages.at(-1)).toBe("1:59");
  });

  it("ends by age, by idle conversation and by a conversation closing", () => {
    const registry = open();
    const old = add(registry, "Old risk", {
      concern: { kind: "risk", text: "Old risk" },
      at: 1000,
    });
    const idle = add(registry, "Idle intent", {
      concern: { kind: "intent", text: "Idle intent" },
      conversation: "chat:2/0",
      at: 1000,
    });
    const busy = add(registry, "Busy intent", {
      concern: { kind: "intent", text: "Busy intent" },
      conversation: "chat:3/0",
      at: 1000,
    });
    registry.active("default", "chat:3/0", 9000);
    expect(registry.endOlder("default", "risk", 5000, "age", 9000)).toBe(1);
    expect(registry.endIdle("default", ["intent"], 5000, "idle", 9000)).toBe(1);
    expect(registry.get(old.id)?.endedReason).toBe("age");
    expect(registry.get(idle.id)?.state).toBe("ended");
    expect(registry.get(busy.id)?.state).toBe("live");
    expect(registry.endConversation("default", "chat:3/0", ["intent"], "closed", 9500)).toBe(1);
    expect(registry.counts("default")).toEqual({ live: 0, superseded: 0, ended: 3 });
    expect(registry.prune(9200)).toBe(2);
    expect(registry.counts()).toEqual({ live: 0, superseded: 0, ended: 1 });
  });

  it("ends what was not seen since a time, and lists what was seen since one", () => {
    const registry = open();
    const stale = add(registry, "Stale date", { concern: { kind: "date", text: "Stale date" } });
    const seen = add(registry, "Seen date", { concern: { kind: "date", text: "Seen date" } });
    registry.touch(seen.id, { at: 8000 });
    const other = add(registry, "Other kind", { at: 1000 });
    expect(registry.live("default", { since: 5000 }).map((r) => r.id)).toEqual([seen.id]);
    const find = (options: { since?: number; sort?: "recent" }) =>
      registry
        .find("default", { concerns: [{ kind: "date", text: "stale date" }] }, options)
        .map((m) => m.record.id);
    // The best first (more words shared), or the latest seen first; since filters on last seen.
    expect(find({})).toEqual([stale.id, seen.id]);
    expect(find({ sort: "recent" })).toEqual([seen.id, stale.id]);
    expect(find({ since: 5000 })).toEqual([seen.id]);
    expect(find({ since: 9000 })).toEqual([]);
    expect(registry.endUnseen("default", "date", 5000, "not seen for 1d", 9000)).toBe(1);
    expect(registry.get(stale.id)).toMatchObject({
      state: "ended",
      endedReason: "not seen for 1d",
      endedAt: 9000,
    });
    expect(registry.get(seen.id)?.state).toBe("live");
    expect(registry.get(other.id)?.state).toBe("live");
  });

  it("reads the latest seen by index, and adds the index to an older file", () => {
    const db = new DatabaseSync(":memory:");
    // A file as the first version wrote it: no concerns_seen.
    new Registry(db);
    db.exec("DROP INDEX concerns_seen");
    new Registry(db);
    const plan = (sql: string) =>
      (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all("p", 0, 10) as { detail: string }[])
        .map((row) => row.detail)
        .join("; ");
    const live = plan(
      "SELECT c.* FROM concerns c WHERE c.project = ? AND c.state = 'live' AND c.last_seen >= ? ORDER BY c.last_seen DESC, c.id DESC LIMIT ?",
    );
    expect(live).toMatch(/USING INDEX concerns_seen/);
    expect(live).not.toMatch(/TEMP B-TREE/);
    const unseen = (
      db
        .prepare(
          "EXPLAIN QUERY PLAN UPDATE concerns SET state = 'ended' WHERE project = ? AND state = 'live' AND last_seen < ? AND kind = ?",
        )
        .all("p", 0, "k") as { detail: string }[]
    )
      .map((row) => row.detail)
      .join("; ");
    expect(unseen).toMatch(/USING INDEX concerns_seen/);
  });

  it("pages and counts live concerns, and lists their parties and kinds with counts", () => {
    const registry = new Registry(new DatabaseSync(":memory:"));
    const alice = { kind: "person", id: "1", name: "Alice" };
    const bob = { kind: "person", id: "2", name: "Bob" };
    const add = (text: string, kind: string, at: number, parties: (typeof alice)[]) =>
      registry.add({
        project: "p",
        conversation: "c",
        origin: "extracted",
        concern: { kind, text },
        parties,
        at,
      });
    add("one", "risk", 1000, [alice]);
    add("two", "risk", 2000, [alice, bob]);
    add("three", "date", 3000, [bob]);
    const ended = add("four", "date", 4000, [alice]);
    registry.end(ended.id, "done", 5000);
    expect(registry.countLive("p")).toBe(3);
    expect(registry.countLive("p", { kind: "risk", party: { kind: "person", id: "2" } })).toBe(1);
    expect(registry.live("p", { limit: 2, offset: 1 }).map((r) => r.concern.text)).toEqual([
      "two",
      "one",
    ]);
    // Bob was seen last (three, at 3000); Alice's ended concern doesn't count.
    expect(registry.liveParties("p")).toEqual([
      { party: bob, count: 2, lastSeen: 3000 },
      { party: alice, count: 2, lastSeen: 2000 },
    ]);
    expect(registry.liveParties("p", { kind: "risk", since: 1500 })).toEqual([
      { party: { kind: "person", id: "1", name: "Alice" }, count: 1, lastSeen: 2000 },
      { party: { kind: "person", id: "2", name: "Bob" }, count: 1, lastSeen: 2000 },
    ]);
    expect(registry.liveParties("p", { limit: 1, offset: 1 }).map((e) => e.party.id)).toEqual([
      "1",
    ]);
    expect(registry.liveKinds("p")).toEqual([
      { kind: "risk", count: 2 },
      { kind: "date", count: 1 },
    ]);
    expect(registry.liveKinds("p", { party: { kind: "person", id: "2" }, since: 2500 })).toEqual([
      { kind: "date", count: 1 },
    ]);
  });

  it("reads the dialogue's pages, parties and kinds in one pass by index", () => {
    const db = new DatabaseSync(":memory:");
    // The registry's own statements, as it runs them, with their parameters.
    let last: { sql: string; params: SQLInputValue[] } | undefined;
    const spy = {
      exec: (sql: string) => db.exec(sql),
      prepare: (sql: string) => {
        const statement = db.prepare(sql);
        const read =
          (method: "all" | "get") =>
          (...params: SQLInputValue[]) => {
            last = { sql, params };
            return statement[method](...params);
          };
        return { all: read("all"), get: read("get"), run: statement.run.bind(statement) };
      },
    } as unknown as DatabaseSync;
    const registry = new Registry(spy);
    const plan = (run: () => unknown): string => {
      run();
      const { sql, params } = last as { sql: string; params: SQLInputValue[] };
      return (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as { detail: string }[])
        .map((row) => row.detail)
        .join("; ");
    };
    const party = { kind: "person", id: "1" };
    const parties = plan(() => registry.liveParties("p", { kind: "k", since: 0, limit: 9 }));
    // The live concerns by the recency index, each one's parties by their key: no scan.
    expect(parties).toMatch(/SEARCH c USING (COVERING )?INDEX concerns_seen/);
    expect(parties).toMatch(
      /SEARCH p USING (COVERING )?INDEX sqlite_autoindex_concern_parties_1 \(concern_id=\?\)/,
    );
    expect(parties).not.toMatch(/\bSCAN\b/);
    const kinds = plan(() => registry.liveKinds("p", { party, since: 0 }));
    expect(kinds).toMatch(/SEARCH c USING (COVERING )?INDEX concerns_seen/);
    expect(kinds).toMatch(
      /SEARCH q .*sqlite_autoindex_concern_parties_1 \(concern_id=\? AND kind=\? AND id=\?\)/,
    );
    expect(kinds).not.toMatch(/\bSCAN\b/);
    const count = plan(() => registry.countLive("p", { kind: "k", since: 0 }));
    expect(count).toMatch(/SEARCH c USING (COVERING )?INDEX concerns_seen/);
    expect(count).not.toMatch(/\bSCAN\b/);
    const page = plan(() => registry.live("p", { party, since: 0, limit: 8, offset: 8 }));
    expect(page).toMatch(/SEARCH c USING INDEX concerns_seen/);
    expect(page).not.toMatch(/TEMP B-TREE|\bSCAN\b/);
  });

  it("refuses a database written by a newer version", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("PRAGMA user_version = 99");
    expect(() => new Registry(db)).toThrow(/newer version/);
  });
});
