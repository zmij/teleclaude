import { generateKeyPairSync } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
import type { ExtensionButton } from "../../src/extension-sdk/index.js";
import {
  AppCreator,
  type AppCreatorDeps,
  CREATED_APP_PATH,
  CreateRefusal,
  type FlowState,
  NEW_APP_PATH,
  OPEN_APP_PATH,
} from "./app-create.js";

// A fake token in the shape BotFather issues; GitHub is always a fake here.
const TOKEN = "111111:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const PEM = generateKeyPairSync("rsa", { modulusLength: 2048 })
  .privateKey.export({ type: "pkcs1", format: "pem" })
  .toString();
const CLIENT_SECRET = "fake-client-secret-0123456789";
const WEBHOOK_SECRET = "fake-webhook-secret-0123456789";
const CONFIG = `# hand-written
telegram:
  alpha_bot:
    api-key: "${TOKEN}"
    owner-id: 1001
    extensions:
      github:
        repos: [zmij/one, other/two]
        token-env: GH_TOKEN
`;

interface FakeGithub {
  fetch: typeof fetch;
  requests: { url: string; method: string; auth?: string }[];
}

function fakeGithub(answers: Record<string, () => Response>): FakeGithub {
  const requests: FakeGithub["requests"] = [];
  return {
    requests,
    fetch: (async (url: URL | string, init?: RequestInit) => {
      const href = url.toString();
      const auth = (init?.headers as Record<string, string> | undefined)?.authorization;
      requests.push({ url: href, method: init?.method ?? "GET", ...(auth && { auth }) });
      const answer = answers[`${init?.method ?? "GET"} ${new URL(href).pathname}`];
      return answer === undefined ? new Response("{}", { status: 404 }) : answer();
    }) as typeof fetch,
  };
}

const conversion = () =>
  Response.json(
    {
      id: 42,
      slug: "slave",
      name: "slave",
      owner: { login: "zmij" },
      pem: PEM,
      client_id: "Iv23liFAKEFAKE",
      client_secret: CLIENT_SECRET,
      webhook_secret: WEBHOOK_SECRET,
    },
    { status: 201 },
  );

describe("AppCreator", () => {
  let dir: string;
  let configFile: string;
  let told: { text: string; buttons?: ExtensionButton[][] }[];
  let files: { file: string; caption: string }[];
  let creator: AppCreator | undefined;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-app-create-"));
    configFile = path.join(dir, "config.yaml");
    await writeFile(configFile, CONFIG, { mode: 0o600 });
    told = [];
    files = [];
  });

  afterEach(async () => {
    creator?.stop();
    creator = undefined;
    await rm(dir, { recursive: true, force: true });
  });

  function make(github: FakeGithub, more: Partial<AppCreatorDeps> = {}): AppCreator {
    const noop = () => undefined;
    creator = new AppCreator({
      log: { debug: noop, info: noop, warn: noop },
      botName: "Family <Bot>",
      config: { file: configFile, section: ["telegram", "alpha_bot"] },
      repos: () => ["zmij/one", "other/two"],
      apps: () => [],
      appUrl: (id) => (id === "board" ? "https://example.com/tlc/board/" : undefined),
      dataPath: (file) => path.join(dir, "data", file),
      owner: {
        send: async (text, buttons) => {
          told.push({ text, ...(buttons !== undefined && { buttons }) });
        },
        file: async (file, caption) => {
          files.push({ file, caption });
        },
        takeDocument: () => ({ document: new Promise(() => undefined), cancel: () => undefined }),
        url: (text, url) => ({ text, url }),
      },
      keyDir: path.join(dir, "keys"),
      fetch: github.fetch,
      hasBrowser: () => true,
      ...more,
    });
    return creator;
  }

  const endpoint = (app: AppCreator, at: string) => {
    const found = app.endpoints().find((e) => e.path === at);
    if (found === undefined) {
      throw new Error(`no endpoint ${at}`);
    }
    return (query: Record<string, string>) =>
      found.handle({
        method: "GET",
        path: at,
        query: new URLSearchParams(query),
        headers: {},
        body: Buffer.alloc(0),
      });
  };

  /** Everything the owner and the starter were told, to check no secret is in it. */
  const everythingSaid = () => JSON.stringify(told);

  it("exposed: serves the form, checks the state, exchanges the code once and writes it all", async () => {
    const github = fakeGithub({ "POST /app-manifests/the-code/conversions": conversion });
    const app = make(github, { publicUrl: "https://example.com/tlc" });
    const started = await app.start({ name: "slave", presets: ["sessions"] });
    expect(started.mode).toBe("exposed");
    const state = new URL(started.link as string).searchParams.get("state") as string;
    expect(started.link).toBe(`https://example.com/tlc${NEW_APP_PATH}?state=${state}`);

    expect((await endpoint(app, NEW_APP_PATH)({ state: "wrong" })).status).toBe(404);
    const form = await endpoint(app, NEW_APP_PATH)({ state });
    expect(form.status).toBe(200);
    expect(form.body).toContain(`action="https://github.com/settings/apps/new?state=${state}"`);
    expect(form.body).toContain(`https://example.com/tlc${CREATED_APP_PATH}`);
    expect(form.body).toContain("https://example.com/tlc/webhooks/github/slave");
    expect(form.body).toContain("<title>Family &lt;Bot&gt; - GitHub</title>");

    const back = endpoint(app, CREATED_APP_PATH);
    expect((await back({ state: "wrong", code: "the-code" })).status).toBe(400);
    expect(github.requests).toEqual([]);
    const first = back({ state, code: "the-code" });
    // The same redirect again while the first is set up (a browser's retry): told so, not refused.
    const meanwhile = await back({ state, code: "the-code" });
    expect(meanwhile.status).toBe(200);
    expect(meanwhile.body).toContain("Setting it up");
    const done = await first;
    expect(done.status).toBe(200);
    expect(done.body).not.toContain("PRIVATE KEY");
    expect(done.body).toContain("Family &lt;Bot&gt; - GitHub");
    // Used once: the same redirect again is told the App is created, and GitHub isn't asked again.
    const again = await back({ state, code: "the-code" });
    expect(again.status).toBe(200);
    expect(again.body).toContain("Created slave");
    expect(github.requests).toHaveLength(1);

    const keys = path.join(dir, "keys");
    const key = path.join(keys, "slave.pem");
    expect(await readFile(key, "utf8")).toBe(PEM);
    for (const file of [
      key,
      path.join(keys, "slave.client-secret"),
      path.join(keys, "slave.webhook-secret"),
    ]) {
      expect((await stat(file)).mode & 0o777).toBe(0o600);
    }
    expect(await readFile(path.join(keys, "slave.client-secret"), "utf8")).toBe(CLIENT_SECRET);
    const config = parse(await readFile(configFile, "utf8"));
    expect(config.telegram.alpha_bot.extensions.github.apps).toEqual([
      {
        name: "slave",
        "app-id": 42,
        key,
        // Its own secret: its deliveries are verified with it, whatever the bot-wide one is.
        "webhook-secret-file": path.join(keys, "slave.webhook-secret"),
      },
    ]);
    expect(await readFile(configFile, "utf8")).toContain("# hand-written");

    const state2 = app.state(started.flow);
    expect(state2).toMatchObject({
      status: "created",
      app: {
        name: "slave",
        slug: "slave",
        id: 42,
        keyFile: key,
        installLink: "https://github.com/apps/slave/installations/new",
        owner: "zmij",
        repos: ["zmij/one", "other/two"],
        configWritten: true,
      },
    });
    const last = told.at(-1);
    expect(last?.buttons).toEqual([
      [{ text: "Install slave", url: "https://github.com/apps/slave/installations/new" }],
    ]);
    expect(last?.text).toContain("Install it on the bot's repositories");
    expect(last?.text).toContain("zmij/one, other/two");
    expect(last?.text).toContain("other/two belong to others");
    expect(last?.text).toContain("Restart the bot's switchboard");
    for (const secret of [PEM, CLIENT_SECRET, WEBHOOK_SECRET, "PRIVATE KEY"]) {
      expect(everythingSaid()).not.toContain(secret);
      expect(JSON.stringify(state2)).not.toContain(secret);
    }
  });

  it("keeps sign-in Apps' client id and secret file in the entry", async () => {
    const github = fakeGithub({ "POST /app-manifests/c/conversions": conversion });
    const app = make(github, { publicUrl: "https://example.com/tlc" });
    const started = await app.start({
      name: "signin",
      presets: ["sign-in"],
      signInApps: ["board"],
    });
    const state = new URL(started.link as string).searchParams.get("state") as string;
    const form = await endpoint(app, NEW_APP_PATH)({ state });
    expect(form.body).toContain("board/_tc/github/callback");
    await endpoint(app, CREATED_APP_PATH)({ state, code: "c" });
    const entry = parse(await readFile(configFile, "utf8")).telegram.alpha_bot.extensions.github
      .apps[0];
    expect(entry["client-id"]).toBe("Iv23liFAKEFAKE");
    expect(entry["client-secret-file"]).toBe(path.join(dir, "keys", "slave.client-secret"));
  });

  it("gives a second App its own webhook secret's file, keeping the bot-wide one", async () => {
    await writeFile(
      configFile,
      `${CONFIG}    webhooks:\n      github:\n        secret-file: /first.webhook-secret\n`,
      { mode: 0o600 },
    );
    const github = fakeGithub({ "POST /app-manifests/c/conversions": conversion });
    const app = make(github, { publicUrl: "https://example.com/tlc" });
    const started = await app.start({ name: "second", presets: ["sessions"] });
    const state = new URL(started.link as string).searchParams.get("state") as string;
    // Its hook is its own path, not the shared one the first App's has.
    const form = await endpoint(app, NEW_APP_PATH)({ state });
    expect(form.body).toContain("https://example.com/tlc/webhooks/github/second");
    expect((await endpoint(app, CREATED_APP_PATH)({ state, code: "c" })).status).toBe(200);
    const bot = parse(await readFile(configFile, "utf8")).telegram.alpha_bot;
    expect(bot.webhooks.github["secret-file"]).toBe("/first.webhook-secret");
    expect(bot.extensions.github.apps[0]["webhook-secret-file"]).toBe(
      path.join(dir, "keys", "slave.webhook-secret"),
    );
    expect(told.at(-1)?.text).toContain("its deliveries come to its own path");
    expect(everythingSaid()).not.toContain(WEBHOOK_SECRET);
  });

  it("says so when GitHub's answer has no webhook secret though the webhook was on", async () => {
    const { webhook_secret: _none, ...rest } = (await conversion().json()) as Record<
      string,
      unknown
    >;
    const github = fakeGithub({
      "POST /app-manifests/c/conversions": () => Response.json(rest, { status: 201 }),
    });
    const app = make(github, { publicUrl: "https://example.com/tlc" });
    const started = await app.start({ name: "slave", presets: ["sessions"] });
    const state = new URL(started.link as string).searchParams.get("state") as string;
    await endpoint(app, CREATED_APP_PATH)({ state, code: "c" });
    expect(existsSync(path.join(dir, "keys", "slave.webhook-secret"))).toBe(false);
    const entry = parse(await readFile(configFile, "utf8")).telegram.alpha_bot.extensions.github
      .apps[0];
    expect(entry["webhook-secret-file"]).toBeUndefined();
    expect(told.at(-1)?.text).toContain("GitHub's answer has no webhook secret");
  });

  it("says nothing of a webhook the owner turned off, and logs the form's choices", async () => {
    const { webhook_secret: _none, ...rest } = (await conversion().json()) as Record<
      string,
      unknown
    >;
    const github = fakeGithub({
      "POST /app-manifests/c/conversions": () => Response.json(rest, { status: 201 }),
    });
    const logged: { event: string; attributes?: unknown }[] = [];
    const noop = () => undefined;
    const app = make(github, {
      publicUrl: "https://example.com/tlc",
      log: {
        debug: noop,
        info: (event, _message, attributes) => logged.push({ event, attributes }),
        warn: noop,
      },
    });
    const started = await app.start({
      name: "slave",
      presets: ["sessions", "sign-in"],
      webhook: false,
      org: "some-org",
      binding: { kind: "role", role: "coder" },
      repos: ["zmij/one", "other/two"],
    });
    const state = new URL(started.link as string).searchParams.get("state") as string;
    const form = await endpoint(app, NEW_APP_PATH)({ state });
    expect(form.body).not.toContain("/webhooks/github");
    await endpoint(app, CREATED_APP_PATH)({ state, code: "c" });
    expect(told.at(-1)?.text).not.toContain("webhook");
    expect(logged.find((entry) => entry.event === "github.app_create.started")?.attributes).toEqual(
      {
        flow: started.flow,
        mode: "exposed",
        app: "slave",
        webhook: false,
        purpose: "sessions,sign-in",
        for: "role",
        owner: "org",
        repos: 2,
      },
    );
  });

  it("never overwrites a key file: a taken name gets the App's id", async () => {
    const github = fakeGithub({ "POST /app-manifests/c/conversions": conversion });
    const app = make(github, { publicUrl: "https://example.com/tlc" });
    const { mkdir } = await import("node:fs/promises");
    await mkdir(path.join(dir, "keys"));
    await writeFile(path.join(dir, "keys", "slave.pem"), "older key");
    const started = await app.start({ name: "slave", presets: [] });
    const state = new URL(started.link as string).searchParams.get("state") as string;
    await endpoint(app, CREATED_APP_PATH)({ state, code: "c" });
    expect(await readFile(path.join(dir, "keys", "slave.pem"), "utf8")).toBe("older key");
    expect(await readFile(path.join(dir, "keys", "slave-42.pem"), "utf8")).toBe(PEM);
  });

  it("refuses a name the bot's config already has, and a bad name", async () => {
    await writeFile(
      configFile,
      CONFIG.replace(
        "        token-env: GH_TOKEN\n",
        "        token-env: GH_TOKEN\n        apps:\n          - name: slave\n            app-id: 1\n            key: ~/k.pem\n",
      ),
    );
    const app = make(fakeGithub({}), { publicUrl: "https://example.com/tlc" });
    await expect(app.start({ name: "slave", presets: [] })).rejects.toThrow(
      /already has a GitHub App named slave/,
    );
    await expect(app.start({ name: "Not OK", presets: [] })).rejects.toThrow(CreateRefusal);
    await expect(app.start({ name: "x", presets: ["admin"] })).rejects.toThrow(/no preset/);
  });

  it("picks the best mode, and refuses exposed without a public URL", async () => {
    expect(make(fakeGithub({}), { publicUrl: "https://e.com/x" }).modeFor(undefined)).toBe(
      "exposed",
    );
    expect(make(fakeGithub({}), { hasBrowser: () => true }).modeFor(undefined)).toBe("local");
    expect(make(fakeGithub({}), { hasBrowser: () => false }).modeFor(undefined)).toBe("manual");
    await expect(
      make(fakeGithub({})).start({ name: "x", presets: [], mode: "exposed" }),
    ).rejects.toThrow(/public-url/);
  });

  it("local: writes the form file and takes the redirect on a one-shot 127.0.0.1 listener", async () => {
    const github = fakeGithub({ "POST /app-manifests/local-code/conversions": conversion });
    const app = make(github);
    const started = await app.start({ name: "slave", presets: [] });
    expect(started.mode).toBe("local");
    const form = await readFile(started.file as string, "utf8");
    expect((await stat(started.file as string)).mode & 0o777).toBe(0o600);
    expect(fileURLToPath(started.link as string)).toBe(started.file);
    const port = /127\.0\.0\.1:(\d+)/.exec(form.replaceAll("\\/", "/"))?.[1];
    expect(port).toBeDefined();
    const state = /state=([A-Za-z0-9_-]+)/.exec(form)?.[1] as string;
    const base = `http://127.0.0.1:${port}/created`;
    expect((await fetch(`${base}?state=wrong&code=local-code`)).status).toBe(400);
    const done = await fetch(`${base}?state=${state}&code=local-code`);
    expect(done.status).toBe(200);
    expect(app.state(started.flow)?.status).toBe("created");
    // Closed after use, and the form's file is gone.
    await expect(fetch(`${base}?state=${state}&code=local-code`)).rejects.toThrow();
    await vi.waitFor(() => expect(existsSync(started.file as string)).toBe(false), {
      timeout: 5000,
    });
  });

  it("local: times out, closing the listener", async () => {
    const app = make(fakeGithub({}), { flowMs: 100 });
    const started = await app.start({ name: "slave", presets: [] });
    const form = await readFile(started.file as string, "utf8");
    const port = /127\.0\.0\.1:(\d+)/.exec(form.replaceAll("\\/", "/"))?.[1];
    await vi.waitFor(() => expect(app.state(started.flow)).toEqual({ status: "expired" }), {
      timeout: 5000,
    });
    await expect(fetch(`http://127.0.0.1:${port}/created?state=x&code=y`)).rejects.toThrow();
  });

  it("manual: sends the form, takes the key the owner sends with the App's id, and checks it with GitHub", async () => {
    let give: (taken: { bytes: Buffer; caption?: string; deleted: boolean }) => void = () => {};
    const github = fakeGithub({
      "GET /app": () =>
        Response.json({ id: 42, slug: "slave", name: "slave", owner: { login: "zmij" } }),
    });
    const app = make(github, {
      hasBrowser: () => false,
      owner: {
        send: async (text, buttons) => {
          told.push({ text, ...(buttons !== undefined && { buttons }) });
        },
        file: async (file, caption) => {
          files.push({ file, caption });
        },
        takeDocument: (claim) => {
          expect(claim.accepts("slave.2026-12-15.private-key.pem")).toBe(true);
          expect(claim.accepts("notes.txt")).toBe(false);
          return {
            document: new Promise((resolve) => {
              give = resolve;
            }),
            cancel: () => undefined,
          };
        },
        url: (text, url) => ({ text, url }),
      },
    });
    const started = await app.start({ name: "slave", presets: [] });
    expect(started.mode).toBe("manual");
    await vi.waitFor(() => expect(files[0]?.file).toBe(started.file), { timeout: 5000 });
    await vi.waitFor(() => expect(told[0]?.text).toContain("poor way"), { timeout: 5000 });
    give({ bytes: Buffer.from(PEM), caption: " 42 ", deleted: true });
    // The key is written and checked with GitHub after this: wait for it, with a wide margin.
    await vi.waitFor(() => expect(app.state(started.flow)?.status).toBe("created"), {
      timeout: 5000,
    });
    expect(github.requests[0]?.auth).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
    expect(await readFile(path.join(dir, "keys", "slave.pem"), "utf8")).toBe(PEM);
    expect(everythingSaid()).not.toContain("PRIVATE KEY");
  });

  it("manual: a key without the App's id fails, and an undeleted message is pointed out", async () => {
    const app = make(fakeGithub({}), {
      hasBrowser: () => false,
      owner: {
        send: async (text) => {
          told.push({ text });
        },
        file: async () => undefined,
        takeDocument: () => ({
          document: Promise.resolve({ bytes: Buffer.from(PEM), deleted: false }),
          cancel: () => undefined,
        }),
        url: (text, url) => ({ text, url }),
      },
    });
    const started = await app.start({ name: "slave", presets: [] });
    await vi.waitFor(() => expect(app.state(started.flow)?.status).toBe("failed"), {
      timeout: 5000,
    });
    expect(told.map((t) => t.text).join("\n")).toContain("delete it yourself");
    expect(existsSync(path.join(dir, "keys", "slave.pem"))).toBe(false);
  });

  it("reports GitHub refusing the code, and changes nothing", async () => {
    const app = make(fakeGithub({}), { publicUrl: "https://example.com/tlc" });
    const started = await app.start({ name: "slave", presets: [] });
    const state = new URL(started.link as string).searchParams.get("state") as string;
    expect((await endpoint(app, CREATED_APP_PATH)({ state, code: "old" })).status).toBe(500);
    expect(app.state(started.flow)).toEqual({
      status: "failed",
      error: "GitHub didn't take the code (used already, or over an hour old)",
    });
    expect(await readFile(configFile, "utf8")).toBe(CONFIG);
  });

  it("tells a watcher instead of the owner, notices another account, and writes the binding", async () => {
    await writeFile(configFile, CONFIG);
    const github = fakeGithub({
      "POST /app-manifests/c/conversions": () =>
        Response.json(
          {
            id: 42,
            slug: "slave",
            name: "slave",
            owner: { login: "someone-else", id: 555 },
            pem: PEM,
          },
          { status: 201 },
        ),
    });
    const ids: Record<string, number> = { "zmij/one": 11 };
    const app = make(github, {
      publicUrl: "https://example.com/tlc",
      repoId: async (repo) => ids[repo],
    });
    const seen: FlowState[] = [];
    const started = await app.start(
      {
        name: "slave",
        presets: ["sessions"],
        expectedOwner: "zmij",
        binding: { kind: "role", role: "playground", create: true },
        repos: ["zmij/one", "zmij/two"],
      },
      {
        watch: (state) => {
          seen.push(state);
          return true;
        },
      },
    );
    expect(started.openPage).toMatch(
      new RegExp(`^https://example.com/tlc${OPEN_APP_PATH}\\?state=`),
    );
    const state = new URL(started.link as string).searchParams.get("state") as string;
    // The opener page opens GitHub in the system browser, and the flow notes it was opened.
    const opener = await endpoint(app, OPEN_APP_PATH)({ state });
    expect(opener.body).toContain("Telegram.WebApp");
    expect(opener.body).toContain("openLink(link)");
    expect(opener.body).toContain("<span>Family &lt;Bot&gt; - GitHub</span>");
    expect(seen.at(-1)).toMatchObject({ status: "waiting", opened: true });
    await endpoint(app, CREATED_APP_PATH)({ state, code: "c" });
    // The owner got no message of the flow's own: the watcher shows it.
    expect(told).toEqual([]);
    const created = app.state(started.flow);
    expect(created).toMatchObject({
      status: "created",
      app: {
        owner: "someone-else",
        expectedOwner: "zmij",
        installLink:
          "https://github.com/apps/slave/installations/new/permissions?suggested_target_id=555&repository_ids%5B%5D=11",
        unselected: ["zmij/two"],
      },
    });
    const lines = created?.status === "created" ? created.app.lines.join("\n") : "";
    expect(lines).toContain("GitHub made it for someone-else, not zmij");
    expect(lines).toContain("It is kept");
    expect(lines).toContain("as the github-app of the role playground");
    expect(lines).toContain("Tick these on GitHub's install page yourself: zmij/two");
    const bot = parse(await readFile(configFile, "utf8")).telegram.alpha_bot;
    // A new role, bound to the App; the repositories are the bot's.
    expect(bot.roles.playground).toEqual({ dispatch: "first-available", "github-app": "slave" });
    expect(bot.extensions.github.repos).toEqual(["zmij/one", "other/two", "zmij/two"]);
  });

  it("checks the installation with the App's JWT, and takes the installation webhook", async () => {
    const github = fakeGithub({
      "POST /app-manifests/c/conversions": () =>
        Response.json(
          { id: 42, slug: "slave", owner: { login: "zmij", id: 9 }, pem: PEM },
          { status: 201 },
        ),
      "GET /app": () => Response.json({ id: 42, slug: "slave", owner: { login: "zmij" } }),
      "GET /app/installations": () =>
        Response.json([
          { id: 7, account: { login: "zmij" }, repository_selection: "selected", app_id: 42 },
        ]),
      "POST /app/installations/7/access_tokens": () =>
        Response.json({ token: "ghs_fake" }, { status: 201 }),
      "GET /installation/repositories": () =>
        Response.json({ repositories: [{ full_name: "zmij/one" }] }),
    });
    const reloads: number[] = [];
    const minted: string[] = [];
    const app = make(github, {
      publicUrl: "https://example.com/tlc",
      // The bot reads its config again and takes the App: no restart.
      reload: async () => {
        reloads.push(1);
        return { unchanged: false, applied: ["extensions.github"], restart: ["quiet-notices"] };
      },
      sessionToken: async (name, repo) => {
        minted.push(`${name} ${repo}`);
      },
    });
    const seen: FlowState[] = [];
    const started = await app.start(
      { name: "slave", presets: [], repos: ["zmij/one", "zmij/two"] },
      {
        watch: (state) => {
          seen.push(state);
          return true;
        },
      },
    );
    const state = new URL(started.link as string).searchParams.get("state") as string;
    await endpoint(app, CREATED_APP_PATH)({ state, code: "c" });
    expect(reloads).toEqual([1]);
    expect(seen.find((s) => s.status === "created")).toMatchObject({
      app: { loaded: { live: true, restart: [] } },
    });
    expect(told).toEqual([]);
    const install = await app.checkInstallation(started.flow);
    expect(install).toEqual({
      installations: [{ id: 7, account: "zmij", repos: ["zmij/one"] }],
      missing: ["zmij/two"],
      checks: [
        { ok: true, line: "GitHub knows the App: slave (id 42), owned by zmij." },
        { ok: true, line: "Installed on zmij (1 repository)." },
        {
          ok: false,
          line: "It doesn't reach zmij/two (it reaches zmij/one): add them to the installation on GitHub.",
        },
        { ok: true, line: "The bot mints its tokens for sessions (on zmij/one)." },
      ],
    });
    expect(minted.at(-1)).toBe("slave zmij/one");
    // Nothing that writes: reads, and installation tokens (which GitHub mints on a POST).
    expect(
      github.requests
        .filter((r) => r.method !== "GET")
        .map((r) => new URL(r.url).pathname)
        .filter((at) => !at.startsWith("/app-manifests/")),
    ).toEqual(expect.arrayContaining(["/app/installations/7/access_tokens"]));
    expect(
      github.requests.every(
        (r) =>
          r.method === "GET" ||
          r.url.includes("/access_tokens") ||
          r.url.includes("/app-manifests/"),
      ),
    ).toBe(true);
    const calls = github.requests.map(
      (request) => `${request.method} ${new URL(request.url).pathname}`,
    );
    expect(calls).toContain("GET /app/installations");
    expect(github.requests.find((r) => r.url.includes("/app/installations?"))?.auth).toMatch(
      /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/,
    );
    expect(github.requests.find((r) => r.url.includes("/installation/repositories"))?.auth).toBe(
      "Bearer ghs_fake",
    );
    // GitHub's webhook says it was added to the other one too.
    app.installationEvent("installation_repositories", {
      action: "added",
      installation: {
        id: 7,
        app_id: 42,
        account: { login: "zmij" },
        repository_selection: "selected",
      },
      repositories_added: [{ full_name: "zmij/two" }],
    });
    expect(seen.at(-1)).toMatchObject({
      status: "created",
      app: { install: { missing: [], installations: [{ repos: ["zmij/one", "zmij/two"] }] } },
    });
    // Another App's installation is none of this flow's.
    app.installationEvent("installation", {
      action: "created",
      installation: { id: 8, app_id: 99, account: { login: "x" }, repository_selection: "all" },
    });
    expect(seen.at(-1)).toMatchObject({ app: { install: { installations: [{ id: 7 }] } } });
  });

  describe("the read-only checks", () => {
    async function created(
      answers: Record<string, () => Response>,
      more: Partial<AppCreatorDeps> = {},
    ) {
      const github = fakeGithub({
        "POST /app-manifests/c/conversions": () =>
          Response.json(
            { id: 42, slug: "slave", owner: { login: "zmij", id: 9 }, pem: PEM },
            { status: 201 },
          ),
        ...answers,
      });
      const app = make(github, { publicUrl: "https://example.com/tlc", ...more });
      const started = await app.start(
        { name: "slave", presets: [], repos: ["zmij/one"] },
        { watch: () => true },
      );
      const state = new URL(started.link as string).searchParams.get("state") as string;
      await endpoint(app, CREATED_APP_PATH)({ state, code: "c" });
      return { app, flow: started.flow, github };
    }
    const knownApp = () => Response.json({ id: 42, slug: "slave", owner: { login: "zmij" } });

    it("pass when the App is installed on every repository asked for", async () => {
      const { app, flow } = await created({
        "GET /app": knownApp,
        "GET /app/installations": () =>
          Response.json([{ id: 7, account: { login: "zmij" }, repository_selection: "all" }]),
        "POST /app/installations/7/access_tokens": () =>
          Response.json({ token: "ghs_fake" }, { status: 201 }),
        "GET /installation/repositories": () =>
          Response.json({ repositories: [{ full_name: "zmij/one" }, { full_name: "zmij/x" }] }),
      });
      const install = await app.checkInstallation(flow);
      expect(install.checks).toEqual([
        { ok: true, line: "GitHub knows the App: slave (id 42), owned by zmij." },
        { ok: true, line: "Installed on zmij (all its repositories)." },
        { ok: true, line: "It reaches the repositories asked for: zmij/one." },
      ]);
      expect(install.missing).toEqual([]);
    });

    it("say when the App isn't installed", async () => {
      const { app, flow } = await created({
        "GET /app": knownApp,
        "GET /app/installations": () => Response.json([]),
      });
      const install = await app.checkInstallation(flow);
      expect(install.checks).toEqual([
        { ok: true, line: "GitHub knows the App: slave (id 42), owned by zmij." },
        { ok: false, line: "Not installed yet: install it, then press Done." },
      ]);
    });

    it("show GitHub's reasons when it refuses", async () => {
      const { app, flow } = await created({
        "GET /app": () => Response.json({ message: "Bad credentials" }, { status: 401 }),
        "GET /app/installations": () =>
          Response.json([{ id: 7, account: { login: "zmij" }, repository_selection: "selected" }]),
        "POST /app/installations/7/access_tokens": () =>
          Response.json({ message: "Resource not accessible" }, { status: 403 }),
      });
      const install = await app.checkInstallation(flow);
      expect(install.checks).toEqual([
        {
          ok: false,
          line: "The App (GET /app): GitHub refused the key for that App ID (401): check the ID and the key.",
        },
        {
          ok: false,
          line: "Its repositories on zmij: GitHub answered 403: Resource not accessible.",
        },
        { ok: true, line: "Installed on zmij (0 repositories)." },
      ]);
    });

    it("show GitHub's reason when it can't list the installations", async () => {
      const listing = await created({
        "GET /app": () => Response.json({ id: 41, slug: "other", owner: { login: "zmij" } }),
        "GET /app/installations": () => Response.json({ message: "Server Error" }, { status: 500 }),
      });
      const failed = await listing.app.checkInstallation(listing.flow);
      expect(failed.listed).toBe(false);
      expect(failed.checks).toEqual([
        {
          ok: false,
          line: "GitHub's App doesn't match: its id is 41, not 42; its slug is other, not slave.",
        },
        {
          ok: false,
          line: "Its installations (GET /app/installations): GitHub answered 500: Server Error.",
        },
      ]);
    });

    it("say so when the bot couldn't take the App without a restart", async () => {
      const { app, flow } = await created(
        { "GET /app": knownApp, "GET /app/installations": () => Response.json([]) },
        {
          reload: async () => ({
            unchanged: false,
            applied: [],
            restart: ["roles (a role changed in more than its settings or github-app)"],
          }),
        },
      );
      const state = app.state(flow);
      expect(state).toMatchObject({
        status: "created",
        app: { loaded: { live: false, restart: [expect.stringContaining("roles")] } },
      });
      expect(state?.status === "created" && state.app.lines.join("\n")).toContain(
        "Restart the bot's switchboard to load it (roles",
      );
    });
  });

  it("cancels a waiting flow, and messages the owner once the watcher is gone", async () => {
    const github = fakeGithub({ "POST /app-manifests/c/conversions": conversion });
    const app = make(github, { publicUrl: "https://example.com/tlc" });
    const first = await app.start({ name: "one", presets: [] }, { watch: () => true });
    app.cancel(first.flow);
    expect(app.state(first.flow)).toEqual({ status: "cancelled" });
    const state1 = new URL(first.link as string).searchParams.get("state") as string;
    expect((await endpoint(app, CREATED_APP_PATH)({ state: state1, code: "c" })).status).toBe(400);
    const second = await app.start({ name: "two", presets: [] }, { watch: () => false });
    const state2 = new URL(second.link as string).searchParams.get("state") as string;
    await endpoint(app, CREATED_APP_PATH)({ state: state2, code: "c" });
    expect(told.at(-1)?.text).toContain("Created the GitHub App two");
  });

  it("exposed: gives the link in the text, and sends it to the owner when nobody watches", async () => {
    const app = make(fakeGithub({}), { publicUrl: "https://example.com/tlc" });
    const watched = await app.start({ name: "one", presets: [] }, { watch: () => true });
    expect(watched.text).toContain(watched.link as string);
    expect(watched.toldOwner).toBeUndefined();
    expect(told).toEqual([]);

    const started = await app.start({ name: "two", presets: [] });
    expect(started.text).toContain(started.link as string);
    expect(started.toldOwner).toBe(true);
    expect(told).toHaveLength(1);
    expect(told[0]?.text).toContain(started.link as string);
    expect(told[0]?.buttons).toEqual([[{ text: "🌐 Open GitHub", url: started.openPage }]]);
    // Asked again while it waits: the same link; once it ends, none.
    expect(app.waiting(started.flow)?.link).toBe(started.link);
    expect(app.cancel(started.flow, "tool")).toBe(true);
    expect(app.waiting(started.flow)).toBeUndefined();
    expect(app.cancel(started.flow, "tool")).toBe(false);
  });

  it("refuses a second flow of the same name, unless it replaces the waiting one", async () => {
    const app = make(fakeGithub({}), { publicUrl: "https://example.com/tlc" });
    const seen: FlowState[] = [];
    const first = await app.start(
      { name: "slave", presets: [] },
      {
        watch: (state) => {
          seen.push(state);
          return true;
        },
      },
    );
    await expect(app.start({ name: "slave", presets: [] })).rejects.toThrow(
      new RegExp(`being created already \\(flow ${first.flow}\\)`),
    );
    // A refused replacement (a bad preset) leaves the waiting flow alone.
    await expect(
      app.start({ name: "slave", presets: ["admin"] }, { replace: true }),
    ).rejects.toThrow(/no preset/);
    expect(app.state(first.flow)?.status).toBe("waiting");

    const second = await app.start(
      { name: "slave", presets: [] },
      { watch: () => true, replace: true },
    );
    expect(second.replaced).toBe(first.flow);
    expect(app.state(first.flow)).toEqual({ status: "cancelled" });
    expect(seen.at(-1)).toEqual({ status: "cancelled" });
    // The old one-shot link is dead; the new one works.
    const state1 = new URL(first.link as string).searchParams.get("state") as string;
    expect((await endpoint(app, NEW_APP_PATH)({ state: state1 })).status).toBe(404);
    expect((await endpoint(app, OPEN_APP_PATH)({ state: state1 })).status).toBe(404);
    const state2 = new URL(second.link as string).searchParams.get("state") as string;
    expect((await endpoint(app, NEW_APP_PATH)({ state: state2 })).status).toBe(200);
  });
});
