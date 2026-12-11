import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type AppsConfig, DAY_MS } from "../shared/apps.js";
import { parseConfig } from "../shared/config.js";
import { Logger } from "../shared/telemetry/logger.js";
import { AppsHttp } from "./apps-http.js";
import { AppsError, AppsService, type LinkDelivery } from "./apps-service.js";
import { route } from "./routing.js";
import { MessageStore } from "./store.js";
import { WebhookServer } from "./webhook-server.js";

const OWNER = 41;
const FRIEND = 42;
const STRANGER = 43;
const PUBLIC_URL = "https://apps.example.test/tlc";
const ORIGIN = "https://apps.example.test";
const T0 = Date.parse("2026-12-11T12:00:00Z");

interface Harness {
  root: string;
  store: MessageStore;
  service: AppsService;
  server: WebhookServer;
  base: string;
  links: LinkDelivery[];
  notices: string[];
  logs: string[];
  clock: { now: number };
  commandChanges: number;
  /** Turns a link the sidecar sent into a local URL. */
  local(url: string): string;
}

let h: Harness;

async function harness(config: Partial<AppsConfig> = {}): Promise<Harness> {
  const root = await mkdtemp(path.join(tmpdir(), "apps-"));
  const store = MessageStore.open(path.join(root, "bot.sqlite"));
  store.grant({ id: FRIEND, name: "Friend" }, "dm");
  const links: LinkDelivery[] = [];
  const notices: string[] = [];
  const logs: string[] = [];
  const clock = { now: T0 };
  const state = { commandChanges: 0 };
  const service = new AppsService({
    config: {
      publicUrl: PUBLIC_URL,
      maxApps: 3,
      maxAppBytes: 1024 * 1024,
      unusedAfterMs: 7 * DAY_MS,
      permanent: [],
      ...config,
    },
    basePath: "/tlc",
    dir: path.join(root, "apps"),
    store: store.apps,
    ownerId: OWNER,
    accessOf: (userId) => store.accessOf(userId, OWNER),
    isMember: async (chatId, userId) => chatId === -100 && userId === STRANGER + 100,
    sendLink: async (link) => {
      links.push(link);
      return "in their private chat";
    },
    notifyOwner: async (text) => {
      notices.push(text);
    },
    commandTaken: (name) => (name === "help" ? "one of teleclaude's own commands" : undefined),
    onCommandsChange: () => {
      state.commandChanges += 1;
    },
    events: new Logger({ level: "debug", sinks: [(record) => logs.push(JSON.stringify(record))] }),
    now: () => clock.now,
    home: path.join(root, "home"),
  });
  await service.start();
  const http = new AppsHttp(service);
  const server = new WebhookServer({
    config: { host: "127.0.0.1", port: 0, basePath: "/tlc" },
    events: new Logger({ level: "info", sinks: [] }),
    onGithub: async () => {},
    apps: (req, res, sub) => http.handle(req, res, sub),
  });
  await server.start();
  const base = `http://127.0.0.1:${server.port}`;
  return {
    root,
    store,
    service,
    server,
    base,
    links,
    notices,
    logs,
    clock,
    get commandChanges() {
      return state.commandChanges;
    },
    local: (url) => url.replace(ORIGIN, base),
  };
}

async function folder(name: string, files: Record<string, string>): Promise<string> {
  const dir = path.join(h.root, "src", name);
  for (const [file, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await writeFile(path.join(dir, file), content);
  }
  return dir;
}

/** A GET with the path exactly as given. */
function raw(target: string, cookie: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port: h.server.port, path: target, headers: { cookie } },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          body += chunk;
        });
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
      },
    );
    req.on("error", reject);
    req.end();
  });
}

async function publish(dir: string, extra: Record<string, unknown> = {}) {
  return h.service.run({ kind: "publish", dir, ...extra }, "session test");
}

/** Sends an entry link to a person and opens it: the session cookie. */
async function enter(app: string, userId = OWNER): Promise<string> {
  await h.service.run({ kind: "link", app, userId }, "session test");
  const link = h.links.at(-1) as LinkDelivery;
  const response = await fetch(h.local(link.url), { redirect: "manual" });
  expect(response.status).toBe(200);
  const cookie = response.headers.get("set-cookie") as string;
  return cookie.split(";")[0] as string;
}

beforeEach(async () => {
  h = await harness();
});

afterEach(async () => {
  h.service.stop();
  await h.server.close();
  h.store.close();
  await rm(h.root, { recursive: true, force: true });
});

describe("publishing", () => {
  it("publishes a folder at its default mount, and serves it only with a session", async () => {
    const dir = await folder("demo", {
      "index.html": "<h1>v1</h1>",
      "app.js": "console.log(1)",
      ".env": "SECRET=1",
      "notes.md": "draft",
      "app.json": JSON.stringify({ title: "Demo" }),
    });
    const outcome = await publish(dir);
    expect(outcome.summary).toMatch(
      /Published demo version 1 at https:\/\/apps.example.test\/tlc\/apps\/demo\//,
    );
    expect(outcome.app).toMatchObject({
      id: "demo",
      title: "Demo",
      mount: "/apps/demo/",
      files: 2,
    });
    expect(outcome.skipped).toEqual(
      expect.arrayContaining([".env (name)", "notes.md (extension)"]),
    );

    const anonymous = await fetch(`${h.base}/tlc/apps/demo/`);
    expect(anonymous.status).toBe(401);
    expect(await anonymous.text()).toMatch(/needs an entry link/);

    const cookie = await enter("demo");
    const page = await fetch(`${h.base}/tlc/apps/demo/`, { headers: { cookie } });
    expect(page.status).toBe(200);
    expect(await page.text()).toBe("<h1>v1</h1>");
    expect(page.headers.get("cache-control")).toBe("no-store");
    expect(page.headers.get("x-teleclaude-app-version")).toBe("1");
    expect(page.headers.get("x-teleclaude-mount")).toBe("/tlc/apps/demo/");
    expect(page.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(page.headers.get("x-content-type-options")).toBe("nosniff");
    expect(page.headers.get("referrer-policy")).toBe("no-referrer");
    expect(page.headers.get("content-security-policy")).toContain(
      `connect-src ${PUBLIC_URL}/apps/demo/;`,
    );
    const js = await fetch(`${h.base}/tlc/apps/demo/app.js`, { headers: { cookie } });
    expect(js.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    for (const hidden of ["app.json", ".env", "notes.md", "missing.html"]) {
      const response = await fetch(`${h.base}/tlc/apps/demo/${hidden}`, { headers: { cookie } });
      expect(response.status, hidden).toBe(404);
    }
  });

  it("replaces on the same id, says when nothing changed, and reports the new version", async () => {
    const dir = await folder("demo", { "index.html": "v1" });
    await publish(dir);
    const cookie = await enter("demo");
    expect((await publish(dir)).summary).toMatch(/unchanged: still version 1/);
    await writeFile(path.join(dir, "index.html"), "v2");
    const outcome = await publish(dir);
    expect(outcome.summary).toMatch(/Updated demo version 2/);
    const page = await fetch(`${h.base}/tlc/apps/demo/`, { headers: { cookie } });
    expect(await page.text()).toBe("v2");
    const version = await fetch(`${h.base}/tlc/apps/demo/_tc/version`, { headers: { cookie } });
    expect(await version.json()).toEqual({ version: 2 });
  });

  it("serves a snapshot: later changes to the folder aren't served until published", async () => {
    const dir = await folder("demo", { "index.html": "v1" });
    await publish(dir);
    const cookie = await enter("demo");
    await writeFile(path.join(dir, "index.html"), "edited");
    await rm(path.join(dir, "index.html"));
    const page = await fetch(`${h.base}/tlc/apps/demo/`, { headers: { cookie } });
    expect(await page.text()).toBe("v1");
  });

  it("refuses symlinks it is asked for, and skips others", async () => {
    const dir = await folder("demo", { "index.html": "x" });
    const secret = path.join(h.root, "secret.json");
    await writeFile(secret, "{}");
    await symlink(secret, path.join(dir, "data.json"));
    const outcome = await publish(dir);
    expect(outcome.skipped).toEqual(["data.json (symlink)"]);
    const listed = await folder("listed", {
      "index.html": "x",
      "app.json": JSON.stringify({ files: ["index.html", "*.json"] }),
    });
    await symlink(secret, path.join(listed, "data.json"));
    await expect(publish(listed)).rejects.toThrow(/data.json is a symlink/);
  });

  it("validates mounts: reserved, nested, taken, and taken over with replace", async () => {
    const a = await folder("aaa", { "index.html": "a" });
    const b = await folder("bbb", { "index.html": "b" });
    await expect(publish(a, { mount: "/webhooks/x/" })).rejects.toThrow(/reserved/);
    await expect(publish(a, { mount: "/_tc/" })).rejects.toThrow(/mount/);
    await expect(publish(a, { mount: "/proto" })).rejects.toThrow(/start and end with/);
    await publish(a, { mount: "/proto/cats/" });
    await expect(publish(b, { mount: "/proto/" })).rejects.toThrow(/nests with \/proto\/cats\//);
    await expect(publish(b, { mount: "/proto/cats/" })).rejects.toThrow(/pass replace/);
    const taken = await publish(b, { mount: "/proto/cats/", replace: true });
    expect(taken.app?.id).toBe("bbb");
    expect(h.service.get("aaa")?.discardedAt).toBeDefined();
  });

  it("moves an app to a new mount and ends its sessions", async () => {
    const dir = await folder("demo", { "index.html": "x" });
    await publish(dir);
    const cookie = await enter("demo");
    const moved = await publish(dir, { mount: "/proto/demo/" });
    expect(moved.notes).toEqual([expect.stringMatching(/moved from \/apps\/demo\//)]);
    const old = await fetch(`${h.base}/tlc/apps/demo/`, { headers: { cookie } });
    expect(old.status).toBe(404);
    const fresh = await fetch(`${h.base}/tlc/proto/demo/`, { headers: { cookie } });
    expect(fresh.status).toBe(401);
  });

  it("caps the number of scratch apps", async () => {
    for (const name of ["one", "two", "three"]) {
      await publish(await folder(name, { "index.html": name }));
    }
    await expect(publish(await folder("four", { "index.html": "4" }))).rejects.toThrow(
      /max-apps 3/,
    );
  });

  it("refuses public access and unavailable isolation for scratch apps", async () => {
    const dir = await folder("demo", { "index.html": "x" });
    await expect(publish(dir, { access: "public" })).rejects.toThrow(/only for permanent apps/);
    await expect(publish(dir, { isolation: "origin" })).rejects.toThrow(/not available yet/);
  });

  it("discards an app: 410, sessions and its command gone", async () => {
    const dir = await folder("demo", { "index.html": "x" });
    await publish(dir, { command: { name: "demo", description: "The demo" } });
    expect(h.service.commands().get("demo")).toEqual({ description: "The demo", app: "demo" });
    const cookie = await enter("demo");
    const changes = h.commandChanges;
    const outcome = await h.service.run({ kind: "discard", app: "demo" }, "session test");
    expect(outcome.summary).toMatch(/Discarded demo/);
    expect(h.commandChanges).toBe(changes + 1);
    expect(h.service.commands().size).toBe(0);
    const response = await fetch(`${h.base}/tlc/apps/demo/`, { headers: { cookie } });
    expect(response.status).toBe(410);
    expect(await readdir(path.join(h.root, "apps")).catch(() => [])).not.toContain("demo");
  });

  it("refuses a command name that is taken", async () => {
    const dir = await folder("demo", { "index.html": "x" });
    await expect(publish(dir, { command: { name: "help", description: "x" } })).rejects.toThrow(
      /\/help: one of teleclaude's own commands/,
    );
    await publish(dir, { command: { name: "demo", description: "x" } });
    const other = await folder("other", { "index.html": "y" });
    await expect(publish(other, { command: { name: "demo", description: "x" } })).rejects.toThrow(
      /already opens app demo/,
    );
  });
});

describe("paths", () => {
  it("refuses request paths not in normal form, and reaches no file outside the snapshot", async () => {
    await writeFile(path.join(h.root, "outside.html"), "secret");
    const dir = await folder("demo", { "index.html": "x" });
    await publish(dir);
    const cookie = await enter("demo");
    // Sent as is (fetch would resolve dot segments first).
    for (const bad of [
      "/tlc/apps/demo/../../outside.html",
      "/tlc/apps/demo/%2e%2e/%2e%2e/outside.html",
      "/tlc/apps/demo/..%2f..%2foutside.html",
      "/tlc/apps/demo/./index.html",
      "/tlc/apps/demo//index.html",
      "/tlc/apps/demo/a\\b",
    ]) {
      const response = await raw(bad, cookie);
      expect(response.status, bad).toBe(400);
      expect(response.body, bad).not.toContain("secret");
    }
  });

  it("adds the slash outside a mount, and answers 404 elsewhere", async () => {
    await publish(await folder("demo", { "index.html": "x" }));
    const bare = await fetch(`${h.base}/tlc/apps/demo`, { redirect: "manual" });
    expect(bare.status).toBe(308);
    expect(bare.headers.get("location")).toBe("/tlc/apps/demo/");
    expect((await fetch(`${h.base}/tlc/nothing/`)).status).toBe(404);
    expect((await fetch(`${h.base}/other/apps/demo/`)).status).toBe(404);
    expect((await fetch(`${h.base}/tlc/health`)).status).toBe(200);
  });

  it("serves the SDK", async () => {
    const js = await fetch(`${h.base}/tlc/_tc/sdk/teleclaude.js`);
    expect(js.status).toBe(200);
    expect(js.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(await js.text()).toContain("export async function connect");
    const types = await fetch(`${h.base}/tlc/_tc/sdk/teleclaude.d.ts`);
    expect(await types.text()).toContain("export declare function connect");
  });
});

describe("entry links and sessions", () => {
  it("sends the link through the sidecar only, and the result never holds it", async () => {
    await publish(await folder("demo", { "index.html": "x" }));
    const outcome = await h.service.run({ kind: "link", app: "demo" }, "session test");
    const link = h.links[0] as LinkDelivery;
    expect(link.userId).toBe(OWNER);
    expect(link.url).toMatch(/^https:\/\/apps.example.test\/tlc\/_tc\/enter\/[A-Za-z0-9_-]{43}$/);
    expect(JSON.stringify(outcome)).not.toContain(link.url.split("/").at(-1));
    expect(h.logs.join("\n")).not.toContain(link.url.split("/").at(-1));
  });

  it("sets a path-scoped, HttpOnly, Secure, SameSite=Strict cookie with a page, not a redirect", async () => {
    await publish(await folder("demo", { "index.html": "x" }));
    await h.service.run({ kind: "link", app: "demo" }, "session test");
    const link = h.links[0] as LinkDelivery;
    const response = await fetch(h.local(link.url), { redirect: "manual" });
    expect(response.status).toBe(200);
    const cookie = response.headers.get("set-cookie") as string;
    expect(cookie).toMatch(/^tc_demo=[A-Za-z0-9_-]{43}; Path=\/tlc\/apps\/demo\/;/);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=Strict");
    const body = await response.text();
    expect(body).toContain('location.replace("/tlc/apps/demo/")');
    expect(response.headers.get("content-security-policy")).toMatch(/script-src 'nonce-/);
  });

  it("is single use and expires after 10 minutes", async () => {
    await publish(await folder("demo", { "index.html": "x" }));
    await h.service.run({ kind: "link", app: "demo" }, "session test");
    const first = h.local((h.links[0] as LinkDelivery).url);
    // HEAD (link checkers) doesn't use it up.
    expect((await fetch(first, { method: "HEAD" })).status).toBe(200);
    expect((await fetch(first)).status).toBe(200);
    expect((await fetch(first)).status).toBe(410);
    await h.service.run({ kind: "link", app: "demo" }, "session test");
    h.clock.now += 11 * 60_000;
    expect((await fetch(h.local((h.links[1] as LinkDelivery).url))).status).toBe(410);
    expect((await fetch(`${h.base}/tlc/_tc/enter/not-a-ticket`)).status).toBe(410);
  });

  it("refuses links to people who may not open the app, and widens with access", async () => {
    const dir = await folder("demo", { "index.html": "x" });
    await publish(dir);
    await expect(h.service.run({ kind: "link", app: "demo", userId: FRIEND }, "s")).rejects.toThrow(
      /may not open demo/,
    );
    await publish(dir, { access: { dm: true } });
    await h.service.run({ kind: "link", app: "demo", userId: FRIEND }, "s");
    // Someone without any access to the bot is refused even when listed.
    await publish(dir, { access: { users: [STRANGER] } });
    await expect(
      h.service.run({ kind: "link", app: "demo", userId: STRANGER }, "s"),
    ).rejects.toThrow(/may not open/);
  });

  it("ends a session when the person loses access", async () => {
    const dir = await folder("demo", { "index.html": "x" });
    await publish(dir, { access: { dm: true } });
    const cookie = await enter("demo", FRIEND);
    const who = await fetch(`${h.base}/tlc/apps/demo/_tc/whoami`, { headers: { cookie } });
    expect(await who.json()).toEqual({
      app: "demo",
      mount: "/tlc/apps/demo/",
      version: 1,
      user: { id: FRIEND, access: "dm" },
      telegram: false,
    });
    h.store.revoke(FRIEND, "dm");
    const after = await fetch(`${h.base}/tlc/apps/demo/`, { headers: { cookie } });
    expect(after.status).toBe(401);
  });

  it("scopes a session to its app", async () => {
    await publish(await folder("aaa", { "index.html": "a" }));
    await publish(await folder("bbb", { "index.html": "b" }));
    const cookie = await enter("aaa");
    const forged = cookie.replace("tc_aaa", "tc_bbb");
    expect((await fetch(`${h.base}/tlc/apps/bbb/`, { headers: { cookie } })).status).toBe(401);
    expect((await fetch(`${h.base}/tlc/apps/bbb/`, { headers: { cookie: forged } })).status).toBe(
      401,
    );
  });

  it("slides sessions for a day and ends them after a week", async () => {
    await publish(await folder("demo", { "index.html": "x" }));
    const cookie = await enter("demo");
    for (let day = 0; day < 8; day++) {
      h.clock.now += 20 * 3_600_000;
      expect((await fetch(`${h.base}/tlc/apps/demo/`, { headers: { cookie } })).status).toBe(200);
    }
    h.clock.now += 20 * 3_600_000;
    expect((await fetch(`${h.base}/tlc/apps/demo/`, { headers: { cookie } })).status).toBe(401);
  });

  it("limits links per person", async () => {
    const dir = await folder("demo", { "index.html": "x" });
    await publish(dir, { access: { dm: true } });
    for (let i = 0; i < 5; i++) {
      await h.service.run({ kind: "link", app: "demo", userId: FRIEND }, "s");
    }
    await expect(h.service.run({ kind: "link", app: "demo", userId: FRIEND }, "s")).rejects.toThrow(
      /too many entry links/,
    );
  });

  it("logs out on POST with the header and origin, refuses cross-site POSTs", async () => {
    await publish(await folder("demo", { "index.html": "x" }));
    const cookie = await enter("demo");
    const forged = await fetch(`${h.base}/tlc/apps/demo/_tc/logout`, {
      method: "POST",
      headers: { cookie, origin: "https://evil.test", "x-teleclaude": "1" },
    });
    expect(forged.status).toBe(403);
    const noHeader = await fetch(`${h.base}/tlc/apps/demo/_tc/logout`, {
      method: "POST",
      headers: { cookie, origin: ORIGIN },
    });
    expect(noHeader.status).toBe(403);
    const out = await fetch(`${h.base}/tlc/apps/demo/_tc/logout`, {
      method: "POST",
      headers: { cookie, origin: ORIGIN, "x-teleclaude": "1" },
    });
    expect(out.status).toBe(200);
    expect(out.headers.get("set-cookie")).toContain("Max-Age=0");
    expect((await fetch(`${h.base}/tlc/apps/demo/`, { headers: { cookie } })).status).toBe(401);
  });
});

describe("routes", () => {
  it("answers static-json routes and keeps the others for later", async () => {
    const dir = await folder("demo", {
      "index.html": "x",
      "diff.json": '{"lines":3}',
      "app.json": JSON.stringify({
        routes: {
          diff: { method: "GET", handler: { type: "static-json", file: "diff.json" } },
          ask: { handler: { type: "triage", instructions: "say hi" } },
        },
      }),
    });
    const outcome = await publish(dir);
    expect(outcome.notes).toEqual([expect.stringMatching(/routes ask .* answer 501/)]);
    const cookie = await enter("demo");
    const diff = await fetch(`${h.base}/tlc/apps/demo/_tc/api/diff`, { headers: { cookie } });
    expect(diff.status).toBe(200);
    expect(diff.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(await diff.json()).toEqual({ lines: 3 });
    const post = await fetch(`${h.base}/tlc/apps/demo/_tc/api/diff`, {
      method: "POST",
      headers: { cookie, origin: ORIGIN, "x-teleclaude": "1" },
    });
    expect(post.status).toBe(405);
    const ask = await fetch(`${h.base}/tlc/apps/demo/_tc/api/ask`, {
      method: "POST",
      headers: { cookie, origin: ORIGIN, "x-teleclaude": "1" },
    });
    expect(ask.status).toBe(501);
    expect(await ask.json()).toEqual({
      error: { code: "unavailable", message: "triage routes are not available yet" },
    });
    expect(
      (await fetch(`${h.base}/tlc/apps/demo/_tc/api/nope`, { headers: { cookie } })).status,
    ).toBe(404);
    expect((await fetch(`${h.base}/tlc/apps/demo/_tc/api/diff`)).status).toBe(401);
  });
});

describe("permanent apps", () => {
  it("serves the config's apps, public ones without a session, and sessions can't touch them", async () => {
    const site = await folder("site", {
      "index.html": "board",
      "data.json": "[1]",
      "app.json": JSON.stringify({
        routes: { data: { method: "GET", handler: { type: "static-json", file: "data.json" } } },
      }),
    });
    h.service.stop();
    await h.server.close();
    h.store.close();
    const old = h.root;
    h = await harness({
      permanent: [{ id: "board", mount: "/board/", dir: site, access: "public" }],
    });
    const page = await fetch(`${h.base}/tlc/board/`);
    expect(page.status).toBe(200);
    expect(await page.text()).toBe("board");
    expect(page.headers.get("cache-control")).toBe("no-cache");
    const etag = page.headers.get("etag") as string;
    expect(etag).toMatch(/^"[0-9a-f]{32}"$/);
    const again = await fetch(`${h.base}/tlc/board/`, { headers: { "if-none-match": etag } });
    expect(again.status).toBe(304);
    expect(await (await fetch(`${h.base}/tlc/board/_tc/api/data`)).json()).toEqual([1]);
    const who = await fetch(`${h.base}/tlc/board/_tc/whoami`);
    expect(((await who.json()) as { user: unknown }).user).toEqual({ access: "public" });

    const mine = await folder("board-copy", { "index.html": "mine" });
    await expect(publish(mine, { id: "board" })).rejects.toThrow(/permanent app/);
    await expect(publish(mine, { mount: "/board/x/" })).rejects.toThrow(/permanent app board/);
    await expect(h.service.run({ kind: "discard", app: "board" }, "s")).rejects.toThrow(
      /permanent app/,
    );
    const listed = await h.service.run({ kind: "list" }, "s");
    expect(listed.apps?.map((app) => [app.id, app.kind])).toEqual([["board", "config"]]);

    await writeFile(path.join(site, "index.html"), "board v2");
    const reloaded = await h.service.run({ kind: "reload", app: "board" }, "s");
    expect(reloaded.summary).toMatch(/board: version 2/);
    expect(await (await fetch(`${h.base}/tlc/board/`)).text()).toBe("board v2");
    await rm(old, { recursive: true, force: true });
  });
});

describe("lifetime", () => {
  it("warns the owner a day before an unused app goes, then discards it", async () => {
    await publish(await folder("demo", { "index.html": "x" }));
    h.clock.now += 6 * DAY_MS + 60_000;
    await h.service.sweep();
    expect(h.notices).toEqual([expect.stringMatching(/demo .* discarded tomorrow/)]);
    await h.service.sweep();
    expect(h.notices).toHaveLength(1);
    h.clock.now += DAY_MS;
    await h.service.sweep();
    expect(h.notices[1]).toMatch(/demo .* was discarded: nobody opened it for 7 days/);
    expect(h.service.get("demo")?.discardedAt).toBeDefined();
  });

  it("keeps an app that is used, and discards one at its expiry", async () => {
    await publish(await folder("used", { "index.html": "x" }));
    await publish(await folder("brief", { "index.html": "y" }), { expires: "1h" });
    const cookie = await enter("used");
    for (let day = 0; day < 9; day++) {
      h.clock.now += 20 * 3_600_000;
      await fetch(`${h.base}/tlc/apps/used/`, { headers: { cookie } });
      await h.service.sweep();
    }
    expect(h.service.get("used")?.discardedAt).toBeUndefined();
    expect(h.service.get("brief")?.discardReason).toBe("expired");
  });
});

describe("app commands", () => {
  it("sends people who may open the app a link, refuses others", async () => {
    await publish(await folder("demo", { "index.html": "x" }), {
      access: { chats: [-100] },
      command: { name: "demo", description: "Demo" },
    });
    const replies: string[] = [];
    const reply = async (text: string) => {
      replies.push(text);
    };
    await h.service.answerCommand("demo", { userId: OWNER, chatId: OWNER }, reply);
    expect(h.links).toHaveLength(1);
    expect(h.links[0]).toMatchObject({ userId: OWNER });
    expect(h.links[0]?.chatId).toBeUndefined();

    await h.service.answerCommand("demo", { userId: FRIEND, chatId: -100, threadId: 3 }, reply);
    expect(replies).toEqual(["Sorry, you can't open that app."]);
    expect(h.links).toHaveLength(1);

    // A member of an allowed chat who also has bot access gets it ephemerally in the group.
    h.store.grant({ id: STRANGER + 100 }, "group");
    await h.service.answerCommand(
      "demo",
      { userId: STRANGER + 100, chatId: -100, replyToEphemeral: 7 },
      reply,
    );
    expect(h.links[1]).toMatchObject({ userId: STRANGER + 100, chatId: -100, replyToEphemeral: 7 });

    await h.service.answerCommand("gone", { userId: OWNER, chatId: OWNER }, reply);
    expect(replies.at(-1)).toBe("That app isn't available right now.");
  });

  it("explains when the link can't be sent", async () => {
    await h.service.stop();
    const failing = new AppsService({
      config: {
        publicUrl: PUBLIC_URL,
        maxApps: 3,
        maxAppBytes: 1024,
        unusedAfterMs: 7 * DAY_MS,
        permanent: [],
      },
      basePath: "/tlc",
      dir: path.join(h.root, "apps2"),
      store: h.store.apps,
      ownerId: OWNER,
      accessOf: (userId) => h.store.accessOf(userId, OWNER),
      sendLink: async () => {
        throw new Error("Forbidden: bot can't initiate conversation with a user");
      },
      notifyOwner: async () => {},
      commandTaken: () => undefined,
      onCommandsChange: () => {},
      events: new Logger({ level: "info", sinks: [] }),
      now: () => h.clock.now,
      home: path.join(h.root, "home"),
    });
    await failing.run({ kind: "publish", dir: await folder("demo", { "index.html": "x" }) }, "s");
    const replies: string[] = [];
    await failing.answerCommand("demo", { userId: OWNER, chatId: -100 }, async (text) => {
      replies.push(text);
    });
    expect(replies).toEqual([expect.stringMatching(/start a private chat with me/)]);
    await expect(failing.run({ kind: "link", app: "demo" }, "s")).rejects.toBeInstanceOf(AppsError);
    failing.stop();
  });
});

describe("the store", () => {
  it("upgrades a schema 32 store with the apps tables", async () => {
    const file = path.join(h.root, "old.sqlite");
    MessageStore.open(file).close();
    const db = new DatabaseSync(file);
    db.exec(
      "DROP TABLE apps; DROP TABLE app_sessions; DROP TABLE app_tickets; PRAGMA user_version = 32;",
    );
    db.close();
    const store = MessageStore.open(file);
    expect(store.apps.all()).toEqual([]);
    store.apps.addTicket("h", { app: "x", userId: 1, mount: "/x/", expiresAt: 5 });
    expect(store.apps.takeTicket("h")).toMatchObject({ app: "x", userId: 1 });
    expect(store.apps.takeTicket("h")).toBeUndefined();
    store.close();
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 33 });
    check.close();
  });

  it("keeps apps and sessions across a restart", async () => {
    await publish(await folder("demo", { "index.html": "x" }));
    const cookie = await enter("demo");
    h.service.stop();
    const again = new AppsService({
      config: {
        publicUrl: PUBLIC_URL,
        maxApps: 3,
        maxAppBytes: 1024 * 1024,
        unusedAfterMs: 7 * DAY_MS,
        permanent: [],
      },
      basePath: "/tlc",
      dir: path.join(h.root, "apps"),
      store: h.store.apps,
      ownerId: OWNER,
      accessOf: (userId) => h.store.accessOf(userId, OWNER),
      sendLink: async () => "",
      notifyOwner: async () => {},
      commandTaken: () => undefined,
      onCommandsChange: () => {},
      events: new Logger({ level: "info", sinks: [] }),
      now: () => h.clock.now,
    });
    await again.start();
    const app = again.get("demo");
    expect(app?.version).toBe(1);
    expect(
      await again.identify(app as NonNullable<typeof app>, cookie.split("=")[1] as string),
    ).toMatchObject({ access: "owner" });
    again.stop();
  });
});

describe("the apps config", () => {
  const TOKEN = "111111:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
  const bot = (body: string): string => `
telegram:
  alpha_bot:
    api-key: "${TOKEN}"
    owner-id: 1001
${body}`;
  const listener = "    webhooks: { listen: 127.0.0.1:8470, base-path: /tlc }\n";

  it("parses apps with permanent apps and app commands", () => {
    const config = parseConfig(
      bot(`${listener}    apps:
      public-url: https://wip.example.test/tlc
      max-apps: 10
      max-app-bytes: 5MiB
      permanent:
        board: { mount: /board/, dir: /srv/board, access: public, title: Board }
    commands:
      board: { description: Open the board, app: board }`),
    );
    const alpha = config.bots.get("alpha_bot");
    expect(alpha?.apps).toEqual({
      publicUrl: "https://wip.example.test/tlc",
      maxApps: 10,
      maxAppBytes: 5 * 1024 * 1024,
      unusedAfterMs: 7 * DAY_MS,
      permanent: [
        { id: "board", mount: "/board/", dir: "/srv/board", title: "Board", access: "public" },
      ],
    });
    expect(alpha?.commands.get("board")).toEqual({ description: "Open the board", app: "board" });
  });

  it("refuses apps without a listener, bad URLs, mounts and nesting permanent apps", () => {
    expect(() =>
      parseConfig(bot("    apps: { public-url: https://wip.example.test/tlc }")),
    ).toThrow(/configure webhooks/);
    expect(() =>
      parseConfig(bot(`${listener}    apps: { public-url: http://wip.example.test/tlc }`)),
    ).toThrow(/https URL/);
    const permanent = (entries: string) =>
      parseConfig(
        bot(`${listener}    apps:
      public-url: https://wip.example.test/tlc
      permanent:
${entries}`),
      );
    expect(() => permanent("        a: { mount: /x/, dir: /srv/a }")).toThrow(/app id/);
    expect(() => permanent("        one: { mount: /webhooks/one/, dir: /srv/a }")).toThrow(
      /reserved/,
    );
    expect(() =>
      permanent(
        "        one: { mount: /site/, dir: /srv/a }\n        two: { mount: /site/two/, dir: /srv/b }",
      ),
    ).toThrow(/nests with \/site\/ of permanent app one/);
  });

  it("refuses app commands without apps, and with a response", () => {
    expect(() =>
      parseConfig(bot("    commands:\n      cats: { description: Cats, app: cats }")),
    ).toThrow(/app commands need apps/);
    expect(() =>
      parseConfig(
        bot(
          `${listener}    apps: { public-url: https://wip.example.test/tlc }\n    commands:\n      cats: { description: Cats, app: cats, response: hi }`,
        ),
      ),
    ).toThrow(/no response or photo/);
  });
});

describe("routing an app command", () => {
  it("answers it in the sidecar with the app", () => {
    const decision = route(
      {
        message_id: 1,
        date: 0,
        chat: { id: 1001, type: "private" },
        from: { id: 1001, is_bot: false, first_name: "O" },
        text: "/cats",
        entities: [{ type: "bot_command", offset: 0, length: 5 }],
      },
      { id: 9, username: "alpha_bot" },
      { ownerId: 1001, dmUsers: new Set(), groupUsers: new Set() },
      new Map([["cats", { description: "Cats", app: "cats" }]]),
    );
    expect(decision).toEqual({ action: "respond", app: "cats" });
  });
});
