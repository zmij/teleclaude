import { describe, expect, it } from "vitest";
import {
  type AppSpec,
  appCsp,
  chatOfScopeKey,
  chatScopeKey,
  checkFilePath,
  checkMount,
  checkStorageKey,
  followsTarget,
  matchesPattern,
  mountsOverlap,
  normalizeSpec,
  parseAccess,
  parseAppSpec,
  parseAppsAction,
  parseBytes,
  parseExpires,
  parseRate,
} from "./apps.js";

const NOW = Date.parse("2026-12-11T12:00:00Z");

describe("checkMount", () => {
  it("takes mounts in normal form", () => {
    expect(checkMount("/proto/cats/")).toBeUndefined();
    expect(checkMount("/apps/demo-1/")).toBeUndefined();
    expect(checkMount("/a.b_c/")).toBeUndefined();
  });

  it("refuses everything else, never fixing it", () => {
    for (const mount of [
      "/proto/cats", // no trailing slash
      "proto/cats/",
      "/",
      "//",
      "/proto//cats/",
      "/Proto/",
      "/proto/../cats/",
      "/proto/./",
      "/.hidden/",
      "/_x/",
      "/-x/",
      "/pr%2fto/",
      "/pr\\to/",
      "/a/b/c/d/e/f/g/",
      `/${"a".repeat(201)}/`,
    ]) {
      expect(checkMount(mount), mount).toBeDefined();
    }
  });

  it("refuses the reserved prefixes", () => {
    expect(checkMount("/webhooks/")).toMatch(/reserved/);
    expect(checkMount("/webhooks/github/")).toMatch(/reserved/);
    expect(checkMount("/health/")).toMatch(/reserved/);
    expect(checkMount("/_tc/")).toBeDefined();
  });

  it("tells nesting mounts", () => {
    expect(mountsOverlap("/proto/", "/proto/cats/")).toBe(true);
    expect(mountsOverlap("/proto/cats/", "/proto/cats/")).toBe(true);
    expect(mountsOverlap("/proto/cats/", "/proto/dogs/")).toBe(false);
    expect(mountsOverlap("/proto/cat/", "/proto/cats/")).toBe(false);
  });
});

describe("checkFilePath", () => {
  it("takes plain relative paths with allowed extensions", () => {
    expect(checkFilePath("index.html")).toBeUndefined();
    expect(checkFilePath("img/Cat_1.png")).toBeUndefined();
  });

  it("refuses traversal, dotfiles, _tc, odd names and extensions", () => {
    for (const file of [
      "../x.html",
      "a/../b.html",
      "./a.html",
      ".env",
      "a/.secret.json",
      "_tc/x.js",
      "_tcx.js",
      "a b.html",
      "a%2e.html",
      "run.sh",
      "noext",
      "/abs.html",
      "",
    ]) {
      expect(checkFilePath(file), file).toBeDefined();
    }
  });

  it("matches simple globs within one folder", () => {
    expect(matchesPattern("img/*.png", "img/a.png")).toBe(true);
    expect(matchesPattern("img/*.png", "img/sub/a.png")).toBe(false);
    expect(matchesPattern("*.js", "a.js")).toBe(true);
    expect(matchesPattern("a.js", "a.json")).toBe(false);
  });
});

describe("parseAppSpec", () => {
  const options = { folder: "My Cats", now: NOW, allowPublic: false };

  it("fills the defaults without a manifest", () => {
    const spec = parseAppSpec({}, {}, options) as AppSpec;
    expect(spec).toMatchObject({
      id: "my-cats",
      title: "my-cats",
      entry: "index.html",
      access: "owner",
      isolation: "path",
      routes: {},
    });
    expect(spec.files).toBeUndefined();
  });

  it("lets the publish request win over the manifest", () => {
    const spec = parseAppSpec(
      { id: "from-manifest", title: "Manifest", access: "owner" },
      { id: "from-tool", title: "Tool", access: { users: [5], dm: true } },
      options,
    ) as AppSpec;
    expect(spec.id).toBe("from-tool");
    expect(spec.title).toBe("Tool");
    expect(spec.access).toEqual({ users: [5], dm: true, group: false, chats: [] });
  });

  it("lists every reason a manifest is refused", () => {
    const result = parseAppSpec(
      {
        id: "Bad_Id",
        live: true,
        files: ["../x"],
        csp: { script: ["http://evil.test", "*"], connect: ["https://*.ok.test"] },
        isolation: "origin",
        routes: {
          data: { method: "GET", handler: { type: "static-json", file: "data.txt" } },
          ext: { handler: { type: "external", handler: "x" } },
          "Bad Name": { handler: { type: "agent" } },
        },
        expires: "90d",
      },
      {},
      options,
    );
    expect("errors" in result).toBe(true);
    const errors = (result as { errors: string[] }).errors.join("\n");
    expect(errors).toMatch(/unknown field live/);
    expect(errors).toMatch(/app id "Bad_Id"/);
    expect(errors).toMatch(/files: "..\/x"/);
    expect(errors).toMatch(/http:\/\/evil.test/);
    expect(errors).toMatch(/csp.script: "\*"/);
    expect(errors).toMatch(/isolation origin is not available yet/);
    expect(errors).toMatch(/routes.data.handler.file/);
    expect(errors).toMatch(/external handlers/);
    expect(errors).toMatch(/route names/);
    expect(errors).toMatch(/expires must be between/);
  });

  it("reads follow: the event sources its live events follow, all targets or some", () => {
    const spec = parseAppSpec(
      { follow: { github: { targets: ["zmij/teleclaude"] }, "probe-feed": true } },
      {},
      options,
    ) as AppSpec;
    expect(spec.follow).toEqual({ github: { targets: ["zmij/teleclaude"] }, "probe-feed": {} });
    expect(followsTarget(spec, "github", "Zmij/Teleclaude")).toBe(true);
    expect(followsTarget(spec, "github", "zmij/other")).toBe(false);
    expect(followsTarget(spec, "probe-feed", "anything")).toBe(true);
    expect(followsTarget(spec, "nope", "x")).toBe(false);
    const bad = parseAppSpec(
      { follow: { Bad: true, github: { targets: [] }, x: { targets: ["a"], what: 1 } } },
      {},
      options,
    );
    expect("errors" in bad && bad.errors).toEqual([
      "follow.Bad: not an event source's name (a-z, 0-9 and -)",
      "follow.github.targets must be a list of the source's targets (such as owner/repo)",
      "follow.x: unknown what (targets)",
    ]);
    expect(
      parseAppSpec(
        { access: "public", follow: { github: true } },
        {},
        { ...options, allowPublic: true },
      ),
    ).toEqual({ errors: ["a public app can't follow event sources: visitors are unidentified"] });
  });

  it("refuses public for sessions, takes it for the config", () => {
    expect(parseAppSpec({ access: "public" }, {}, options)).toEqual({
      errors: ["access public is only for permanent apps declared in the config"],
    });
    expect(
      (parseAppSpec({ access: "public" }, {}, { ...options, allowPublic: true }) as AppSpec).access,
    ).toBe("public");
  });

  it("keeps model routes, to answer them later, with default access and limits", () => {
    const spec = parseAppSpec(
      {
        routes: {
          data: { method: "GET", handler: { type: "static-json", file: "d.json" } },
          ask: { handler: { type: "triage", instructions: "x" } },
        },
      },
      {},
      options,
    ) as AppSpec;
    expect(spec.routes.data).toEqual({
      method: "GET",
      access: "app",
      limits: { bodyBytes: 64 * 1024, rate: { count: 60, windowMs: 60_000 }, timeoutMs: 5000 },
      handler: { type: "static-json", file: "d.json" },
    });
    expect(spec.routes.ask?.method).toBe("POST");
    expect(spec.routes.ask?.handler.type).toBe("triage");
    expect(spec.routes.ask?.limits).toEqual({
      bodyBytes: 64 * 1024,
      rate: { count: 6, windowMs: 60_000 },
      timeoutMs: 15_000,
    });
  });

  it("reads routes of an extension's types, with their methods and the extension's checks", () => {
    const routeTypes = new Map([
      ["read", { methods: ["GET"] as const, check: () => [] }],
      [
        "both",
        {
          methods: ["GET", "POST"] as const,
          check: (params: Record<string, unknown>) => (params.bad ? ["bad is bad"] : []),
        },
      ],
    ]);
    const spec = parseAppSpec(
      { routes: { r: { handler: { type: "read", repo: "X" } }, b: { handler: { type: "both" } } } },
      {},
      { ...options, routeTypes },
    ) as AppSpec;
    expect(spec.routes.r).toMatchObject({
      method: "GET",
      handler: { type: "extension", routeType: "read", params: { repo: "X" } },
    });
    expect(spec.routes.b?.method).toBe("GET");
    const refused = parseAppSpec(
      {
        routes: {
          post: { method: "POST", handler: { type: "read" } },
          per: { method: "POST", handler: { type: "both" } },
          bad: { handler: { type: "both", bad: true } },
          typo: { handler: { type: "raed" } },
        },
      },
      {},
      { ...options, routeTypes },
    ) as { errors: string[] };
    const errors = refused.errors.join("\n");
    expect(errors).toMatch(/routes.post: read routes answer GET/);
    expect(errors).toMatch(/routes.per.method: both routes have a method per sub-path/);
    expect(errors).toMatch(/routes.bad.handler: bad is bad/);
    expect(errors).toMatch(/routes.typo.handler.type must be/);
  });

  it("parses storage namespaces with their defaults and limits", () => {
    const spec = parseAppSpec(
      {
        storage: {
          votes: { scope: "user", "max-keys": 10 },
          notes: { read: "access", write: "owner", "max-value": "1KiB", notify: true },
        },
        "storage-bytes": "64KiB",
      },
      {},
      options,
    ) as AppSpec;
    expect(spec.storage).toEqual({
      votes: {
        scope: "user",
        read: "access",
        write: "access",
        maxKeys: 10,
        maxValue: 4096,
        notify: false,
      },
      notes: {
        scope: "app",
        read: "access",
        write: "owner",
        maxKeys: 1000,
        maxValue: 1024,
        notify: true,
      },
    });
    expect(spec.storageBytes).toBe(64 * 1024);
  });

  it("refuses bad namespaces: names, scopes, rights, limits, unknown fields", () => {
    const result = parseAppSpec(
      {
        storage: {
          Bad: {},
          odd: { scope: "room", read: "all", "max-keys": 0, "max-value": "1MiB", colour: "red" },
        },
      },
      {},
      options,
    );
    expect("errors" in result && result.errors).toEqual([
      "storage.Bad: namespace names are 1-40 of a-z, 0-9 and -",
      "storage.odd: unknown colour (scope, read, write, max-keys, max-value, notify)",
      "storage.odd.scope must be app, user or chat",
      "storage.odd.read must be owner, members, access or none",
      "storage.odd.max-keys must be from 1 to 10000",
      "storage.odd.max-value must be from 1 to 65536",
    ]);
  });

  it("takes the members right for reads and writes", () => {
    const spec = parseAppSpec(
      { storage: { family: { read: "members", write: "members" } } },
      {},
      options,
    );
    expect("errors" in spec).toBe(false);
    expect((spec as AppSpec).storage.family).toMatchObject({
      scope: "app",
      read: "members",
      write: "members",
    });
  });

  it("takes chat namespaces, shared by a chat's people and the owner's to write", () => {
    const spec = parseAppSpec({ storage: { board: { scope: "chat" } } }, {}, options);
    expect("errors" in spec).toBe(false);
    expect((spec as AppSpec).storage.board).toMatchObject({
      scope: "chat",
      read: "access",
      write: "owner",
    });
  });

  it("keys a chat namespace by the chat and topic, else by Telegram's chat instance", () => {
    expect(chatScopeKey({ chatId: -1001, threadId: 57, chatInstance: "-9" })).toBe("c-1001/57");
    expect(chatScopeKey({ chatId: -1001, chatInstance: "-9" })).toBe("c-1001");
    expect(chatScopeKey({ chatInstance: "-9" })).toBe("i-9");
    expect(chatScopeKey({})).toBeUndefined();
    expect(chatOfScopeKey("c-1001/57")).toEqual({ chat: -1001, thread: 57 });
    expect(chatOfScopeKey("c42")).toEqual({ chat: 42 });
    expect(chatOfScopeKey("i-9")).toEqual({ chatInstance: "-9" });
    for (const odd of ["", "42", "c", "cx", "i", "ix", "c-1/x"]) {
      expect(chatOfScopeKey(odd)).toBeUndefined();
    }
  });

  it("parses storage routes, their access and limits, and refuses writes on GET", () => {
    const spec = parseAppSpec(
      {
        storage: { votes: { scope: "user" } },
        routes: {
          vote: {
            handler: { type: "storage", ns: "votes", op: "incr" },
            access: [7, 8],
            limits: { body: "1KiB", rate: "5/s" },
          },
          tally: {
            method: "GET",
            handler: { type: "storage", ns: "votes", op: "list" },
            access: "owner",
          },
          mine: {
            method: "GET",
            handler: { type: "storage", ns: "votes", op: "get" },
            access: "members",
          },
        },
      },
      {},
      options,
    ) as AppSpec;
    expect(spec.routes.mine?.access).toBe("members");
    expect(spec.routes.vote).toEqual({
      method: "POST",
      access: [7, 8],
      limits: { bodyBytes: 1024, rate: { count: 5, windowMs: 1000 }, timeoutMs: 5000 },
      handler: { type: "storage", ns: "votes", op: "incr" },
    });
    expect(spec.routes.tally?.access).toBe("owner");
    const bad = parseAppSpec(
      {
        storage: { votes: {} },
        routes: {
          a: { method: "GET", handler: { type: "storage", ns: "votes", op: "set" } },
          b: { handler: { type: "storage", ns: "nope", op: "get" } },
          c: { handler: { type: "storage", ns: "votes", op: "drop" } },
          d: { handler: { type: "static-json", file: "d.json" }, mode: "async", access: "all" },
          e: {
            handler: { type: "triage", instructions: "x" },
            limits: { body: "2MiB", rate: "lots", timeout: "5m" },
          },
        },
      },
      {},
      options,
    );
    expect("errors" in bad && bad.errors).toEqual([
      "routes.a: set changes storage, so the route must be POST",
      "routes.b.handler.ns must name a namespace declared under storage",
      "routes.c.handler.op must be one of get, set, delete, list, incr, append",
      "routes.d.mode is for model routes (triage, delegate, agent)",
      "routes.d.access must be app, members, owner or a list of Telegram user ids",
      "routes.e.limits.body must be a size of at most 1MiB, such as 8KiB",
      "routes.e.limits.rate must be a rate such as 60/min, 5/s or 100/h",
      "routes.e.limits.timeout must be a time such as 15s, at most 120s",
    ]);
  });

  it("keeps public apps to files and GET static-json", () => {
    const result = parseAppSpec(
      {
        storage: { notes: {} },
        routes: {
          data: { method: "GET", handler: { type: "static-json", file: "d.json" } },
          ask: { handler: { type: "triage", instructions: "x" } },
        },
      },
      { access: "public" },
      { ...options, allowPublic: true },
    );
    expect("errors" in result && result.errors).toEqual([
      "a public app can't declare storage: visitors are unidentified",
      "a public app can only have GET static-json routes (visitors are unidentified): ask",
    ]);
  });

  it("brings a spec stored by schema 33 up to date", () => {
    const old = {
      id: "demo",
      title: "demo",
      entry: "index.html",
      csp: {},
      access: "owner",
      isolation: "path",
      routes: {
        data: { method: "GET", handler: { type: "static-json", file: "d.json" } },
        vote: {
          method: "POST",
          handler: {
            type: "storage",
            spec: { handler: { type: "storage", ns: "votes", op: "incr" } },
          },
        },
      },
      storage: { votes: { scope: "user" } },
    } as unknown as AppSpec;
    const spec = normalizeSpec(old);
    expect(spec.storage.votes?.scope).toBe("user");
    expect(spec.routes.data?.access).toBe("app");
    expect(spec.routes.vote?.handler).toEqual({ type: "storage", ns: "votes", op: "incr" });
    expect(normalizeSpec(spec)).toEqual(spec);
  });

  it("parses model routes a schema 34 spec kept as written", () => {
    const limits = { bodyBytes: 65536, rate: { count: 6, windowMs: 60_000 }, timeoutMs: 15_000 };
    const old = {
      id: "demo",
      title: "demo",
      entry: "index.html",
      csp: {},
      access: "owner",
      isolation: "path",
      storage: {},
      routes: {
        ask: {
          method: "POST",
          access: "app",
          limits,
          handler: {
            type: "delegate",
            spec: {
              handler: { type: "delegate", model: "sonnet", instructions: "Do it." },
              mode: "async",
              limits: { timeout: "30s" },
            },
          },
        },
        broken: {
          method: "POST",
          access: "app",
          limits,
          handler: { type: "triage", spec: { handler: { type: "triage" } } },
        },
      },
    } as unknown as AppSpec;
    const spec = normalizeSpec(old);
    expect(spec.routes.ask).toEqual({
      method: "POST",
      access: "app",
      limits: { ...limits, timeoutMs: 30_000 },
      handler: { type: "delegate", model: "sonnet", instructions: "Do it.", mode: "async" },
    });
    expect(spec.routes.broken).toBeUndefined();
    expect(normalizeSpec(spec)).toEqual(spec);
  });

  it("checks model routes' handlers", () => {
    const result = parseAppSpec(
      {
        routes: {
          a: { handler: { type: "triage" } },
          b: { handler: { type: "agent", model: "haiku" } },
          c: { handler: { type: "delegate", instructions: "x", model: "Big Model!" } },
          d: { handler: { type: "triage", instructions: "x", "instructions-file": "x.txt" } },
          e: { handler: { type: "agent", prompt: "x" }, mode: "later" },
          f: { handler: { type: "agent" }, mode: "async" },
        },
      },
      {},
      options,
    );
    expect("errors" in result && result.errors).toEqual([
      "routes.a.handler: a triage route needs instructions (or instructions-file): what its requests mean and how to answer them",
      "routes.b.handler.model is for triage and delegate routes; the session answers agent routes",
      "routes.c.handler.model must be a model such as haiku or sonnet",
      "routes.d.handler: instructions or instructions-file, not both",
      "routes.e.handler: unknown prompt (type, instructions, instructions-file, model, session, role)",
      "routes.e.mode must be sync or async",
    ]);
    const ok = parseAppSpec(
      { routes: { f: { handler: { type: "agent" }, mode: "async" } } },
      {},
      options,
    ) as AppSpec;
    expect(ok.routes.f?.handler).toEqual({ type: "agent", mode: "async" });
    // A target session (#225); session: alone is an agent route for that session.
    const targeted = parseAppSpec(
      {
        routes: {
          g: { handler: { type: "agent", session: "design" } },
          h: { handler: { session: "coder" }, mode: "async" },
        },
      },
      {},
      options,
    ) as AppSpec;
    expect(targeted.routes.g?.handler).toEqual({ type: "agent", mode: "sync", session: "design" });
    expect(targeted.routes.h?.handler).toEqual({ type: "agent", mode: "async", session: "coder" });
  });
});

describe("parseAppsAction answer", () => {
  it("validates an answer", () => {
    expect(
      parseAppsAction({ kind: "answer", request: "rAAAAAAAAAAAAAAAA", body: { a: 1 } }),
    ).toEqual({ kind: "answer", request: "rAAAAAAAAAAAAAAAA", status: 200, body: { a: 1 } });
    expect(() => parseAppsAction({ kind: "answer", request: "x" })).toThrow(/request is required/);
    expect(() =>
      parseAppsAction({ kind: "answer", request: "rAAAAAAAAAAAAAAAA", status: 500 }),
    ).toThrow(/status must be one of 200, 400, 403, 404, 422/);
    expect(() =>
      parseAppsAction({
        kind: "answer",
        request: "rAAAAAAAAAAAAAAAA",
        body: "x".repeat(300 * 1024),
      }),
    ).toThrow(/at most 262144/);
    expect(() =>
      parseAppsAction({ kind: "answer", request: "rAAAAAAAAAAAAAAAA", by: "robot" }),
    ).toThrow(/by must be/);
  });
});

describe("parseAppsAction push", () => {
  it("validates a push", () => {
    expect(
      parseAppsAction({ kind: "push", app: "board", channel: "app", type: "moved", data: [1] }),
    ).toEqual({ kind: "push", app: "board", channel: "app", type: "moved", data: [1] });
    expect(
      parseAppsAction({ kind: "push", app: "board", channel: "user", type: "ping", user: 42 }),
    ).toEqual({ kind: "push", app: "board", channel: "user", type: "ping", user: 42 });
    expect(
      parseAppsAction({
        kind: "push",
        app: "board",
        channel: "reviewers",
        type: "turn.next",
        access: [42, 43],
      }),
    ).toMatchObject({ channel: "reviewers", access: [42, 43] });
    const push = (extra: Record<string, unknown>) => () =>
      parseAppsAction({ kind: "push", app: "board", channel: "app", type: "x", ...extra });
    expect(push({ channel: "_version" })).toThrow(/channel must be/);
    expect(push({ channel: "Big" })).toThrow(/channel must be/);
    expect(push({ type: "no spaces" })).toThrow(/type must be/);
    expect(push({ data: "x".repeat(65 * 1024) })).toThrow(/at most 65536/);
    expect(push({ channel: "user" })).toThrow(/needs user/);
    expect(push({ user: 42 })).toThrow(/only for the user channel/);
    expect(push({ access: "owner" })).toThrow(/access is for named channels/);
    expect(push({ channel: "team", access: "everyone" })).toThrow(/access/);
  });
});

describe("parseRate and storage keys", () => {
  it("parses rates", () => {
    expect(parseRate("60/min")).toEqual({ count: 60, windowMs: 60_000 });
    expect(parseRate("5/s")).toEqual({ count: 5, windowMs: 1000 });
    expect(parseRate("100/h")).toEqual({ count: 100, windowMs: 3_600_000 });
    expect(parseRate("0/min")).toBeUndefined();
    expect(parseRate("fast")).toBeUndefined();
  });

  it("checks keys", () => {
    expect(checkStorageKey("vote-1.a_b~c")).toBeUndefined();
    expect(checkStorageKey(".hidden")).toBeDefined();
    expect(checkStorageKey("a/b")).toBeDefined();
    expect(checkStorageKey("")).toBeDefined();
    expect(checkStorageKey("x".repeat(129))).toBeDefined();
  });
});

describe("parseAccess, parseExpires, parseBytes", () => {
  it("parses access rules", () => {
    expect(parseAccess(undefined)).toBe("owner");
    expect(parseAccess({ users: [1, 2], group: true, chats: [-100] })).toEqual({
      users: [1, 2],
      dm: false,
      group: true,
      chats: [-100],
    });
    expect(parseAccess("any")).toBe("any");
    expect(parseAccess({ users: [1], app: true })).toEqual({
      users: [1],
      dm: false,
      group: false,
      app: true,
      chats: [],
    });
    // app: false is the same as leaving it out.
    expect(parseAccess({ app: false })).toEqual({ users: [], dm: false, group: false, chats: [] });
    expect(parseAccess({ app: "yes" })).toHaveProperty("error");
    expect(parseAccess({ users: [-1] })).toHaveProperty("error");
    expect(parseAccess({ chats: [5] })).toHaveProperty("error");
    expect(parseAccess({ everyone: true })).toHaveProperty("error");
    expect(parseAccess("all")).toHaveProperty("error");
  });

  it("parses expiry within 30 minutes and 30 days", () => {
    expect(parseExpires("2h", NOW)).toBe(NOW + 2 * 3_600_000);
    expect(parseExpires("2026-12-12T12:00:00Z", NOW)).toBe(Date.parse("2026-12-12T12:00:00Z"));
    expect(typeof parseExpires("10m", NOW)).toBe("string");
    expect(typeof parseExpires("31d", NOW)).toBe("string");
  });

  it("parses sizes", () => {
    expect(parseBytes("20MiB")).toBe(20 * 1024 * 1024);
    expect(parseBytes(1000)).toBe(1000);
    expect(parseBytes("lots")).toBeUndefined();
  });
});

describe("appCsp", () => {
  it("scopes a path app to its own mount", () => {
    const spec = parseAppSpec(
      { csp: { img: ["https://avatars.example.com"], "inline-scripts": true } },
      {},
      { folder: "demo", now: NOW, allowPublic: false },
    ) as AppSpec;
    const csp = appCsp("https://h.test/tlc", "/apps/demo/", spec.csp);
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain(
      "script-src https://h.test/tlc/apps/demo/ https://h.test/tlc/_tc/sdk/ https://telegram.org/js/telegram-web-app.js 'unsafe-inline'",
    );
    expect(csp).toContain("connect-src https://h.test/tlc/apps/demo/;");
    expect(csp).toContain(
      "img-src https://h.test/tlc/apps/demo/ data: https://avatars.example.com",
    );
    expect(csp).toContain("frame-ancestors https://web.telegram.org https://*.telegram.org");
    expect(csp).not.toContain("'self'");
  });

  it("puts a sandboxed app's pages in an opaque origin", () => {
    const spec = parseAppSpec(
      { isolation: "sandbox" },
      {},
      {
        folder: "demo",
        now: NOW,
        allowPublic: false,
      },
    ) as AppSpec;
    expect(spec.isolation).toBe("sandbox");
    const csp = appCsp("https://h.test/tlc", "/apps/demo/", spec.csp, spec.isolation);
    expect(
      csp.startsWith("sandbox allow-scripts allow-forms allow-popups; default-src 'none'"),
    ).toBe(true);
    expect(csp).not.toContain("allow-same-origin");
    expect(appCsp("https://h.test/tlc", "/apps/demo/", spec.csp)).not.toContain("sandbox");
  });
});

describe("parseAppsAction", () => {
  it("validates each kind", () => {
    expect(
      parseAppsAction({
        kind: "publish",
        dir: "/tmp/x",
        command: { name: "/cats", description: "Cats" },
      }),
    ).toEqual({
      kind: "publish",
      dir: "/tmp/x",
      command: { name: "cats", description: "Cats" },
    });
    expect(parseAppsAction({ kind: "link", app: "cats", userId: 5 })).toEqual({
      kind: "link",
      app: "cats",
      userId: 5,
    });
    expect(parseAppsAction({ kind: "list" })).toEqual({ kind: "list" });
    expect(() => parseAppsAction({ kind: "publish", dir: "relative" })).toThrow(/absolute/);
    expect(() => parseAppsAction({ kind: "link" })).toThrow(/app is required/);
    expect(() => parseAppsAction({ kind: "link", app: "x", param: "a b" })).toThrow(/param/);
    expect(parseAppsAction({ kind: "link", app: "x", chatId: -5, shared: true })).toEqual({
      kind: "link",
      app: "x",
      chatId: -5,
      shared: true,
    });
    expect(() => parseAppsAction({ kind: "link", app: "x", shared: true })).toThrow(/shared/);
    expect(() =>
      parseAppsAction({ kind: "link", app: "x", chatId: -5, userId: 3, shared: true }),
    ).toThrow(/shared/);
    expect(() => parseAppsAction({ kind: "link", app: "x", chatId: -5, shared: "yes" })).toThrow(
      /shared/,
    );
    expect(() =>
      parseAppsAction({
        kind: "publish",
        dir: "/x",
        command: { name: "Bad Name", description: "d" },
      }),
    ).toThrow(/command/);
    expect(() => parseAppsAction({ kind: "nuke" })).toThrow(/kind/);
  });

  it("validates storage actions", () => {
    expect(
      parseAppsAction({
        kind: "storage",
        app: "poll",
        ns: "votes",
        op: "set",
        key: "a",
        value: null,
      }),
    ).toEqual({ kind: "storage", app: "poll", ns: "votes", op: "set", key: "a", value: null });
    expect(
      parseAppsAction({
        kind: "storage",
        app: "poll",
        ns: "votes",
        op: "list",
        prefix: "a",
        limit: 5,
      }),
    ).toEqual({ kind: "storage", app: "poll", ns: "votes", op: "list", prefix: "a", limit: 5 });
    expect(() =>
      parseAppsAction({ kind: "storage", app: "p", ns: "Votes", op: "get", key: "a" }),
    ).toThrow(/ns/);
    expect(() =>
      parseAppsAction({ kind: "storage", app: "p", ns: "v", op: "drop", key: "a" }),
    ).toThrow(/op must be/);
    expect(() => parseAppsAction({ kind: "storage", app: "p", ns: "v", op: "get" })).toThrow(/key/);
    expect(() =>
      parseAppsAction({ kind: "storage", app: "p", ns: "v", op: "set", key: "a" }),
    ).toThrow(/needs a value/);
    expect(() =>
      parseAppsAction({ kind: "storage", app: "p", ns: "v", op: "list", limit: 500 }),
    ).toThrow(/limit/);
  });

  it("names a chat namespace's chat and topic, or its chat instance", () => {
    const base = { kind: "storage", app: "p", ns: "board", op: "get", key: "turn" };
    expect(parseAppsAction({ ...base, chat: -1001, thread: 57 })).toEqual({
      ...base,
      chat: -1001,
      thread: 57,
    });
    expect(parseAppsAction({ ...base, chatInstance: "-42" })).toEqual({
      ...base,
      chatInstance: "-42",
    });
    expect(() => parseAppsAction({ ...base, chat: 0 })).toThrow(/chat must be/);
    expect(() => parseAppsAction({ ...base, thread: 57 })).toThrow(/with its chat/);
    expect(() => parseAppsAction({ ...base, chatInstance: "x" })).toThrow(/chat_instance/);
    expect(() => parseAppsAction({ ...base, chat: -1, chatInstance: "-42" })).toThrow(/not both/);
  });
});

describe("parseAppsAction menu", () => {
  it("reads the app, whose chat and the text, or a reset", () => {
    expect(parseAppsAction({ kind: "menu", app: "board", userId: 7, text: "Board" })).toEqual({
      kind: "menu",
      app: "board",
      userId: 7,
      text: "Board",
    });
    expect(parseAppsAction({ kind: "menu" })).toEqual({ kind: "menu" });
  });

  it("refuses groups, empty text, and text without an app", () => {
    expect(() => parseAppsAction({ kind: "menu", app: "board", userId: -100 })).toThrow(
      /private chats/,
    );
    expect(() => parseAppsAction({ kind: "menu", app: "board", text: " " })).toThrow(/empty/);
    expect(() => parseAppsAction({ kind: "menu", text: "Board" })).toThrow(/default menu/);
  });
});

describe("parseAppsAction publish from contents", () => {
  const upload = "0123456789abcdef0123456789abcdef";
  it("takes a folder's name and its files, each with its upload", () => {
    expect(
      parseAppsAction({
        kind: "publish",
        contents: { name: "game", files: [{ path: "index.html", upload }, { path: "a/b.txt" }] },
        title: "Game",
      }),
    ).toEqual({
      kind: "publish",
      contents: { name: "game", files: [{ path: "index.html", upload }, { path: "a/b.txt" }] },
      title: "Game",
    });
  });

  it.each([
    ["both a folder and contents", { dir: "/a", contents: { name: "g", files: [{ path: "x" }] } }],
    ["a path out of the folder", { contents: { name: "g", files: [{ path: "../x" }] } }],
    ["an absolute path", { contents: { name: "g", files: [{ path: "/etc/passwd" }] } }],
    ["an empty part", { contents: { name: "g", files: [{ path: "a//b" }] } }],
    ["a repeated path", { contents: { name: "g", files: [{ path: "a" }, { path: "a" }] } }],
    [
      "a file that is a folder",
      { contents: { name: "g", files: [{ path: "a" }, { path: "a/b" }] } },
    ],
    ["a bad name", { contents: { name: "../g", files: [{ path: "a" }] } }],
    ["no files", { contents: { name: "g", files: [] } }],
    ["a bad upload", { contents: { name: "g", files: [{ path: "a", upload: "../x" }] } }],
  ])("refuses %s", (_what, action) => {
    expect(() => parseAppsAction({ kind: "publish", ...action })).toThrow();
  });
});
