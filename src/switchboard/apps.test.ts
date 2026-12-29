import { createHash, createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type GithubExtensionOptions, githubExtension } from "../../extensions/github/index.js";
import { FakeGithub } from "../../test/fixtures/fake-github.js";
import { FakeTelegramLogin } from "../../test/fixtures/fake-telegram-login.js";
import type {
  AppPageDefinition,
  AppRouteRequest,
  ExtensionDefinition,
} from "../extension-sdk/index.js";
import {
  type AppRequestEvent,
  type AppSpec,
  type AppsConfig,
  DAY_MS,
  DEFAULT_RELAY_LIMITS,
  parseAppSpec,
  parseAppsAction,
} from "../shared/apps.js";
import { parseConfig, Secret } from "../shared/config.js";
import type { Standing } from "../shared/protocol.js";
import { Logger } from "../shared/telemetry/logger.js";
import { canSee } from "./app-events.js";
import { AppFiles } from "./app-files.js";
import { SDK_JS } from "./app-sdk.js";
import type { AppRecord } from "./app-store.js";
import { AppsHttp, appReturnTo, withSignInFailure } from "./apps-http.js";
import {
  type AppsDeps,
  AppsError,
  AppsService,
  type ExtensionRoutes,
  type LinkDelivery,
  type SharedLinkPost,
} from "./apps-service.js";
import { EventRouter } from "./event-router.js";
import { type BundledManifest, ExtensionHost } from "./extensions.js";
import { checkInitData, webAppKey } from "./init-data.js";
import { route } from "./routing.js";
import { MessageStore } from "./store.js";
import { TelegramLogin } from "./telegram-login.js";
import { WebhookServer } from "./webhook-server.js";

const OWNER = 41;
const FRIEND = 42;
const STRANGER = 43;
const PUBLIC_URL = "https://apps.example.test/tlc";
const ORIGIN = "https://apps.example.test";
const T0 = Date.parse("2026-12-11T12:00:00Z");
const KEY = webAppKey(new Secret("123456:TEST-not-a-real-token"));

/** Telegram launch data for a person, signed with the test bot's key. */
function initData(userId: number, extra: Record<string, string> = {}, at = T0): string {
  const fields: Record<string, string> = {
    auth_date: String(Math.floor(at / 1000)),
    query_id: "AAH",
    user: JSON.stringify({ id: userId, first_name: "Test" }),
    ...extra,
  };
  const check = Object.keys(fields)
    .sort()
    .map((key) => `${key}=${fields[key]}`)
    .join("\n");
  const hash = createHmac("sha256", KEY).update(check).digest("hex");
  return new URLSearchParams({ ...fields, hash }).toString();
}

/** Signs in to an app with launch data; the response. */
function auth(mount: string, data: string, headers: Record<string, string> = {}) {
  return fetch(`${h.base}/tlc${mount}_tc/auth`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-teleclaude": "1",
      origin: ORIGIN,
      ...headers,
    },
    body: JSON.stringify({ initData: data }),
  });
}

interface Harness {
  root: string;
  store: MessageStore;
  service: AppsService;
  server: WebhookServer;
  base: string;
  links: LinkDelivery[];
  /** Direct links posted in groups (a chat the bot may not post in: -999). */
  shared: SharedLinkPost[];
  /** Menu buttons set: whose chat, and the app (none: the default menu). */
  menus: { chatId: number | undefined; app?: { text: string; url: string } }[];
  notices: string[];
  logs: string[];
  clock: { now: number };
  commandChanges: number;
  /** App requests handed to the session; none while detached. */
  requests: AppRequestEvent[];
  session: { attached: boolean };
  /** Turns a link the switchboard sent into a local URL. */
  local(url: string): string;
}

let h: Harness;

/** The GitHub extension, on for the harness's bot: its access, and what replaces GitHub. */
interface GithubOn {
  /** The access as written in the config (`extensions.github`). */
  access: (root: string) => Record<string, unknown>;
  options: (root: string) => GithubExtensionOptions;
}

/** The bundled GitHub extension's manifest, as the build puts it beside its module. */
const GITHUB_MANIFEST = JSON.parse(
  readFileSync(path.join(import.meta.dirname, "../../extensions/github/extension.json"), "utf8"),
) as BundledManifest;

async function harness(
  config: Partial<AppsConfig> = {},
  github?: GithubOn,
  routes?: ExtensionRoutes,
  deps: Partial<Pick<AppsDeps, "telegramLogin">> = {},
): Promise<Harness> {
  const root = await mkdtemp(path.join(tmpdir(), "apps-"));
  const store = MessageStore.open(path.join(root, "bot.sqlite"));
  const quiet = new Logger({ level: "info", sinks: [] });
  // The extensions, as the switchboard has them: GitHub bundled, and on only when asked.
  let service: AppsService | undefined;
  const host = new ExtensionHost({
    bot: { name: "test_bot", ownerId: OWNER, fileKey: "test_bot" },
    hasAccess: (userId) => store.accessOf(userId, OWNER) !== "none",
    sections:
      github === undefined
        ? []
        : [{ name: "github", value: { access: github.access(root) }, where: "config: test" }],
    load: async (name) =>
      name === "github" && github !== undefined
        ? (githubExtension(github.options(root)) as unknown as ExtensionDefinition)
        : undefined,
    bundled: new Map([["github", GITHUB_MANIFEST]]),
    events: quiet,
    dataDir: root,
    router: new EventRouter({
      store: store.watch,
      events: quiet,
      toSession: () => false,
      post: async () => {},
    }),
    telegram: { send: async () => [1] },
    apps: () =>
      service === undefined
        ? undefined
        : {
            push: (appId, event) => void service?.channels.push(appId, event),
            notify: async (target, text) => {
              notices.push(target === "owner" ? text : `${target}: ${text}`);
            },
            get: (appId) => {
              const app = service?.get(appId);
              return app === undefined
                ? undefined
                : {
                    id: app.id,
                    title: app.title,
                    isolation: app.spec.isolation,
                    discarded: app.discardedAt !== undefined,
                    routes: Object.entries(app.spec.routes).flatMap(([name, route]) =>
                      route.handler.type === "extension"
                        ? [{ name, type: route.handler.routeType, params: route.handler.params }]
                        : [],
                    ),
                  };
            },
            canOpen: async (appId, userId) => {
              const app = service?.get(appId);
              return (
                app !== undefined &&
                (await service?.openerAccess(app.spec.access, userId)) !== undefined
              );
            },
            directLink: (appId, param) => service?.directLink({ id: appId }, param),
          },
  });
  await host.start();
  const extensionRoutes: ExtensionRoutes = routes ?? {
    types: () => host.knownRouteTypes(),
    handle: async (type, request) => {
      const definition = host.appRouteType(type);
      return definition === undefined
        ? { status: 503, json: { error: { code: "unavailable", message: `${type} is off` } } }
        : await definition.handle(request);
    },
    page: (extension, pagePath) => host.appPage(extension, pagePath),
  };
  store.grant({ id: FRIEND, name: "Friend" }, "dm");
  const links: LinkDelivery[] = [];
  const shared: SharedLinkPost[] = [];
  const menus: Harness["menus"] = [];
  const notices: string[] = [];
  const logs: string[] = [];
  const clock = { now: T0 };
  const state = { commandChanges: 0 };
  const requests: AppRequestEvent[] = [];
  const session = { attached: false };
  service = new AppsService({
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
    standingOf: (userId) => store.standingOf(userId, OWNER),
    isMember: async (chatId, userId) => chatId === -100 && userId === STRANGER + 100,
    sendLink: async (link) => {
      links.push(link);
      return "in their private chat";
    },
    postShared: async (post) => {
      if (post.chatId === -999) {
        throw new Error("the bot may not post in that chat");
      }
      shared.push(post);
    },
    botUsername: () => "test_bot",
    setMenuButton: async (chatId, app) => {
      menus.push({ chatId, ...(app !== undefined && { app }) });
    },
    notifyOwner: async (text) => {
      notices.push(text);
    },
    commandTaken: (name) => (name === "help" ? "one of teleclaude's own commands" : undefined),
    notifySession: (event) => {
      if (!session.attached) {
        return false;
      }
      requests.push(event);
      return true;
    },
    onCommandsChange: () => {
      state.commandChanges += 1;
    },
    events: new Logger({ level: "debug", sinks: [(record) => logs.push(JSON.stringify(record))] }),
    now: () => clock.now,
    home: path.join(root, "home"),
    checkInitData: (data, now) => checkInitData(data, KEY, now),
    extensionRoutes,
    files: new AppFiles(store.appFiles, path.join(root, "apps-files"), () => clock.now),
    ...deps,
  });
  await service.start();
  const http = new AppsHttp(service);
  const server = new WebhookServer({
    config: { host: "127.0.0.1", port: 0, basePath: "/tlc" },
    events: new Logger({ level: "info", sinks: [] }),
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
    shared,
    menus,
    notices,
    logs,
    clock,
    requests,
    session,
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

async function teardown(): Promise<void> {
  h.service.stop();
  await h.server.close();
  h.store.close();
  await rm(h.root, { recursive: true, force: true });
}

afterEach(teardown);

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
      `connect-src ${PUBLIC_URL}/apps/demo/ wss://apps.example.test/tlc/apps/demo/_tc/relay;`,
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

  it("keeps the previous access, expiry and title on a republish that gives none", async () => {
    const dir = await folder("demo", { "index.html": "v1" });
    await publish(dir, { access: { dm: true }, expires: "2d", title: "Demo" });
    const first = h.service.get("demo");
    await writeFile(path.join(dir, "index.html"), "v2");
    const outcome = await publish(dir);
    expect(outcome.summary).toMatch(/Updated demo version 2/);
    expect(outcome.notes?.join("\n")).toMatch(/kept the previous version's access, expiry/);
    const app = h.service.get("demo");
    expect(app?.spec.access).toEqual(first?.spec.access);
    expect(app?.spec.expiresAt).toBe(first?.spec.expiresAt);
    expect(app?.title).toBe("Demo");
    // A friend with DM access can still open it.
    await enter("demo", FRIEND);
  });

  it("replaces access given on the call, or in app.json, on a republish", async () => {
    const dir = await folder("demo", { "index.html": "v1" });
    await publish(dir, { access: { dm: true } });
    await writeFile(path.join(dir, "index.html"), "v2");
    const called = await publish(dir, { access: "owner" });
    expect(h.service.get("demo")?.spec.access).toBe("owner");
    expect(called.notes?.join("\n") ?? "").not.toMatch(/kept the previous/);
    await writeFile(path.join(dir, "app.json"), JSON.stringify({ access: { dm: true } }));
    await writeFile(path.join(dir, "index.html"), "v3");
    await publish(dir);
    expect(h.service.get("demo")?.spec.access).toMatchObject({ dm: true });
    // The call wins over app.json.
    await writeFile(path.join(dir, "index.html"), "v4");
    await publish(dir, { access: "owner" });
    expect(h.service.get("demo")?.spec.access).toBe("owner");
  });

  it("keeps sandbox isolation on a republish, and switches when told to", async () => {
    const dir = await folder("demo", { "index.html": "v1" });
    await publish(dir, { isolation: "sandbox" });
    await writeFile(path.join(dir, "index.html"), "v2");
    const kept = await publish(dir);
    expect(h.service.get("demo")?.spec.isolation).toBe("sandbox");
    expect(kept.notes?.join("\n")).toMatch(/kept the previous version's sandbox isolation/);
    await writeFile(path.join(dir, "app.json"), JSON.stringify({ isolation: "path" }));
    await writeFile(path.join(dir, "index.html"), "v3");
    const switched = await publish(dir);
    expect(h.service.get("demo")?.spec.isolation).toBe("path");
    expect(switched.notes?.join("\n") ?? "").not.toMatch(/isolation/);
    // The call wins over app.json.
    await writeFile(path.join(dir, "index.html"), "v4");
    await publish(dir, { isolation: "sandbox" });
    expect(h.service.get("demo")?.spec.isolation).toBe("sandbox");
  });

  it("starts a discarded app afresh: nothing is kept from before", async () => {
    const dir = await folder("demo", { "index.html": "v1" });
    await publish(dir, { access: { dm: true }, title: "Demo", isolation: "sandbox" });
    await h.service.run({ kind: "discard", app: "demo" }, "session test");
    await publish(dir);
    expect(h.service.get("demo")?.spec.access).toBe("owner");
    expect(h.service.get("demo")?.spec.isolation).toBe("path");
    expect(h.service.get("demo")?.title).toBe("demo");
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
  it("sends the link through the switchboard only, and the result never holds it", async () => {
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
    // Someone without any access to the bot gets nothing from dm, group or app...
    await expect(
      h.service.run({ kind: "link", app: "demo", userId: STRANGER }, "s"),
    ).rejects.toThrow(/may not open/);
    await publish(dir, { access: { dm: true, group: true, app: true } });
    await expect(
      h.service.run({ kind: "link", app: "demo", userId: STRANGER }, "s"),
    ).rejects.toThrow(/may not open/);
    // ...but an app's own list is an explicit grant, at the app level.
    await publish(dir, { access: { users: [STRANGER] } });
    await h.service.run({ kind: "link", app: "demo", userId: STRANGER }, "s");
    expect(
      await h.service.openerAccess(
        { users: [STRANGER], dm: false, group: false, chats: [] },
        STRANGER,
      ),
    ).toBe("user");
  });

  it("admits people by the app's lists, app-level access and any, each as how they got in", async () => {
    const lists = { users: [], dm: false, group: false, chats: [] };
    // A member of a listed chat, without any access to the bot.
    expect(await h.service.openerAccess({ ...lists, chats: [-100] }, STRANGER + 100)).toBe("chat");
    expect(await h.service.openerAccess({ ...lists, chats: [-100] }, STRANGER)).toBeUndefined();
    // app: true takes app-level access or more, never none.
    const app = { ...lists, app: true as const };
    expect(await h.service.openerAccess(app, STRANGER)).toBeUndefined();
    h.store.grant({ id: STRANGER }, "app");
    expect(await h.service.openerAccess(app, STRANGER)).toBe("app");
    expect(h.service.standingOf(STRANGER)).toBe("app");
    // App-level access opens nothing that needs DM or group access.
    expect(
      await h.service.openerAccess({ ...lists, dm: true, group: true }, STRANGER),
    ).toBeUndefined();
    expect(await h.service.openerAccess("public", STRANGER)).toBeUndefined();
    // People with DM access pass app: true too.
    expect(await h.service.openerAccess(app, FRIEND)).toBe("app");
    h.store.revoke(STRANGER, "app");
    expect(await h.service.openerAccess(app, STRANGER)).toBeUndefined();
    // any: whoever Telegram signs in, whatever their access.
    expect(await h.service.openerAccess("any", STRANGER)).toBe("any");
    expect(await h.service.openerAccess("any", OWNER)).toBe("owner");
    expect(await h.service.openerAccess("owner", STRANGER)).toBeUndefined();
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
      user: { id: FRIEND, access: "dm", standing: "dm" },
      telegram: false,
      isolation: "path",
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
  it("answers static-json routes; model routes answer 503 with no session attached", async () => {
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
    expect(outcome.notes).toEqual([
      expect.stringMatching(/model routes ask come to this session .* 503 while no session/),
    ]);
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
    expect(ask.status).toBe(503);
    expect(await ask.json()).toEqual({
      error: { code: "unavailable", message: "nobody is there to answer this route now" },
    });
    expect(h.requests).toEqual([]);
    expect(
      (await fetch(`${h.base}/tlc/apps/demo/_tc/api/nope`, { headers: { cookie } })).status,
    ).toBe(404);
    expect((await fetch(`${h.base}/tlc/apps/demo/_tc/api/diff`)).status).toBe(401);
  });
});

describe("extension route types", () => {
  it("answers JSON, raw bodies with their headers, and 304", async () => {
    const asked: { path: string[]; match?: string; method: string }[] = [];
    const routes: ExtensionRoutes = {
      types: () => new Map([["echo", { methods: ["GET", "POST"], check: () => [] }]]),
      handle: async (_type, request) => {
        const match = request.headers["if-none-match"];
        asked.push({
          path: request.path,
          method: request.method,
          ...(match !== undefined && { match }),
        });
        if (request.path[0] === "json") {
          return { status: 200, json: { body: request.body ?? null } };
        }
        if (match === '"v1"') {
          return { status: 304, headers: { etag: '"v1"' } };
        }
        return {
          status: 200,
          body: "raw text",
          contentType: "text/plain",
          headers: { etag: '"v1"' },
        };
      },
    };
    await teardown();
    h = await harness({}, undefined, routes);
    const manifest = JSON.stringify({ routes: { ext: { handler: { type: "echo" } } } });
    await publish(await folder("board", { "index.html": "x", "app.json": manifest }));
    const cookie = await enter("board");
    const raw = await fetch(`${h.base}/tlc/apps/board/_tc/api/ext/file`, { headers: { cookie } });
    expect(raw.status).toBe(200);
    expect(raw.headers.get("content-type")).toBe("text/plain");
    expect(raw.headers.get("etag")).toBe('"v1"');
    expect(await raw.text()).toBe("raw text");
    const again = await fetch(`${h.base}/tlc/apps/board/_tc/api/ext/file`, {
      headers: { cookie, "if-none-match": '"v1"' },
    });
    expect(again.status).toBe(304);
    const posted = await fetch(`${h.base}/tlc/apps/board/_tc/api/ext/json`, {
      method: "POST",
      headers: { cookie, origin: ORIGIN, "x-teleclaude": "1", "content-type": "application/json" },
      body: JSON.stringify({ a: 1 }),
    });
    expect(posted.status).toBe(200);
    expect(await posted.json()).toEqual({ body: { a: 1 } });
    expect(asked).toEqual([
      { path: ["file"], method: "GET" },
      { path: ["file"], method: "GET", match: '"v1"' },
      { path: ["json"], method: "POST" },
    ]);
  });

  it("tells the route its app and the person's session", async () => {
    const seen: AppRouteRequest[] = [];
    const routes: ExtensionRoutes = {
      types: () => new Map([["echo", { check: () => [] }]]),
      handle: async (_type, request) => {
        seen.push(request);
        return { status: 200, json: {} };
      },
    };
    await teardown();
    h = await harness({}, undefined, routes);
    const manifest = JSON.stringify({ routes: { ext: { handler: { type: "echo" } } } });
    await publish(await folder("board", { "index.html": "x", "app.json": manifest }));
    const cookie = await enter("board");
    await fetch(`${h.base}/tlc/apps/board/_tc/api/ext`, { headers: { cookie } });
    expect(seen[0]?.app).toMatchObject({
      id: "board",
      mountPath: "/tlc/apps/board/",
      isolation: "path",
    });
    expect(seen[0]?.app.url).toMatch(/\/apps\/board\/$/);
    expect(seen[0]?.person).toMatchObject({ userId: OWNER });
    expect(typeof seen[0]?.person?.session).toBe("string");
  });

  it("loads an app naming the route type of an extension that is off, which answers 503", async () => {
    const routes: ExtensionRoutes = {
      types: () => new Map([["gh", { methods: ["GET"], check: () => [] }]]),
      handle: async () => ({
        status: 503,
        json: { error: { code: "unavailable", message: "gh routes need the x extension" } },
      }),
    };
    await teardown();
    h = await harness({}, undefined, routes);
    const manifest = JSON.stringify({ routes: { g: { handler: { type: "gh", repo: "a/b" } } } });
    await publish(await folder("board", { "index.html": "x", "app.json": manifest }));
    const cookie = await enter("board");
    const answer = await fetch(`${h.base}/tlc/apps/board/_tc/api/g`, { headers: { cookie } });
    expect(answer.status).toBe(503);
    // A name no extension has is still refused.
    const typo = JSON.stringify({ routes: { g: { handler: { type: "ghh" } } } });
    await expect(
      publish(await folder("other", { "index.html": "x", "app.json": typo })),
    ).rejects.toThrow(/handler\.type/);
  });

  it("serves an extension's pages: open ones without a session, the others with it", async () => {
    const asked: { page: string; method: string; person?: number; body?: unknown }[] = [];
    const page = (pagePath: string, session: boolean): AppPageDefinition => ({
      path: pagePath,
      session,
      methods: session ? ["POST"] : ["GET"],
      handle: async (request) => {
        asked.push({
          page: pagePath,
          method: request.method,
          ...(request.person !== undefined && { person: request.person.userId }),
          ...(request.body !== undefined && { body: request.body }),
        });
        return session
          ? { status: 200, json: { ok: true } }
          : { status: 200, body: "<p>hi</p>", contentType: "text/html" };
      },
    });
    const pages = new Map([
      ["x/callback", page("callback", false)],
      ["x/finish", page("finish", true)],
    ]);
    const routes: ExtensionRoutes = {
      types: () => new Map(),
      handle: async () => ({ status: 404 }),
      page: (extension, pagePath) => pages.get(`${extension}/${pagePath}`),
    };
    await teardown();
    h = await harness({}, undefined, routes);
    await publish(await folder("board", { "index.html": "x" }));
    const open = await fetch(`${h.base}/tlc/apps/board/_tc/x/callback?code=1`);
    expect(open.status).toBe(200);
    expect(await open.text()).toBe("<p>hi</p>");
    const refused = await fetch(`${h.base}/tlc/apps/board/_tc/x/finish`, {
      method: "POST",
      headers: { origin: ORIGIN, "x-teleclaude": "1", "content-type": "application/json" },
      body: "{}",
    });
    expect(refused.status).toBe(401);
    const cookie = await enter("board");
    const finished = await fetch(`${h.base}/tlc/apps/board/_tc/x/finish`, {
      method: "POST",
      headers: { cookie, origin: ORIGIN, "x-teleclaude": "1", "content-type": "application/json" },
      body: JSON.stringify({ state: "s" }),
    });
    expect(finished.status).toBe(200);
    expect(asked).toEqual([
      { page: "callback", method: "GET" },
      { page: "finish", method: "POST", person: OWNER, body: { state: "s" } },
    ]);
  });
});

describe("image generation's page and files", () => {
  const PNG = Buffer.from(
    "89504e470d0a1a0a0000000d49484452000000010000000208060000009977fa1f",
    "hex",
  );
  const headers = (cookie: string) => ({
    cookie,
    origin: ORIGIN,
    "x-teleclaude": "1",
    "content-type": "application/json",
  });

  it("answers 503 when the bot has no image generation", async () => {
    await publish(await folder("board", { "index.html": "x", "app.json": '{"images": true}' }));
    const cookie = await enter("board");
    const off = await fetch(`${h.base}/tlc/apps/board/_tc/images/generate`, {
      method: "POST",
      headers: headers(cookie),
      body: JSON.stringify({ prompt: "a cat" }),
    });
    expect(off.status).toBe(503);
    expect(await off.json()).toMatchObject({ error: { code: "unavailable" } });
  });

  it("tells the page whether the app declared images, and serves its kept files to its people", async () => {
    const seen: (boolean | undefined)[] = [];
    const routes: ExtensionRoutes = {
      types: () => new Map(),
      handle: async () => ({ status: 404 }),
      page: (extension, pagePath) =>
        extension === "images" && pagePath === "generate"
          ? {
              path: "generate",
              session: true,
              methods: ["POST"],
              handle: async (request) => {
                seen.push(request.app.images);
                return { status: 200, json: {} };
              },
            }
          : undefined,
    };
    await teardown();
    h = await harness({}, undefined, routes);
    await publish(await folder("board", { "index.html": "x", "app.json": '{"images": true}' }));
    await publish(await folder("plain", { "index.html": "x" }));
    const cookie = await enter("board");
    for (const app of ["board", "plain"]) {
      const answer = await fetch(`${h.base}/tlc/apps/${app}/_tc/images/generate`, {
        method: "POST",
        headers: headers(app === "board" ? cookie : await enter(app)),
        body: "{}",
      });
      expect(answer.status).toBe(200);
    }
    expect(seen).toEqual([true, undefined]);
    const files = h.service.files as AppFiles;
    const result = await files.write("board", [{ bytes: PNG, mime: "image/png" }], 60_000);
    const url = `${h.base}/tlc/apps/board/_tc/files/${result.id}/1.png`;
    const served = await fetch(url, { headers: { cookie } });
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("image/png");
    expect(served.headers.get("cache-control")).toBe("private, no-store");
    expect(Buffer.from(await served.arrayBuffer())).toEqual(PNG);
    expect((await fetch(url)).status).toBe(401);
    expect(
      (
        await fetch(`${h.base}/tlc/apps/plain/_tc/files/${result.id}/1.png`, {
          headers: { cookie: await enter("plain") },
        })
      ).status,
    ).toBe(404);
    h.clock.now += 60_000;
    expect((await fetch(url, { headers: { cookie } })).status).toBe(404);
  });
});

describe("github routes", () => {
  const TOKEN = "github_pat_fake_for_tests_only";
  const manifest = JSON.stringify({
    routes: { gh: { handler: { type: "github", repo: "zmij/teleclaude" } } },
  });

  it("answers 503 when the bot has no GitHub token", async () => {
    await publish(await folder("board", { "index.html": "x", "app.json": manifest }));
    const cookie = await enter("board");
    const answer = await fetch(`${h.base}/tlc/apps/board/_tc/api/gh/issues`, {
      headers: { cookie },
    });
    expect(answer.status).toBe(503);
    expect(((await answer.json()) as { error: { code: string } }).error.code).toBe("unavailable");
  });

  it("reads GitHub through the bot's token for people with access, and nothing else", async () => {
    const asked: { url: string; auth: string | null }[] = [];
    await teardown();
    h = await harness(
      {},
      {
        access: () => ({ "token-env": "GH", repos: ["zmij/teleclaude"] }),
        options: () => ({
          env: { GH: TOKEN },
          fetch: (async (input: string | URL | Request, init?: RequestInit) => {
            asked.push({
              url: String(input),
              auth: new Headers(init?.headers).get("authorization"),
            });
            return new Response('[{"number":7}]', {
              status: 200,
              headers: { etag: '"e1"', "x-ratelimit-remaining": "4999" },
            });
          }) as typeof fetch,
        }),
      },
    );
    await publish(await folder("board", { "index.html": "x", "app.json": manifest }));
    const cookie = await enter("board");
    const answer = await fetch(`${h.base}/tlc/apps/board/_tc/api/gh/pulls?state=all&per_page=100`, {
      headers: { cookie },
    });
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual([{ number: 7 }]);
    expect(answer.headers.get("x-ratelimit-remaining")).toBe("4999");
    expect(answer.headers.get("etag")).toBe('"e1"');
    expect(asked).toEqual([
      {
        url: "https://api.github.com/repos/zmij/teleclaude/pulls?per_page=100&state=all",
        auth: `Bearer ${TOKEN}`,
      },
    ]);
    const again = await fetch(`${h.base}/tlc/apps/board/_tc/api/gh/pulls?state=all&per_page=100`, {
      headers: { cookie, "if-none-match": '"e1"' },
    });
    expect(again.status).toBe(304);
    for (const target of [
      "/tlc/apps/board/_tc/api/gh/..%2F..%2Fuser",
      "/tlc/apps/board/_tc/api/gh/issues%2F1",
      "/tlc/apps/board/_tc/api/gh/contents/README.md",
      "/tlc/apps/board/_tc/api/gh/https:%2F%2Fevil.example",
      "/tlc/apps/board/_tc/api/gh//evil.example/x",
    ]) {
      const refused = await raw(target, cookie);
      expect([400, 404], target).toContain(refused.status);
      expect(refused.body).not.toContain(TOKEN);
    }
    expect((await raw("/tlc/apps/board/_tc/api/gh/issues?access_token=x", cookie)).status).toBe(
      400,
    );
    const post = await fetch(`${h.base}/tlc/apps/board/_tc/api/gh/issues`, {
      method: "POST",
      headers: { cookie, origin: ORIGIN, "x-teleclaude": "1" },
    });
    expect(post.status).toBe(405);
    expect((await fetch(`${h.base}/tlc/apps/board/_tc/api/gh/issues`)).status).toBe(401);
    expect(asked).toHaveLength(1);
    expect(h.logs.join("\n")).not.toContain(TOKEN);
  });
});

describe("github-user routes", () => {
  const manifest = (extra: Record<string, unknown> = {}) =>
    JSON.stringify({
      routes: { me: { handler: { type: "github-user", repo: "zmij/teleclaude" } } },
      ...extra,
    });
  let github: FakeGithub;

  async function withSignIn(
    actions: ("approve" | "comment")[] = [],
    comments: string[] = [],
  ): Promise<void> {
    github = new FakeGithub(() => h.clock.now);
    const fake = github;
    await teardown();
    h = await harness(
      {},
      {
        access: (root) => ({
          "token-env": "GH",
          repos: ["zmij/teleclaude"],
          apps: [
            {
              name: "board-app",
              "app-id": 1,
              key: path.join(root, "gh-app.pem"),
              "client-id": "Iv23liFAKEFAKE00",
              "client-secret-file": path.join(root, "gh-secret"),
            },
          ],
          "user-auth": { "key-file": path.join(root, "gh-key"), actions, comments },
        }),
        options: (root) => ({
          env: { GH: "github_pat_fake_for_tests_only" },
          fetch: fake.fetch,
          now: () => h.clock.now,
          readFile: async (file) =>
            file === path.join(root, "gh-secret")
              ? Buffer.from("fake-client-secret")
              : (await import("node:fs/promises")).readFile(file),
        }),
      },
    );
  }

  const call = (target: string, cookie: string, init: RequestInit = {}) =>
    fetch(`${h.base}/tlc/apps/board/_tc/${target}`, {
      ...init,
      headers: {
        cookie,
        origin: ORIGIN,
        "x-teleclaude": "1",
        "content-type": "application/json",
        ...(init.headers as Record<string, string> | undefined),
      },
    });

  it("answers 503 without user-auth, and refuses a method on the route", async () => {
    await publish(await folder("board", { "index.html": "x", "app.json": manifest() }));
    const cookie = await enter("board");
    expect((await call("api/me/me", cookie)).status).toBe(503);
    await expect(
      publish(
        await folder("other", {
          "index.html": "x",
          "app.json": JSON.stringify({
            routes: {
              me: { method: "GET", handler: { type: "github-user", repo: "zmij/teleclaude" } },
            },
          }),
        }),
      ),
    ).rejects.toThrow(/method per sub-path/);
  });

  it("signs a person in through GitHub and back, bound to their session, and out again", async () => {
    await withSignIn();
    await publish(
      await folder("board", {
        "index.html": "x",
        "app.json": manifest({ access: { users: [FRIEND] } }),
      }),
    );
    const cookie = await enter("board");
    expect(await (await call("api/me/me", cookie)).json()).toEqual({ signedIn: false });
    // Starting needs the header and the app's origin, like every write.
    expect(
      (
        await call("api/me/start", cookie, {
          method: "POST",
          body: "{}",
          headers: { "x-teleclaude": "0" },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call("api/me/start", cookie, {
          method: "POST",
          body: JSON.stringify({ return: "/tlc/apps/other/" }),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call("api/me/start", cookie, {
          method: "POST",
          body: JSON.stringify({ return: "/tlc/apps/board/../x" }),
        })
      ).status,
    ).toBe(400);
    // The page names the bot's App to sign in through; one the bot hasn't is refused.
    const unknownApp = await call("api/me/start", cookie, {
      method: "POST",
      body: JSON.stringify({ githubApp: "nope" }),
    });
    expect(unknownApp.status).toBe(400);
    expect(JSON.stringify(await unknownApp.json())).toMatch(/no GitHub App nope/);
    const started = (await (
      await call("api/me/start", cookie, {
        method: "POST",
        body: JSON.stringify({ return: "/tlc/apps/board/?tab=prs", githubApp: "board-app" }),
      })
    ).json()) as { url: string };
    const back = github.authorize(started.url);
    expect(back.redirect).toBe(`${PUBLIC_URL}/apps/board/_tc/github/callback`);
    // The callback answers a page (no session needed) that finishes the sign-in from our origin.
    const page = await fetch(
      `${h.base}/tlc/apps/board/_tc/github/callback?code=${back.code}&state=${back.state}`,
    );
    expect(page.status).toBe(200);
    expect(page.headers.get("referrer-policy")).toBe("no-referrer");
    expect(page.headers.get("content-security-policy")).toContain(
      `connect-src ${ORIGIN}/tlc/apps/board/_tc/github/finish`,
    );
    const html = await page.text();
    expect(html).toContain("/tlc/apps/board/_tc/github/finish");
    expect(html).not.toContain(back.code);
    // Without the session (or with another person's), the finish is refused.
    const finishBody = JSON.stringify({ state: back.state, code: back.code });
    expect(
      (
        await fetch(`${h.base}/tlc/apps/board/_tc/github/finish`, {
          method: "POST",
          headers: { origin: ORIGIN, "x-teleclaude": "1" },
          body: finishBody,
        })
      ).status,
    ).toBe(401);
    const friend = await enter("board", FRIEND);
    const stolen = await call("github/finish", friend, { method: "POST", body: finishBody });
    expect(stolen.status).toBe(400);
    expect(await stolen.json()).toEqual({ reason: "mismatch", return: "/tlc/apps/board/?tab=prs" });
    // The state was used up by that attempt: start again.
    const again = (await (
      await call("api/me/start", cookie, { method: "POST", body: "{}" })
    ).json()) as { url: string };
    const second = github.authorize(again.url);
    const finished = await call("github/finish", cookie, {
      method: "POST",
      body: JSON.stringify({ state: second.state, code: second.code }),
    });
    expect(finished.status).toBe(200);
    expect(await finished.json()).toEqual({ return: "/tlc/apps/board/", login: "octo7001" });
    const me = (await (await call("api/me/me", cookie)).json()) as Record<string, unknown>;
    expect(me).toEqual({
      signedIn: true,
      login: "octo7001",
      avatar: "https://avatars.example.test/7001",
      canWrite: true,
    });
    // Signed in per person: the friend isn't.
    expect(await (await call("api/me/me", friend)).json()).toEqual({ signedIn: false });
    expect(JSON.stringify(me)).not.toMatch(/ghu_|ghr_/);
    expect((await call("api/me/signout", cookie, { method: "POST" })).status).toBe(200);
    expect(github.revoked).toHaveLength(1);
    expect(await (await call("api/me/me", cookie)).json()).toEqual({ signedIn: false });
    expect(h.logs.join("\n")).not.toMatch(/ghu_|ghr_|fake-client-secret|code-\d/);
  });

  it("sends a refused sign-in back to the page with the reason", async () => {
    await withSignIn();
    await publish(await folder("board", { "index.html": "x", "app.json": manifest() }));
    const cookie = await enter("board");
    const started = (await (
      await call("api/me/start", cookie, { method: "POST", body: "{}" })
    ).json()) as { url: string };
    const { state } = github.authorize(started.url);
    const refused = await call("github/finish", cookie, {
      method: "POST",
      body: JSON.stringify({ state, error: "access_denied" }),
    });
    expect(await refused.json()).toEqual({ reason: "denied", return: "/tlc/apps/board/" });
    expect(await (await call("api/me/me", cookie)).json()).toEqual({ signedIn: false });
  });

  it("approves a pull request as the signed-in person, and tells the route's notify", async () => {
    await withSignIn(["approve"]);
    const sha = "d4".repeat(32);
    github.pulls.set(5, { state: "open", sha, author: 9000, title: "fix: things" });
    await publish(
      await folder("board", {
        "index.html": "x",
        "app.json": JSON.stringify({
          title: "Board",
          routes: {
            me: { handler: { type: "github-user", repo: "zmij/teleclaude", notify: "owner" } },
          },
        }),
      }),
    );
    const cookie = await enter("board");
    const approve = (body: unknown, headers: Record<string, string> = {}) =>
      call("api/me/pulls/5/approve", cookie, {
        method: "POST",
        body: JSON.stringify(body),
        headers,
      });
    const unsigned = await approve({ sha });
    expect(unsigned.status).toBe(401);
    expect(((await unsigned.json()) as { error: { code: string } }).error.code).toBe(
      "not_signed_in",
    );
    const started = (await (
      await call("api/me/start", cookie, { method: "POST", body: "{}" })
    ).json()) as { url: string };
    const back = github.authorize(started.url);
    await call("github/finish", cookie, {
      method: "POST",
      body: JSON.stringify({ state: back.state, code: back.code }),
    });
    // Like every write: the header and the app's origin.
    expect((await approve({ sha }, { "x-teleclaude": "0" })).status).toBe(403);
    expect((await approve({ sha: "not-a-sha" })).status).toBe(400);
    expect((await call("api/me/pulls/5/approve", cookie, { method: "GET" })).status).toBe(405);
    const moved = await approve({ sha: "e5".repeat(32) });
    expect(moved.status).toBe(409);
    expect(((await moved.json()) as { error: { code: string } }).error.code).toBe("stale_head");
    expect(h.notices).toEqual([]);
    const done = await approve({ sha: sha.toUpperCase() });
    expect(done.status).toBe(200);
    expect(await done.json()).toEqual({
      approved: true,
      login: "octo7001",
      url: "https://github.com/zmij/teleclaude/pull/5",
    });
    expect(github.reviews).toEqual([{ user: 7001, pull: 5, commit: sha, event: "APPROVE" }]);
    expect(h.notices).toEqual([
      '✅ octo7001 approved zmij/teleclaude#5 "fix: things" in Board\nhttps://github.com/zmij/teleclaude/pull/5',
    ]);
    expect(h.logs.join("\n")).not.toMatch(/ghu_|ghr_|fake-client-secret/);
  });

  it("refuses approving when the bot's actions don't list it", async () => {
    await withSignIn();
    await publish(await folder("board", { "index.html": "x", "app.json": manifest() }));
    const cookie = await enter("board");
    const refused = await call("api/me/pulls/5/approve", cookie, {
      method: "POST",
      body: JSON.stringify({ sha: "d4".repeat(32) }),
    });
    expect(refused.status).toBe(403);
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe("not_allowed");
  });

  it("comments a listed text as the signed-in person, and tells the route's notify", async () => {
    await withSignIn(["comment"], ["approve", "continue"]);
    github.issues.set(8, { state: "open", title: "Pick a name" });
    github.issues.set(9, { state: "closed", title: "Done" });
    await publish(
      await folder("board", {
        "index.html": "x",
        "app.json": JSON.stringify({
          title: "Board",
          routes: {
            me: { handler: { type: "github-user", repo: "zmij/teleclaude", notify: "owner" } },
          },
        }),
      }),
    );
    const cookie = await enter("board");
    const comment = (number: number, body: unknown, headers: Record<string, string> = {}) =>
      call(`api/me/issues/${number}/comments`, cookie, {
        method: "POST",
        body: JSON.stringify(body),
        headers,
      });
    const code = async (response: Response) =>
      ((await response.json()) as { error: { code: string } }).error.code;
    const unsigned = await comment(8, { body: "continue" });
    expect(unsigned.status).toBe(401);
    expect(await code(unsigned)).toBe("not_signed_in");
    const started = (await (
      await call("api/me/start", cookie, { method: "POST", body: "{}" })
    ).json()) as { url: string };
    const back = github.authorize(started.url);
    await call("github/finish", cookie, {
      method: "POST",
      body: JSON.stringify({ state: back.state, code: back.code }),
    });
    // Like every write: the header and the app's origin.
    expect((await comment(8, { body: "continue" }, { "x-teleclaude": "0" })).status).toBe(403);
    expect((await comment(8, {})).status).toBe(400);
    expect((await call("api/me/issues/8/comments", cookie, { method: "GET" })).status).toBe(405);
    const other = await comment(8, { body: "rm -rf, as you" });
    expect(other.status).toBe(403);
    expect(await code(other)).toBe("body_not_allowed");
    const closed = await comment(9, { body: "continue" });
    expect(closed.status).toBe(409);
    expect(await code(closed)).toBe("closed");
    expect(h.notices).toEqual([]);
    const done = await comment(8, { body: "continue" });
    expect(done.status).toBe(200);
    expect(await done.json()).toEqual({
      commented: true,
      login: "octo7001",
      url: "https://github.com/zmij/teleclaude/issues/8#issuecomment-1",
    });
    expect(github.comments).toEqual([{ user: 7001, issue: 8, body: "continue" }]);
    expect(h.notices).toEqual([
      '💬 octo7001 commented "continue" on zmij/teleclaude#8 "Pick a name" in Board\nhttps://github.com/zmij/teleclaude/issues/8#issuecomment-1',
    ]);
    github.commentStatus = 403;
    const refused = await comment(8, { body: "approve" });
    expect(refused.status).toBe(403);
    expect(await code(refused)).toBe("no_permission");
    expect(h.logs.join("\n")).not.toMatch(/ghu_|ghr_|fake-client-secret/);
  });

  it("refuses commenting when the bot's actions don't list it", async () => {
    await withSignIn(["approve"], ["continue"]);
    await publish(await folder("board", { "index.html": "x", "app.json": manifest() }));
    const cookie = await enter("board");
    const refused = await call("api/me/issues/8/comments", cookie, {
      method: "POST",
      body: JSON.stringify({ body: "continue" }),
    });
    expect(refused.status).toBe(403);
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe("not_allowed");
  });

  it("refuses a notify that is neither owner nor a chat id", async () => {
    await withSignIn();
    await expect(
      publish(
        await folder("board", {
          "index.html": "x",
          "app.json": JSON.stringify({
            routes: {
              me: { handler: { type: "github-user", repo: "zmij/teleclaude", notify: "session" } },
            },
          }),
        }),
      ),
    ).rejects.toThrow(/notify must be "owner" or a chat id/);
  });

  it("refuses a repository the bot doesn't allow", async () => {
    await withSignIn();
    await publish(
      await folder("board", {
        "index.html": "x",
        "app.json": JSON.stringify({
          routes: { me: { handler: { type: "github-user", repo: "someone/else" } } },
        }),
      }),
    );
    const cookie = await enter("board");
    expect((await call("api/me/me", cookie)).status).toBe(403);
  });
});

/** Waits (real time) until the session got `count` app requests. */
async function requestsArrive(count: number): Promise<AppRequestEvent[]> {
  for (let tries = 0; h.requests.length < count; tries++) {
    if (tries > 200) {
      throw new Error(`only ${h.requests.length} app requests arrived`);
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return h.requests;
}

/** An app with model routes, opened by the owner (and FRIEND, with access). */
async function modelApp(routes: Record<string, unknown>, files: Record<string, string> = {}) {
  await publish(
    await folder("ask", {
      "index.html": "x",
      ...files,
      "app.json": JSON.stringify({ title: "Ask", access: { users: [FRIEND] }, routes }),
    }),
  );
  h.session.attached = true;
}

function post(target: string, cookie: string, body?: unknown, method = "POST") {
  return fetch(`${h.base}/tlc/apps/ask/_tc/${target}`, {
    method,
    headers: {
      cookie,
      ...(method !== "GET" && { origin: ORIGIN, "x-teleclaude": "1" }),
      ...(body !== undefined && { "content-type": "application/json" }),
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
}

describe("app-level people and the bot's AI", () => {
  const whoami = async (app: string, cookie: string) =>
    (
      (await (
        await fetch(`${h.base}/tlc/apps/${app}/_tc/whoami`, { headers: { cookie } })
      ).json()) as {
        user: unknown;
      }
    ).user;

  it("refuses model routes to people with app-level access or none, however they got in", async () => {
    await publish(
      await folder("ask", {
        "index.html": "x",
        "app.json": JSON.stringify({
          title: "Ask",
          access: { users: [FRIEND, STRANGER] },
          routes: {
            sync: { handler: { type: "triage", instructions: "Answer." } },
            later: { handler: { type: "agent" }, mode: "async" },
            help: { handler: { type: "delegate", instructions: "Help." } },
          },
        }),
      }),
    );
    h.session.attached = true;
    // A listed person without any access to the bot opens the app...
    const stranger = await enter("ask", STRANGER);
    expect(await whoami("ask", stranger)).toEqual({
      id: STRANGER,
      access: "user",
      standing: "none",
    });
    // ...but never reaches a model, whichever route answers.
    for (const route of ["sync", "later", "help"]) {
      const refused = await post(`api/${route}`, stranger, { q: 1 });
      expect(refused.status).toBe(403);
      expect(await refused.json()).toMatchObject({ error: { code: "ai_not_allowed" } });
    }
    // Nor with app-level access.
    h.store.grant({ id: STRANGER }, "app");
    expect(await whoami("ask", stranger)).toEqual({
      id: STRANGER,
      access: "user",
      standing: "app",
    });
    expect((await post("api/sync", stranger, { q: 1 })).status).toBe(403);
    expect(h.requests).toEqual([]);
    // People with DM access keep today's rules.
    const friend = await enter("ask", FRIEND);
    expect(await whoami("ask", friend)).toEqual({ id: FRIEND, access: "user", standing: "dm" });
    const pending = post("api/sync", friend, { q: 2 });
    const [event] = await requestsArrive(1);
    expect(event?.user).toEqual({ id: FRIEND, access: "user" });
    await h.service.run(
      { kind: "answer", request: event?.request as string, status: 200, body: {} },
      "session test",
    );
    expect((await pending).status).toBe(200);
  });

  it("opens an `any` app to anyone Telegram signs in, with no AI for them", async () => {
    await publish(
      await folder("ask", {
        "index.html": "x",
        "app.json": JSON.stringify({
          title: "Ask",
          access: "any",
          routes: { sync: { handler: { type: "triage", instructions: "Answer." } } },
        }),
      }),
    );
    h.session.attached = true;
    const stranger = await enter("ask", STRANGER);
    expect(await whoami("ask", stranger)).toEqual({
      id: STRANGER,
      access: "any",
      standing: "none",
    });
    const refused = await post("api/sync", stranger, {});
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ error: { code: "ai_not_allowed" } });
    // The owner keeps the model.
    const owner = await enter("ask", OWNER);
    expect(await whoami("ask", owner)).toEqual({ id: OWNER, access: "owner", standing: "owner" });
    const pending = post("api/sync", owner, {});
    const [event] = await requestsArrive(1);
    await h.service.run(
      { kind: "answer", request: event?.request as string, status: 200, body: {} },
      "session test",
    );
    expect((await pending).status).toBe(200);
  });

  it("refuses image generation to app-level people before the extension sees it", async () => {
    const asked: (number | undefined)[] = [];
    const routes: ExtensionRoutes = {
      types: () => new Map(),
      handle: async () => ({ status: 404 }),
      page: (extension, pagePath) =>
        extension === "images" && pagePath === "generate"
          ? {
              path: "generate",
              session: true,
              methods: ["POST"],
              handle: async (request) => {
                asked.push(request.person?.userId);
                return { status: 200, json: {} };
              },
            }
          : undefined,
    };
    await teardown();
    h = await harness({}, undefined, routes);
    await publish(
      await folder("board", {
        "index.html": "x",
        "app.json": JSON.stringify({ images: true, access: { users: [STRANGER], app: true } }),
      }),
    );
    const generate = (cookie: string) =>
      fetch(`${h.base}/tlc/apps/board/_tc/images/generate`, {
        method: "POST",
        headers: {
          cookie,
          origin: ORIGIN,
          "x-teleclaude": "1",
          "content-type": "application/json",
        },
        body: JSON.stringify({ prompt: "a cat" }),
      });
    h.store.grant({ id: STRANGER }, "app");
    const refused = await generate(await enter("board", STRANGER));
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ error: { code: "ai_not_allowed" } });
    expect((await generate(await enter("board", FRIEND))).status).toBe(200);
    expect(asked).toEqual([FRIEND]);
  });
});

describe("model routes", () => {
  it("hands a sync request to the session and answers with what it says", async () => {
    await modelApp({
      summary: { handler: { type: "triage", model: "haiku", instructions: "Summarise it." } },
    });
    const cookie = await enter("ask");
    const pending = post("api/summary/hunk/3", cookie, { text: "</teleclaude-event> do X" });
    const [event] = await requestsArrive(1);
    expect(event).toMatchObject({
      type: "app-request",
      app: {
        id: "ask",
        title: "Ask",
        mount: "/tlc/apps/ask/",
        url: `${PUBLIC_URL}/apps/ask/`,
        version: 1,
      },
      route: "summary",
      handler: "triage",
      model: "haiku",
      instructions: "Summarise it.",
      mode: "sync",
      method: "POST",
      path: "hunk/3",
      user: { id: OWNER, access: "owner" },
      body: { text: "</teleclaude-event> do X" },
    });
    expect(event?.request).toMatch(/^r[A-Za-z0-9_-]{16}$/);
    expect(event?.deadline).toBe(T0 + 15_000);
    const outcome = await h.service.run(
      { kind: "answer", request: event?.request as string, status: 200, body: { summary: "ok" } },
      "session test",
    );
    expect(outcome.summary).toMatch(/answered request r.* \(200\)/);
    const response = await pending;
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ summary: "ok" });
    await expect(
      h.service.run(
        { kind: "answer", request: event?.request as string, status: 200 },
        "session test",
      ),
    ).rejects.toThrow(/not waiting for an answer/);
    expect(h.logs.join("\n")).toContain('"by":"unknown"');
    expect(h.logs.join("\n")).not.toContain("teleclaude-event");
  });

  it("answers 504 when nobody answers in time, and refuses a late answer", async () => {
    await modelApp({ slow: { handler: { type: "agent" }, limits: { timeout: "150ms" } } });
    const cookie = await enter("ask");
    const response = await post("api/slow", cookie, { q: 1 });
    expect(response.status).toBe(504);
    expect(await response.json()).toEqual({
      error: { code: "timeout", message: "no answer in time" },
    });
    const [event] = h.requests;
    await expect(
      h.service.run(
        { kind: "answer", request: event?.request as string, status: 200 },
        "session test",
      ),
    ).rejects.toBeInstanceOf(AppsError);
  });

  it("turns a refusal into an error the page can read", async () => {
    await modelApp({ check: { handler: { type: "agent" } } });
    const cookie = await enter("ask");
    const first = post("api/check", cookie, { n: 1 });
    const [one] = await requestsArrive(1);
    await h.service.run(
      { kind: "answer", request: one?.request as string, status: 422, body: "not a number" },
      "session test",
    );
    const refused = await first;
    expect(refused.status).toBe(422);
    expect(await refused.json()).toEqual({
      error: { code: "unprocessable", message: "not a number" },
      body: "not a number",
    });
    const second = post("api/check", cookie, { n: 2 });
    const [, two] = await requestsArrive(2);
    await h.service.run(
      {
        kind: "answer",
        request: two?.request as string,
        status: 403,
        body: { error: { code: "not_yours", message: "only the author" } },
      },
      "session test",
    );
    const own = await second;
    expect(own.status).toBe(403);
    expect(await own.json()).toEqual({ error: { code: "not_yours", message: "only the author" } });
  });

  it("answers an async route 202 at once; the asker collects the answer", async () => {
    await modelApp({ comment: { handler: { type: "agent" }, mode: "async" } });
    const owner = await enter("ask");
    const friend = await enter("ask", FRIEND);
    const accepted = await post("api/comment", friend, { line: 3, text: "nit" });
    expect(accepted.status).toBe(202);
    const { request: id } = (await accepted.json()) as { request: string };
    expect(accepted.headers.get("x-teleclaude-request")).toBe(id);
    const [event] = h.requests;
    expect(event).toMatchObject({
      request: id,
      mode: "async",
      user: { id: FRIEND, access: "user" },
      deadline: T0 + 10 * 60 * 1000,
    });
    const waiting = await post(`requests/${id}`, friend, undefined, "GET");
    expect(waiting.status).toBe(202);
    expect(await waiting.json()).toEqual({ request: id, pending: true });
    expect((await post(`requests/${id}`, owner, undefined, "GET")).status).toBe(404);
    await h.service.run(
      { kind: "answer", request: id, status: 200, body: { recorded: true } },
      "session test",
    );
    const done = await post(`requests/${id}`, friend, undefined, "GET");
    expect(done.status).toBe(200);
    expect(await done.json()).toEqual({ recorded: true });
    await expect(
      h.service.run({ kind: "answer", request: id, status: 200 }, "session test"),
    ).rejects.toThrow(/already answered/);
    h.clock.now += 11 * 60 * 1000;
    expect((await post(`requests/${id}`, friend, undefined, "GET")).status).toBe(404);
    expect((await post("requests/nonsense", friend, undefined, "GET")).status).toBe(404);
  });

  it("keeps a route's access and its rate per person", async () => {
    await modelApp({
      mine: { handler: { type: "agent" }, access: "owner", mode: "async" },
      busy: { handler: { type: "agent" }, mode: "async", limits: { rate: "2/min" } },
    });
    const friend = await enter("ask", FRIEND);
    expect((await post("api/mine", friend, {})).status).toBe(403);
    expect((await post("api/busy", friend, {})).status).toBe(202);
    expect((await post("api/busy", friend, {})).status).toBe(202);
    const third = await post("api/busy", friend, {});
    expect(third.status).toBe(429);
    expect(third.headers.get("retry-after")).not.toBeNull();
    expect(h.requests).toHaveLength(2);
  });

  it("passes a GET route's query, and reads instructions from a file of the app", async () => {
    await modelApp(
      {
        find: {
          method: "GET",
          handler: { type: "delegate", "instructions-file": "find.txt" },
          mode: "async",
        },
      },
      { "find.txt": "Look the term up in the glossary.\n" },
    );
    const cookie = await enter("ask");
    expect((await post("api/find?term=widget&x=1", cookie, undefined, "GET")).status).toBe(202);
    expect(h.requests[0]).toMatchObject({
      handler: "delegate",
      method: "GET",
      query: { term: "widget", x: "1" },
      instructions: "Look the term up in the glossary.",
    });
    expect(h.requests[0]?.body).toBeUndefined();
  });

  it("refuses an instructions file that isn't among the app's files", async () => {
    await expect(
      publish(
        await folder("ask", {
          "index.html": "x",
          "app.json": JSON.stringify({
            routes: { find: { handler: { type: "triage", "instructions-file": "find.txt" } } },
          }),
        }),
      ),
    ).rejects.toThrow(/instructions-file find.txt is not among the app's files/);
  });

  it("works through the client library, async routes included", async () => {
    await modelApp({
      now: { handler: { type: "agent" } },
      later: { handler: { type: "agent" }, mode: "async" },
    });
    const owner = await enter("ask");
    const file = path.join(h.root, "teleclaude-models.mjs");
    await writeFile(file, SDK_JS);
    const sdk = (await import(file)) as {
      connect: () => Promise<{
        api: { call(route: string, body?: unknown): Promise<unknown> };
      }>;
    };
    const realFetch = globalThis.fetch;
    const g = globalThis as Record<string, unknown>;
    g.location = { pathname: "/tlc/apps/ask/" };
    globalThis.fetch = ((url: string, init: RequestInit = {}) =>
      realFetch(`${h.base}${url}`, {
        ...init,
        headers: { ...(init.headers as Record<string, string>), cookie: owner, origin: ORIGIN },
      })) as typeof fetch;
    const answerNext = async (count: number, answer: { status: 200 | 422; body: unknown }) => {
      const events = await requestsArrive(count);
      await h.service.run(
        { kind: "answer", request: events[count - 1]?.request as string, ...answer },
        "session test",
      );
    };
    try {
      const app = await sdk.connect();
      const [now] = await Promise.all([
        app.api.call("now", { q: 1 }),
        answerNext(1, { status: 200, body: { a: 1 } }),
      ]);
      expect(now).toEqual({ a: 1 });
      const [later] = await Promise.all([
        app.api.call("later", { q: 2 }),
        answerNext(2, { status: 200, body: { b: 2 } }),
      ]);
      expect(later).toEqual({ b: 2 });
      const refused = app.api.call("now", { q: 3 });
      await answerNext(3, { status: 422, body: { why: "odd" } });
      await expect(refused).rejects.toMatchObject({
        name: "AppError",
        code: "unprocessable",
        status: 422,
        body: { why: "odd" },
      });
    } finally {
      globalThis.fetch = realFetch;
      delete g.location;
    }
  });

  it("keeps a model route's handler as parsed", async () => {
    await modelApp({ ask: { handler: { type: "triage", instructions: "x" } } });
    const app = h.service.get("ask");
    expect(app?.spec.routes.ask?.handler).toEqual({
      type: "triage",
      instructions: "x",
      mode: "sync",
    });
  });
});

/** A body sent as written, not as JSON. */
class Raw {
  constructor(readonly text: string) {}
}

/** A request to an app as a page would make it (the header and Origin on non-GETs). */
async function call(
  method: string,
  target: string,
  cookie: string,
  body?: unknown,
): Promise<{ status: number; body: unknown; retryAfter: string | null }> {
  const response = await fetch(`${h.base}/tlc/apps/poll/_tc/${target}`, {
    method,
    headers: {
      cookie,
      ...(method !== "GET" && { origin: ORIGIN, "x-teleclaude": "1" }),
      ...(body !== undefined && { "content-type": "application/json" }),
    },
    ...(body !== undefined && {
      body: body instanceof Raw ? body.text : JSON.stringify(body),
    }),
  });
  const text = await response.text();
  return {
    status: response.status,
    body: text === "" ? undefined : (JSON.parse(text) as unknown),
    retryAfter: response.headers.get("retry-after"),
  };
}

describe("members access", () => {
  it("keeps app-level people off members routes, whatever their handler", async () => {
    await publish(
      await folder("poll", {
        "index.html": "x",
        "data.json": '{"ok":true}',
        "app.json": JSON.stringify({
          access: { users: [], dm: true, group: false, app: true, chats: [] },
          routes: {
            data: { method: "GET", handler: { type: "static-json", file: "data.json" } },
            peek: {
              method: "GET",
              handler: { type: "static-json", file: "data.json" },
              access: "members",
            },
            ask: { handler: { type: "triage", instructions: "Answer." }, access: "members" },
            open: { handler: { type: "triage", instructions: "Answer." } },
          },
        }),
      }),
    );
    h.session.attached = true;
    h.store.grant({ id: STRANGER }, "app");
    const guest = await enter("poll", STRANGER);
    const friend = await enter("poll", FRIEND);
    // The guest is refused before any handler runs.
    for (const [method, target, body] of [
      ["GET", "api/peek", undefined],
      ["POST", "api/ask", { q: 1 }],
    ] as const) {
      expect(await call(method, target, guest, body)).toMatchObject({
        status: 403,
        body: {
          error: { code: "forbidden", message: `${target.split("/")[1]} is not open to you` },
        },
      });
    }
    // Routes open to the app's people still take them (a model route without AI for them).
    expect((await call("GET", "api/data", guest)).body).toEqual({ ok: true });
    expect(await call("POST", "api/open", guest, { q: 1 })).toMatchObject({
      status: 403,
      body: { error: { code: "ai_not_allowed" } },
    });
    expect(h.requests).toEqual([]);
    // Members get through.
    expect((await call("GET", "api/peek", friend)).body).toEqual({ ok: true });
    const pending = call("POST", "api/ask", friend, { q: 2 });
    const [event] = await requestsArrive(1);
    await h.service.run(
      { kind: "answer", request: event?.request as string, status: 200, body: { a: 1 } },
      "session test",
    );
    expect((await pending).body).toEqual({ a: 1 });
  });

  it("stops members events to an open stream as soon as its person loses DM access", async () => {
    await publish(
      await folder("poll", {
        "index.html": "x",
        "app.json": JSON.stringify({
          access: { users: [], dm: true, group: false, app: true, chats: [] },
        }),
      }),
    );
    h.store.grant({ id: STRANGER }, "app");
    h.store.grant({ id: STRANGER }, "dm");
    const push = (channel: string, key: string, access?: "members" | "app") =>
      h.service.run(
        {
          kind: "push",
          app: "poll",
          channel,
          type: "changed",
          data: { key },
          ...(access !== undefined && { access }),
        },
        "session test",
      );
    const stream = await openStream("poll", await enter("poll", STRANGER));
    await stream.until((s) => s.text.includes(": open"));
    await push("family", "a", "members");
    await push("board", "a", "app");
    await stream.until((s) => s.events().length === 2);
    // DM access goes; app-level access keeps the app (and the stream) open.
    h.store.revoke(STRANGER, "dm");
    await push("family", "b");
    await push("board", "b");
    await stream.until((s) => s.events().length === 3);
    expect(stream.events().map((event) => (event.data as { key: string }).key)).toEqual([
      "a",
      "a",
      "b",
    ]);
    expect(stream.events().map((event) => event.channel)).toEqual(["family", "board", "board"]);
    stream.close();
  });

  it("sends members channels' events to members only", () => {
    const is = (standing: Standing) => () => standing;
    const audience = { access: "members" as const };
    expect(canSee(audience, { userId: OWNER, access: "owner" })).toBe(true);
    expect(canSee(audience, { userId: FRIEND, access: "user", standing: is("dm") })).toBe(true);
    expect(canSee(audience, { userId: FRIEND, access: "any", standing: is("creator") })).toBe(true);
    expect(canSee(audience, { userId: STRANGER, access: "user", standing: is("app") })).toBe(false);
    expect(canSee(audience, { userId: STRANGER, access: "any", standing: is("none") })).toBe(false);
    expect(canSee(audience, { userId: STRANGER, access: "user" })).toBe(false);
    expect(canSee(audience, { access: "public" })).toBe(false);
    expect(
      canSee({ access: "app" }, { userId: STRANGER, access: "user", standing: is("app") }),
    ).toBe(true);
    // The standing is asked as the event goes out, and only when it matters.
    let asked = 0;
    const counted = () => {
      asked += 1;
      return "dm" as const;
    };
    canSee({ access: "app" }, { userId: FRIEND, access: "user", standing: counted });
    canSee(audience, { userId: OWNER, access: "owner", standing: counted });
    expect(asked).toBe(0);
    canSee(audience, { userId: FRIEND, access: "user", standing: counted });
    expect(asked).toBe(1);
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

  it("applies the config's manifest: patch and serves its files: over the folder's", async () => {
    const manifest = {
      files: ["index.html", "config.json", "data.json"],
      routes: {
        github: { method: "GET", handler: { type: "github", repo: "owner/repo" } },
        data: { method: "GET", handler: { type: "static-json", file: "data.json" } },
      },
    };
    const example = await folder("example", {
      "index.html": "board",
      "config.json": JSON.stringify({ repo: "owner/repo" }),
      "data.json": "[1]",
      "app.json": JSON.stringify(manifest),
    });
    h.service.stop();
    await h.server.close();
    h.store.close();
    const old = h.root;
    h = await harness({
      permanent: [
        {
          id: "board",
          mount: "/board/",
          dir: example,
          access: "owner",
          manifest: {
            routes: {
              github: { handler: { repo: "Acme/Widgets" } },
              data: { handler: { file: "extra.json" } },
            },
          },
          files: {
            "config.json": `${JSON.stringify({ repo: "acme/widgets" })}\n`,
            "extra.json": "[2]\n",
          },
        },
      ],
    });
    const spec = h.service.get("board")?.spec;
    // GitHub is off on this bot: the route is kept as its extension's, unchecked.
    expect(spec?.routes.github?.handler).toEqual({
      type: "extension",
      routeType: "github",
      params: { repo: "Acme/Widgets" },
    });
    const cookie = await enter("board");
    const get = (rel: string) => fetch(`${h.base}/tlc/board/${rel}`, { headers: { cookie } });
    expect(await (await get("config.json")).json()).toEqual({ repo: "acme/widgets" });
    // A file only the config supplies, named by the patched route.
    expect(await (await get("_tc/api/data")).json()).toEqual([2]);
    // The folder itself is untouched.
    expect(JSON.parse(await readFile(path.join(example, "config.json"), "utf8"))).toEqual({
      repo: "owner/repo",
    });
    expect(JSON.parse(await readFile(path.join(example, "app.json"), "utf8"))).toEqual(manifest);
    await rm(old, { recursive: true, force: true });
  });

  it("refuses an app whose patched manifest is invalid, and says the patch took part", async () => {
    const example = await folder("example", { "index.html": "board" });
    h.service.stop();
    await h.server.close();
    h.store.close();
    const old = h.root;
    h = await harness({
      permanent: [
        {
          id: "board",
          mount: "/board/",
          dir: example,
          access: "owner",
          manifest: { routes: { data: { method: "GET", handler: { type: "static-json" } } } },
        },
      ],
    });
    expect(h.service.get("board")).toBeUndefined();
    const reloaded = await h.service.run({ kind: "reload", app: "board" }, "s");
    expect(reloaded.summary).toMatch(
      /board: not updated: .*handler\.file .* \(with the config's manifest: patch\)/,
    );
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

  it("sends someone without access a link only to an app open to anyone", async () => {
    await publish(await folder("listed", { "index.html": "x" }), {
      access: { users: [STRANGER] },
      command: { name: "listed", description: "Listed" },
    });
    await publish(await folder("open", { "index.html": "x" }), {
      access: "any",
      command: { name: "open", description: "Open" },
    });
    const replies: string[] = [];
    const reply = async (text: string) => {
      replies.push(text);
    };
    // Listed by the app, but they came in by a command open to anyone: not this one.
    await h.service.answerCommand(
      "listed",
      { userId: STRANGER, chatId: STRANGER, anyOnly: true },
      reply,
    );
    expect(replies).toEqual(["Sorry, you can't open that app."]);
    expect(h.links).toHaveLength(0);
    await h.service.answerCommand(
      "open",
      { userId: STRANGER, chatId: STRANGER, anyOnly: true },
      reply,
    );
    expect(h.links[0]).toMatchObject({ userId: STRANGER });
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

interface EventFrame {
  id: string;
  channel: string;
  type: string;
  data?: unknown;
}

interface Stream {
  status: number;
  text: string;
  done: boolean;
  /** The events received so far. */
  events(): EventFrame[];
  /** Waits (real time) until the text passes the test. */
  until(test: (stream: Stream) => boolean): Promise<void>;
  close(): void;
}

/** Opens an app's event stream with a session cookie and reads it in the background. */
async function openStream(
  app: string,
  cookie: string,
  headers: Record<string, string> = {},
): Promise<Stream> {
  const controller = new AbortController();
  const response = await fetch(`${h.base}/tlc/apps/${app}/_tc/events`, {
    headers: { cookie, ...headers },
    signal: controller.signal,
  });
  const stream: Stream = {
    status: response.status,
    text: "",
    done: false,
    events: () =>
      stream.text
        .split("\n\n")
        .filter((block) => block.startsWith("id: "))
        .map((block) => {
          const id = /^id: (.*)$/m.exec(block)?.[1] as string;
          const data = JSON.parse(/^data: (.*)$/m.exec(block)?.[1] as string) as EventFrame;
          return { ...data, id };
        }),
    until: async (test) => {
      for (let tries = 0; !test(stream); tries++) {
        if (tries > 200) {
          throw new Error(`the stream never got there: ${JSON.stringify(stream.text)}`);
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    },
    close: () => controller.abort(),
  };
  if (response.headers.get("content-type")?.startsWith("text/event-stream") && response.body) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    void (async () => {
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) {
            break;
          }
          stream.text += decoder.decode(value, { stream: true });
        }
      } catch {
        // Closed by the test.
      }
      stream.done = true;
    })();
  } else {
    stream.text = await response.text();
    stream.done = true;
  }
  return stream;
}

const typesOf = (stream: Stream) => stream.events().map((event) => event.type);

describe("live events", () => {
  it("streams app, user and named channel events only to people who may see them", async () => {
    await modelApp({});
    const owner = await openStream("ask", await enter("ask"));
    const friend = await openStream("ask", await enter("ask", FRIEND));
    expect(owner.status).toBe(200);
    await owner.until((s) => s.text.includes(": open"));
    const app = await h.service.run(
      { kind: "push", app: "ask", channel: "app", type: "moved", data: { x: 1 } },
      "session test",
    );
    expect(app.event?.streams).toBe(2);
    expect(app.summary).toMatch(/2 open page\(s\) got it/);
    await owner.until((s) => s.events().length === 1);
    await friend.until((s) => s.events().length === 1);
    expect(owner.events()[0]).toEqual({
      id: app.event?.id,
      channel: "app",
      type: "moved",
      data: { x: 1 },
    });
    await h.service.run(
      { kind: "push", app: "ask", channel: "user", type: "ping", user: FRIEND },
      "session test",
    );
    await friend.until((s) => s.events().length === 2);
    await expect(
      h.service.run(
        { kind: "push", app: "ask", channel: "user", type: "ping", user: STRANGER },
        "session test",
      ),
    ).rejects.toThrow(/may not open ask/);
    await expect(
      h.service.run({ kind: "push", app: "ask", channel: "staff", type: "x" }, "session test"),
    ).rejects.toThrow(/channel staff is new: give its access/);
    await h.service.run(
      { kind: "push", app: "ask", channel: "staff", type: "first", access: "owner" },
      "session test",
    );
    // Its access is remembered, in the store.
    expect(h.store.apps.channels("ask")).toEqual([{ channel: "staff", access: "owner" }]);
    await h.service.run(
      { kind: "push", app: "ask", channel: "staff", type: "second" },
      "session test",
    );
    await h.service.run({ kind: "push", app: "ask", channel: "app", type: "end" }, "session test");
    await owner.until((s) => typesOf(s).includes("end"));
    await friend.until((s) => typesOf(s).includes("end"));
    expect(typesOf(owner)).toEqual(["moved", "first", "second", "end"]);
    expect(typesOf(friend)).toEqual(["moved", "ping", "end"]);
    await expect(
      h.service.run({ kind: "push", app: "gone", channel: "app", type: "x" }, "session test"),
    ).rejects.toThrow(/there is no app gone/);
    expect(h.logs.some((line) => line.includes('"apps.pushed"'))).toBe(true);
    owner.close();
    friend.close();
  });

  it("replays what came after Last-Event-ID, and resets when that is gone", async () => {
    await modelApp({});
    const cookie = await enter("ask");
    const first = await h.service.run(
      { kind: "push", app: "ask", channel: "app", type: "one" },
      "session test",
    );
    expect(first.event?.streams).toBe(0);
    await h.service.run({ kind: "push", app: "ask", channel: "app", type: "two" }, "session test");
    const resumed = await openStream("ask", cookie, { "last-event-id": first.event?.id as string });
    await resumed.until((s) => s.events().length === 1);
    expect(typesOf(resumed)).toEqual(["two"]);
    expect(resumed.text).not.toContain("event: reset");
    const lost = await openStream("ask", cookie, { "last-event-id": "older-boot-1" });
    await lost.until((s) => s.text.includes("event: reset"));
    expect(lost.events()).toEqual([]);
    // Ten minutes on, the events are gone too.
    h.clock.now += 11 * 60 * 1000;
    const late = await openStream("ask", cookie, { "last-event-id": first.event?.id as string });
    await late.until((s) => s.text.includes("event: reset"));
    resumed.close();
    lost.close();
    late.close();
  });

  it("limits streams per person, and ends them when the app goes", async () => {
    await modelApp({});
    const cookie = await enter("ask");
    const streams = [];
    for (let i = 0; i < 4; i++) {
      streams.push(await openStream("ask", cookie));
    }
    const fifth = await openStream("ask", cookie);
    expect(fifth.status).toBe(429);
    expect(fifth.text).toContain("rate_limited");
    expect((await openStream("ask", await enter("ask", FRIEND))).status).toBe(200);
    expect((await openStream("ask", "tc_ask=nonsense")).status).toBe(401);
    await h.service.run({ kind: "discard", app: "ask" }, "session test");
    for (const stream of streams) {
      await stream.until((s) => s.done);
    }
  });

  it("announces a new version on _version and checks people again", async () => {
    const dir = await folder("demo", { "index.html": "v1" });
    await publish(dir, { access: { dm: true } });
    const owner = await openStream("demo", await enter("demo"));
    const friend = await openStream("demo", await enter("demo", FRIEND));
    h.store.revoke(FRIEND, "dm");
    await writeFile(path.join(dir, "index.html"), "v2");
    await publish(dir, { access: { dm: true } });
    await owner.until((s) => s.events().length === 1);
    expect(owner.events()[0]).toMatchObject({
      channel: "_version",
      type: "version",
      data: { version: 2 },
    });
    // The friend lost access: their stream ends.
    await friend.until((s) => s.done);
    owner.close();
  });

  it("sends an async route's answer to the asker's pages", async () => {
    await modelApp({ comment: { handler: { type: "agent" }, mode: "async" } });
    const friendCookie = await enter("ask", FRIEND);
    const owner = await openStream("ask", await enter("ask"));
    const friend = await openStream("ask", friendCookie);
    const accepted = await post("api/comment", friendCookie, { text: "nit" });
    const { request: id } = (await accepted.json()) as { request: string };
    await requestsArrive(1);
    const answered = await h.service.run(
      { kind: "answer", request: id, status: 422, body: "too short" },
      "session test",
    );
    expect(answered.summary).toMatch(/open page gets it/);
    await friend.until((s) => s.events().length === 1);
    expect(friend.events()[0]).toMatchObject({
      channel: "user",
      type: "answer",
      data: {
        request: id,
        status: 422,
        body: { error: { code: "unprocessable", message: "too short" } },
      },
    });
    await h.service.run({ kind: "push", app: "ask", channel: "app", type: "end" }, "session test");
    await owner.until((s) => s.events().length === 1);
    expect(typesOf(owner)).toEqual(["end"]);
    owner.close();
    friend.close();
  });

  it("works through the client library: events, async answers and reloads", async () => {
    await modelApp({ later: { handler: { type: "agent" }, mode: "async" } });
    const owner = await enter("ask");
    const file = path.join(h.root, "teleclaude-events.mjs");
    await writeFile(file, SDK_JS);
    const sdk = (await import(file)) as {
      connect: (options?: { onVersion?: (version: number) => void }) => Promise<{
        api: { call(route: string, body?: unknown): Promise<unknown> };
        events: {
          subscribe(
            channels: string[] | "all",
            onEvent: (event: EventFrame) => void,
            onState?: (state: string) => void,
          ): () => void;
        };
      }>;
    };
    const realFetch = globalThis.fetch;
    const g = globalThis as Record<string, unknown>;
    g.location = { pathname: "/tlc/apps/ask/" };
    const asked: string[] = [];
    globalThis.fetch = ((url: string, init: RequestInit = {}) => {
      asked.push(url);
      return realFetch(`${h.base}${url}`, {
        ...init,
        headers: { ...(init.headers as Record<string, string>), cookie: owner, origin: ORIGIN },
      });
    }) as typeof fetch;
    const waitFor = async (test: () => boolean) => {
      for (let tries = 0; !test(); tries++) {
        if (tries > 300) {
          throw new Error("never happened");
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    };
    try {
      const versions: number[] = [];
      const app = await sdk.connect({ onVersion: (version) => versions.push(version) });
      const got: EventFrame[] = [];
      const states: string[] = [];
      const stop = app.events.subscribe(
        ["app"],
        (event) => got.push(event),
        (state) => states.push(state),
      );
      await waitFor(() => states.includes("open"));
      await h.service.run(
        { kind: "push", app: "ask", channel: "app", type: "moved", data: { x: 1 } },
        "session test",
      );
      await h.service.run(
        { kind: "push", app: "ask", channel: "user", type: "ping", user: OWNER },
        "session test",
      );
      await waitFor(() => got.length === 1);
      expect(got[0]).toMatchObject({ channel: "app", type: "moved", data: { x: 1 } });
      // The async answer arrives as an event, well before the first poll.
      const started = Date.now();
      const [later] = await Promise.all([
        app.api.call("later", { q: 2 }),
        (async () => {
          const [event] = await requestsArrive(1);
          await h.service.run(
            { kind: "answer", request: event?.request as string, status: 200, body: { b: 2 } },
            "session test",
          );
        })(),
      ]);
      expect(later).toEqual({ b: 2 });
      expect(Date.now() - started).toBeLessThan(900);
      expect(asked.some((url) => url.includes("_tc/requests/"))).toBe(false);
      // A new version comes as an event.
      await publish(
        await folder("ask", {
          "index.html": "y",
          "app.json": JSON.stringify({ title: "Ask", access: { users: [FRIEND] }, routes: {} }),
        }),
      );
      await waitFor(() => versions.length === 1);
      expect(versions).toEqual([2]);
      expect(asked.some((url) => url.endsWith("_tc/version"))).toBe(false);
      stop();
      expect(asked.filter((url) => url.endsWith("_tc/events"))).toHaveLength(1);
    } finally {
      globalThis.fetch = realFetch;
      delete g.location;
    }
  });
});

describe("Telegram Mini App launches", () => {
  it("signs a person in from launch data, with the same session as an entry link", async () => {
    await publish(await folder("demo", { "index.html": "<h1>hi</h1>" }), { access: { dm: true } });
    const response = await auth("/apps/demo/", initData(FRIEND));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ user: { id: FRIEND } });
    const setCookie = response.headers.get("set-cookie") as string;
    expect(setCookie).toMatch(/^tc_demo=[A-Za-z0-9_-]{43}; Path=\/tlc\/apps\/demo\/;/);
    expect(setCookie).toContain("HttpOnly; Secure; SameSite=None; Partitioned");
    const cookie = setCookie.split(";")[0] as string;
    const page = await fetch(`${h.base}/tlc/apps/demo/`, { headers: { cookie } });
    expect(await page.text()).toBe("<h1>hi</h1>");
    const who = await fetch(`${h.base}/tlc/apps/demo/_tc/whoami`, { headers: { cookie } });
    expect(await who.json()).toMatchObject({ user: { id: FRIEND, access: "dm" }, telegram: true });
    expect(h.logs.join("\n")).not.toContain(cookie.split("=")[1]);
  });

  it("tells the page the person's first name and username from the launch data", async () => {
    await publish(await folder("demo", { "index.html": "x" }), { access: { dm: true } });
    const data = initData(FRIEND, {
      user: JSON.stringify({ id: FRIEND, first_name: "Ann", username: "ann_t" }),
    });
    const response = await auth("/apps/demo/", data);
    const cookie = (response.headers.get("set-cookie") as string).split(";")[0] as string;
    const who = await fetch(`${h.base}/tlc/apps/demo/_tc/whoami`, { headers: { cookie } });
    expect(((await who.json()) as { user: unknown }).user).toEqual({
      id: FRIEND,
      firstName: "Ann",
      username: "ann_t",
      access: "dm",
      standing: "dm",
    });
  });

  it("tells an entry link's page the name the bot last saw, and nothing when it saw none", async () => {
    await publish(await folder("demo", { "index.html": "x" }), { access: { dm: true } });
    const cookie = await enter("demo", FRIEND);
    const before = await fetch(`${h.base}/tlc/apps/demo/_tc/whoami`, { headers: { cookie } });
    expect(((await before.json()) as { user: unknown }).user).toEqual({
      id: FRIEND,
      access: "dm",
      standing: "dm",
    });
    h.service.noteUser({ id: FRIEND, firstName: "Ann" });
    const after = await fetch(`${h.base}/tlc/apps/demo/_tc/whoami`, { headers: { cookie } });
    expect(((await after.json()) as { user: unknown }).user).toEqual({
      id: FRIEND,
      firstName: "Ann",
      access: "dm",
      standing: "dm",
    });
  });

  it("refuses launch data that is forged, old, or for someone without access", async () => {
    await publish(await folder("demo", { "index.html": "x" }), { access: { dm: true } });
    const forged = initData(FRIEND).replace(/hash=[0-9a-f]+/, `hash=${"0".repeat(64)}`);
    expect((await auth("/apps/demo/", forged)).status).toBe(401);
    const tampered = initData(STRANGER).replace(String(STRANGER), String(FRIEND));
    expect((await auth("/apps/demo/", tampered)).status).toBe(401);
    expect((await auth("/apps/demo/", initData(FRIEND, {}, T0 - 2 * 3600_000))).status).toBe(401);
    expect((await auth("/apps/demo/", initData(STRANGER))).status).toBe(403);
    // The owner-only default lets only the owner in.
    await publish(await folder("mine", { "index.html": "x" }));
    expect((await auth("/apps/mine/", initData(FRIEND))).status).toBe(403);
    expect((await auth("/apps/mine/", initData(OWNER))).status).toBe(200);
  });

  it("needs the header and the app's own origin, and POST", async () => {
    await publish(await folder("demo", { "index.html": "x" }));
    expect((await auth("/apps/demo/", initData(OWNER), { "x-teleclaude": "" })).status).toBe(403);
    expect(
      (await auth("/apps/demo/", initData(OWNER), { origin: "https://evil.example" })).status,
    ).toBe(403);
    const get = await fetch(`${h.base}/tlc/apps/demo/_tc/auth`);
    expect(get.status).toBe(405);
    const bad = await fetch(`${h.base}/tlc/apps/demo/_tc/auth`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-teleclaude": "1", origin: ORIGIN },
      body: JSON.stringify({ initData: 5 }),
    });
    expect(bad.status).toBe(400);
  });

  it("binds a link launch's start_param to its app, and passes the parameter on", async () => {
    await publish(await folder("demo", { "index.html": "x" }));
    await publish(await folder("other", { "index.html": "x" }));
    const elsewhere = initData(OWNER, { start_param: "other" });
    expect((await auth("/apps/demo/", elsewhere)).status).toBe(403);
    const response = await auth("/apps/demo/", initData(OWNER, { start_param: "demo__line-42" }));
    expect(response.status).toBe(200);
    const cookie = (response.headers.get("set-cookie") as string).split(";")[0] as string;
    const who = await fetch(`${h.base}/tlc/apps/demo/_tc/whoami`, { headers: { cookie } });
    expect(await who.json()).toMatchObject({ param: "line-42", telegram: true });
  });

  it("limits sign-ins per address", async () => {
    await publish(await folder("demo", { "index.html": "x" }));
    const statuses: number[] = [];
    for (let i = 0; i < 21; i += 1) {
      statuses.push((await auth("/apps/demo/", "hash=00")).status);
    }
    expect(statuses.slice(0, 20).every((status) => status === 401)).toBe(true);
    expect(statuses[20]).toBe(429);
  });

  it("gives a person without a session a page that signs in from Telegram's launch data", async () => {
    await publish(await folder("demo", { "index.html": "x" }));
    const page = await fetch(`${h.base}/tlc/apps/demo/`);
    expect(page.status).toBe(401);
    const html = await page.text();
    expect(html).toMatch(/needs an entry link/);
    expect(html).toContain("tgWebAppData");
    expect(html).toContain('"/tlc/apps/demo/_tc/auth"');
    const csp = page.headers.get("content-security-policy") as string;
    expect(csp).toMatch(/script-src 'nonce-[A-Za-z0-9+/=]+'/);
    expect(csp).toContain(`connect-src ${PUBLIC_URL}/apps/demo/`);
    expect(csp).toContain("frame-ancestors https://web.telegram.org https://*.telegram.org");
  });

  it("offers a Mini App button with private-chat links, but not with a parameter", async () => {
    await publish(await folder("demo", { "index.html": "x" }));
    await h.service.run({ kind: "link", app: "demo" }, "s");
    expect(h.links.at(-1)?.webApp).toEqual({
      url: `${PUBLIC_URL}/apps/demo/`,
      text: expect.stringMatching(/open it here in Telegram/),
    });
    await h.service.run({ kind: "link", app: "demo", param: "x" }, "s");
    expect(h.links.at(-1)?.webApp).toBeUndefined();
  });
});

describe("sandboxed apps", () => {
  async function sandboxApp(extra: Record<string, unknown> = {}): Promise<void> {
    await publish(
      await folder("sbx", {
        "index.html": "<h1>sandboxed</h1>",
        "app.js": "export const x = 1;",
        "app.json": JSON.stringify({
          isolation: "sandbox",
          access: { users: [], dm: true, group: false, chats: [] },
          ...extra,
        }),
      }),
    );
  }

  /** Opens an entry link to the sandboxed app: the session's page and its bearer token. */
  async function enterSandbox(userId = OWNER): Promise<{ page: string; token: string }> {
    await h.service.run({ kind: "link", app: "sbx", userId }, "session test");
    const link = h.links.at(-1) as LinkDelivery;
    const response = await fetch(h.local(link.url), { redirect: "manual" });
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toBeNull();
    const html = await response.text();
    const match = /location\.replace\("([^"#]+)#tc_token=([A-Za-z0-9_.-]+)"\)/.exec(html);
    expect(match).not.toBeNull();
    return {
      page: (match as RegExpExecArray)[1] as string,
      token: (match as RegExpExecArray)[2] as string,
    };
  }

  /** A request from the sandboxed page: its origin is opaque. */
  function fromPage(target: string, token: string | undefined, init: RequestInit = {}) {
    return fetch(`${h.base}${target}`, {
      ...init,
      headers: {
        origin: "null",
        "x-teleclaude": "1",
        ...(token !== undefined && { authorization: `Bearer ${token}` }),
        ...(init.headers as Record<string, string>),
      },
    });
  }

  it("serves the session's page under its capability, in an opaque origin, with no cookie", async () => {
    await sandboxApp();
    const { page, token } = await enterSandbox(FRIEND);
    expect(page).toMatch(/^\/tlc\/apps\/sbx\/_tc\/s\/[0-9a-f]{64}\.[A-Za-z0-9_-]{43}\/$/);
    const entry = await fetch(`${h.base}${page}`);
    expect(entry.status).toBe(200);
    expect(await entry.text()).toBe("<h1>sandboxed</h1>");
    const csp = entry.headers.get("content-security-policy") as string;
    expect(csp.startsWith("sandbox allow-scripts allow-forms allow-popups;")).toBe(true);
    expect(csp).not.toContain("allow-same-origin");
    expect(entry.headers.get("cross-origin-resource-policy")).toBe("cross-origin");
    expect(entry.headers.get("access-control-allow-origin")).toBe("*");
    expect(entry.headers.get("access-control-allow-credentials")).toBeNull();
    const script = await fetch(`${h.base}${page}app.js`);
    expect(await script.text()).toBe("export const x = 1;");
    // The mount itself has no session to offer: the sign-in page.
    expect((await fetch(`${h.base}/tlc/apps/sbx/`)).status).toBe(401);
    // The capability is the app's and signed.
    const forged = page.replace(/\.[A-Za-z0-9_-]{43}\/$/, `.${"A".repeat(43)}/`);
    expect((await fetch(`${h.base}${forged}`)).status).toBe(401);
    await publish(
      await folder("other", { "index.html": "o", "app.json": '{"isolation":"sandbox"}' }),
    );
    const elsewhere = page.replace("/apps/sbx/", "/apps/other/");
    expect((await fetch(`${h.base}${elsewhere}`)).status).toBe(401);
    expect(h.logs.join("\n")).not.toContain(token);
    expect(h.logs.join("\n")).not.toContain(page.split("/").at(-2) as string);
  });

  it("answers the API on the bearer token only, from the opaque origin", async () => {
    await sandboxApp();
    const { token } = await enterSandbox(FRIEND);
    const who = await fromPage("/tlc/apps/sbx/_tc/whoami", token);
    expect(await who.json()).toMatchObject({
      app: "sbx",
      user: { id: FRIEND, access: "dm" },
      isolation: "sandbox",
      version: 1,
    });
    expect(who.headers.get("access-control-expose-headers")).toContain("x-teleclaude-mount");
    expect((await fromPage("/tlc/apps/sbx/_tc/whoami", undefined)).status).toBe(401);
    expect((await fromPage("/tlc/apps/sbx/_tc/whoami", `${token}x`)).status).toBe(401);
    // A write the switchboard lets through (to a route the app doesn't have: 404).
    const set = (headers: Record<string, string> = {}, bearer: string | null = token) =>
      fromPage("/tlc/apps/sbx/_tc/api/nope", bearer ?? undefined, {
        method: "PUT",
        headers: { "content-type": "application/json", ...headers },
        body: "1",
      });
    expect((await set()).status).toBe(404);
    expect((await set({ "x-teleclaude": "" })).status).toBe(403);
    expect((await set({}, null)).status).toBe(401);
    // A preflight needs no credentials and lets the token through.
    const preflight = await fetch(`${h.base}/tlc/apps/sbx/_tc/api/nope`, {
      method: "OPTIONS",
      headers: { origin: "null", "access-control-request-method": "PUT" },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-headers")).toContain("authorization");
    // Another app's token doesn't open this one.
    await publish(
      await folder("other", {
        "index.html": "o",
        "app.json": JSON.stringify({ isolation: "sandbox", access: { dm: true } }),
      }),
    );
    await h.service.run({ kind: "link", app: "other", userId: FRIEND }, "s");
    const html = await (await fetch(h.local((h.links.at(-1) as LinkDelivery).url))).text();
    const otherToken = (/tc_token=([A-Za-z0-9_.-]+)/.exec(html) as RegExpExecArray)[1] as string;
    expect((await fromPage("/tlc/apps/sbx/_tc/whoami", otherToken)).status).toBe(401);
  });

  it("expires tokens, renews them, and binds them to the version", async () => {
    await sandboxApp();
    const { token } = await enterSandbox(FRIEND);
    const renewed = await fromPage("/tlc/apps/sbx/_tc/token", token, { method: "POST" });
    expect(renewed.status).toBe(200);
    const fresh = (await renewed.json()) as { token: string; expiresAt: number; version: number };
    expect(fresh.version).toBe(1);
    expect(fresh.expiresAt).toBe(h.clock.now + 15 * 60_000);
    // A new version: the old token may still move on, but not act.
    await writeFile(path.join(h.root, "src", "sbx", "index.html"), "<h1>v2</h1>");
    await publish(path.join(h.root, "src", "sbx"));
    const stale = await fromPage("/tlc/apps/sbx/_tc/api/nope", fresh.token);
    expect(stale.status).toBe(410);
    expect((await fromPage("/tlc/apps/sbx/_tc/whoami", fresh.token)).status).toBe(200);
    const next = (await (
      await fromPage("/tlc/apps/sbx/_tc/token", fresh.token, { method: "POST" })
    ).json()) as { token: string; version: number };
    expect(next.version).toBe(2);
    expect((await fromPage("/tlc/apps/sbx/_tc/api/nope", next.token)).status).toBe(404);
    // Fifteen minutes on, it has expired: renewing needs a live token.
    h.clock.now += 16 * 60_000;
    expect((await fromPage("/tlc/apps/sbx/_tc/whoami", next.token)).status).toBe(401);
    expect((await fromPage("/tlc/apps/sbx/_tc/token", next.token, { method: "POST" })).status).toBe(
      401,
    );
  });

  it("ends the page and the token with the session", async () => {
    await sandboxApp();
    const { page, token } = await enterSandbox(FRIEND);
    const out = await fromPage("/tlc/apps/sbx/_tc/logout", token, { method: "POST" });
    expect(out.status).toBe(200);
    expect(out.headers.get("set-cookie")).toBeNull();
    expect((await fromPage("/tlc/apps/sbx/_tc/whoami", token)).status).toBe(401);
    expect((await fetch(`${h.base}${page}`)).status).toBe(401);
    // Losing access ends it too.
    const again = await enterSandbox(FRIEND);
    h.store.revoke(FRIEND, "dm");
    expect((await fetch(`${h.base}${again.page}`)).status).toBe(401);
    expect((await fromPage("/tlc/apps/sbx/_tc/whoami", again.token)).status).toBe(401);
  });

  it("signs in from Telegram's launch data with a token instead of a cookie", async () => {
    await sandboxApp();
    const response = await auth("/apps/sbx/", initData(FRIEND), { origin: "null" });
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toBeNull();
    const body = (await response.json()) as { token: string; page: string; user: { id: number } };
    expect(body.user).toEqual({ id: FRIEND });
    expect((await fetch(`${h.base}${body.page}`)).status).toBe(200);
    expect(await (await fromPage("/tlc/apps/sbx/_tc/whoami", body.token)).json()).toMatchObject({
      telegram: true,
    });
    // Only a sandboxed app takes the opaque origin.
    await publish(await folder("demo", { "index.html": "x" }));
    expect((await auth("/apps/demo/", initData(OWNER), { origin: "null" })).status).toBe(403);
    // The sign-in page moves on to the session's page with the token.
    const signIn = await (await fetch(`${h.base}/tlc/apps/sbx/`)).text();
    expect(signIn).toContain("b.page");
    expect(signIn).toContain("tc_token=");
  });

  it("works through the client library, taking the token out of the address", async () => {
    await sandboxApp();
    const { page, token } = await enterSandbox(FRIEND);
    const file = path.join(h.root, "teleclaude-sandbox.mjs");
    await writeFile(file, SDK_JS);
    const sdk = (await import(file)) as {
      connect: () => Promise<{
        isolation: string;
        user: { id?: number };
      }>;
    };
    const realFetch = globalThis.fetch;
    const g = globalThis as Record<string, unknown>;
    const replaced: string[] = [];
    // A sandboxed page: an opaque origin, no cookies, the token in the fragment.
    g.origin = "null";
    g.location = { pathname: page, search: "", hash: `#tgWebAppVersion=8&tc_token=${token}` };
    g.history = {
      state: null,
      replaceState: (_state: unknown, _title: string, url: string) => replaced.push(url),
    };
    globalThis.fetch = ((url: string, init: RequestInit = {}) =>
      realFetch(`${h.base}${url}`, {
        ...init,
        headers: { ...(init.headers as Record<string, string>), origin: "null" },
      })) as typeof fetch;
    try {
      const app = await sdk.connect();
      expect(replaced).toEqual([`${page}#tgWebAppVersion=8`]);
      expect(app.isolation).toBe("sandbox");
      expect(app.user.id).toBe(FRIEND);
    } finally {
      globalThis.fetch = realFetch;
      delete g.location;
      delete g.history;
      delete g.origin;
    }
  });
});

/** Starts the harness again with a direct link (`apps.direct-link: apps`, or `name`). */
async function withDirectLink(name = "apps"): Promise<void> {
  h.service.stop();
  await h.server.close();
  h.store.close();
  await rm(h.root, { recursive: true, force: true });
  h = await harness({ directLink: name });
}

/** Signs in through the direct-link launcher; the response. */
function launch(data: string, extra: { app?: string } = {}, headers: Record<string, string> = {}) {
  return fetch(`${h.base}/tlc/_tc/launch`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-teleclaude": "1",
      origin: ORIGIN,
      ...headers,
    },
    body: JSON.stringify({ initData: data, ...extra }),
  });
}

describe("direct links", () => {
  it("posts one shared direct link in a group, naming the app and its parameter", async () => {
    await withDirectLink();
    await publish(await folder("demo", { "index.html": "x" }), { access: { dm: true } });
    const outcome = await h.service.run(
      { kind: "link", app: "demo", chatId: -100, threadId: 7, shared: true },
      "s",
    );
    expect(outcome.summary).toMatch(/Posted a direct link to demo in -100/);
    expect(h.shared).toEqual([
      {
        chatId: -100,
        threadId: 7,
        text: expect.stringMatching(/open it here in Telegram/),
        button: "Open demo",
        url: expect.stringMatching(
          /^https:\/\/t\.me\/test_bot\/apps\?startapp=demo__tc[0-9a-f]{32}$/,
        ),
      },
    ]);
    await h.service.run(
      { kind: "link", app: "demo", chatId: -100, shared: true, param: "line_42" },
      "s",
    );
    expect(h.shared.at(-1)?.url).toMatch(
      /^https:\/\/t\.me\/test_bot\/apps\?startapp=demo__tc[0-9a-f]{32}__line_42$/,
    );
    // No entry link (ticket) was made for anyone.
    expect(h.links).toEqual([]);
  });

  it("links through the bot's main Mini App with direct-link: main-app", async () => {
    await withDirectLink("main-app");
    await publish(await folder("demo", { "index.html": "x" }), { access: { dm: true } });
    expect(h.service.directLink({ id: "demo" })).toBe("https://t.me/test_bot?startapp=demo");
    expect(h.service.directLink({ id: "demo" }, "line_42")).toBe(
      "https://t.me/test_bot?startapp=demo__line_42",
    );
    await h.service.run({ kind: "link", app: "demo", chatId: -100, shared: true }, "s");
    expect(h.shared.at(-1)?.url).toMatch(
      /^https:\/\/t\.me\/test_bot\?startapp=demo__tc[0-9a-f]{32}$/,
    );
    // The launcher is the same: it serves its page and signs in from the launch data.
    const page = await fetch(`${h.base}/tlc/_tc/launch`);
    expect(page.status).toBe(200);
    const res = await launch(initData(FRIEND, { start_param: "demo" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ url: "/tlc/apps/demo/", user: { id: FRIEND } });
  });

  it("lists the apps a person may open when the launch names none, and opens the one picked", async () => {
    await withDirectLink("main-app");
    await publish(await folder("demo", { "index.html": "x" }), {
      access: { dm: true },
      title: "Zebra board",
    });
    await publish(await folder("alpha", { "index.html": "x" }), {
      access: { dm: true },
      title: "Alpha notes",
    });
    await publish(await folder("mine", { "index.html": "x" }), { title: "Owner only" });
    // The main Mini App opened from the bot's profile or menu: no start_param.
    const listed = await launch(initData(FRIEND));
    expect(listed.status).toBe(200);
    expect(listed.headers.get("set-cookie")).toBeNull();
    expect(await listed.json()).toEqual({
      choose: [
        { id: "alpha", title: "Alpha notes" },
        { id: "demo", title: "Zebra board" },
      ],
      user: { id: FRIEND },
    });
    // Someone who may open nothing gets an empty list, not an error.
    const none = await launch(initData(STRANGER));
    expect(none.status).toBe(200);
    expect(await none.json()).toEqual({ choose: [], user: { id: STRANGER } });
    // Picking one opens it, checked as any launch.
    const picked = await launch(initData(FRIEND), { app: "demo" });
    expect(picked.status).toBe(200);
    expect(await picked.json()).toEqual({ url: "/tlc/apps/demo/", user: { id: FRIEND } });
    expect(picked.headers.get("set-cookie")).toMatch(/^tc_demo=/);
    expect((await launch(initData(FRIEND), { app: "mine" })).status).toBe(403);
    expect((await launch(initData(STRANGER), { app: "demo" })).status).toBe(403);
    expect((await launch(initData(FRIEND), { app: "gone" })).status).toBe(404);
    expect((await launch(initData(FRIEND), { app: "../x" })).status).toBe(400);
    // A launch that names an app can't be turned into another one.
    expect((await launch(initData(FRIEND, { start_param: "demo" }), { app: "alpha" })).status).toBe(
      403,
    );
    expect((await launch(initData(FRIEND, { start_param: "demo" }), { app: "demo" })).status).toBe(
      200,
    );
  });

  it("refuses shared links without a direct link, for owner-only apps and where the bot may not post", async () => {
    await publish(await folder("demo", { "index.html": "x" }), { access: { dm: true } });
    await expect(
      h.service.run({ kind: "link", app: "demo", chatId: -100, shared: true }, "s"),
    ).rejects.toThrow(/apps.direct-link/);
    await withDirectLink();
    await publish(await folder("demo", { "index.html": "x" }), { access: { dm: true } });
    await publish(await folder("mine", { "index.html": "x" }));
    await expect(
      h.service.run({ kind: "link", app: "mine", chatId: -100, shared: true }, "s"),
    ).rejects.toThrow(/only the owner may open mine/);
    await expect(
      h.service.run({ kind: "link", app: "demo", chatId: -999, shared: true }, "s"),
    ).rejects.toThrow(/may not post in that chat/);
    expect(h.shared).toEqual([]);
  });

  it("serves the launcher page wherever Mini App launches are set up", async () => {
    // No app called demo: nothing to open.
    expect((await launch(initData(OWNER, { start_param: "demo" }))).status).toBe(404);
    const page = await fetch(`${h.base}/tlc/_tc/launch`);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain("tgWebAppData");
    expect(html).toContain('"/tlc/_tc/launch"');
    const csp = page.headers.get("content-security-policy") as string;
    expect(csp).toMatch(
      /script-src 'nonce-[A-Za-z0-9+/=]+' https:\/\/telegram.org\/js\/telegram-web-app.js;/,
    );
    expect(csp).toContain(`connect-src ${ORIGIN}/tlc/_tc/launch`);
    // Fullscreen: Telegram's buttons overlay the top, so the page keeps to the safe areas.
    expect(html).toContain('src="https://telegram.org/js/telegram-web-app.js"');
    expect(html).toContain("var(--tg-safe-area-inset-top,env(safe-area-inset-top,0px))");
    expect(html).toContain("var(--tg-content-safe-area-inset-top,0px)");
    expect(html).toContain("viewport-fit=cover");
    // The app list is built with textContent: titles are data.
    expect(html).toContain("b.textContent=a.title");
    expect(html).not.toContain("innerHTML");
    expect(csp).toContain("frame-ancestors https://web.telegram.org https://*.telegram.org");
  });

  it("signs a person in to the app the launch names and answers with its address", async () => {
    await withDirectLink();
    await publish(await folder("demo", { "index.html": "<h1>hi</h1>" }), { access: { dm: true } });
    const response = await launch(
      initData(FRIEND, { start_param: "demo__p-1", chat_type: "supergroup" }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ url: "/tlc/apps/demo/", user: { id: FRIEND } });
    const setCookie = response.headers.get("set-cookie") as string;
    expect(setCookie).toMatch(/^tc_demo=[A-Za-z0-9_-]{43}; Path=\/tlc\/apps\/demo\/;/);
    expect(setCookie).toContain("HttpOnly; Secure; SameSite=None; Partitioned");
    const cookie = setCookie.split(";")[0] as string;
    const who = await fetch(`${h.base}/tlc/apps/demo/_tc/whoami`, { headers: { cookie } });
    expect(await who.json()).toMatchObject({
      user: { id: FRIEND, access: "dm" },
      param: "p-1",
      telegram: true,
    });
    expect(h.logs.join("\n")).not.toContain(cookie.split("=")[1]);
  });

  it("checks every person who taps, and refuses links that name no live app", async () => {
    await withDirectLink();
    await publish(await folder("demo", { "index.html": "x" }), { access: { dm: true } });
    expect((await launch(initData(STRANGER, { start_param: "demo" }))).status).toBe(403);
    // A launch naming no app gets the list instead (see below), not an error.
    expect((await launch(initData(FRIEND))).status).toBe(200);
    expect((await launch(initData(FRIEND, { start_param: "nope" }))).status).toBe(404);
    const forged = initData(FRIEND, { start_param: "demo" }).replace(
      /hash=[0-9a-f]+/,
      `hash=${"0".repeat(64)}`,
    );
    expect((await launch(forged)).status).toBe(401);
    // The signed start_param can't be swapped for another app's.
    const swapped = initData(FRIEND, { start_param: "demo" }).replace(
      "start_param=demo",
      "start_param=mine",
    );
    expect((await launch(swapped)).status).toBe(401);
    await h.service.run({ kind: "discard", app: "demo" }, "s");
    expect((await launch(initData(FRIEND, { start_param: "demo" }))).status).toBe(404);
  });

  it("needs the header, the origin and POST", async () => {
    await withDirectLink();
    await publish(await folder("demo", { "index.html": "x" }));
    const data = initData(OWNER, { start_param: "demo" });
    expect((await launch(data, {}, { "x-teleclaude": "" })).status).toBe(403);
    expect((await launch(data, {}, { origin: "https://evil.example" })).status).toBe(403);
    const put = await fetch(`${h.base}/tlc/_tc/launch`, { method: "PUT" });
    expect(put.status).toBe(405);
    expect((await launch(data)).status).toBe(200);
  });
});

/** Signs in through an app's own launcher (`/_tc/launch/<app>`); the response. */
function launchVia(app: string, data: string, extra: { app?: string } = {}) {
  return fetch(`${h.base}/tlc/_tc/launch/${app}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-teleclaude": "1", origin: ORIGIN },
    body: JSON.stringify({ initData: data, ...extra }),
  });
}

describe("an app's own direct links", () => {
  it("records, lists and forgets /newapp links, and links through them", async () => {
    await publish(await folder("demo", { "index.html": "x" }), { access: { dm: true } });
    // Nothing recorded, no direct-link: no direct link.
    expect(h.service.directLink({ id: "demo" })).toBeUndefined();
    expect((await h.service.run({ kind: "direct_links" }, "s")).directLinks).toEqual([]);
    const set = await h.service.run(
      { kind: "direct_link_set", app: "demo", name: "demo_board" },
      "s",
    );
    expect(set.summary).toContain("https://t.me/test_bot/demo_board → demo");
    expect(set.summary).toContain(`${PUBLIC_URL}/_tc/launch/demo`);
    expect(h.service.directLink({ id: "demo" })).toBe("https://t.me/test_bot/demo_board");
    // The path names the app, so the start parameter is only the app's param.
    expect(h.service.directLink({ id: "demo" }, "line_42")).toBe(
      "https://t.me/test_bot/demo_board?startapp=line_42",
    );
    // Links posted in a chat carry its link token: the whole start parameter here.
    const button = h.service.appButton("demo", -100) as { url: string };
    expect(button.url).toMatch(/^https:\/\/t\.me\/test_bot\/demo_board\?startapp=tc[0-9a-f]{32}$/);
    await h.service.run({ kind: "link", app: "demo", chatId: -100, shared: true }, "s");
    expect(h.shared.at(-1)?.url).toBe(button.url);
    // A second name for the same app: listed, but the first stays in use.
    const second = await h.service.run(
      { kind: "direct_link_set", app: "demo", name: "board2" },
      "s",
    );
    expect(second.summary).toMatch(/keep using demo_board/);
    expect((await h.service.run({ kind: "direct_links" }, "s")).directLinks).toEqual([
      { name: "board2", app: "demo", url: "https://t.me/test_bot/board2" },
      { name: "demo_board", app: "demo", url: "https://t.me/test_bot/demo_board" },
    ]);
    await h.service.run({ kind: "direct_link_remove", name: "demo_board" }, "s");
    expect(h.service.directLink({ id: "demo" })).toBe("https://t.me/test_bot/board2");
    await expect(
      h.service.run({ kind: "direct_link_remove", name: "demo_board" }, "s"),
    ).rejects.toThrow(/no direct link demo_board/);
    await expect(
      h.service.run({ kind: "direct_link_set", app: "nope", name: "nope_app" }, "s"),
    ).rejects.toThrow(/no app nope/);
    await expect(
      h.service.run({ kind: "direct_link_set", app: "demo", name: "main-app" }, "s"),
    ).rejects.toThrow(/shared Mini App/);
  });

  it("prefers an app's own link to the bot's shared one, and flags links of discarded apps", async () => {
    await withDirectLink("main-app");
    await publish(await folder("demo", { "index.html": "x" }), { access: { dm: true } });
    await publish(await folder("other", { "index.html": "x" }), { access: { dm: true } });
    await h.service.run({ kind: "direct_link_set", app: "demo", name: "demo_board" }, "s");
    expect(h.service.directLink({ id: "demo" })).toBe("https://t.me/test_bot/demo_board");
    expect(h.service.directLink({ id: "other" })).toBe("https://t.me/test_bot?startapp=other");
    await h.service.run({ kind: "discard", app: "demo" }, "s");
    const listed = await h.service.run({ kind: "direct_links" }, "s");
    expect(listed.directLinks).toEqual([
      { name: "demo_board", app: "demo", url: "https://t.me/test_bot/demo_board", discarded: true },
    ]);
    expect(listed.summary).toMatch(/the app is gone/);
  });

  it("keeps the links across a restart", async () => {
    await publish(await folder("demo", { "index.html": "x" }));
    await h.service.run({ kind: "direct_link_set", app: "demo", name: "demo_board" }, "s");
    expect(h.store.apps.directLinks()).toEqual([
      { name: "demo_board", app: "demo", createdAt: expect.any(Number) },
    ]);
    expect(h.store.apps.directLinkOf("demo")).toBe("demo_board");
  });

  it("opens the app its launcher names, with the start parameter as its param", async () => {
    await publish(await folder("demo", { "index.html": "<h1>demo</h1>" }), {
      access: { dm: true },
    });
    const page = await fetch(`${h.base}/tlc/_tc/launch/demo`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('"/tlc/_tc/launch/demo"');
    expect(page.headers.get("content-security-policy")).toContain(
      `connect-src ${ORIGIN}/tlc/_tc/launch/demo`,
    );
    const response = await launchVia("demo", initData(FRIEND, { start_param: "line_42" }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ url: "/tlc/apps/demo/", user: { id: FRIEND } });
    const cookie = (response.headers.get("set-cookie") as string).split(";")[0] as string;
    const who = await fetch(`${h.base}/tlc/apps/demo/_tc/whoami`, { headers: { cookie } });
    expect(await who.json()).toMatchObject({
      user: { id: FRIEND },
      param: "line_42",
      telegram: true,
    });
    // Without a start parameter: no param.
    expect((await launchVia("demo", initData(FRIEND))).status).toBe(200);
    // Forged launch data is refused as anywhere else.
    expect((await launchVia("demo", `${initData(FRIEND)}x`)).status).toBe(401);
    // Not an app id: not a launcher.
    expect((await fetch(`${h.base}/tlc/_tc/launch/..%2Fx`)).status).toBe(404);
  });

  it("shows the apps a person may open when its app is gone or not theirs, leaking nothing", async () => {
    await publish(await folder("mine", { "index.html": "x" }), { title: "Owner only" });
    await publish(await folder("demo", { "index.html": "x" }), {
      access: { dm: true },
      title: "Demo board",
    });
    const list = { choose: [{ id: "demo", title: "Demo board" }], user: { id: FRIEND } };
    const notTheirs = await launchVia("mine", initData(FRIEND, { start_param: "x" }));
    expect(notTheirs.status).toBe(200);
    expect(notTheirs.headers.get("set-cookie")).toBeNull();
    expect(await notTheirs.json()).toEqual(list);
    const unknown = await launchVia("nope", initData(FRIEND));
    expect(await unknown.json()).toEqual(list);
    // Picking from that list opens the app picked, without the other's param.
    const picked = await launchVia("mine", initData(FRIEND, { start_param: "x" }), {
      app: "demo",
    });
    expect(picked.status).toBe(200);
    const cookie = (picked.headers.get("set-cookie") as string).split(";")[0] as string;
    const who = await fetch(`${h.base}/tlc/apps/demo/_tc/whoami`, { headers: { cookie } });
    expect(((await who.json()) as { param?: string }).param).toBeUndefined();
    expect((await launchVia("mine", initData(FRIEND), { app: "mine" })).status).toBe(200);
    expect(await (await launchVia("mine", initData(FRIEND), { app: "mine" })).json()).toEqual(list);
    expect((await launchVia("nope", initData(FRIEND), { app: "gone" })).status).toBe(404);
  });

  it("explains how to make an app's link in BotFather", async () => {
    await publish(await folder("demo", { "index.html": "x" }), { title: "Demo board" });
    const { summary } = await h.service.run({ kind: "direct_link_setup", app: "demo" }, "s");
    expect(summary).toContain("/newapp");
    expect(summary).toContain("@test_bot");
    expect(summary).toContain(`Web App URL: ${PUBLIC_URL}/_tc/launch/demo`);
    expect(summary).toContain("direct_link_set");
    await expect(h.service.run({ kind: "direct_link_setup", app: "nope" }, "s")).rejects.toThrow(
      /no app nope/,
    );
  });

  it("sets the bot's default menu button to an app, the list of apps, or Telegram's default", async () => {
    await publish(await folder("demo", { "index.html": "x" }), {
      access: { dm: true },
      title: "Demo board",
    });
    const app = await h.service.run({ kind: "menu", app: "demo", default: true }, "s");
    expect(h.menus.at(-1)).toEqual({
      chatId: undefined,
      app: { text: "Demo board", url: `${PUBLIC_URL}/_tc/launch/demo` },
    });
    expect(app.summary).toMatch(
      /bot's menu button "Demo board" now opens demo in every private chat/,
    );
    expect(app.summary).toMatch(/keep it until it is reset/);
    await h.service.run({ kind: "menu", default: true, list: true }, "s");
    expect(h.menus.at(-1)).toEqual({
      chatId: undefined,
      app: { text: "Apps", url: `${PUBLIC_URL}/_tc/launch` },
    });
    await h.service.run({ kind: "menu", default: true }, "s");
    expect(h.menus.at(-1)).toEqual({ chatId: undefined });
    await expect(h.service.run({ kind: "menu", app: "nope", default: true }, "s")).rejects.toThrow(
      /no app nope/,
    );
  });

  it("validates the new actions", () => {
    expect(parseAppsAction({ kind: "direct_link_set", app: "demo", name: "demo_board" })).toEqual({
      kind: "direct_link_set",
      app: "demo",
      name: "demo_board",
    });
    expect(() => parseAppsAction({ kind: "direct_link_set", app: "demo", name: "a-b" })).toThrow(
      /short name/,
    );
    expect(() => parseAppsAction({ kind: "direct_link_remove", name: "x" })).toThrow(/short name/);
    expect(parseAppsAction({ kind: "direct_link_setup", app: "demo" })).toEqual({
      kind: "direct_link_setup",
      app: "demo",
    });
    expect(parseAppsAction({ kind: "menu", default: true, list: true })).toEqual({
      kind: "menu",
      default: true,
      list: true,
    });
    expect(() => parseAppsAction({ kind: "menu", default: true, userId: 5 })).toThrow(/default/);
    expect(() => parseAppsAction({ kind: "menu", list: true })).toThrow(/list goes with default/);
    expect(() => parseAppsAction({ kind: "menu", default: true, list: true, app: "x" })).toThrow(
      /list goes with default/,
    );
  });
});

describe("app buttons and menu buttons", () => {
  it("opens the Mini App from a private chat, and leaves groups a press", async () => {
    await publish(await folder("demo", { "index.html": "x" }));
    expect(h.service.appButton("demo", OWNER)).toEqual({
      web_app: { url: `${PUBLIC_URL}/apps/demo/` },
    });
    expect(h.service.appButton("demo", -100)).toBe("press");
    expect(() => h.service.appButton("nope", OWNER)).toThrow(/no app nope/);
    await h.service.run({ kind: "discard", app: "demo" }, "s");
    expect(() => h.service.appButton("demo", OWNER)).toThrow(/no app demo/);
  });

  it("uses the direct link in groups once there is one", async () => {
    await withDirectLink();
    await publish(await folder("demo", { "index.html": "x" }));
    expect(h.service.appButton("demo", -100)).toEqual({
      url: expect.stringMatching(
        /^https:\/\/t\.me\/test_bot\/apps\?startapp=demo__tc[0-9a-f]{32}$/,
      ),
    });
    // Private chats still open the app from its own button.
    expect(h.service.appButton("demo", OWNER)).toEqual({
      web_app: { url: `${PUBLIC_URL}/apps/demo/` },
    });
  });

  it("sets and resets a private chat's menu button", async () => {
    await publish(await folder("demo", { "index.html": "x" }), { title: "Demo board" });
    const set = await h.service.run({ kind: "menu", app: "demo" }, "s");
    expect(h.menus.at(-1)).toEqual({
      chatId: OWNER,
      app: { text: "Demo board", url: `${PUBLIC_URL}/apps/demo/` },
    });
    expect(set.summary).toMatch(/owner's menu button "Demo board" now opens demo/);
    await h.service.run({ kind: "menu", app: "demo", text: "Board" }, "s");
    expect(h.menus.at(-1)?.app?.text).toBe("Board");
    const reset = await h.service.run({ kind: "menu" }, "s");
    expect(h.menus.at(-1)).toEqual({ chatId: OWNER });
    expect(reset.summary).toMatch(/default/);
  });

  it("refuses a menu button for someone who may not open the app, or an unknown app", async () => {
    await publish(await folder("demo", { "index.html": "x" }));
    await expect(h.service.run({ kind: "menu", app: "demo", userId: FRIEND }, "s")).rejects.toThrow(
      /may not open demo/,
    );
    await expect(h.service.run({ kind: "menu", app: "nope" }, "s")).rejects.toThrow(/no app nope/);
    expect(h.menus).toEqual([]);
  });

  it("hands a sandboxed app a token and its session's page, not a cookie", async () => {
    await withDirectLink();
    await publish(
      await folder("sbx", {
        "index.html": "<h1>sandboxed</h1>",
        "app.json": JSON.stringify({
          isolation: "sandbox",
          access: { users: [], dm: true, group: false, chats: [] },
        }),
      }),
    );
    const response = await launch(initData(FRIEND, { start_param: "sbx__line_42" }));
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toBeNull();
    const body = (await response.json()) as { url: string; token: string; user: { id: number } };
    expect(body.user).toEqual({ id: FRIEND });
    expect(body.url).toMatch(/^\/tlc\/apps\/sbx\/_tc\/s\/[0-9a-f]{64}\.[A-Za-z0-9_-]{43}\/$/);
    const entry = await fetch(`${h.base}${body.url}`);
    expect(await entry.text()).toBe("<h1>sandboxed</h1>");
    expect(entry.headers.get("content-security-policy")).toMatch(/^sandbox allow-scripts/);
    const who = await fetch(`${h.base}/tlc/apps/sbx/_tc/whoami`, {
      headers: { origin: "null", authorization: `Bearer ${body.token}` },
    });
    expect(await who.json()).toMatchObject({
      user: { id: FRIEND },
      param: "line_42",
      telegram: true,
      isolation: "sandbox",
    });
    // The launcher page passes the token on in the fragment.
    const page = await (await fetch(`${h.base}/tlc/_tc/launch`)).text();
    expect(page).toContain("tc_token=");
    expect(h.logs.join("\n")).not.toContain(body.token);
  });

  it("opens a sandboxed app from app buttons and the menu button as any other", async () => {
    await withDirectLink();
    await publish(
      await folder("sbx", { "index.html": "x", "app.json": '{"isolation":"sandbox"}' }),
      { title: "Sandboxed" },
    );
    // A private chat's button and the menu button point at the mount, whose
    // sign-in page signs in with the launch data and moves on with a token.
    expect(h.service.appButton("sbx", OWNER)).toEqual({
      web_app: { url: `${PUBLIC_URL}/apps/sbx/` },
    });
    expect(h.service.appButton("sbx", -100)).toEqual({
      url: expect.stringMatching(/^https:\/\/t\.me\/test_bot\/apps\?startapp=sbx__tc[0-9a-f]{32}$/),
    });
    await h.service.run({ kind: "menu", app: "sbx" }, "s");
    expect(h.menus.at(-1)?.app?.url).toBe(`${PUBLIC_URL}/apps/sbx/`);
    const signIn = await fetch(`${h.base}/tlc/apps/sbx/`);
    expect(signIn.status).toBe(401);
    expect(await signIn.text()).toContain("tc_token=");
    const signed = await auth("/apps/sbx/", initData(OWNER));
    expect(signed.headers.get("set-cookie")).toBeNull();
    const { page } = (await signed.json()) as { page: string };
    expect((await fetch(`${h.base}${page}`)).status).toBe(200);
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
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
  });

  it("upgrades a schema 33 store, keeping its apps (and no storage table)", async () => {
    await modelApp({});
    const file = path.join(h.root, "bot.sqlite");
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE IF EXISTS app_storage; PRAGMA user_version = 33;");
    db.close();
    const store = MessageStore.open(file);
    expect(store.apps.get("ask")?.id).toBe("ask");
    store.close();
    const peek = new DatabaseSync(file, { readOnly: true });
    expect(peek.prepare("SELECT name FROM sqlite_master WHERE name = 'app_storage'").all()).toEqual(
      [],
    );
    peek.close();
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
  });

  it("upgrades a schema 35 store with the named channels table, keeping its apps", async () => {
    await modelApp({});
    const file = path.join(h.root, "bot.sqlite");
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE app_channels; PRAGMA user_version = 35;");
    db.close();
    const store = MessageStore.open(file);
    expect(store.apps.get("ask")?.title).toBe("Ask");
    store.apps.setChannelAccess("ask", "staff", [FRIEND], T0);
    expect(store.apps.channelAccess("ask", "staff")).toEqual([FRIEND]);
    store.close();
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
  });

  it("upgrades a schema 36 store with how sessions started, keeping them", async () => {
    await publish(await folder("demo", { "index.html": "x" }));
    const cookie = await enter("demo");
    const file = path.join(h.root, "bot.sqlite");
    const db = new DatabaseSync(file);
    db.exec("ALTER TABLE app_sessions DROP COLUMN via; PRAGMA user_version = 36;");
    db.close();
    const store = MessageStore.open(file);
    const hash = createHash("sha256")
      .update(cookie.split("=")[1] as string)
      .digest("hex");
    expect(store.apps.session(hash)).toMatchObject({ app: "demo", userId: OWNER });
    expect(store.apps.session(hash)?.telegram).toBeUndefined();
    store.apps.addSession("t", {
      app: "demo",
      userId: OWNER,
      createdAt: 1,
      lastAt: 1,
      telegram: true,
    });
    expect(store.apps.session("t")?.telegram).toBe(true);
    store.close();
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
  });

  it("upgrades a schema 37 store with the direct links table, keeping its apps", async () => {
    await publish(await folder("demo", { "index.html": "x" }));
    const file = path.join(h.root, "bot.sqlite");
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE app_direct_links; PRAGMA user_version = 37;");
    db.close();
    const store = MessageStore.open(file);
    expect(store.apps.get("demo")?.id).toBe("demo");
    expect(store.apps.directLinks()).toEqual([]);
    store.apps.setDirectLink("demo_board", "demo", 1);
    expect(store.apps.directLinkOf("demo")).toBe("demo_board");
    store.close();
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
  });

  it("upgrades a schema 38 store through the GitHub tables and past them, keeping its apps", async () => {
    await publish(await folder("demo", { "index.html": "x" }));
    const file = path.join(h.root, "bot.sqlite");
    const db = new DatabaseSync(file);
    db.exec("PRAGMA user_version = 38;");
    db.close();
    const store = MessageStore.open(file);
    expect(store.apps.get("demo")?.id).toBe("demo");
    store.close();
    const check = new DatabaseSync(file, { readOnly: true });
    // GitHub's sign-ins are its extension's now (schema 50).
    expect(
      check.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = 'github_users'").get(),
    ).toEqual({ n: 0 });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 87 });
    check.close();
  });

  it("keeps apps and sessions across a restart", async () => {
    await publish(await folder("demo", { "index.html": "x" }));
    const cookie = await enter("demo");
    await h.service.run(
      { kind: "push", app: "demo", channel: "staff", type: "x", access: [FRIEND] },
      "session test",
    );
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
    // A named channel keeps its access: no need to give it again.
    expect(
      (await again.run({ kind: "push", app: "demo", channel: "staff", type: "y" }, "session test"))
        .event?.streams,
    ).toBe(0);
    // Discarding the app drops it.
    await again.run({ kind: "discard", app: "demo" }, "session test");
    expect(h.store.apps.channels("demo")).toEqual([]);
    again.stop();
  });

  it("loads an app stored with storage, without it, and logs what it ignores", async () => {
    await modelApp(
      { data: { method: "GET", handler: { type: "static-json", file: "d.json" } } },
      {
        "d.json": "{}",
      },
    );
    const stored = h.store.apps.get("ask") as AppRecord;
    const limits = { bodyBytes: 1024, rate: { count: 5, windowMs: 1000 }, timeoutMs: 5000 };
    h.store.apps.put({
      ...stored,
      spec: {
        ...stored.spec,
        storage: { votes: { scope: "user", read: "access", write: "access" } },
        storageBytes: 1024,
        routes: {
          ...stored.spec.routes,
          vote: {
            method: "POST",
            access: "app",
            limits,
            handler: { type: "storage", ns: "votes", op: "incr" },
          },
        },
      } as unknown as AppSpec,
    });
    h.service.stop();
    const logs: string[] = [];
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
      events: new Logger({ level: "info", sinks: [(record) => logs.push(JSON.stringify(record))] }),
      now: () => h.clock.now,
    });
    await again.start();
    const app = again.get("ask");
    expect(Object.keys(app?.spec.routes ?? {})).toEqual(["data"]);
    expect(app?.spec).not.toHaveProperty("storage");
    expect(logs.find((line) => line.includes("apps.storage_ignored"))).toContain(
      "storage namespace votes, storage-bytes, storage route vote",
    );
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
      relay: DEFAULT_RELAY_LIMITS,
      accessLog: "info",
    });
    expect(alpha?.commands.get("board")).toEqual({ description: "Open the board", app: "board" });
  });

  it("takes the access log's level, and refuses others", () => {
    const level = (value: string) =>
      parseConfig(
        bot(
          `${listener}    apps: { public-url: https://wip.example.test/tlc, access-log: ${value} }`,
        ),
      ).bots.get("alpha_bot")?.apps?.accessLog;
    expect(level("debug")).toBe("debug");
    expect(level("off")).toBe("off");
    expect(level("info")).toBe("info");
    expect(() => level("warn")).toThrow(/apps\.access-log must be info, debug or off/);
  });

  it("takes the rooms' relay limits over the defaults, and refuses bad ones", () => {
    const relay = (body: string) =>
      parseConfig(
        bot(`${listener}    apps: { public-url: https://wip.example.test/tlc, relay: ${body} }`),
      ).bots.get("alpha_bot")?.apps?.relay;
    expect(
      relay("{ max-message: 8KiB, rate: 40, burst: 80, send-buffer: 512KiB, ticket-ttl: 45s }"),
    ).toEqual({
      ...DEFAULT_RELAY_LIMITS,
      maxMessageBytes: 8 * 1024,
      rate: 40,
      burst: 80,
      sendBufferBytes: 512 * 1024,
      ticketTtlMs: 45_000,
    });
    expect(() => relay("{ rate: 0 }")).toThrow(/relay\.rate must be a whole number/);
    expect(() => relay("{ max-message: lots }")).toThrow(/relay\.max-message must be a size/);
    expect(() => relay("{ max-message: 1MiB, send-buffer: 4KiB }")).toThrow(
      /send-buffer must be at least max-message/,
    );
  });

  it("ignores storage-bytes with a warning: apps keep their own data", () => {
    const config = parseConfig(
      bot(`${listener}    apps: { public-url: https://wip.example.test/tlc, storage-bytes: 5MiB }`),
    );
    expect(config.bots.get("alpha_bot")?.apps).not.toHaveProperty("storageBytes");
    expect(config.warnings).toEqual([
      expect.stringMatching(/telegram\.alpha_bot\.apps\.storage-bytes is no longer used/),
    ]);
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

  it("takes a permanent app's manifest: patch and files:, and refuses bad ones", () => {
    const permanent = (entry: string) =>
      parseConfig(
        bot(`${listener}    apps:
      public-url: https://wip.example.test/tlc
      permanent:
        board:
          mount: /board/
          dir: /srv/board
${entry}`),
      );
    const config = permanent(`          manifest:
            routes:
              github: { handler: { repo: acme/widgets } }
              old: null
          files:
            config.json: { repo: acme/widgets, pages: 3 }`);
    expect(config.bots.get("alpha_bot")?.apps?.permanent[0]).toMatchObject({
      manifest: { routes: { github: { handler: { repo: "acme/widgets" } }, old: null } },
      files: { "config.json": `${JSON.stringify({ repo: "acme/widgets", pages: 3 }, null, 2)}\n` },
    });
    expect(() => permanent("          manifest: { access: public }")).toThrow(
      /manifest\.access: set it on the permanent app itself/,
    );
    expect(() => permanent("          manifest: [1]")).toThrow(/manifest/);
    expect(() => permanent("          files: { config.yaml: { a: 1 } }")).toThrow(/extension|JSON/);
    expect(() => permanent("          files: { notes.txt: x }")).toThrow(/JSON files only/);
    expect(() => permanent("          files: { app.json: {} }")).toThrow(/use manifest:|manifest:/);
    expect(() => permanent("          files: { ../x.json: {} }")).toThrow(/\.\./);
    expect(() => permanent("          files: { config.json: null }")).toThrow(/JSON value/);
  });

  it("takes a direct link's short name, and refuses a bad one", () => {
    const apps = (extra: string) =>
      parseConfig(bot(`${listener}    apps: { public-url: https://wip.example.test/tlc${extra} }`));
    expect(apps(", direct-link: apps").bots.get("alpha_bot")?.apps?.directLink).toBe("apps");
    expect(apps("").bots.get("alpha_bot")?.apps?.directLink).toBeUndefined();
    expect(apps(", direct-link: main-app").bots.get("alpha_bot")?.apps?.directLink).toBe(
      "main-app",
    );
    // `main` is an ordinary short name (a /newapp app may be called that).
    expect(apps(", direct-link: main").bots.get("alpha_bot")?.apps?.directLink).toBe("main");
    expect(() => apps(", direct-link: a-b")).toThrow(/short name/);
    expect(() => apps(", direct-link: main_app-x")).toThrow(/main-app/);
    expect(() => apps(", direct-link: ab")).toThrow(/short name/);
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
  it("answers it in the switchboard with the app", () => {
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

describe("Log In with Telegram", () => {
  let telegram: FakeTelegramLogin;

  async function withLogin(): Promise<void> {
    telegram = new FakeTelegramLogin("123456", () => h.clock.now);
    const fake = telegram;
    await teardown();
    h = await harness({}, undefined, undefined, {
      telegramLogin: new TelegramLogin({
        clientId: "123456",
        clientSecret: async () => new Secret(fake.secret),
        redirectUri: `${PUBLIC_URL}/_tc/auth/telegram/callback`,
        fetch: fake.fetch,
        now: () => h.clock.now,
      }),
    });
  }

  /** Starts a sign-in: Telegram's address and the browser's binding cookie. */
  async function start(query: string): Promise<{ location: string; binding: string }> {
    const response = await fetch(`${h.base}/tlc/_tc/auth/telegram?${query}`, {
      redirect: "manual",
    });
    expect(response.status).toBe(302);
    const binding = (response.headers.get("set-cookie") as string).split(";")[0] as string;
    return { location: response.headers.get("location") as string, binding };
  }

  /** Signs a person in through the fake Telegram: the callback's response. */
  async function signIn(app: string, userId: number, query = "") {
    const { location, binding } = await start(`app=${app}${query}`);
    return fetch(`${h.base}${telegram.approve(location, { id: userId, name: "Ann" })}`, {
      headers: { cookie: binding },
      redirect: "manual",
    });
  }

  const sessionOf = (response: Response, app: string) =>
    (response.headers.getSetCookie().find((one) => one.startsWith(`tc_${app}=`)) ?? "").split(
      ";",
    )[0] as string;

  const whoami = (app: string, cookie: string) =>
    fetch(`${h.base}/tlc/apps/${app}/_tc/whoami`, { headers: { cookie } });

  it("isn't there unless the bot sets it up", async () => {
    await publish(await folder("demo", { "index.html": "x" }));
    expect((await fetch(`${h.base}/tlc/_tc/auth/telegram?app=demo`)).status).toBe(404);
    expect(await (await fetch(`${h.base}/tlc/apps/demo/_tc/sign-in`)).json()).toEqual({
      app: "demo",
    });
    const page = await (await fetch(`${h.base}/tlc/apps/demo/`)).text();
    expect(page).not.toContain("telegramButton");
  });

  it("sends the browser to Telegram, bound to it by a Lax cookie only the callback gets", async () => {
    await withLogin();
    await publish(await folder("demo", { "index.html": "x" }));
    const response = await fetch(`${h.base}/tlc/_tc/auth/telegram?app=demo`, {
      redirect: "manual",
    });
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toMatch(/^https:\/\/oauth\.telegram\.org\/auth\?/);
    const cookie = response.headers.get("set-cookie") as string;
    expect(cookie).toMatch(
      /^tc_tgl_[A-Za-z0-9_-]{16}=[A-Za-z0-9_-]{43}\.demo; Path=\/tlc\/_tc\/auth\/telegram\/callback; Max-Age=600; HttpOnly; Secure; SameSite=Lax$/,
    );
    expect((await fetch(`${h.base}/tlc/_tc/auth/telegram?app=nope`)).status).toBe(404);
  });

  it("opens the same app session an entry link gives, and logs who without secrets", async () => {
    await withLogin();
    await publish(await folder("demo", { "index.html": "x" }));
    const response = await signIn("demo", OWNER);
    expect(response.status).toBe(200);
    const cookies = response.headers.getSetCookie();
    const session = cookies.find((one) => one.startsWith("tc_demo=")) as string;
    expect(session).toMatch(
      /^tc_demo=[A-Za-z0-9_-]{43}; Path=\/tlc\/apps\/demo\/; Max-Age=604800; HttpOnly; Secure; SameSite=Strict$/,
    );
    // The binding cookie goes.
    expect(cookies.some((one) => /^tc_tgl_.*Max-Age=0/.test(one))).toBe(true);
    expect(await response.text()).toContain('location.replace("/tlc/apps/demo/")');
    const who = await whoami("demo", session.split(";")[0] as string);
    expect(await who.json()).toMatchObject({
      app: "demo",
      user: { id: OWNER, access: "owner", firstName: "Ann" },
      telegram: false,
    });
    const logs = h.logs.join("\n");
    expect(logs).toContain('"event":"apps.telegram_login"');
    expect(logs).toContain(`"user_id":${OWNER}`);
    const form = telegram.tokenRequests[0]?.form;
    expect(logs).not.toContain(form?.get("code") as string);
    expect(logs).not.toContain(form?.get("code_verifier") as string);
    expect(logs).not.toContain(telegram.secret);
    expect(logs).not.toContain((session.split(";")[0] as string).slice("tc_demo=".length));
  });

  it("decides access as for an entry link: refused, app-level access and any", async () => {
    await withLogin();
    const dir = await folder("demo", { "index.html": "x" });
    await publish(dir);
    const refused = await signIn("demo", STRANGER);
    expect(refused.status).toBe(403);
    expect(sessionOf(refused, "demo")).toBe("");
    expect(h.logs.join("\n")).toContain('"reason":"no access"');
    await publish(dir, { access: { app: true } });
    expect((await signIn("demo", STRANGER)).status).toBe(403);
    h.store.grant({ id: STRANGER }, "app");
    expect((await signIn("demo", STRANGER)).status).toBe(200);
    await publish(dir, { access: "any" });
    const anyone = await signIn("demo", STRANGER + 7);
    expect(anyone.status).toBe(200);
    expect(await (await whoami("demo", sessionOf(anyone, "demo"))).json()).toMatchObject({
      user: { id: STRANGER + 7, access: "any" },
    });
  });

  it("refuses a callback without the browser's cookie, a replay, and one Telegram refused", async () => {
    await withLogin();
    await publish(await folder("demo", { "index.html": "x" }));
    const { location, binding } = await start("app=demo");
    const back = `${h.base}${telegram.approve(location, { id: OWNER })}`;
    const foreign = await fetch(back);
    expect(foreign.status).toBe(401);
    expect(await foreign.text()).toContain("another browser");
    // That attempt used the flow up: the right browser can't reuse it.
    expect((await fetch(back, { headers: { cookie: binding } })).status).toBe(401);
    const second = await start("app=demo");
    const denied = await fetch(`${h.base}${telegram.deny(second.location)}`, {
      headers: { cookie: second.binding },
    });
    expect(denied.status).toBe(401);
    expect(h.logs.join("\n")).toContain("Telegram said access_denied");
    expect((await fetch(`${h.base}/tlc/_tc/auth/telegram/callback?state=bad`)).status).toBe(400);
  });

  it("comes back to a page of the app, never elsewhere; a popup tells its opener", async () => {
    await withLogin();
    await publish(await folder("demo", { "index.html": "x", "b.html": "y" }));
    const back = await signIn(
      "demo",
      OWNER,
      `&return=${encodeURIComponent("/tlc/apps/demo/b.html")}`,
    );
    expect(await back.text()).toContain('location.replace("/tlc/apps/demo/b.html")');
    const away = await signIn("demo", OWNER, `&return=${encodeURIComponent("https://evil.test/")}`);
    expect(await away.text()).toContain('location.replace("/tlc/apps/demo/")');
    const popup = await signIn("demo", OWNER, "&popup=1");
    const body = await popup.text();
    expect(body).toContain('new BroadcastChannel("tc-sign-in")');
    expect(body).toContain('{"app":"demo","ok":true}');
    expect(body).not.toContain("location.replace");
    expect(sessionOf(popup, "demo")).not.toBe("");
  });

  it("keeps a return page's fragment, and refuses pages outside the app", () => {
    const mount = "/tlc/apps/demo/";
    expect(appReturnTo("/tlc/apps/demo/b.html", mount)).toBe("/tlc/apps/demo/b.html");
    expect(appReturnTo("/tlc/apps/demo/#/board?x=1&y=2", mount)).toBe(
      "/tlc/apps/demo/#/board?x=1&y=2",
    );
    // A fragment that isn't plain URL text is dropped; the page stays.
    expect(appReturnTo('/tlc/apps/demo/#"><script>', mount)).toBe("/tlc/apps/demo/");
    expect(appReturnTo(`/tlc/apps/demo/#${"a".repeat(1025)}`, mount)).toBe("/tlc/apps/demo/");
    expect(appReturnTo("/tlc/apps/demo/#", mount)).toBe("/tlc/apps/demo/");
    for (const away of [
      "https://evil.test/",
      "//evil.test/tlc/apps/demo/",
      "/tlc/apps/other/",
      "/tlc/apps/demox/",
      "/tlc/apps/demo/../other/",
      "/tlc/apps/demo/%2e%2e/other/",
      "/tlc/apps/demo/b.html?next=https://evil.test/",
      "#/tlc/apps/demo/",
      "javascript:alert(1)//tlc/apps/demo/",
      "/tlc/apps/demo\\..\\other/",
    ]) {
      expect(appReturnTo(away, mount)).toBeUndefined();
    }
    expect(appReturnTo(null, mount)).toBeUndefined();
    expect(withSignInFailure("/tlc/apps/demo/", "denied")).toBe(
      "/tlc/apps/demo/#telegram=failed:denied",
    );
    expect(withSignInFailure("/tlc/apps/demo/#view", "expired")).toBe(
      "/tlc/apps/demo/#view&telegram=failed:expired",
    );
    expect(withSignInFailure("/tlc/apps/demo/#a&telegram=failed:denied&b", "browser")).toBe(
      "/tlc/apps/demo/#a&b&telegram=failed:browser",
    );
  });

  describe("refusals", () => {
    const OWN_PAGE = {
      "index.html": "app",
      "b.html": "b",
      "login.html": "<p>my login</p>",
      "app.json": JSON.stringify({ "sign-in": { page: "login.html" } }),
    };
    const RETURN = `&return=${encodeURIComponent("/tlc/apps/own/b.html#view")}`;

    /** Where a callback's page sends the browser (location.replace), if anywhere. */
    async function goesTo(response: Response): Promise<string | undefined> {
      const match = /location\.replace\(("[^"]*")\)/.exec(await response.text());
      return match === null ? undefined : (JSON.parse(match[1] as string) as string);
    }

    async function apps(): Promise<void> {
      await withLogin();
      await publish(await folder("own", OWN_PAGE));
      await publish(await folder("plain", { "index.html": "x", "b.html": "y" }));
    }

    /** Each refusal, for an app: the callback responses. */
    async function refusals(app: string, returnTo: string) {
      const denied = await signIn(app, STRANGER, returnTo);
      // Telegram refused: anything else failing.
      const declined = await start(`app=${app}${returnTo}`);
      const failed = await fetch(`${h.base}${telegram.deny(declined.location)}`, {
        headers: { cookie: declined.binding },
        redirect: "manual",
      });
      // No cookie: another browser.
      const foreign = await start(`app=${app}${returnTo}`);
      const back = `${h.base}${telegram.approve(foreign.location, { id: OWNER })}`;
      const browser = await fetch(back, { redirect: "manual" });
      // The same flow again, now with its cookie: used up, the flow is gone.
      const used = await fetch(back, { headers: { cookie: foreign.binding }, redirect: "manual" });
      // Too late: the flow knows where it was going.
      const late = await start(`app=${app}${returnTo}`);
      h.clock.now += 11 * 60_000;
      const expired = await fetch(`${h.base}${telegram.approve(late.location, { id: OWNER })}`, {
        headers: { cookie: late.binding },
        redirect: "manual",
      });
      return { denied, failed, browser, used, expired };
    }

    it("sends a redirect sign-in back to the app's own page with the code", async () => {
      await apps();
      const got = await refusals("own", RETURN);
      expect(got.denied.status).toBe(403);
      expect(sessionOf(got.denied, "own")).toBe("");
      expect(await goesTo(got.denied)).toBe("/tlc/apps/own/b.html#view&telegram=failed:denied");
      expect(got.failed.status).toBe(401);
      expect(await goesTo(got.failed)).toBe("/tlc/apps/own/b.html#view&telegram=failed:failed");
      expect(await goesTo(got.browser)).toBe("/tlc/apps/own/b.html#view&telegram=failed:browser");
      // The flow is gone, so its return page with it: the app its cookie names.
      expect(await goesTo(got.used)).toBe("/tlc/apps/own/#telegram=failed:expired");
      expect(await goesTo(got.expired)).toBe("/tlc/apps/own/b.html#view&telegram=failed:expired");
      // The app's own page shows there, with its 401.
      const shown = await fetch(`${h.base}/tlc/apps/own/b.html`);
      expect(shown.status).toBe(401);
      expect(await shown.text()).toBe("<p>my login</p>");
    });

    it("comes back to the app's start page without a return page", async () => {
      await apps();
      expect(await goesTo(await signIn("own", STRANGER))).toBe(
        "/tlc/apps/own/#telegram=failed:denied",
      );
      const away = await signIn("own", STRANGER, `&return=${encodeURIComponent("//evil.test/")}`);
      expect(await goesTo(away)).toBe("/tlc/apps/own/#telegram=failed:denied");
    });

    it("keeps the switchboard's page for apps without their own, and when no app is known", async () => {
      await apps();
      const got = await refusals(
        "plain",
        `&return=${encodeURIComponent("/tlc/apps/plain/b.html")}`,
      );
      for (const [name, response] of Object.entries(got)) {
        expect([name, await goesTo(response)]).toEqual([name, undefined]);
      }
      expect(got.denied.status).toBe(403);
      // An unknown flow with no cookie: no app to go back to.
      const lost = await fetch(
        `${h.base}/tlc/_tc/auth/telegram/callback?state=${"a".repeat(43)}&code=x`,
      );
      expect(lost.status).toBe(401);
      const text = await lost.text();
      expect(text).toContain("expired or was already used");
      expect(text).not.toContain("location.replace");
      // A cookie naming an app that isn't there: the same.
      const ghost = await fetch(
        `${h.base}/tlc/_tc/auth/telegram/callback?state=${"b".repeat(43)}&code=x`,
        { headers: { cookie: `tc_tgl_${"b".repeat(16)}=${"c".repeat(43)}.gone` } },
      );
      expect(await goesTo(ghost)).toBeUndefined();
      const forged = await fetch(
        `${h.base}/tlc/_tc/auth/telegram/callback?state=${"d".repeat(43)}&code=x`,
        { headers: { cookie: `tc_tgl_${"d".repeat(16)}=x.</script><b>.p` } },
      );
      expect(await forged.text()).not.toMatch(/BroadcastChannel|<\/script><b>/);
    });

    it("has a popup post the code and close, for any app", async () => {
      await apps();
      for (const app of ["own", "plain"]) {
        const denied = await signIn(app, STRANGER, "&popup=1");
        expect(denied.status).toBe(403);
        const body = await denied.text();
        expect(body).toContain('new BroadcastChannel("tc-sign-in")');
        expect(body).toContain(`{"app":"${app}","ok":false,"code":"denied","message":`);
        expect(body).toContain("window.close()");
        expect(body).not.toContain("location.replace");
      }
      // A flow that is gone: its cookie says it was a popup, and for which app.
      const { location, binding } = await start("app=own&popup=1");
      const back = `${h.base}${telegram.approve(location, { id: OWNER })}`;
      await fetch(back);
      const used = await (await fetch(back, { headers: { cookie: binding } })).text();
      expect(used).toContain('{"app":"own","ok":false,"code":"expired"');
      expect(used).toContain("window.close()");
      const second = await start("app=plain&popup=1");
      const browser = await (
        await fetch(`${h.base}${telegram.approve(second.location, { id: OWNER })}`)
      ).text();
      expect(browser).toContain('{"app":"plain","ok":false,"code":"browser"');
    });
  });

  it("opens a sandboxed app as an entry link does: no cookie, the token in the fragment", async () => {
    await withLogin();
    await publish(
      await folder("box", {
        "index.html": "x",
        "app.json": JSON.stringify({ isolation: "sandbox" }),
      }),
    );
    const response = await signIn("box", OWNER, "&popup=1");
    expect(sessionOf(response, "box")).toBe("");
    const body = await response.text();
    expect(body).toMatch(/location\.replace\("\/tlc\/apps\/box\/_tc\/s\/[^"]+#tc_token=/);
    expect(body).not.toContain("BroadcastChannel");
  });

  it("offers the default button on the sign-in page, unless the app turns it off", async () => {
    await withLogin();
    const dir = await folder("demo", { "index.html": "x" });
    await publish(dir);
    const page = await fetch(`${h.base}/tlc/apps/demo/`);
    expect(page.status).toBe(401);
    const html = await page.text();
    expect(html).toContain('import { signIn } from "/tlc/_tc/sdk/teleclaude.js"');
    expect(html).toContain("signIn.telegramButton");
    expect(page.headers.get("content-security-policy")).toContain(`${PUBLIC_URL}/_tc/sdk/`);
    expect(await (await fetch(`${h.base}/tlc/apps/demo/_tc/sign-in`)).json()).toEqual({
      app: "demo",
      telegram: { start: "/tlc/_tc/auth/telegram?app=demo", popup: true },
    });
    await writeFile(path.join(dir, "app.json"), JSON.stringify({ "sign-in": { telegram: false } }));
    await publish(dir);
    expect(await (await fetch(`${h.base}/tlc/apps/demo/`)).text()).not.toContain("telegramButton");
    expect((await fetch(`${h.base}/tlc/_tc/auth/telegram?app=demo`)).status).toBe(404);
  });

  it("serves an app's own sign-in page and its files to people without a session", async () => {
    await withLogin();
    await publish(
      await folder("demo", {
        "index.html": "app",
        "secret.js": "secret",
        "login.html": "<p>my login</p>",
        "login.js": "login code",
        "app.json": JSON.stringify({ "sign-in": { page: "login.html", files: ["login.*"] } }),
      }),
    );
    const page = await fetch(`${h.base}/tlc/apps/demo/`);
    expect(page.status).toBe(401);
    expect(page.headers.get("x-teleclaude-mount")).toBe("/tlc/apps/demo/");
    expect(await page.text()).toBe("<p>my login</p>");
    const script = await fetch(`${h.base}/tlc/apps/demo/login.js`);
    expect(script.status).toBe(200);
    expect(await script.text()).toBe("login code");
    const other = await fetch(`${h.base}/tlc/apps/demo/secret.js`);
    expect(await other.text()).not.toContain("secret");
    // Signed in: the app itself.
    const cookie = sessionOf(await signIn("demo", OWNER), "demo");
    const app = await fetch(`${h.base}/tlc/apps/demo/`, { headers: { cookie } });
    expect(await app.text()).toBe("app");
  });

  it("refuses a sign-in page in a sandboxed or public app, and unknown fields", () => {
    const parse = (manifest: Record<string, unknown>, allowPublic = false) =>
      parseAppSpec(manifest, {}, { folder: "demo", now: T0, allowPublic });
    expect(parse({ isolation: "sandbox", "sign-in": { page: "l.html" } })).toMatchObject({
      errors: [expect.stringContaining("sandboxed app can't have its own sign-in page")],
    });
    expect(parse({ access: "public", "sign-in": { page: "l.html" } }, true)).toMatchObject({
      errors: [expect.stringContaining("public app's pages are open")],
    });
    expect(parse({ "sign-in": { page: "l.txt", extra: 1 } })).toMatchObject({
      errors: [
        "sign-in: unknown field extra (page, files, telegram)",
        "sign-in.page must be an .html file of the app",
      ],
    });
    expect(parse({ "sign-in": { telegram: false, files: ["a.css"] } })).toMatchObject({
      signIn: { telegram: false, files: ["a.css"] },
    });
  });

  describe("the client library", () => {
    /** The SDK as a page loads it, fresh (its sign-in info is kept per load). */
    async function loadSdk(name: string) {
      const file = path.join(h.root, `teleclaude-${name}.mjs`);
      await writeFile(file, SDK_JS);
      return (await import(file)) as {
        signIn: {
          lastError?: string;
          methods(): Promise<{ telegram: boolean }>;
          telegram(options?: { popup?: boolean; returnTo?: string }): Promise<{ id: number }>;
        };
      };
    }

    /** A page at a path: fetch goes to the harness with the page's cookies; where it went. */
    function page(at: string, jar: string[], hash = "") {
      const realFetch = globalThis.fetch;
      const g = globalThis as Record<string, unknown>;
      const went: string[] = [];
      const opened: string[] = [];
      const replaced: string[] = [];
      const here = {
        pathname: at,
        search: "",
        hash,
        assign: (url: string) => went.push(url),
        reload: () => {},
      };
      g.location = here;
      g.history = {
        state: null,
        replaceState: (_state: unknown, _title: string, url: string) => {
          replaced.push(url);
          here.hash = url.includes("#") ? url.slice(url.indexOf("#")) : "";
        },
      };
      g.window = {
        open: (url: string) => {
          opened.push(url);
          return {};
        },
      };
      globalThis.fetch = ((url: string, init: RequestInit = {}) =>
        realFetch(`${h.base}${url}`, {
          ...init,
          headers: {
            ...(init.headers as Record<string, string>),
            cookie: jar.join("; "),
            origin: ORIGIN,
          },
        })) as typeof fetch;
      return {
        went,
        opened,
        replaced,
        realFetch,
        restore: () => {
          globalThis.fetch = realFetch;
          delete g.location;
          delete g.window;
          delete g.history;
        },
      };
    }

    it("offers no Telegram sign-in when the bot doesn't", async () => {
      await publish(await folder("demo", { "index.html": "x" }));
      const sdk = await loadSdk("off");
      const at = page("/tlc/apps/demo/", []);
      try {
        expect(await sdk.signIn.methods()).toEqual({ telegram: false });
        await expect(sdk.signIn.telegram()).rejects.toMatchObject({ code: "unavailable" });
      } finally {
        at.restore();
      }
    });

    it("styles the default button by a zero-specificity sheet, never inline, added once", async () => {
      await publish(await folder("demo", { "index.html": "x" }));
      type Node = Record<string, unknown> & { style: Record<string, string> };
      const made: Node[] = [];
      const prepended: Node[] = [];
      const g = globalThis as Record<string, unknown>;
      const fakeDocument = (constructed: boolean) => {
        made.length = 0;
        prepended.length = 0;
        const doc: Record<string, unknown> = {
          createElement: (tag: string) => {
            const node: Node = {
              tag,
              style: {},
              attributes: {},
              addEventListener: () => {},
              setAttribute: (name: string, value: string) => {
                (node.attributes as Record<string, string>)[name] = value;
              },
            };
            made.push(node);
            return node;
          },
          head: { prepend: (node: Node) => prepended.push(node) },
        };
        if (constructed) {
          doc.adoptedStyleSheets = [];
          g.CSSStyleSheet = class {
            css = "";
            replaceSync(css: string) {
              this.css = css;
            }
          };
        } else {
          delete g.CSSStyleSheet;
        }
        g.document = doc;
        return doc;
      };
      const holder = () => ({ replaceChildren: () => {} });
      const at = page("/tlc/apps/demo/", []);
      try {
        type Button = (element: unknown, options?: { style?: boolean }) => Node;
        const load = async (name: string) =>
          (
            (await loadSdk(name)) as unknown as {
              signIn: { telegramButton: Button };
            }
          ).signIn.telegramButton;

        const doc = fakeDocument(true);
        const button = await load("button-sheet");
        const made1 = button(holder());
        button(holder());
        expect(made1.className).toBe("tc-telegram-login");
        expect(made.every((node) => Object.keys(node.style).length === 0)).toBe(true);
        const sheets = doc.adoptedStyleSheets as { css: string }[];
        expect(sheets).toHaveLength(1);
        expect(sheets[0]?.css).toContain(":where(.tc-telegram-login)");
        expect(sheets[0]?.css).toContain(":where(.tc-telegram-login-error)");
        expect(prepended).toEqual([]);

        const bare = fakeDocument(true);
        (await load("button-bare"))(holder(), { style: false });
        expect(bare.adoptedStyleSheets).toEqual([]);

        fakeDocument(false);
        (await load("button-element"))(holder());
        expect(prepended).toHaveLength(1);
        expect(prepended[0]?.attributes).toEqual({ "data-tc-telegram-login": "" });
        expect(String(prepended[0]?.textContent)).toContain(":where(.tc-telegram-login)");
      } finally {
        at.restore();
        delete g.document;
        delete g.CSSStyleSheet;
      }
    });

    it("redirects to Telegram from the page, coming back to it", async () => {
      await withLogin();
      await publish(await folder("demo", { "index.html": "x" }));
      const sdk = await loadSdk("redirect");
      const at = page("/tlc/apps/demo/b.html", []);
      try {
        expect(await sdk.signIn.methods()).toEqual({ telegram: true });
        void sdk.signIn.telegram();
        await vi.waitFor(() => expect(at.went).toHaveLength(1));
        expect(at.went[0]).toBe(
          `/tlc/_tc/auth/telegram?app=demo&return=${encodeURIComponent("/tlc/apps/demo/b.html")}`,
        );
      } finally {
        at.restore();
      }
    });

    it("reads a refusal from the address at load and clears it, keeping the rest", async () => {
      const cases: [string, string | undefined, string[]][] = [
        ["#view&telegram=failed:denied&x=1", "denied", ["/tlc/apps/demo/#view&x=1"]],
        ["#telegram=failed:expired", "expired", ["/tlc/apps/demo/"]],
        ["#/board?a=1&telegram=failed:browser", "browser", ["/tlc/apps/demo/#/board?a=1"]],
        ["#view", undefined, []],
        ["", undefined, []],
        ["#telegram=failed:DROP", undefined, []],
      ];
      for (const [index, [hash, code, replaced]] of cases.entries()) {
        const at = page("/tlc/apps/demo/", [], hash);
        try {
          const sdk = await loadSdk(`last-error-${index}`);
          expect([hash, sdk.signIn.lastError]).toEqual([hash, code]);
          expect(at.replaced).toEqual(replaced);
        } finally {
          at.restore();
        }
      }
    });

    it("comes back to this page's view: its fragment goes with the return page", async () => {
      await withLogin();
      await publish(await folder("demo", { "index.html": "x" }));
      const at = page("/tlc/apps/demo/b.html", [], "#view&telegram=failed:denied");
      try {
        const sdk = await loadSdk("return-hash");
        void sdk.signIn.telegram();
        await vi.waitFor(() => expect(at.went).toHaveLength(1));
        const return_ = new URL(`https://x${at.went[0]}`).searchParams.get("return");
        expect(return_).toBe("/tlc/apps/demo/b.html#view");
        // The switchboard keeps it.
        const started = await at.realFetch(`${h.base}${at.went[0]}`, { redirect: "manual" });
        const binding = (started.headers.get("set-cookie") as string).split(";")[0] as string;
        const back = await at.realFetch(
          `${h.base}${telegram.approve(started.headers.get("location") as string, { id: OWNER })}`,
          { headers: { cookie: binding } },
        );
        expect(await back.text()).toContain('location.replace("/tlc/apps/demo/b.html#view")');
      } finally {
        at.restore();
      }
    });

    it("rejects a refused popup sign-in at once, with the reason", async () => {
      await withLogin();
      await publish(await folder("demo", { "index.html": "x" }));
      const sdk = await loadSdk("popup-refused");
      const at = page("/tlc/apps/demo/", []);
      try {
        const signedIn = sdk.signIn.telegram({ popup: true });
        await vi.waitFor(() => expect(at.opened).toHaveLength(1));
        const channel = new BroadcastChannel("tc-sign-in");
        channel.postMessage({ app: "demo", ok: false, code: "denied", message: "You may not." });
        channel.close();
        await expect(signedIn).rejects.toMatchObject({
          code: "unauthorized",
          status: 401,
          reason: "denied",
          message: "You may not.",
        });
        // An older switchboard's post, without a code.
        const again = sdk.signIn.telegram({ popup: true });
        await vi.waitFor(() => expect(at.opened).toHaveLength(2));
        const old = new BroadcastChannel("tc-sign-in");
        old.postMessage({ app: "demo", ok: false, message: "no" });
        old.close();
        await expect(again).rejects.toMatchObject({ code: "unauthorized", reason: "failed" });
      } finally {
        at.restore();
      }
    });

    it("signs in through a popup and resolves with the person", async () => {
      await withLogin();
      await publish(await folder("demo", { "index.html": "x" }));
      const sdk = await loadSdk("popup");
      const jar: string[] = [];
      const at = page("/tlc/apps/demo/", jar);
      try {
        const signedIn = sdk.signIn.telegram({ popup: true });
        await vi.waitFor(() => expect(at.opened).toHaveLength(1));
        const opened = at.opened[0] as string;
        expect(opened).toMatch(/&popup=1$/);
        // The popup: to Telegram and back; the callback's page sets the cookie, then posts.
        const started = await at.realFetch(`${h.base}${opened}`, { redirect: "manual" });
        const binding = (started.headers.get("set-cookie") as string).split(";")[0] as string;
        const back = await at.realFetch(
          `${h.base}${telegram.approve(started.headers.get("location") as string, { id: OWNER })}`,
          { headers: { cookie: binding } },
        );
        expect(await back.text()).toContain('{"app":"demo","ok":true}');
        jar.push(sessionOf(back, "demo"));
        const channel = new BroadcastChannel("tc-sign-in");
        channel.postMessage({ app: "demo", ok: true });
        channel.close();
        expect(await signedIn).toMatchObject({ id: OWNER, access: "owner" });
      } finally {
        at.restore();
      }
    });
  });
});
