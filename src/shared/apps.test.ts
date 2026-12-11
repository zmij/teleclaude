import { describe, expect, it } from "vitest";
import {
  type AppSpec,
  appCsp,
  checkFilePath,
  checkMount,
  matchesPattern,
  mountsOverlap,
  parseAccess,
  parseAppSpec,
  parseAppsAction,
  parseBytes,
  parseExpires,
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
        isolation: "sandbox",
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
    expect(errors).toMatch(/isolation sandbox is not available yet/);
    expect(errors).toMatch(/routes.data.handler.file/);
    expect(errors).toMatch(/external handlers/);
    expect(errors).toMatch(/route names/);
    expect(errors).toMatch(/expires must be between/);
  });

  it("refuses public for sessions, takes it for the config", () => {
    expect(parseAppSpec({ access: "public" }, {}, options)).toEqual({
      errors: ["access public is only for permanent apps declared in the config"],
    });
    expect(
      (parseAppSpec({ access: "public" }, {}, { ...options, allowPublic: true }) as AppSpec).access,
    ).toBe("public");
  });

  it("keeps model and storage routes, to answer them later", () => {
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
      handler: { type: "static-json", file: "d.json" },
    });
    expect(spec.routes.ask?.method).toBe("POST");
    expect(spec.routes.ask?.handler.type).toBe("triage");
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
    expect(() =>
      parseAppsAction({
        kind: "publish",
        dir: "/x",
        command: { name: "Bad Name", description: "d" },
      }),
    ).toThrow(/command/);
    expect(() => parseAppsAction({ kind: "nuke" })).toThrow(/kind/);
  });
});
