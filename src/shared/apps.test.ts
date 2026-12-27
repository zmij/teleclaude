import { describe, expect, it } from "vitest";
import {
  type AppSpec,
  appCsp,
  checkFilePath,
  checkMount,
  followsTarget,
  formatSize,
  legacyStorageOf,
  matchesPattern,
  mountsOverlap,
  normalizeSpec,
  parseAccess,
  parseAppSpec,
  parseAppsAction,
  parseBytes,
  parseExpires,
  parseRate,
  STORAGE_GONE,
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

  it("takes a code route's env names, never in a sandboxed app", () => {
    const manifest = (env: unknown) => ({
      routes: { draw: { handler: { type: "code", run: "server/draw.mjs", env } } },
    });
    const spec = parseAppSpec(manifest(["WORDS_FILE"]), {}, options) as AppSpec;
    expect(spec.routes.draw?.handler).toEqual({
      type: "code",
      run: "server/draw.mjs",
      env: ["WORDS_FILE"],
    });
    expect(parseAppSpec(manifest(["NODE_OPTIONS"]), {}, options)).toEqual({
      errors: [expect.stringMatching(/routes\.draw\.handler\.env can't pass NODE_OPTIONS/)],
    });
    expect(parseAppSpec(manifest("WORDS_FILE"), {}, options)).toEqual({
      errors: [expect.stringMatching(/handler\.env must be a list/)],
    });
    expect(parseAppSpec(manifest(["WORDS_FILE"]), { isolation: "sandbox" }, options)).toEqual({
      errors: ["an app with sandbox isolation gets no environment variables (a code route's env)"],
    });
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
      limits: { rate: { count: 60, windowMs: 60_000 }, timeoutMs: 5000 },
      handler: { type: "static-json", file: "d.json" },
    });
    expect(spec.routes.ask?.method).toBe("POST");
    expect(spec.routes.ask?.handler.type).toBe("triage");
    // No body size: the bot's upload limit, applied when a request comes.
    expect(spec.routes.ask?.limits).toEqual({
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

  it("refuses storage in a new manifest: the app keeps its own data", () => {
    const refused = parseAppSpec(
      {
        storage: { votes: { scope: "user" } },
        "storage-bytes": "64KiB",
        routes: { vote: { handler: { type: "storage", ns: "votes", op: "incr" } } },
      },
      {},
      options,
    ) as { errors: string[] };
    expect(refused.errors).toEqual([
      `app.json: storage: ${STORAGE_GONE}`,
      `app.json: storage-bytes: ${STORAGE_GONE}`,
      `routes.vote.handler: storage routes are gone: ${STORAGE_GONE}`,
    ]);
    expect(STORAGE_GONE).toMatch(/tc\.db\(\)/);
  });

  it("takes any body size up to the bot's upload limit, and refuses one above it", () => {
    const route = (body: string) => ({
      routes: { draw: { handler: { type: "code", run: "main.mjs" }, limits: { body } } },
    });
    const max = { ...options, maxBodyBytes: 3 * 1024 ** 2 };
    const big = parseAppSpec(route("3MiB"), {}, max) as AppSpec;
    expect(big.routes.draw?.limits.bodyBytes).toBe(3 * 1024 ** 2);
    // Above the old 1MiB, without the bot's limit known: taken.
    expect(
      (parseAppSpec(route("20MiB"), {}, options) as AppSpec).routes.draw?.limits.bodyBytes,
    ).toBe(20 * 1024 ** 2);
    expect((parseAppSpec(route("4MiB"), {}, max) as { errors: string[] }).errors).toEqual([
      "routes.draw.limits.body is at most 3MiB on this bot (apps.links.upload-max-size)",
    ]);
    expect(formatSize(3 * 1024 ** 2)).toBe("3MiB");
    expect(formatSize(2 * 1024 ** 3)).toBe("2GiB");
    expect(formatSize(1500)).toBe("1500B");
  });

  it("parses routes' access and limits, and refuses bad ones", () => {
    const spec = parseAppSpec(
      {
        routes: {
          ask: {
            handler: { type: "triage", instructions: "x" },
            access: [7, 8],
            limits: { body: "1KiB", rate: "5/s" },
          },
          data: {
            method: "GET",
            handler: { type: "static-json", file: "d.json" },
            access: "members",
          },
        },
      },
      {},
      options,
    ) as AppSpec;
    expect(spec.routes.data?.access).toBe("members");
    expect(spec.routes.ask).toMatchObject({
      method: "POST",
      access: [7, 8],
      limits: { bodyBytes: 1024, rate: { count: 5, windowMs: 1000 } },
    });
    const bad = parseAppSpec(
      {
        routes: {
          d: { handler: { type: "static-json", file: "d.json" }, mode: "async", access: "all" },
          e: {
            handler: { type: "triage", instructions: "x" },
            limits: { body: "lots", rate: "lots", timeout: "5m" },
          },
        },
      },
      {},
      options,
    );
    expect("errors" in bad && bad.errors).toEqual([
      "routes.d.mode is for model routes (triage, delegate, agent)",
      "routes.d.access must be app, members, owner or a list of Telegram user ids",
      "routes.e.limits.body must be a size such as 8KiB or 20MiB",
      "routes.e.limits.rate must be a rate such as 60/min, 5/s or 100/h",
      "routes.e.limits.timeout must be a time such as 15s, at most 120s",
    ]);
  });

  it("keeps public apps to files and GET static-json", () => {
    const result = parseAppSpec(
      {
        routes: {
          data: { method: "GET", handler: { type: "static-json", file: "d.json" } },
          ask: { handler: { type: "triage", instructions: "x" } },
        },
      },
      { access: "public" },
      { ...options, allowPublic: true },
    );
    expect("errors" in result && result.errors).toEqual([
      "a public app can only have GET static-json routes (visitors are unidentified): ask",
    ]);
  });

  it("loads a stored spec that still declares storage, without it", () => {
    const stored = {
      id: "demo",
      title: "demo",
      entry: "index.html",
      csp: {},
      access: "owner",
      isolation: "path",
      routes: {
        data: {
          method: "GET",
          access: "app",
          limits: { bodyBytes: 1024, rate: { count: 5, windowMs: 1000 }, timeoutMs: 5000 },
          handler: { type: "static-json", file: "d.json" },
        },
        vote: {
          method: "POST",
          access: "app",
          limits: { bodyBytes: 1024, rate: { count: 5, windowMs: 1000 }, timeoutMs: 5000 },
          handler: { type: "storage", ns: "votes", op: "incr" },
        },
      },
      storage: { votes: { scope: "user", read: "access", write: "access" } },
      storageBytes: 1024,
    } as unknown as AppSpec;
    expect(legacyStorageOf(stored)).toEqual([
      "storage namespace votes",
      "storage-bytes",
      "storage route vote",
    ]);
    const spec = normalizeSpec(stored);
    expect(Object.keys(spec.routes)).toEqual(["data"]);
    expect("storage" in spec || "storageBytes" in spec).toBe(false);
    expect(legacyStorageOf(spec)).toEqual([]);
    expect(normalizeSpec(spec)).toEqual(spec);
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
      },
    } as unknown as AppSpec;
    const spec = normalizeSpec(old);
    expect(spec.routes.data?.access).toBe("app");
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
      limits: { rate: limits.rate, timeoutMs: 30_000 },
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

describe("parseRate", () => {
  it("parses rates", () => {
    expect(parseRate("60/min")).toEqual({ count: 60, windowMs: 60_000 });
    expect(parseRate("5/s")).toEqual({ count: 5, windowMs: 1000 });
    expect(parseRate("100/h")).toEqual({ count: 100, windowMs: 3_600_000 });
    expect(parseRate("0/min")).toBeUndefined();
    expect(parseRate("fast")).toBeUndefined();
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
    expect(csp).toContain(
      "connect-src https://h.test/tlc/apps/demo/ wss://h.test/tlc/apps/demo/_tc/relay;",
    );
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

  it("has no storage action any more", () => {
    expect(() =>
      parseAppsAction({ kind: "storage", app: "p", ns: "v", op: "get", key: "a" }),
    ).toThrow(/kind must be/);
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
