import { createHmac } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type AppSpec, DAY_MS, DIRECT_LINK_MAIN, maySendTo, parseAppSpec } from "../shared/apps.js";
import { Secret } from "../shared/config.js";
import { Logger } from "../shared/telemetry/logger.js";
import { type SpanRecord, Tracer } from "../shared/telemetry/traces.js";
import { AppFiles } from "./app-files.js";
import { AppsHttp } from "./apps-http.js";
import { AppsService, hashToken, type LinkDelivery, type SharedLinkPost } from "./apps-service.js";
import { CodeCommands, type RunTarget } from "./code-commands.js";
import { checkInitData, webAppKey } from "./init-data.js";
import { MessageStore } from "./store.js";
import { WebhookServer } from "./webhook-server.js";

/**
 * Apps' server code (docs/apps.md#server-code): code routes run the app's
 * own program, as code commands run, with the switchboard's real pieces (the
 * apps' HTTP side, the store, the runner) and a fake Telegram.
 */

const OWNER = 41;
const FRIEND = 42;
const GROUP = -1001;
const TOPIC = 57;
const PUBLIC_URL = "https://apps.example.test/tlc";
const ORIGIN = "https://apps.example.test";
const KEY = webAppKey(new Secret("123456:TEST-not-a-real-token"));

/**
 * A fake handler speaking the wire protocol by hand: `body` runs with `inv`
 * (the invocation) and `call(name, args)` (resolving with the switchboard's reply).
 */
const handler = (body: string) => `
import { createInterface } from "node:readline";
const lines = createInterface({ input: process.stdin });
const waiting = new Map();
let inv; let next = 1;
const call = (name, args = {}) => new Promise((resolve) => {
  const id = next++;
  waiting.set(id, resolve);
  process.stdout.write(JSON.stringify({ id, call: name, args }) + "\\n");
});
lines.on("line", async (line) => {
  const message = JSON.parse(line);
  if (inv === undefined) {
    inv = message;
    await null;
    try { ${body} } catch (error) { console.error(String(error)); process.exitCode = 1; }
    lines.close();
    return;
  }
  waiting.get(message.id)?.(message);
});
`;

interface Harness {
  root: string;
  store: MessageStore;
  service: AppsService;
  server: WebhookServer;
  base: string;
  links: LinkDelivery[];
  posts: SharedLinkPost[];
  sent: { target: RunTarget; text: string }[];
  media: { target: RunTarget; files: { path: string; kind?: string }[] }[];
  spans: SpanRecord[];
  files: AppFiles;
  now: { value: number };
}

let h: Harness;

beforeEach(async () => {
  const root = await mkdtemp(path.join(tmpdir(), "app-code-"));
  const store = MessageStore.open(path.join(root, "bot.sqlite"));
  store.grant({ id: FRIEND, name: "Friend" }, "dm");
  const quiet = new Logger({ level: "info", sinks: [] });
  const spans: SpanRecord[] = [];
  const tracer = new Tracer({ enabled: true, sink: (span) => spans.push(span) });
  const sent: Harness["sent"] = [];
  const media: Harness["media"] = [];
  const code = new CodeCommands({
    storage: store.apps,
    ownerId: OWNER,
    stateRoot: path.join(root, "commands"),
    events: quiet,
    tracer,
    host: {
      send: async (target, text) => {
        sent.push({ target, text });
        return { messages: [100 + sent.length] };
      },
      edit: async () => "edited",
      react: async () => {},
      media: async (target, files) => {
        media.push({ target, files });
        return { messages: [200 + media.length] };
      },
      delete: async () => "deleted",
      history: async () => [],
      notifySession: () => false,
      sendAnswer: async () => {},
    },
  });
  const links: LinkDelivery[] = [];
  const posts: SharedLinkPost[] = [];
  const now = { value: Date.now() };
  const files = new AppFiles(store.appFiles, path.join(root, "apps-files"), () => now.value);
  const service = new AppsService({
    config: {
      publicUrl: PUBLIC_URL,
      maxApps: 5,
      maxAppBytes: 1024 * 1024,
      unusedAfterMs: 7 * DAY_MS,
      permanent: [],
      directLink: DIRECT_LINK_MAIN,
    },
    botUsername: () => "game_bot",
    postShared: async (post) => {
      posts.push(post);
    },
    basePath: "/tlc",
    dir: path.join(root, "apps"),
    store: store.apps,
    ownerId: OWNER,
    accessOf: (userId) => store.accessOf(userId, OWNER),
    standingOf: (userId) => store.standingOf(userId, OWNER),
    sendLink: async (link) => {
      links.push(link);
      return "in their private chat";
    },
    notifyOwner: async () => {},
    commandTaken: () => undefined,
    onCommandsChange: () => {},
    events: quiet,
    home: path.join(root, "home"),
    checkInitData: (data, now) => checkInitData(data, KEY, now),
    code,
    tracer,
    files,
  });
  await service.start();
  const http = new AppsHttp(service);
  const server = new WebhookServer({
    config: { host: "127.0.0.1", port: 0, basePath: "/tlc" },
    events: quiet,
    apps: (req, res, sub) => http.handle(req, res, sub),
  });
  await server.start();
  h = {
    root,
    store,
    service,
    server,
    base: `http://127.0.0.1:${server.port}`,
    links,
    posts,
    sent,
    media,
    spans,
    files,
    now,
  };
});

afterEach(async () => {
  h.service.stop();
  await h.server.close();
  h.store.close();
  await rm(h.root, { recursive: true, force: true });
});

/** Publishes an app folder with these files (app.json from `manifest`). */
async function publish(
  id: string,
  manifest: Record<string, unknown>,
  files: Record<string, string>,
) {
  const dir = path.join(h.root, "src", id);
  const all = { "index.html": "<h1>hi</h1>", "app.json": JSON.stringify(manifest), ...files };
  for (const [file, content] of Object.entries(all)) {
    await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await writeFile(path.join(dir, file), content);
  }
  return h.service.run({ kind: "publish", dir, id }, "session test");
}

/** Sends an entry link to a person and opens it: the session cookie. */
async function enter(app: string, userId = OWNER): Promise<string> {
  await h.service.run({ kind: "link", app, userId }, "session test");
  const link = h.links.at(-1) as LinkDelivery;
  const response = await fetch(link.url.replace(ORIGIN, h.base), { redirect: "manual" });
  expect(response.status).toBe(200);
  return (response.headers.get("set-cookie") as string).split(";")[0] as string;
}

/** Signs in from a Telegram launch with these extra fields: the session cookie. */
async function launch(app: string, userId: number, extra: Record<string, string>) {
  const fields: Record<string, string> = {
    auth_date: String(Math.floor(Date.now() / 1000)),
    user: JSON.stringify({ id: userId, first_name: "Ann" }),
    ...extra,
  };
  const check = Object.keys(fields)
    .sort()
    .map((key) => `${key}=${fields[key]}`)
    .join("\n");
  const hash = createHmac("sha256", KEY).update(check).digest("hex");
  const response = await fetch(`${h.base}/tlc/apps/${app}/_tc/auth`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-teleclaude": "1", origin: ORIGIN },
    body: JSON.stringify({ initData: new URLSearchParams({ ...fields, hash }).toString() }),
  });
  expect(response.status).toBe(200);
  return (response.headers.get("set-cookie") as string).split(";")[0] as string;
}

function api(app: string, target: string, cookie: string, body?: unknown, method = "POST") {
  return fetch(`${h.base}/tlc/apps/${app}/_tc/${target}`, {
    method,
    headers: {
      cookie,
      ...(method !== "GET" && { origin: ORIGIN, "x-teleclaude": "1" }),
      ...(body !== undefined && { "content-type": "application/json" }),
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
}

/** A manifest for an app whose `draw` route runs `server/main.mjs`. */
function gameManifest(extra: Record<string, unknown> = {}, limits?: Record<string, unknown>) {
  return {
    title: "Game",
    access: { users: [FRIEND] },
    storage: {
      deck: { scope: "app" },
      secret: { scope: "user", read: "access", write: "none" },
    },
    routes: {
      draw: {
        handler: { type: "code", run: "server/main.mjs" },
        ...(limits !== undefined && { limits }),
      },
    },
    ...extra,
  };
}

describe("the manifest's server code", () => {
  const parse = (manifest: Record<string, unknown>) =>
    parseAppSpec(manifest, {}, { folder: "game", now: 0, allowPublic: false });

  it("takes a code route with the code commands' defaults, within the routes' caps", () => {
    const spec = parse(gameManifest({ send: [{ chat: GROUP, topic: TOPIC }, { chat: -5 }] }));
    expect("errors" in spec).toBe(false);
    const ok = spec as AppSpec;
    expect(ok.routes.draw).toEqual({
      method: "POST",
      access: "app",
      limits: { bodyBytes: 64 * 1024, rate: { count: 10, windowMs: 60_000 }, timeoutMs: 60_000 },
      handler: { type: "code", run: "server/main.mjs" },
    });
    expect(ok.send).toEqual([{ chat: GROUP, topic: TOPIC }, { chat: -5 }]);
    const over = parse(gameManifest({}, { timeout: "300s" }));
    expect((over as { errors: string[] }).errors).toEqual([
      "routes.draw.limits.timeout must be a time such as 15s, at most 120s",
    ]);
  });

  it("refuses what isn't a .mjs or .js file of the app, and unknown handler fields", () => {
    for (const run of ["../main.mjs", "server/main.py", ".hidden.mjs", "/abs/main.mjs"]) {
      const spec = parse({ routes: { draw: { handler: { type: "code", run } } } });
      expect((spec as { errors: string[] }).errors, run).toEqual([
        "routes.draw.handler.run must be one of the app's .mjs or .js files",
      ]);
    }
    const extra = parse({
      routes: { draw: { handler: { type: "code", run: "main.mjs", command: ["sh"] } } },
    });
    expect((extra as { errors: string[] }).errors).toEqual([
      "routes.draw.handler: unknown command (type, run)",
    ]);
  });

  it("refuses external handlers, send and server-files without server code, bad targets", () => {
    const external = parse({ routes: { x: { handler: { type: "external", handler: "stats" } } } });
    expect((external as { errors: string[] }).errors).toEqual([
      "routes.x: external handlers are not available; use a code route (server code)",
    ]);
    const send = parse({ send: [{ chat: GROUP }], "server-files": ["words.json"] });
    expect((send as { errors: string[] }).errors).toEqual([
      "send is for apps with server code (a route of type code)",
    ]);
    const bad = parse(
      gameManifest({ send: [{ chat: "x" }, { chat: GROUP, topic: -1 }, { chat: 1, room: 2 }] }),
    );
    expect((bad as { errors: string[] }).errors).toEqual([
      "send[0].chat must be a Telegram chat id",
      "send[1].topic must be a topic's id (its thread id)",
      "send[2]: unknown room (chat, topic)",
    ]);
    const entry = parse(gameManifest({ "server-files": ["*.html"] }));
    expect((entry as { errors: string[] }).errors).toEqual([
      "the entry can't be a server file: those are never served",
    ]);
  });

  it("lets server code post where the app was opened from, and where send lists", () => {
    const spec = { send: [{ chat: GROUP, topic: TOPIC }, { chat: -5 }] };
    expect(maySendTo(spec, { chat: 77 }, 77, undefined)).toBe(true);
    expect(maySendTo(spec, { chat: 77 }, 77, 3)).toBe(false);
    // Opened by a link posted in a topic: that topic, not the rest of the chat.
    expect(maySendTo(spec, { chat: -77, topic: 3 }, -77, 3)).toBe(true);
    expect(maySendTo(spec, { chat: -77, topic: 3 }, -77, undefined)).toBe(false);
    expect(maySendTo(spec, { chat: -77, topic: 3 }, -77, 4)).toBe(false);
    expect(maySendTo(spec, undefined, GROUP, TOPIC)).toBe(true);
    expect(maySendTo(spec, undefined, GROUP, undefined)).toBe(false);
    expect(maySendTo(spec, undefined, GROUP, 58)).toBe(false);
    expect(maySendTo(spec, undefined, -5, 9)).toBe(true);
    expect(maySendTo(spec, undefined, -6, undefined)).toBe(false);
    expect(maySendTo({}, undefined, OWNER, undefined)).toBe(false);
  });
});

describe("code routes", () => {
  it("runs the app's code with the verified person and the page's data, and answers", async () => {
    await publish("game", gameManifest({ "server-files": ["server/*.json"] }), {
      "server/main.mjs": handler(`
        const words = JSON.parse((await import("node:fs")).readFileSync("server/words.json", "utf8"));
        await call("answer", { body: { kind: inv.kind, app: inv.app, user: inv.user,
          cwd: process.cwd() === inv.stateDir, words, state: inv.stateDir.endsWith("app-game") } });
      `),
      "server/words.json": JSON.stringify(["cat", "dog"]),
    });
    const cookie = await enter("game", FRIEND);
    const response = await api("game", "api/draw/round/2?x=1", cookie, { pick: 1 });
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      kind: "app-request",
      app: {
        id: "game",
        title: "Game",
        version: 1,
        url: `${PUBLIC_URL}/apps/game/`,
        route: "draw",
        method: "POST",
        path: "round/2",
        query: { x: "1" },
        body: { pick: 1 },
      },
      user: { id: FRIEND, access: "user", standing: "dm" },
      cwd: false,
      words: ["cat", "dog"],
      state: true,
    });
    expect((body.app as { request: string }).request).toMatch(/^r[A-Za-z0-9_-]{16}$/);
    // The server code's files are published with the app, but never served.
    for (const file of ["server/main.mjs", "server/words.json"]) {
      expect((await fetch(`${h.base}/tlc/apps/game/${file}`, { headers: { cookie } })).status).toBe(
        404,
      );
    }
  });

  it("runs for anyone an `any` app admits, telling the code their standing", async () => {
    const stranger = 4343;
    await publish("game", gameManifest({ access: "any" }), {
      "server/main.mjs": handler(`await call("answer", { body: { user: inv.user } });`),
    });
    const cookie = await enter("game", stranger);
    let response = await api("game", "api/draw", cookie, {});
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      user: { id: stranger, access: "any", standing: "none" },
    });
    // App-level access shows as such; the way in stays `any`.
    h.store.grant({ id: stranger }, "app");
    response = await api("game", "api/draw", cookie, {});
    expect(await response.json()).toEqual({
      user: { id: stranger, access: "any", standing: "app" },
    });
  });

  it("answers an error status as the page's AppError, and 500 when the run gives no answer", async () => {
    await publish("game", gameManifest(), {
      "server/main.mjs": handler(`
        if (inv.app.body?.fail) { process.exit(3); }
        await call("answer", { status: 422, body: { error: { code: "taken", message: "no" } } });
      `),
    });
    const cookie = await enter("game");
    const refused = await api("game", "api/draw", cookie, {});
    expect(refused.status).toBe(422);
    expect(await refused.json()).toEqual({ error: { code: "taken", message: "no" } });
    const failed = await api("game", "api/draw", cookie, { fail: true });
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({
      error: { code: "internal", message: "the server code failed" },
    });
  });

  it("answers 504 when the run is stopped before it answers", async () => {
    await publish("game", gameManifest({}, { timeout: "500ms" }), {
      "server/main.mjs": handler("await new Promise(() => {});"),
    });
    const cookie = await enter("game");
    const response = await api("game", "api/draw", cookie, {});
    expect(response.status).toBe(504);
    expect(await response.json()).toEqual({
      error: { code: "timeout", message: "the server code took too long" },
    });
  });

  it("keeps the app's own storage only, writing any person's keys", async () => {
    // Another app with namespaces of the same names: the game's code never reaches them.
    await publish("other", gameManifest(), { "server/main.mjs": handler("") });
    await h.service.run(
      { kind: "storage", app: "other", ns: "deck", op: "set", key: "used", value: ["x"] },
      "session test",
    );
    await publish("game", gameManifest(), {
      "server/main.mjs": handler(`
        const results = [];
        // It names another app: its own is used all the same.
        results.push(await call("appStorage", { app: "other", ns: "deck", op: "append", key: "used", value: "cat" }));
        results.push(await call("appStorage", { ns: "secret", op: "set", key: "word", value: "cat", user: ${FRIEND} }));
        results.push(await call("appStorage", { ns: "secret", op: "get", key: "word" }));
        results.push(await call("appStorage", { ns: "secret", op: "get", key: "nothing", user: ${OWNER} }));
        results.push(await call("appStorage", { ns: "nope", op: "get", key: "x" }));
        await call("answer", { body: results });
      `),
    });
    const owner = await enter("game");
    const response = await api("game", "api/draw", owner, {});
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([
      { id: 1, ok: true, result: { length: 1 } },
      { id: 2, ok: true, result: {} },
      { id: 3, ok: false, error: "secret is per person: give user, whose key it is" },
      { id: 4, ok: true, result: { found: false } },
      { id: 5, ok: false, error: "game has no storage namespace nope (it has deck, secret)" },
    ]);
    const other = await h.service.run(
      { kind: "storage", app: "other", ns: "deck", op: "get", key: "used" },
      "session test",
    );
    expect(other.storage).toEqual({ value: ["x"], found: true });
    // The friend's page reads the word the owner's request wrote for them; the owner's doesn't.
    const friend = await enter("game", FRIEND);
    const mine = await api("game", "storage/secret/word", friend, undefined, "GET");
    expect(await mine.json()).toEqual({ value: "cat" });
    expect((await api("game", "storage/secret/word", owner, undefined, "GET")).status).toBe(404);
  });

  it("posts only where the app was opened from and where its manifest's send lists", async () => {
    await publish("game", gameManifest({ send: [{ chat: GROUP, topic: TOPIC }] }), {
      "server/main.mjs": handler(`
        const results = [];
        results.push(await call("send", { text: "default" }));
        results.push(await call("send", { text: "topic", chat: ${GROUP}, thread: ${TOPIC} }));
        results.push(await call("send", { text: "general", chat: ${GROUP} }));
        results.push(await call("send", { text: "elsewhere", chat: -999 }));
        results.push(await call("media", { files: [{ path: "/tmp/word.txt", kind: "document" }], chat: ${GROUP}, thread: ${TOPIC} }));
        results.push(await call("send", { text: "press", chat: ${GROUP}, thread: ${TOPIC}, buttons: [[{ text: "Go" }]] }));
        results.push(await call("send", { text: "owner", to: "owner" }));
        results.push(await call("storage", { op: "get", key: "x" }));
        await call("answer", { body: results.map((r) => r.ok ? r.result : r.error) });
      `),
    });
    // An entry link: Telegram said nothing of a chat.
    const cookie = await enter("game");
    const response = await api("game", "api/draw", cookie, {});
    expect(await response.json()).toEqual([
      expect.stringMatching(/^give chat: neither its link nor Telegram said/),
      { messages: [101] },
      expect.stringMatching(/^this app may not post to -1001: only to the chat it was opened from/),
      expect.stringMatching(/^this app may not post to -999/),
      { messages: [201] },
      expect.stringMatching(/link, copy and app buttons only/),
      expect.stringMatching(/^to is not for an app's server code/),
      expect.stringMatching(/^storage is not for an app's server code/),
    ]);
    expect(h.sent.map(({ target, text }) => [target.chatId, target.threadId, text])).toEqual([
      [GROUP, TOPIC, "topic"],
    ]);
    expect(h.media.map(({ target, files }) => [target.chatId, target.threadId, files])).toEqual([
      [GROUP, TOPIC, [{ path: "/tmp/word.txt", kind: "document" }]],
    ]);
    expect(h.sent[0]?.target.by).toBe("app game/draw");
  });

  it("sends its own kept model results by { result, index }, never another app's", async () => {
    await publish("other", gameManifest(), {
      "server/main.mjs": handler(`await call("answer", {});`),
    });
    const png = Buffer.from("89504e470d0a1a0a", "hex");
    const mine = await h.files.write(
      "game",
      [
        { bytes: png, mime: "image/png" },
        { bytes: png, mime: "image/png" },
      ],
      60_000,
    );
    const theirs = await h.files.write("other", [{ bytes: png, mime: "image/png" }], undefined);
    const gone = await h.files.write("game", [{ bytes: png, mime: "image/png" }], 1);
    h.now.value += 10;
    const files = (list: unknown) => JSON.stringify(list);
    await publish("game", gameManifest({ send: [{ chat: GROUP }] }), {
      "server/main.mjs": handler(`
        const results = [];
        const media = (files) => call("media", { files, chat: ${GROUP} });
        results.push(await media(${files([
          { result: mine.id, index: 1 },
          { result: mine.id, index: 0, kind: "document" },
        ])}));
        results.push(await media(${files([{ result: theirs.id, index: 0 }])}));
        results.push(await media(${files([{ result: gone.id, index: 0 }])}));
        results.push(await media(${files([{ result: "no-such-result-at-all", index: 0 }])}));
        results.push(await media(${files([{ result: mine.id, index: 2 }])}));
        results.push(await media(${files([{ result: mine.id, index: -1 }])}));
        results.push(await media(${files([{ result: mine.id, index: 1.5 }])}));
        results.push(await media(${files([{ result: mine.id, index: 0, path: "/tmp/x.png" }])}));
        await call("answer", { body: results.map((r) => r.ok ? r.result : r.error) });
      `),
    });
    const cookie = await enter("game");
    const response = await api("game", "api/draw", cookie, {});
    expect(await response.json()).toEqual([
      { messages: [201] },
      `no image 0 in the app's result ${theirs.id} (or it is no longer kept)`,
      `no image 0 in the app's result ${gone.id} (or it is no longer kept)`,
      "no image 0 in the app's result no-such-result-at-all (or it is no longer kept)",
      `no image 2 in the app's result ${mine.id} (or it is no longer kept)`,
      "index must be an image's position in its result, from 0",
      "index must be an image's position in its result, from 0",
      "a file is either a path or a { result, index }, not both",
    ]);
    const folder = path.join(h.root, "apps-files", "game", mine.id);
    expect(h.media.map(({ target, files }) => [target.chatId, files])).toEqual([
      [
        GROUP,
        [
          { path: path.join(folder, "2.png") },
          { path: path.join(folder, "1.png"), kind: "document" },
        ],
      ],
    ]);
  });

  it("posts to the chat a Telegram launch reported by default, with its chat instance", async () => {
    await publish("game", gameManifest(), {
      "server/main.mjs": handler(`
        const sent = await call("send", { text: "drawn" });
        await call("answer", { body: { sent: sent.result, chat: inv.chat, app: inv.app } });
      `),
    });
    const cookie = await launch("game", FRIEND, {
      chat: JSON.stringify({ id: GROUP, type: "supergroup", title: "Family" }),
      chat_instance: "-4242",
    });
    const response = await api("game", "api/draw", cookie, {});
    const body = (await response.json()) as Record<string, Record<string, unknown>>;
    expect(body.sent).toEqual({ messages: [101] });
    expect(body.chat).toEqual({ id: GROUP, type: "supergroup" });
    expect(body.app).toMatchObject({
      chatType: "supergroup",
      chatInstance: "-4242",
      chatVia: "telegram",
    });
    expect(h.sent.map(({ target }) => [target.chatId, target.threadId])).toEqual([
      [GROUP, undefined],
    ]);
    await expect.poll(() => h.spans.some((span) => span.kind === "server")).toBe(true);
    expect(
      h.spans.find((span) => span.kind === "server")?.attributes["teleclaude.app.chat_via"],
    ).toBe("telegram");
  });

  it("pushes to its own app's live channels", async () => {
    await publish("game", gameManifest(), {
      "server/main.mjs": handler(`
        const pushed = await call("appPush", { app: "other", channel: "app", type: "round", data: { n: 1 } });
        await call("answer", { body: pushed });
      `),
    });
    const cookie = await enter("game");
    const response = await api("game", "api/draw", cookie, {});
    expect(await response.json()).toMatchObject({ ok: true, result: { streams: 0 } });
  });

  it("writes the route's server span and the run's span under it, with no bodies", async () => {
    await publish("game", gameManifest(), {
      "server/main.mjs": handler(`await call("answer", { body: { secret: "cat" } });`),
    });
    const cookie = await enter("game");
    await api("game", "api/draw", cookie, { secret: "dog" });
    await expect.poll(() => h.spans.length).toBe(2);
    const route = h.spans.find((span) => span.kind === "server");
    const run = h.spans.find((span) => span.name === "code app-request");
    expect(route).toMatchObject({
      name: "POST /tlc/apps/game/_tc/api/draw",
      attributes: {
        "http.request.method": "POST",
        "http.route": "/tlc/apps/game/_tc/api/draw",
        "http.response.status_code": 200,
        "teleclaude.app": "game",
        "teleclaude.app.route": "draw",
        "teleclaude.app.handler": "code",
        // An entry link: no chat at all.
        "teleclaude.app.chat_via": "none",
      },
    });
    expect(run).toMatchObject({
      traceId: route?.traceId,
      parentSpanId: route?.spanId,
      attributes: {
        "teleclaude.code.program": "app-game",
        "teleclaude.code.kind": "app-request",
        "teleclaude.app": "game",
        "teleclaude.app.route": "draw",
        "process.exit.code": 0,
      },
    });
    expect(JSON.stringify(h.spans)).not.toMatch(/cat|dog/);
  });
});

describe("the store", () => {
  it("upgrades a schema 76 database: its app sessions know no launch chat", () => {
    const file = path.join(h.root, "old.sqlite");
    const store = MessageStore.open(file);
    store.apps.addSession("before", { app: "game", userId: OWNER, createdAt: 1, lastAt: 1 });
    store.close();
    const db = new DatabaseSync(file);
    db.exec(`
      ALTER TABLE app_sessions DROP COLUMN chat_id;
      ALTER TABLE app_sessions DROP COLUMN chat_type;
      ALTER TABLE app_sessions DROP COLUMN chat_instance;
      PRAGMA user_version = 76;
    `);
    db.close();
    const upgraded = MessageStore.open(file);
    expect(upgraded.apps.session("before")).toEqual({
      app: "game",
      userId: OWNER,
      createdAt: 1,
      lastAt: 1,
    });
    upgraded.apps.addSession("after", {
      app: "game",
      userId: FRIEND,
      createdAt: 2,
      lastAt: 2,
      telegram: true,
      launch: { chatId: GROUP, chatType: "supergroup", chatInstance: "-1" },
    });
    expect(upgraded.apps.session("after")?.launch).toEqual({
      chatId: GROUP,
      chatType: "supergroup",
      chatInstance: "-1",
      chatVia: "telegram",
    });
    upgraded.close();
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 84 });
    check.close();
  });

  it("upgrades a schema 80 database: no link tokens, its sessions' chats were Telegram's", () => {
    const file = path.join(h.root, "old.sqlite");
    const store = MessageStore.open(file);
    store.apps.addSession("before", {
      app: "game",
      userId: OWNER,
      createdAt: 1,
      lastAt: 1,
      telegram: true,
      launch: { chatId: GROUP, chatType: "supergroup" },
    });
    store.close();
    const db = new DatabaseSync(file);
    db.exec(`
      DROP TABLE app_chat_links;
      ALTER TABLE app_sessions DROP COLUMN thread_id;
      ALTER TABLE app_sessions DROP COLUMN chat_via;
      PRAGMA user_version = 80;
    `);
    db.close();
    const upgraded = MessageStore.open(file);
    expect(upgraded.apps.session("before")?.launch).toEqual({
      chatId: GROUP,
      chatType: "supergroup",
      chatVia: "telegram",
    });
    upgraded.apps.addChatLink(
      `tc${"a".repeat(32)}`,
      { app: "game", chatId: GROUP, threadId: 5 },
      2,
    );
    expect(upgraded.apps.chatLink(`tc${"a".repeat(32)}`)).toEqual({
      app: "game",
      chatId: GROUP,
      threadId: 5,
    });
    expect(upgraded.apps.chatLinkToken("game", GROUP, 5)).toBe(`tc${"a".repeat(32)}`);
    expect(upgraded.apps.chatLinkToken("game", GROUP, undefined)).toBeUndefined();
    upgraded.apps.addSession("after", {
      app: "game",
      userId: FRIEND,
      createdAt: 2,
      lastAt: 2,
      telegram: true,
      launch: { chatId: GROUP, threadId: 5, chatVia: "link", chatInstance: "-1" },
    });
    expect(upgraded.apps.session("after")?.launch).toEqual({
      chatId: GROUP,
      threadId: 5,
      chatVia: "link",
      chatInstance: "-1",
    });
    upgraded.close();
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 84 });
    check.close();
  });
});

/** The start parameter of a link. */
const startOf = (url: string) => new URL(url).searchParams.get("startapp") as string;

/** Signs in through the service as a direct-link launch: the cookie and the session. */
async function launchLink(startParam: string, extra: Record<string, string> = {}, via?: string) {
  const fields: Record<string, string> = {
    auth_date: String(Math.floor(Date.now() / 1000)),
    user: JSON.stringify({ id: FRIEND, first_name: "Ann" }),
    start_param: startParam,
    chat_type: "supergroup",
    chat_instance: "-4242",
    ...extra,
  };
  const check = Object.keys(fields)
    .sort()
    .map((key) => `${key}=${fields[key]}`)
    .join("\n");
  const hash = createHmac("sha256", KEY).update(check).digest("hex");
  // The bot's launcher (the start parameter names the app), as `/_tc/launch` runs it.
  const outcome = await h.service.launchByLink(
    new URLSearchParams({ ...fields, hash }).toString(),
    undefined,
    via,
  );
  if (!("token" in outcome)) {
    throw new Error("status" in outcome ? outcome.message : "no app chosen");
  }
  return {
    cookie: `tc_${outcome.app.id}=${outcome.token}`,
    session: h.store.apps.session(hashToken(outcome.token)),
  };
}

describe("links that know their chat", () => {
  it("posts a link whose token names the group and topic, the same one each time", async () => {
    await publish("game", gameManifest(), { "server/main.mjs": handler("") });
    await h.service.run(
      { kind: "link", app: "game", shared: true, chatId: GROUP, threadId: TOPIC, param: "p1" },
      "session test",
    );
    await h.service.run(
      { kind: "link", app: "game", shared: true, chatId: GROUP, threadId: TOPIC },
      "session test",
    );
    await h.service.run({ kind: "link", app: "game", shared: true, chatId: GROUP }, "session test");
    const [first, again, general] = h.posts.map((post) => startOf(post.url));
    expect(first).toMatch(/^game__tc[0-9a-f]{32}__p1$/);
    const token = (first as string).split("__")[1] as string;
    expect(again).toBe(`game__${token}`);
    // Outside the topic: a token of its own, never derived from the chat.
    expect(general).toMatch(/^game__tc[0-9a-f]{32}$/);
    expect(general).not.toContain(token);
    expect(general).not.toContain(String(GROUP));
    expect(h.store.apps.chatLink(token)).toEqual({ app: "game", chatId: GROUP, threadId: TOPIC });
    // An app button in that topic carries the same token.
    const button = h.service.appButton("game", GROUP, TOPIC);
    expect(button).toEqual({ url: `https://t.me/game_bot?startapp=game__${token}` });
  });

  it("opens the app from the link's chat and topic, and strips the token from its param", async () => {
    await publish("game", gameManifest(), {
      "server/main.mjs": handler(`
        const results = [];
        results.push(await call("send", { text: "default" }));
        results.push(await call("send", { text: "same chat", chat: ${GROUP} }));
        results.push(await call("send", { text: "general", chat: ${GROUP}, thread: 1 }));
        await call("answer", { body: { results: results.map((r) => r.ok ? r.result : r.error),
          chat: inv.chat, thread: inv.thread, app: inv.app } });
      `),
    });
    await h.service.run(
      { kind: "link", app: "game", shared: true, chatId: GROUP, threadId: TOPIC, param: "p1" },
      "session test",
    );
    const start = startOf(h.posts[0]?.url as string);
    // Tapped in another chat (a forwarded link): it is still the group's.
    const { cookie, session } = await launchLink(start, { chat_type: "private" });
    expect(session?.param).toBe("p1");
    expect(session?.launch).toEqual({
      chatId: GROUP,
      threadId: TOPIC,
      chatVia: "link",
      chatType: "private",
      chatInstance: "-4242",
    });
    const response = await api("game", "api/draw", cookie, {});
    const body = (await response.json()) as Record<string, unknown>;
    expect(body.results).toEqual([
      { messages: [101] },
      { messages: [102] },
      expect.stringMatching(/^this app may not post to -1001 \(topic 1\)/),
    ]);
    expect(body.chat).toEqual({ id: GROUP, type: "group" });
    expect(body.thread).toBe(TOPIC);
    // The start parameter, as whoami gives it (the link token taken off), reaches the code.
    expect(body.app).toMatchObject({ chatVia: "link", chatInstance: "-4242", param: "p1" });
    expect(h.sent.map(({ target, text }) => [target.chatId, target.threadId, text])).toEqual([
      [GROUP, TOPIC, "default"],
      [GROUP, TOPIC, "same chat"],
    ]);
    // The route's span says where the chat came from, never which chat.
    await expect.poll(() => h.spans.some((span) => span.kind === "server")).toBe(true);
    const route = h.spans.find((span) => span.kind === "server");
    expect(route?.attributes["teleclaude.app.chat_via"]).toBe("link");
    expect(JSON.stringify(h.spans)).not.toContain(String(GROUP));
  });

  it("passes a parameter that is no token of this app's through untouched", async () => {
    await publish("game", gameManifest(), { "server/main.mjs": handler("") });
    await publish("other", gameManifest(), { "server/main.mjs": handler("") });
    const theirs = h.service.chatLinkToken("other", GROUP, TOPIC);
    const unknown = `tc${"0".repeat(32)}`;
    for (const param of [`${theirs}__x`, unknown, "line-42"]) {
      const { session } = await launchLink(`game__${param}`);
      expect(session?.param).toBe(param);
      expect(session?.launch).toEqual({ chatType: "supergroup", chatInstance: "-4242" });
    }
  });

  it("carries the token through an app's own /newapp link, whose start parameter is the app's", async () => {
    await publish("game", gameManifest(), { "server/main.mjs": handler("") });
    await h.service.run(
      { kind: "direct_link_set", app: "game", name: "game_board" },
      "session test",
    );
    await h.service.run(
      { kind: "link", app: "game", shared: true, chatId: GROUP, param: "round-2" },
      "session test",
    );
    const url = h.posts.at(-1)?.url as string;
    expect(url).toMatch(
      /^https:\/\/t\.me\/game_bot\/game_board\?startapp=tc[0-9a-f]{32}__round-2$/,
    );
    const { session } = await launchLink(startOf(url), {}, "game");
    expect(session?.param).toBe("round-2");
    expect(session?.launch).toMatchObject({ chatId: GROUP, chatVia: "link" });
    expect(session?.launch?.threadId).toBeUndefined();
  });

  it("forgets an app's tokens with the app, not when it is discarded", async () => {
    await publish("game", gameManifest(), { "server/main.mjs": handler("") });
    const token = h.service.chatLinkToken("game", GROUP);
    expect(h.service.chatLinkToken("game", GROUP)).toBe(token);
    await h.service.run({ kind: "discard", app: "game" }, "session test");
    expect(h.store.apps.chatLink(token)).toEqual({ app: "game", chatId: GROUP });
    h.store.apps.remove("game");
    expect(h.store.apps.chatLink(token)).toBeUndefined();
  });
});

describe("chat storage", () => {
  /** A game whose board is kept per chat, written by the players' pages. */
  const boardManifest = () =>
    gameManifest({
      storage: {
        deck: { scope: "app" },
        board: { scope: "chat", write: "access", notify: true },
      },
    });

  /** Opens the game from a link the bot posted in the group (and topic): the cookie. */
  async function fromLink(threadId?: number): Promise<string> {
    h.posts.length = 0;
    await h.service.run(
      {
        kind: "link",
        app: "game",
        shared: true,
        chatId: GROUP,
        ...(threadId !== undefined && { threadId }),
      },
      "session test",
    );
    return (await launchLink(startOf(h.posts[0]?.url as string))).cookie;
  }

  const read = async (cookie: string, path = "storage/board/turn") => {
    const response = await api("game", path, cookie, undefined, "GET");
    return { status: response.status, body: (await response.json()) as unknown };
  };

  it("keeps a set of keys per chat and topic the pages were opened from", async () => {
    await publish("game", boardManifest(), { "server/main.mjs": handler("") });
    const topic = await fromLink(TOPIC);
    const general = await fromLink();
    expect((await api("game", "storage/board/turn", topic, "ann", "PUT")).status).toBe(200);
    expect((await api("game", "storage/board/turn", general, "bob", "PUT")).status).toBe(200);
    // Another launch from the same topic's link shares its keys.
    expect(await read(await fromLink(TOPIC))).toEqual({ status: 200, body: { value: "ann" } });
    expect(await read(general)).toEqual({ status: 200, body: { value: "bob" } });
    // Telegram's attachment menu names the chat (never a topic): the chat's own keys.
    const menu = await launch("game", FRIEND, {
      chat: JSON.stringify({ id: GROUP, type: "supergroup" }),
    });
    expect(await read(menu)).toEqual({ status: 200, body: { value: "bob" } });
    // A direct link the bot didn't post: only Telegram's chat instance, keys of its own.
    const { cookie: instance } = await launchLink("game");
    expect(await read(instance)).toMatchObject({ status: 404 });
    await api("game", "storage/board/turn", instance, "cid", "PUT");
    expect(await read(instance)).toEqual({ status: 200, body: { value: "cid" } });
    expect(await read(general)).toEqual({ status: 200, body: { value: "bob" } });
    // A page lists only its own chat's keys.
    expect(await read(topic, "storage/board")).toEqual({
      status: 200,
      body: { items: [{ key: "turn", value: "ann" }] },
    });
    // The session sees every chat's, and says whose.
    const all = await h.service.run(
      { kind: "storage", app: "game", ns: "board", op: "list" },
      "session test",
    );
    expect(all.storage?.items).toEqual(
      expect.arrayContaining([
        { key: "turn", value: "ann", chat: GROUP, thread: TOPIC },
        { key: "turn", value: "bob", chat: GROUP },
        { key: "turn", value: "cid", chatInstance: "-4242" },
      ]),
    );
    const one = await h.service.run(
      {
        kind: "storage",
        app: "game",
        ns: "board",
        op: "get",
        key: "turn",
        chat: GROUP,
        thread: TOPIC,
      },
      "session test",
    );
    expect(one.storage).toEqual({ value: "ann", found: true });
    expect(one.summary).toBe(`game board (chat ${GROUP} topic ${TOPIC}): turn`);
    await expect(
      h.service.run(
        { kind: "storage", app: "game", ns: "board", op: "get", key: "turn" },
        "session test",
      ),
    ).rejects.toThrow(/board is per chat: give chat/);
    await expect(
      h.service.run(
        { kind: "storage", app: "game", ns: "deck", op: "get", key: "x", chat: GROUP },
        "session test",
      ),
    ).rejects.toThrow(/deck is shared by the app: leave out chat/);
  });

  it("refuses the chat scope to a page opened from no chat", async () => {
    await publish("game", boardManifest(), { "server/main.mjs": handler("") });
    const entry = await enter("game", FRIEND);
    expect(await read(entry)).toEqual({
      status: 403,
      body: {
        error: {
          code: "forbidden",
          message: expect.stringMatching(
            /board is kept per chat, and this app wasn't opened from a chat/,
          ),
        },
      },
    });
    // The other scopes work as ever.
    expect((await read(entry, "storage/deck/x")).status).toBe(404);
  });

  it("gives server code its run's chat by default, and any chat it names", async () => {
    await publish("game", boardManifest(), {
      "server/main.mjs": handler(`
        const results = [];
        results.push(await call("appStorage", { ns: "board", op: "set", key: "turn", value: "code" }));
        results.push(await call("appStorage", { ns: "board", op: "get", key: "turn", chat: ${GROUP} }));
        results.push(await call("appStorage", { ns: "board", op: "set", key: "turn", value: "else", chat: -77 }));
        await call("answer", { body: results.map((r) => r.ok ? r.result : r.error) });
      `),
    });
    const topic = await fromLink(TOPIC);
    const response = await api("game", "api/draw", topic, {});
    expect(await response.json()).toEqual([{}, { found: false }, {}]);
    expect(await read(topic)).toEqual({ status: 200, body: { value: "code" } });
    // With no chat to default to, it must name one.
    const entry = await enter("game", FRIEND);
    const refused = await api("game", "api/draw", entry, {});
    expect((await refused.json()) as unknown[]).toEqual([
      expect.stringMatching(/board is per chat: give chat/),
      { found: false },
      {},
    ]);
  });

  it("tells only the pages opened from the written chat", async () => {
    await publish("game", boardManifest(), { "server/main.mjs": handler("") });
    const frames = new Map<string, string[]>();
    for (const chatKey of [`c${GROUP}/${TOPIC}`, `c${GROUP}`, undefined]) {
      const name = chatKey ?? "none";
      frames.set(name, []);
      h.service.channels.subscribe({
        app: "game",
        person: { userId: FRIEND, access: "user", ...(chatKey !== undefined && { chatKey }) },
        key: `u${name}`,
        write: (text) => {
          frames.get(name)?.push(text);
          return true;
        },
        end: () => {},
      });
    }
    await api("game", "storage/board/turn", await fromLink(TOPIC), "ann", "PUT");
    const got = (name: string) =>
      (frames.get(name) ?? []).filter((text) => text.includes('"channel":"chat"'));
    expect(got(`c${GROUP}/${TOPIC}`)).toHaveLength(1);
    expect(got(`c${GROUP}/${TOPIC}`)[0]).toContain('"key":"turn"');
    expect(got(`c${GROUP}`)).toEqual([]);
    expect(got("none")).toEqual([]);
  });
});
