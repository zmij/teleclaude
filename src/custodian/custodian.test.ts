import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { askOver, claudeCredentials } from "../runner/custody.js";
import type { CustodyAdapter, LimitsReading } from "../runner/harness/events.js";
import type { CustodianReply, CustodianRequest } from "../shared/custody.js";
import { custodyPaths, parseCustodianRequest } from "../shared/custody.js";
import { type SpanRecord, Tracer } from "../shared/telemetry/traces.js";
import {
  Custodian,
  type CustodyFiles,
  custodianServer,
  type PathFacts,
  serveCustodian,
} from "./custodian.js";
import { type LoginChild, type LoginHost, type LoginLaunch, maskedCode } from "./login.js";
import { diskCustodyFiles } from "./run.js";

const UID = 1000;
const PATHS = custodyPaths("/home/u", {});
const TOKEN = "sk-ant-oat01-FAKE-TOKEN-FOR-TESTS";
const YAML = `plans:
  sfp:
    provider: claude
    kind: setup-token        # custody/sfp/setup-token
    created: 2026-12-16
  codexy:
    provider: codex
    kind: legacy
  work:
    provider: codex
    kind: access-token       # custody/work/access-token
`;
const CODEX_TOKEN = "codex-access-token-FAKE-FOR-TESTS";

/** Custody files in memory: every path the user's own, closed to others, unless a test says. */
function fakeFiles(
  overrides: {
    texts?: Record<string, string | undefined>;
    facts?: Record<string, PathFacts | undefined>;
  } = {},
): CustodyFiles {
  const texts: Record<string, string | undefined> = {
    [PATHS.file]: YAML,
    [`${PATHS.dir}/sfp/setup-token`]: `${TOKEN}\n`,
    [`${PATHS.dir}/work/access-token`]: `${CODEX_TOKEN}\n`,
    ...overrides.texts,
  };
  const facts: Record<string, PathFacts | undefined> = {
    [PATHS.file]: { kind: "file", mode: 0o600, uid: UID },
    [PATHS.dir]: { kind: "dir", mode: 0o700, uid: UID },
    [`${PATHS.dir}/sfp`]: { kind: "dir", mode: 0o700, uid: UID },
    [`${PATHS.dir}/sfp/setup-token`]: { kind: "file", mode: 0o600, uid: UID },
    [`${PATHS.dir}/work`]: { kind: "dir", mode: 0o700, uid: UID },
    [`${PATHS.dir}/work/access-token`]: { kind: "file", mode: 0o600, uid: UID },
    ...overrides.facts,
  };
  return {
    read: async (file) => texts[file],
    facts: async (file) => facts[file],
    write: async (file, text) => {
      texts[file] = text;
      facts[file] ??= { kind: "file", mode: 0o600, uid: UID };
    },
    remove: async (dir) => {
      for (const key of [...Object.keys(texts), ...Object.keys(facts)]) {
        if (key === dir || key.startsWith(`${dir}/`)) {
          delete texts[key];
          delete facts[key];
        }
      }
    },
    mkdir: async (dir) => {
      facts[dir] ??= { kind: "dir", mode: 0o700, uid: UID };
    },
  };
}

function custodian(files: CustodyFiles, logs: string[] = []): Custodian {
  return new Custodian({
    paths: PATHS,
    files,
    uid: UID,
    version: "1.2.3",
    log: (line) => logs.push(line),
  });
}

describe("Custodian", () => {
  it("keeps the newest reading of each plan's limits and lists it", async () => {
    const keeper = custodian(fakeFiles());
    for (const [id, at, limited] of [
      [1, 200, true],
      [2, 100, false],
    ] as const) {
      expect(
        await keeper.handle({ id, type: "reading", plan: "sfp", reading: { limited, at } }),
      ).toEqual({ id, ok: true, type: "reading" });
    }
    const reply = await keeper.handle({ id: 3, type: "plans" });
    expect(reply.ok && reply.type === "plans" ? reply.plans[0] : undefined).toMatchObject({
      name: "sfp",
      reading: { limited: true, at: 200 },
    });
  });

  it("lists no plans where there is no custody.yaml, and still refuses credentials", async () => {
    const keeper = custodian(fakeFiles({ facts: { [PATHS.file]: undefined } }));
    expect(await keeper.handle({ id: 1, type: "plans" })).toEqual({
      id: 1,
      ok: true,
      type: "plans",
      plans: [],
      warnings: [],
    });
    expect(await keeper.handle({ id: 2, type: "credentials", plan: "sfp" })).toMatchObject({
      id: 2,
      ok: false,
      error: expect.stringContaining("custody has no plans here"),
    });
  });

  it("gives a Claude plan's token, read from its own file, and logs only the plan's name", async () => {
    const logs: string[] = [];
    const reply = await custodian(fakeFiles(), logs).handle({
      id: 7,
      type: "credentials",
      plan: "sfp",
    });
    expect(reply).toEqual({
      id: 7,
      ok: true,
      type: "credentials",
      plan: "sfp",
      provider: "claude",
      kind: "setup-token",
      token: TOKEN,
    });
    expect(logs).toEqual(["gave plan sfp's credentials"]);
  });

  it("gives a Codex access-token plan's token, read from its own file", async () => {
    expect(
      await custodian(fakeFiles()).handle({ id: 8, type: "credentials", plan: "work" }),
    ).toEqual({
      id: 8,
      ok: true,
      type: "credentials",
      plan: "work",
      provider: "codex",
      kind: "access-token",
      token: CODEX_TOKEN,
    });
  });

  it("refuses a plan it doesn't have, a Codex plan, and a missing custody.yaml", async () => {
    const files = fakeFiles();
    expect(await custodian(files).handle({ id: 1, type: "credentials", plan: "nope" })).toEqual({
      id: 1,
      ok: false,
      error: `there is no plan nope in ${PATHS.file} (its plans: sfp, codexy, work)`,
    });
    expect(await custodian(files).handle({ id: 2, type: "credentials", plan: "codexy" })).toEqual({
      id: 2,
      ok: false,
      error:
        "plan codexy: a codex plan of kind legacy isn't served (only access-token, codex-home)",
    });
    const none = fakeFiles({
      texts: { [PATHS.file]: undefined },
      facts: { [PATHS.file]: undefined },
    });
    expect(await custodian(none).handle({ id: 3, type: "credentials", plan: "sfp" })).toMatchObject(
      {
        ok: false,
        error: expect.stringContaining("there is no"),
      },
    );
  });

  it("refuses a token others could read or swap, never quoting it", async () => {
    const token = `${PATHS.dir}/sfp/setup-token`;
    const cases: [Record<string, PathFacts | undefined>, RegExp][] = [
      [
        { [token]: { kind: "file", mode: 0o644, uid: UID } },
        /setup-token is open to other users \(chmod 600/,
      ],
      [{ [token]: { kind: "link", mode: 0o777, uid: UID } }, /is not a plain file/],
      [{ [token]: { kind: "file", mode: 0o600, uid: 0 } }, /belongs to another user/],
      [{ [token]: undefined }, /there is no .*setup-token/],
      [
        { [`${PATHS.dir}/sfp`]: { kind: "dir", mode: 0o750, uid: UID } },
        /sfp is open to other users \(chmod 700/,
      ],
      [
        { [PATHS.dir]: { kind: "dir", mode: 0o777, uid: UID } },
        /custody can be changed by other users/,
      ],
      [
        { [PATHS.file]: { kind: "file", mode: 0o666, uid: UID } },
        /custody.yaml can be changed by other users/,
      ],
    ];
    for (const [facts, error] of cases) {
      const reply = await custodian(fakeFiles({ facts })).handle({
        id: 1,
        type: "credentials",
        plan: "sfp",
      });
      expect(reply.ok).toBe(false);
      expect(JSON.stringify(reply)).toMatch(error);
      expect(JSON.stringify(reply)).not.toContain(TOKEN);
    }
  });

  it("refuses a token file that holds no single token", async () => {
    for (const text of ["", "  \n", "two words"]) {
      const reply = await custodian(
        fakeFiles({ texts: { [`${PATHS.dir}/sfp/setup-token`]: text } }),
      ).handle({ id: 1, type: "credentials", plan: "sfp" });
      expect(reply).toMatchObject({ ok: false, error: expect.stringContaining("holds no token") });
    }
  });

  it("lists the plans, each ready or what is wrong, without a secret", async () => {
    const reply = await custodian(
      fakeFiles({
        texts: { [PATHS.file]: `${YAML}  spare:\n    provider: claude\n    kind: setup-token\n` },
      }),
    ).handle({ id: 4, type: "plans" });
    expect(reply).toEqual({
      id: 4,
      ok: true,
      type: "plans",
      plans: [
        { name: "sfp", provider: "claude", kind: "setup-token", created: "2026-12-16" },
        {
          name: "codexy",
          provider: "codex",
          kind: "legacy",
          problem: "a codex plan of kind legacy isn't served (only access-token, codex-home)",
        },
        { name: "work", provider: "codex", kind: "access-token" },
        {
          name: "spare",
          provider: "claude",
          kind: "setup-token",
          problem: `there is no ${PATHS.dir}/spare`,
        },
      ],
      warnings: [],
    });
    expect(JSON.stringify(reply)).not.toContain(TOKEN);
    expect(JSON.stringify(reply)).not.toContain(CODEX_TOKEN);
  });

  it("gives a codex-home plan's sign-in folder, never the sign-in, once its files are closed", async () => {
    const yaml = `plans:
  images:
    provider: codex
    kind: codex-home
    allow: [images.generate]
`;
    const home = `${PATHS.dir}/images`;
    const closed = fakeFiles({
      texts: { [PATHS.file]: yaml, [`${home}/auth.json`]: '{"tokens":{"access_token":"x"}}' },
      facts: {
        [home]: { kind: "dir", mode: 0o700, uid: UID },
        [`${home}/auth.json`]: { kind: "file", mode: 0o600, uid: UID },
      },
    });
    const logs: string[] = [];
    expect(
      await custodian(closed, logs).handle({ id: 5, type: "credentials", plan: "images" }),
    ).toEqual({
      id: 5,
      ok: true,
      type: "credentials",
      plan: "images",
      provider: "codex",
      codexHome: home,
    });
    expect(logs).toEqual(["gave plan images's sign-in folder"]);
    expect(await custodian(closed).handle({ id: 6, type: "plans" })).toEqual({
      id: 6,
      ok: true,
      type: "plans",
      plans: [
        { name: "images", provider: "codex", kind: "codex-home", allow: ["images.generate"] },
      ],
      warnings: [],
    });
    const open = fakeFiles({
      texts: { [PATHS.file]: yaml },
      facts: {
        [home]: { kind: "dir", mode: 0o755, uid: UID },
        [`${home}/auth.json`]: { kind: "file", mode: 0o600, uid: UID },
      },
    });
    expect(await custodian(open).handle({ id: 7, type: "credentials", plan: "images" })).toEqual({
      id: 7,
      ok: false,
      error: `plan images: ${home} is open to other users (chmod 700 ${home})`,
    });
    const signedOut = fakeFiles({
      texts: { [PATHS.file]: yaml },
      facts: { [home]: { kind: "dir", mode: 0o700, uid: UID } },
    });
    expect(await custodian(signedOut).handle({ id: 8, type: "plans" })).toMatchObject({
      plans: [{ name: "images", problem: `there is no ${home}/auth.json` }],
    });
  });

  it("deletes a plan: its entry first, keeping the file's comments, then its folder", async () => {
    const files = fakeFiles();
    const logs: string[] = [];
    expect(await custodian(files, logs).handle({ id: 1, type: "delete", plan: "sfp" })).toEqual({
      id: 1,
      ok: true,
      type: "deleted",
      plan: "sfp",
    });
    const text = (await files.read(PATHS.file)) ?? "";
    expect(text).not.toContain("sfp");
    expect(text).toContain("codexy:");
    expect(await files.read(`${PATHS.dir}/sfp/setup-token`)).toBeUndefined();
    expect(await files.facts(`${PATHS.dir}/sfp`)).toBeUndefined();
    expect(logs).toEqual(["removed plan sfp"]);
    expect(await custodian(files).handle({ id: 2, type: "delete", plan: "sfp" })).toEqual({
      id: 2,
      ok: false,
      error: `there is no plan sfp in ${PATHS.file}`,
    });
  });

  it("turns a model tool on and off in a plan's allow:, keeping comments", async () => {
    const files = fakeFiles();
    expect(
      await custodian(files).handle({
        id: 1,
        type: "allow",
        plan: "sfp",
        capability: "images.generate",
        on: true,
      }),
    ).toEqual({ id: 1, ok: true, type: "allowed", plan: "sfp", allow: ["images.generate"] });
    const on = (await files.read(PATHS.file)) ?? "";
    expect(on).toContain("allow: [images.generate]");
    expect(on).toContain("# custody/sfp/setup-token");
    expect(
      await custodian(files).handle({
        id: 2,
        type: "allow",
        plan: "sfp",
        capability: "images.generate",
        on: false,
      }),
    ).toEqual({ id: 2, ok: true, type: "allowed", plan: "sfp", allow: [] });
    expect(await files.read(PATHS.file)).not.toContain("allow");
    expect(
      await custodian(files).handle({
        id: 3,
        type: "allow",
        plan: "nope",
        capability: "images.generate",
        on: true,
      }),
    ).toMatchObject({ ok: false });
  });
});

describe("Custodian reading plans' limits", () => {
  const yaml = `plans:
  images:
    provider: codex
    kind: codex-home
    allow: [images.generate]
  sfp:
    provider: claude
    kind: setup-token
  codexy:
    provider: codex
    kind: legacy
`;
  const home = `${PATHS.dir}/images`;
  const files = () =>
    fakeFiles({
      texts: { [PATHS.file]: yaml, [`${home}/auth.json`]: "{}" },
      facts: {
        [home]: { kind: "dir", mode: 0o700, uid: UID },
        [`${home}/auth.json`]: { kind: "file", mode: 0o600, uid: UID },
      },
    });
  const WINDOWS = [{ kind: "five_hour", percentUsed: 42, resetsAt: 1_800_000_000_000 }];

  /** A Codex custody adapter whose reads the test ends one by one. */
  function reader() {
    const asked: { name: string; kind: string; folder: string }[] = [];
    const started: PromiseWithResolvers<LimitsReading | undefined>[] = [];
    const adapter: Pick<CustodyAdapter, "provider" | "readLimits"> = {
      provider: "codex",
      readLimits: (plan) => {
        asked.push(plan);
        const each = Promise.withResolvers<LimitsReading | undefined>();
        started.push(each);
        return each.promise;
      },
    };
    return { adapter, asked, started };
  }

  function reading(
    files: CustodyFiles,
    readers: Pick<CustodyAdapter, "provider" | "readLimits">[],
    tracer?: Tracer,
  ) {
    let now = 1_700_000_000_000;
    return new Custodian({
      paths: PATHS,
      files,
      uid: UID,
      version: "1.2.3",
      log: () => {},
      limitReaders: readers,
      now: () => now++,
      ...(tracer !== undefined && { tracer }),
    });
  }

  it("writes a server span of a read, the child of the runner's span of it", async () => {
    const spans: SpanRecord[] = [];
    const codex = reader();
    const keeper = reading(
      files(),
      [codex.adapter],
      new Tracer({ enabled: true, sink: (span) => spans.push(span) }),
    );
    const traceId = "4bf92f3577b34da6a3ce929d0e0e4736";
    const request = parseCustodianRequest({
      id: 1,
      type: "read-limits",
      plan: "images",
      traceparent: `00-${traceId}-00f067aa0ba902b7-01`,
    });
    expect(request).toMatchObject({ traceparent: `00-${traceId}-00f067aa0ba902b7-01` });
    const reply = keeper.handle(request as CustodianRequest);
    await vi.waitFor(() => expect(codex.started).toHaveLength(1));
    codex.started[0]?.resolve({ windows: WINDOWS, limited: false });
    expect(await reply).toMatchObject({ ok: true, type: "limits" });
    expect(spans).toEqual([
      expect.objectContaining({
        name: "read-limits",
        kind: "server",
        traceId,
        parentSpanId: "00f067aa0ba902b7",
        attributes: {
          "teleclaude.custodian.request": "read-limits",
          "teleclaude.plan": "images",
          "teleclaude.outcome": "read",
          "teleclaude.limited": false,
        },
      }),
    ]);
    // An older runner's request (no context): a trace of its own.
    const again = keeper.handle({ id: 2, type: "read-limits", plan: "images" });
    await vi.waitFor(() => expect(codex.started).toHaveLength(2));
    codex.started[1]?.resolve(undefined);
    await again;
    expect(spans[1]).toMatchObject({
      name: "read-limits",
      attributes: { "teleclaude.outcome": "none" },
    });
    expect(spans[1]?.parentSpanId).toBeUndefined();
  });

  it("lends the reader its tracer, so the read's work with other processes is in its span", async () => {
    const tracer = new Tracer({ enabled: true, sink: () => {} });
    const lent: (Tracer | undefined)[] = [];
    const keeper = reading(
      files(),
      [
        {
          provider: "codex",
          readLimits: async (_plan, _log, given) => {
            lent.push(given);
            return undefined;
          },
        },
      ],
      tracer,
    );
    await keeper.handle({ id: 1, type: "read-limits", plan: "images" });
    expect(lent).toEqual([tracer]);
  });

  it("writes a server span of every request, a refusal as an error without its words", async () => {
    const spans: SpanRecord[] = [];
    const keeper = reading(
      files(),
      [],
      new Tracer({ enabled: true, sink: (span) => spans.push(span) }),
    );
    const traceId = "4bf92f3577b34da6a3ce929d0e0e4736";
    await keeper.handle({
      id: 1,
      type: "plans",
      traceparent: `00-${traceId}-00f067aa0ba902b7-01`,
    });
    expect((await keeper.handle({ id: 2, type: "credentials", plan: "nosuch" })).ok).toBe(false);
    expect(spans).toEqual([
      expect.objectContaining({
        name: "plans",
        kind: "server",
        traceId,
        parentSpanId: "00f067aa0ba902b7",
        attributes: { "teleclaude.custodian.request": "plans", "teleclaude.outcome": "ok" },
      }),
      expect.objectContaining({
        name: "credentials",
        kind: "server",
        error: "refused",
        attributes: {
          "teleclaude.custodian.request": "credentials",
          "teleclaude.plan": "nosuch",
          "teleclaude.outcome": "refused",
          "error.type": "refused",
        },
      }),
    ]);
    expect(spans[1]?.parentSpanId).toBeUndefined();
    expect(JSON.stringify(spans)).not.toContain("there is no plan");
  });

  it("reads a plan's limits by its provider's adapter, keeps them, and answers with them", async () => {
    const codex = reader();
    const keeper = reading(files(), [{ provider: "claude" }, codex.adapter]);
    const reply = keeper.handle({ id: 1, type: "read-limits", plan: "images" });
    await vi.waitFor(() => expect(codex.started).toHaveLength(1));
    codex.started[0]?.resolve({
      windows: WINDOWS,
      limited: true,
      resetsAt: 1_800_000_000_000,
    });
    expect(await reply).toEqual({
      id: 1,
      ok: true,
      type: "limits",
      plan: "images",
      limits: {
        windows: WINDOWS,
        limited: true,
        resetsAt: 1_800_000_000_000,
        at: 1_700_000_000_000,
      },
    });
    expect(codex.asked).toEqual([{ name: "images", kind: "codex-home", folder: home }]);
    // Kept as the plan's newest reading, for every runner of the user.
    const plans = await keeper.handle({ id: 2, type: "plans" });
    expect(plans.ok && plans.type === "plans" ? plans.plans[0] : undefined).toMatchObject({
      name: "images",
      reading: { limited: true, resetsAt: 1_800_000_000_000, at: 1_700_000_000_000 },
    });
  });

  it("answers with no reading for a plan it can't read, and an error for no such plan", async () => {
    const codex = reader();
    const keeper = reading(files(), [codex.adapter]);
    for (const plan of ["sfp", "codexy"]) {
      expect(await keeper.handle({ id: 3, type: "read-limits", plan })).toEqual({
        id: 3,
        ok: true,
        type: "limits",
        plan,
      });
    }
    // A plan with a problem (no sign-in yet) isn't read either.
    const signedOut = reading(
      fakeFiles({
        texts: { [PATHS.file]: yaml },
        facts: { [home]: { kind: "dir", mode: 0o700, uid: UID } },
      }),
      [codex.adapter],
    );
    expect(await signedOut.handle({ id: 4, type: "read-limits", plan: "images" })).toEqual({
      id: 4,
      ok: true,
      type: "limits",
      plan: "images",
    });
    expect(codex.asked).toEqual([]);
    // A read that found nothing is no reading, and keeps none.
    const empty = reader();
    const nothing = reading(files(), [empty.adapter]);
    const reply = nothing.handle({ id: 5, type: "read-limits", plan: "images" });
    await vi.waitFor(() => expect(empty.started).toHaveLength(1));
    empty.started[0]?.resolve(undefined);
    expect(await reply).toEqual({ id: 5, ok: true, type: "limits", plan: "images" });
    expect(await keeper.handle({ id: 6, type: "read-limits", plan: "nope" })).toMatchObject({
      ok: false,
      error: expect.stringContaining("there is no plan nope"),
    });
    // Without readers (no harness reads limits) no plan's are read.
    expect(
      await reading(files(), []).handle({ id: 7, type: "read-limits", plan: "images" }),
    ).toEqual({ id: 7, ok: true, type: "limits", plan: "images" });
  });

  it("debounces a plan's reads: requests during a read share one trailing read", async () => {
    const codex = reader();
    const keeper = reading(files(), [codex.adapter]);
    const ask = (id: number) => keeper.handle({ id, type: "read-limits", plan: "images" });
    const first = ask(1);
    await vi.waitFor(() => expect(codex.started).toHaveLength(1));
    const during = [ask(2), ask(3), ask(4)];
    await new Promise((resolve) => setImmediate(resolve));
    expect(codex.started).toHaveLength(1);
    codex.started[0]?.resolve({ windows: WINDOWS, limited: false });
    expect(await first).toMatchObject({
      id: 1,
      limits: { windows: WINDOWS, limited: false, at: 1_700_000_000_000 },
    });
    // Exactly one more read, which answers all three.
    await vi.waitFor(() => expect(codex.started).toHaveLength(2));
    codex.started[1]?.resolve({ windows: [], limited: true });
    const answers = await Promise.all(during);
    expect(
      answers.map((each) => (each.ok && each.type === "limits" ? each.limits : undefined)),
    ).toEqual([
      { windows: [], limited: true, at: 1_700_000_000_001 },
      { windows: [], limited: true, at: 1_700_000_000_001 },
      { windows: [], limited: true, at: 1_700_000_000_001 },
    ]);
    await new Promise((resolve) => setImmediate(resolve));
    expect(codex.started).toHaveLength(2);
  });
});

describe("the custodian's socket", () => {
  let dir: string | undefined;
  afterEach(async () => {
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
      dir = undefined;
    }
  });

  it("serves a plan's token from files on disk to a runner that asks", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "tc-custody-"));
    const paths = custodyPaths(dir, { XDG_CONFIG_HOME: path.join(dir, "config") });
    await mkdir(path.join(paths.dir, "sfp"), { recursive: true, mode: 0o700 });
    await chmod(paths.dir, 0o700);
    await writeFile(paths.file, YAML, { mode: 0o600 });
    await writeFile(path.join(paths.dir, "sfp", "setup-token"), `${TOKEN}\n`, { mode: 0o600 });
    const uid = process.getuid?.();
    if (uid === undefined) {
      return;
    }
    const logs: string[] = [];
    const server = custodianServer();
    let stopped = false;
    serveCustodian(
      server,
      new Custodian({
        paths,
        files: diskCustodyFiles,
        uid,
        version: "1.2.3",
        log: (line) => logs.push(line),
      }),
      { log: (line) => logs.push(line), onStop: () => (stopped = true) },
    );
    const socket = path.join(dir, "c.sock");
    await new Promise<void>((resolve) => server.listen(socket, resolve));
    const ask = async (request: Parameters<typeof askOver>[1]): Promise<CustodianReply> => {
      const client = connect(socket);
      await new Promise((resolve) => client.once("connect", resolve));
      return askOver(client, request);
    };
    try {
      const env = await claudeCredentials("sfp", ask);
      expect(env.CLAUDE_CODE_OAUTH_TOKEN?.reveal()).toBe(TOKEN);
      // A Secret: printed, logged or serialised, it shows nothing.
      expect(String(env.CLAUDE_CODE_OAUTH_TOKEN)).toBe("[redacted]");
      expect(JSON.stringify(env)).not.toContain(TOKEN);
      await expect(claudeCredentials("nope", ask)).rejects.toThrow(/there is no plan nope/);
      expect(logs.join("\n")).not.toContain(TOKEN);
      expect(await ask({ id: 8, type: "version" })).toEqual({
        id: 8,
        ok: true,
        type: "version",
        version: "1.2.3",
      });
      expect(await ask({ id: 9, type: "stop" })).toEqual({ id: 9, ok: true, type: "stop" });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(stopped).toBe(true);
    } finally {
      server.close();
    }
  });

  it("stops only once no request is in flight, and refuses the ones after", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "tc-custody-"));
    // The token's read waits until the test lets it go.
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const files = fakeFiles();
    const slow: CustodyFiles = {
      ...files,
      read: async (file) => {
        if (file.endsWith("setup-token")) {
          await gate;
        }
        return files.read(file);
      },
    };
    const server = custodianServer();
    const events: string[] = [];
    const served = custodian(slow);
    const handle = served.handle.bind(served);
    served.handle = async (request) => {
      const reply = await handle(request);
      events.push(`handled ${request.type}`);
      return reply;
    };
    serveCustodian(server, served, {
      log: () => {},
      onStop: () => events.push("stopped"),
    });
    const socket = path.join(dir, "c.sock");
    await new Promise<void>((resolve) => server.listen(socket, resolve));
    const ask = async (request: Parameters<typeof askOver>[1]): Promise<CustodianReply> => {
      const client = connect(socket);
      await new Promise((resolve) => client.once("connect", resolve));
      return askOver(client, request);
    };
    try {
      const credentials = ask({ id: 1, type: "credentials", plan: "sfp" });
      await new Promise((resolve) => setTimeout(resolve, 20));
      const stop = ask({ id: 2, type: "stop" });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(await ask({ id: 3, type: "plans" })).toEqual({
        id: 3,
        ok: false,
        error: "the custodian is stopping",
      });
      expect(events).toEqual([]);
      release();
      expect((await credentials).ok).toBe(true);
      expect(await stop).toEqual({ id: 2, ok: true, type: "stop" });
      await new Promise((resolve) => setTimeout(resolve, 20));
      // The stop waited for the credentials in flight.
      expect(events).toEqual(["handled credentials", "stopped"]);
    } finally {
      server.close();
    }
  });

  it("answers a request it doesn't know with an error, and a limits read holds no stop", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "tc-custody-"));
    const yaml = "plans:\n  images:\n    provider: codex\n    kind: codex-home\n";
    const home = `${PATHS.dir}/images`;
    const read = Promise.withResolvers<LimitsReading | undefined>();
    const server = custodianServer();
    const events: string[] = [];
    serveCustodian(
      server,
      new Custodian({
        paths: PATHS,
        files: fakeFiles({
          texts: { [PATHS.file]: yaml, [`${home}/auth.json`]: "{}" },
          facts: {
            [home]: { kind: "dir", mode: 0o700, uid: UID },
            [`${home}/auth.json`]: { kind: "file", mode: 0o600, uid: UID },
          },
        }),
        uid: UID,
        version: "1.2.3",
        log: () => {},
        limitReaders: [{ provider: "codex", readLimits: () => read.promise }],
      }),
      { log: () => {}, onStop: () => events.push("stopped") },
    );
    const socket = path.join(dir, "c.sock");
    await new Promise<void>((resolve) => server.listen(socket, resolve));
    try {
      const client = connect(socket);
      await new Promise((resolve) => client.once("connect", resolve));
      client.setEncoding("utf8");
      const lines: unknown[] = [];
      client.on("data", (chunk: string) => {
        for (const line of chunk.split("\n").filter((each) => each !== "")) {
          lines.push(JSON.parse(line));
        }
      });
      // A newer runner's request: answered, and the connection stays.
      client.write(`${JSON.stringify({ id: 1, type: "read-the-future", plan: "images" })}\n`);
      client.write(`${JSON.stringify({ id: 2, type: "read-limits", plan: "images" })}\n`);
      client.write(`${JSON.stringify({ id: 3, type: "version" })}\n`);
      await vi.waitFor(() => expect(lines).toHaveLength(2));
      expect(lines).toEqual([
        { id: 1, ok: false, error: "this custodian doesn't know the request read-the-future" },
        { id: 3, ok: true, type: "version", version: "1.2.3" },
      ]);
      // The read still runs: a stop doesn't wait for it.
      const stopper = connect(socket);
      await new Promise((resolve) => stopper.once("connect", resolve));
      expect(await askOver(stopper, { id: 4, type: "stop" })).toEqual({
        id: 4,
        ok: true,
        type: "stop",
      });
      await vi.waitFor(() => expect(events).toEqual(["stopped"]));
      read.resolve(undefined);
      await vi.waitFor(() => expect(lines).toHaveLength(3));
      expect(lines[2]).toEqual({ id: 2, ok: true, type: "limits", plan: "images" });
      client.destroy();
    } finally {
      server.close();
    }
  });
});

/** A login's process, played by the test. */
class FakeChild implements LoginChild {
  readonly written: string[] = [];
  killed = false;
  readonly #listeners: ((text: string) => void)[] = [];
  #exit: (code: number | null) => void = () => {};
  readonly exited = new Promise<number | null>((resolve) => {
    this.#exit = resolve;
  });

  onOutput(listener: (text: string) => void): void {
    this.#listeners.push(listener);
  }
  write(text: string): void {
    this.written.push(text);
  }
  kill(): void {
    this.killed = true;
    this.#exit(null);
  }
  say(text: string): void {
    for (const listener of this.#listeners) {
      listener(text);
    }
  }
  exit(code: number): void {
    this.#exit(code);
  }
}

function fakeLoginHost(): { host: LoginHost; launches: LoginLaunch[]; children: FakeChild[] } {
  const launches: LoginLaunch[] = [];
  const children: FakeChild[] = [];
  return {
    launches,
    children,
    host: {
      spawn: (launch) => {
        const child = new FakeChild();
        launches.push(launch);
        children.push(child);
        return child;
      },
      throwaway: async () => "/tmp/teleclaude-login-1",
    },
  };
}

const CODEX_OUTPUT =
  "Follow these steps to sign in with ChatGPT using device code authorization:\n\n" +
  "1. Open this link in your browser and sign in to your account\n" +
  "   \u001b[94mhttps://auth.openai.com/codex/device\u001b[0m\n\n" +
  "2. Enter this one-time code \u001b[90m(expires in 15 minutes)\u001b[0m\n" +
  "   \u001b[94mABCD-12345\u001b[0m\n";

describe("Custodian logins", () => {
  function withLogins(files: CustodyFiles, logs: string[] = []) {
    const fake = fakeLoginHost();
    const c = new Custodian({
      paths: PATHS,
      files,
      uid: UID,
      version: "1.2.3",
      log: (line) => logs.push(line),
      login: fake.host,
      today: () => "2026-12-21",
    });
    return { c, ...fake };
  }

  it("writes a login's process in a client span, the child of its login-start's", async () => {
    const files = fakeFiles();
    const spans: SpanRecord[] = [];
    const fake = fakeLoginHost();
    const c = new Custodian({
      paths: PATHS,
      files,
      uid: UID,
      version: "1.2.3",
      log: () => {},
      login: fake.host,
      today: () => "2026-12-21",
      tracer: new Tracer({ enabled: true, sink: (span) => spans.push(span) }),
    });
    const started = c.handle({
      id: 1,
      type: "login-start",
      login: "l1",
      provider: "codex",
      plan: "chat",
    });
    await vi.waitFor(() => expect(fake.children).toHaveLength(1));
    fake.children[0]?.say(CODEX_OUTPUT);
    await started;
    const waited = c.handle({ id: 2, type: "login-wait", login: "l1" });
    await files.write(`${PATHS.dir}/chat/auth.json`, "{}");
    fake.children[0]?.exit(0);
    await waited;
    await vi.waitFor(() => expect(spans.map((span) => span.name)).toContain("login codex"));
    const start = spans.find((span) => span.name === "login-start");
    const login = spans.find((span) => span.name === "login codex");
    expect(start).toMatchObject({
      kind: "server",
      attributes: { "teleclaude.provider": "codex", "teleclaude.plan": "chat" },
    });
    expect(login).toMatchObject({
      kind: "client",
      traceId: start?.traceId,
      parentSpanId: start?.spanId,
      attributes: {
        "teleclaude.provider": "codex",
        "teleclaude.plan": "chat",
        "teleclaude.outcome": "done",
        "process.exit.code": 0,
      },
    });
    // Never the device code or the URL.
    expect(JSON.stringify(spans)).not.toContain("ABCD-12345");
  });

  it("signs in a new Codex plan in its own folder and adds it to custody.yaml, keeping comments", async () => {
    const files = fakeFiles();
    const { c, launches, children } = withLogins(files);
    const started = c.handle({
      id: 1,
      type: "login-start",
      login: "l1",
      provider: "codex",
      plan: "chat",
    });
    await vi.waitFor(() => expect(children).toHaveLength(1));
    expect(launches[0]).toEqual({ provider: "codex", dir: `${PATHS.dir}/chat` });
    expect(await files.facts(`${PATHS.dir}/chat`)).toMatchObject({ kind: "dir", mode: 0o700 });
    children[0]?.say(CODEX_OUTPUT);
    expect(await started).toEqual({
      id: 1,
      ok: true,
      type: "login",
      login: "l1",
      url: "https://auth.openai.com/codex/device",
      code: "ABCD-12345",
    });
    const waited = c.handle({ id: 2, type: "login-wait", login: "l1" });
    await files.write(`${PATHS.dir}/chat/auth.json`, "{}");
    children[0]?.exit(0);
    expect(await waited).toEqual({
      id: 2,
      ok: true,
      type: "login-done",
      login: "l1",
      plan: "chat",
      provider: "codex",
    });
    const text = (await files.read(PATHS.file)) ?? "";
    expect(text).toContain("kind: setup-token # custody/sfp/setup-token");
    expect(text).toContain(
      "  chat:\n    provider: codex\n    kind: codex-home\n    created: 2026-12-21\n",
    );
  });

  it("makes a Claude plan from the code the owner sends, the token stored and logged nowhere", async () => {
    const files = fakeFiles({
      texts: { [PATHS.file]: undefined },
      facts: { [PATHS.file]: undefined },
    });
    const logs: string[] = [];
    const removed: string[] = [];
    const remove = files.remove;
    files.remove = async (dir) => {
      removed.push(dir);
      await remove(dir);
    };
    const { c, launches, children } = withLogins(files, logs);
    const started = c.handle({
      id: 1,
      type: "login-start",
      login: "l2",
      provider: "claude",
      plan: "max",
    });
    await vi.waitFor(() => expect(children).toHaveLength(1));
    expect(launches[0]).toEqual({ provider: "claude", dir: "/tmp/teleclaude-login-1" });
    const child = children[0] as FakeChild;
    child.say(
      "\u001b[1mBrowser didn't open? Use the url below to sign in:\u001b[0m\r\n\r\nhttps://claude.ai/oauth/authorize?code=true&",
    );
    child.say("state=xyz\r\n\r\nPaste code here if prompted > ");
    expect(await started).toMatchObject({
      ok: true,
      url: "https://claude.ai/oauth/authorize?code=true&state=xyz",
    });
    expect(
      await c.handle({ id: 2, type: "login-code", login: "l2", code: "abc#def" }),
    ).toMatchObject({ ok: true, type: "login-code" });
    // Enter waits until the prompt shows the code back, masked as Claude draws it.
    expect(child.written).toEqual(["abc#def"]);
    child.say("\r\u001b[2KPaste code here if prompted > ***#d");
    expect(child.written).toEqual(["abc#def"]);
    child.say("ef");
    expect(child.written).toEqual(["abc#def", "\r"]);
    const waited = c.handle({ id: 3, type: "login-wait", login: "l2" });
    child.say(
      "\r\nYour OAuth token (valid for 1 year):\r\n\r\nsk-ant-oat01-NEW_token-1\r\n\r\nStore it",
    );
    expect(await waited).toMatchObject({
      ok: true,
      type: "login-done",
      plan: "max",
      provider: "claude",
    });
    expect(child.killed).toBe(true);
    expect(await files.read(`${PATHS.dir}/max/setup-token`)).toBe("sk-ant-oat01-NEW_token-1\n");
    expect(await files.read(PATHS.file)).toBe(
      "plans:\n  max:\n    provider: claude\n    kind: setup-token\n    created: 2026-12-21\n",
    );
    expect(removed).toEqual(["/tmp/teleclaude-login-1"]);
    expect(logs.join("\n")).not.toContain("sk-ant");
    expect(logs.join("\n")).not.toContain("abc#def");
  });

  it("cancels a login: the process killed, the half-made folder gone, its wait told", async () => {
    const files = fakeFiles();
    const { c, children } = withLogins(files);
    const started = c.handle({
      id: 1,
      type: "login-start",
      login: "l3",
      provider: "codex",
      plan: "chat",
    });
    await vi.waitFor(() => expect(children).toHaveLength(1));
    children[0]?.say(CODEX_OUTPUT);
    await started;
    const waited = c.handle({ id: 2, type: "login-wait", login: "l3" });
    expect(await c.handle({ id: 3, type: "login-cancel", login: "l3" })).toMatchObject({
      ok: true,
      type: "login-cancelled",
    });
    expect(children[0]?.killed).toBe(true);
    expect(await files.facts(`${PATHS.dir}/chat`)).toBeUndefined();
    expect(await waited).toMatchObject({ ok: false, error: "the login was cancelled" });
    expect(await files.read(PATHS.file)).toBe(YAML);
  });

  it("ends a login whose code Claude refuses, without pressing Enter to retry", async () => {
    const files = fakeFiles();
    const removed: string[] = [];
    const remove = files.remove;
    files.remove = async (dir) => {
      removed.push(dir);
      await remove(dir);
    };
    const { c, children } = withLogins(files);
    const started = c.handle({
      id: 1,
      type: "login-start",
      login: "l6",
      provider: "claude",
      plan: "max",
    });
    await vi.waitFor(() => expect(children).toHaveLength(1));
    const child = children[0] as FakeChild;
    child.say("Use the url below to sign in:\r\n\r\nhttps://claude.ai/oauth/authorize?x=1\r\n");
    await started;
    await c.handle({ id: 2, type: "login-code", login: "l6", code: "FAKECODE1234#probe" });
    const waited = c.handle({ id: 3, type: "login-wait", login: "l6" });
    child.say("Paste code here if prompted > ************#probe");
    expect(child.written).toEqual(["FAKECODE1234#probe", "\r"]);
    // As the terminal wraps it: the spaces lost.
    child.say(
      "\r\n✘OAutherror:Thatcodewasn'taccepted.Itmaybeincomplete,expired,alreadyused,orfromanearliersign-inattempt.Signinagaintogetanewcode.\r\nPressEntertoretry",
    );
    expect(await waited).toMatchObject({
      ok: false,
      error: expect.stringContaining("Claude didn't accept the code"),
    });
    expect(child.written).toEqual(["FAKECODE1234#probe", "\r"]);
    expect(child.killed).toBe(true);
    expect(removed).toContain("/tmp/teleclaude-login-1");
    expect(await files.read(PATHS.file)).toBe(YAML);
  });

  it("refuses a name in use, and tells a login that ended before its address", async () => {
    const files = fakeFiles();
    const { c, children } = withLogins(files);
    expect(
      await c.handle({ id: 1, type: "login-start", login: "l4", provider: "claude", plan: "sfp" }),
    ).toMatchObject({ ok: false, error: expect.stringContaining("there is a plan sfp already") });
    const started = c.handle({
      id: 2,
      type: "login-start",
      login: "l5",
      provider: "codex",
      plan: "chat",
    });
    await vi.waitFor(() => expect(children).toHaveLength(1));
    children[0]?.exit(1);
    expect(await started).toMatchObject({
      ok: false,
      error: "the Codex login ended without signing in (exit code 1), before it gave an address",
    });
    expect(await files.facts(`${PATHS.dir}/chat`)).toBeUndefined();
    expect(
      await new Custodian({ paths: PATHS, files, uid: UID, version: "1", log: () => {} }).handle({
        id: 3,
        type: "login-wait",
        login: "l5",
      }),
    ).toMatchObject({ ok: false, error: "this custodian runs no logins" });
  });
});

describe("maskedCode", () => {
  it("masks a code as Claude's prompt draws it", () => {
    expect(maskedCode("FAKECODE1234#probe")).toBe("************#probe");
    expect(maskedCode("abcd")).toBe("****");
  });
});
