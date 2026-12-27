import { createPublicKey, createVerify, generateKeyPairSync, type KeyObject } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ButtonAnswer,
  Caller,
  ExtensionButton,
  ExtensionDefinition,
  ReloadOutcome,
} from "../../src/extension-sdk/index.js";
import { parseConfig } from "../../src/shared/config.js";
import type { OneShotLinkSpec } from "../../src/shared/one-shot-links.js";
import { Logger } from "../../src/shared/telemetry/logger.js";
import { EventRouter } from "../../src/switchboard/event-router.js";
import { ExtensionHost } from "../../src/switchboard/extensions.js";
import { MessageStore } from "../../src/switchboard/store.js";
import { lookupPublicApp, parseAppRef } from "./app-existing.js";
import { parseAppCommand } from "./app-form.js";
import { githubExtension } from "./index.js";

describe("parseAppRef", () => {
  it("takes an ID, a name and every kind of link to an App", () => {
    expect(parseAppRef("123456")).toEqual({ kind: "id", id: 123456 });
    expect(parseAppRef(" my-app ")).toEqual({ kind: "slug", slug: "my-app" });
    expect(parseAppRef("My App")).toEqual({ kind: "slug", slug: "my-app" });
    for (const link of [
      "https://github.com/apps/my-app",
      "github.com/apps/my-app",
      "https://www.github.com/apps/My-App/installations/new",
      "https://github.com/settings/apps/my-app",
      "https://github.com/settings/apps/my-app/permissions?x=1#top",
      "https://github.com/organizations/some-org/settings/apps/my-app",
      "http://github.com/apps/my-app/",
    ]) {
      expect(parseAppRef(link), link).toEqual({ kind: "slug", slug: "my-app" });
    }
  });

  it("refuses hostile and wrong input", () => {
    for (const bad of [
      "",
      "   ",
      "0",
      "99999999999999999",
      "https://evil.com/apps/my-app",
      "https://github.com.evil.com/apps/my-app",
      "https://evil.com/github.com/apps/my-app",
      "https://user:pw@github.com/apps/my-app",
      "https://github.com:8443/apps/my-app",
      "javascript:alert(1)",
      "file:///apps/my-app",
      "ftp://github.com/apps/my-app",
      "https://github.com/apps",
      "https://github.com/settings/apps",
      "https://github.com/apps/..%2F..%2Fetc",
      "https://github.com/apps/%E0%A4%A",
      "https://github.com/apps/my_app",
      "https://github.com/organizations/bad_org!/settings/apps/my-app",
      "https://github.com/zmij/teleclaude",
      "https://github.com/apps/my-app\nhttps://evil.com",
      "приложение",
      "---",
      `https://github.com/apps/${"a".repeat(400)}`,
      "a".repeat(301),
    ]) {
      expect(typeof parseAppRef(bad), JSON.stringify(bad)).toBe("string");
    }
  });
});

describe("lookupPublicApp", () => {
  it("asks GitHub without auth, and says when there is no such public App", async () => {
    const asked: { url: string; auth?: string }[] = [];
    const fetchFake = (async (input: URL | string, init?: RequestInit) => {
      const url = new URL(String(input));
      asked.push({
        url: url.href,
        ...(((init?.headers ?? {}) as Record<string, string>).authorization !== undefined && {
          auth: "set",
        }),
      });
      if (url.pathname === "/apps/my-app") {
        return Response.json({ id: 42, slug: "my-app", name: "My App", owner: { login: "zmij" } });
      }
      if (url.pathname === "/apps/odd") {
        return Response.json({ id: "42", slug: "../x" });
      }
      return new Response("{}", { status: 404 });
    }) as typeof fetch;
    expect(await lookupPublicApp("my-app", fetchFake)).toEqual({
      id: 42,
      slug: "my-app",
      name: "My App",
      owner: "zmij",
    });
    expect(asked).toEqual([{ url: "https://api.github.com/apps/my-app" }]);
    await expect(lookupPublicApp("hidden", fetchFake)).rejects.toThrow(/give its ID/);
    await expect(lookupPublicApp("odd", fetchFake)).rejects.toThrow(/no App/);
    await expect(lookupPublicApp("../x", fetchFake)).rejects.toThrow(/name/);
  });
});

describe("parseAppCommand use:", () => {
  it("takes the App to use", () => {
    expect(parseAppCommand("use:https://github.com/apps/my-app")).toMatchObject({
      use: "https://github.com/apps/my-app",
      notes: [],
    });
  });
});

// A fake token in the shape BotFather issues; GitHub is a fake that checks JWTs with the Apps' keys.
const BOT_TOKEN = "111111:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const OWNER_ID = 1001;
const OWNER: Caller = { identity: "id-1", roles: [], owner: true, maySendTo: () => true };
const CONFIG = (github: string) => `telegram:
  alpha_bot:
    api-key: "${BOT_TOKEN}"
    owner-id: ${OWNER_ID}
    extensions:
      github:
${github}
`;

interface FakeApp {
  id: number;
  slug: string;
  name: string;
  owner: string;
  public: boolean;
  key: KeyObject;
  pem: string;
}

function makeApp(id: number, slug: string, isPublic: boolean): FakeApp {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return {
    id,
    slug,
    name: slug === "my-app" ? "My App" : slug,
    owner: "zmij",
    public: isPublic,
    key: createPublicKey(privateKey),
    pem: privateKey.export({ type: "pkcs8", format: "pem" }) as string,
  };
}

describe("using an existing GitHub App, through the extension host", () => {
  let mine: FakeApp;
  let other: FakeApp;
  let hidden: FakeApp;
  let dir: string;
  let store: MessageStore;
  let logs: string[];
  let toOwner: { text: string; buttons?: ExtensionButton[][] }[];
  const hosts: ExtensionHost[] = [];

  beforeAll(() => {
    mine = makeApp(4242, "my-app", true);
    other = makeApp(777, "other-app", true);
    hidden = makeApp(9001, "hidden-app", false);
  });

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-app-existing-"));
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    logs = [];
    toOwner = [];
  });

  afterEach(async () => {
    for (const host of hosts.splice(0)) {
      await host.stop();
    }
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  /** The App a JWT is of, when the key that signed it is that App's. */
  function appOf(auth: string): FakeApp | undefined {
    const jwt = auth.replace(/^Bearer /, "");
    const [head, body, signature] = jwt.split(".");
    if (head === undefined || body === undefined || signature === undefined) {
      return undefined;
    }
    const iss = (JSON.parse(Buffer.from(body, "base64url").toString()) as { iss?: unknown }).iss;
    const app = [mine, other, hidden].find((candidate) => String(candidate.id) === iss);
    const valid =
      app !== undefined &&
      createVerify("RSA-SHA256")
        .update(`${head}.${body}`)
        .verify(app.key, Buffer.from(signature, "base64url"));
    return valid ? app : undefined;
  }

  async function start(github: string) {
    const file = path.join(dir, "config.yaml");
    await writeFile(file, CONFIG(github), { mode: 0o600 });
    const keyDir = path.join(dir, "keys");
    const secrets = path.join(dir, "secrets");
    const links: {
      spec: OneShotLinkSpec;
      identity: string | undefined;
      received: (path: string) => void | Promise<void>;
    }[] = [];
    const fetchFake = (async (input: URL | string, init?: RequestInit) => {
      const url = new URL(String(input));
      const auth = ((init?.headers ?? {}) as Record<string, string>).authorization ?? "";
      const publicApp = /^\/apps\/([a-z0-9-]+)$/.exec(url.pathname);
      if (publicApp !== null) {
        const app = [mine, other, hidden].find(
          (candidate) => candidate.public && candidate.slug === publicApp[1],
        );
        return app === undefined
          ? new Response('{"message":"Not Found"}', { status: 404 })
          : Response.json({
              id: app.id,
              slug: app.slug,
              name: app.name,
              owner: { login: app.owner },
            });
      }
      const signed = appOf(auth);
      if (url.pathname === "/app") {
        return signed === undefined
          ? new Response('{"message":"A JSON web token could not be decoded"}', { status: 401 })
          : Response.json({
              id: signed.id,
              slug: signed.slug,
              name: signed.name,
              owner: { login: signed.owner },
            });
      }
      if (url.pathname === "/repos/zmij/one/installation" && signed === mine) {
        return Response.json({ id: 55, account: { login: "zmij" } });
      }
      if (url.pathname === "/app/installations/55/access_tokens" && signed === mine) {
        return Response.json({
          token: "ghs_fake_installation_token",
          expires_at: new Date(Date.now() + 3_600_000).toISOString(),
          permissions: { contents: "write" },
        });
      }
      return new Response("{}", { status: 404 });
    }) as typeof fetch;
    const events = new Logger({
      level: "debug",
      sinks: [(record) => logs.push(JSON.stringify(record))],
    });
    const router = new EventRouter({
      store: store.watch,
      events,
      toSession: () => true,
      staleAfterMs: () => 0,
      post: async () => {},
      now: () => Date.now(),
    });
    const definition = githubExtension({ fetch: fetchFake, keyDir, hasBrowser: () => false });
    const sectionsOf = (text: string) =>
      (parseConfig(text, file).bots.get("alpha_bot")?.extensions ?? []).filter(
        (section) => section.name === "github",
      );
    let host: ExtensionHost;
    const reloadConfig = async (): Promise<ReloadOutcome> => {
      const sections = sectionsOf(await readFile(file, "utf8"));
      host.checkSections(sections);
      const outcome = await host.applySections(sections);
      return { unchanged: outcome.applied.length === 0, ...outcome };
    };
    host = new ExtensionHost({
      bot: {
        name: "alpha_bot",
        ownerId: OWNER_ID,
        fileKey: "alpha_bot",
        config: { file, section: ["telegram", "alpha_bot"] },
      },
      sections: sectionsOf(CONFIG(github)),
      load: async () => definition as unknown as ExtensionDefinition,
      events,
      dataDir: dir,
      router,
      telegram: {
        send: async (chatId, text, options) => {
          if (chatId === OWNER_ID) {
            toOwner.push({
              text,
              ...(options.buttons !== undefined && { buttons: options.buttons }),
            });
          }
          return [1];
        },
      },
      reloadConfig,
      secretLink: async (spec, identity, received) => {
        links.push({ spec, identity, received });
        return { summary: `Sent the owner a secret link for ${spec.label}.`, expiresAt: 0 };
      },
    });
    hosts.push(host);
    await host.start();
    /** Presses the last question's button ("Use it" or "No") as `userId`. */
    const press = async (which: "y" | "n", userId = OWNER_ID): Promise<ButtonAnswer> => {
      const question = toOwner.findLast((message) => message.buttons !== undefined);
      const data = question?.buttons
        ?.flat()
        .map((button) => ("data" in button ? button.data : undefined))
        .find((value) => value?.endsWith(`:${which}`));
      if (data === undefined) {
        throw new Error("no question");
      }
      let edited: unknown;
      await host.onPress(
        data,
        { chatId: OWNER_ID, messageId: 9, user: { id: userId } },
        async () => {},
        undefined,
        async (change) => {
          edited = change;
        },
      );
      return { edit: edited } as ButtonAnswer;
    };
    /** The owner picks a key file on the link's page: written as the switchboard writes it. */
    const pick = async (pem: string) => {
      const link = links.at(-1);
      if (link === undefined) {
        throw new Error("no link");
      }
      await mkdir(secrets, { recursive: true, mode: 0o700 });
      const target = path.join(secrets, String(link.spec.target));
      await writeFile(target, pem, { mode: 0o600 });
      await link.received(target);
      return target;
    };
    return { host, links, press, pick, file, keyDir, secrets };
  }

  it("looks the App up, asks the owner, takes its key by a link, and the bot uses it at once", async () => {
    const { host, links, press, pick, file, keyDir, secrets } = await start(
      "        repos: [zmij/one]",
    );
    const before = await host.callTool("github_token", { repo: "zmij/one" }, OWNER);
    expect(before.text).toMatch(/^no GitHub access yet/);

    const asked = await host.callTool(
      "github_app_use",
      { app: "https://github.com/settings/apps/my-app" },
      OWNER,
    );
    expect(asked.error).toBeUndefined();
    expect(asked.text).toMatch(
      /Asked the owner in Telegram to confirm My App \(my-app, ID 4242\) by zmij/,
    );
    expect(asked.data).toMatchObject({ id: 4242, slug: "my-app", owner: "zmij" });
    expect(toOwner.at(-1)?.text).toMatch(/^Use My App \(my-app, ID 4242\) by zmij/);
    expect(links).toHaveLength(0);

    await press("y");
    expect(links).toHaveLength(1);
    expect(links[0]?.spec).toMatchObject({
      kind: "secret",
      label: "GitHub App my-app: private key",
    });
    expect(String(links[0]?.spec.target)).toMatch(/^github-app-key-[0-9a-f]{12}$/);
    // The key's path goes to no session.
    expect(links[0]?.identity).toBeUndefined();

    const temp = await pick(mine.pem);
    await vi.waitFor(() => expect(toOwner.at(-1)?.text).toMatch(/is the bot's now/));
    const told = toOwner.at(-1)?.text ?? "";
    expect(told).toMatch(/uses it now, without a restart/);
    // The secret link's file is gone; the key is beside the config, 0600, as <slug>.pem.
    await expect(stat(temp)).rejects.toThrow();
    expect(await readdir(secrets)).toEqual([]);
    const keyFile = path.join(keyDir, "my-app.pem");
    expect(await readFile(keyFile, "utf8")).toBe(mine.pem);
    expect((await stat(keyFile)).mode & 0o777).toBe(0o600);
    const config = await readFile(file, "utf8");
    expect(config).toMatch(/name: my-app/);
    expect(config).toMatch(/app-id: 4242/);
    expect(config).toContain(`key: ${keyFile}`);

    // The reload gave access: sessions get the App's tokens.
    const after = await host.callTool("github_token", { repo: "zmij/one" }, OWNER);
    expect(after.error).toBeUndefined();
    expect(after.data).toMatchObject({ token: "ghs_fake_installation_token" });

    // The key went nowhere else.
    const body = mine.pem.split("\n")[1] as string;
    expect(logs.join("\n")).not.toContain(body);
    expect(toOwner.map((message) => message.text).join("\n")).not.toContain(body);
    expect(asked.text).not.toContain(body);
    expect(config).not.toContain(body);
  });

  it("takes a private App by its ID, and discards a key of another App", async () => {
    const { host, press, pick, file, keyDir, secrets } = await start("        repos: [zmij/one]");
    const unknown = await host.callTool("github_app_use", { app: "hidden-app" }, OWNER);
    expect(unknown).toMatchObject({ error: true, text: expect.stringContaining("give its ID") });

    await host.callTool("github_app_use", { app: "9001" }, OWNER);
    expect(toOwner.at(-1)?.text).toMatch(/^Use the GitHub App with ID 9001/);
    await press("y");
    const temp = await pick(other.pem);
    await vi.waitFor(() => expect(toOwner.at(-1)?.text).toMatch(/wasn't taken/));
    expect(toOwner.at(-1)?.text).toMatch(/refused the key for that App ID \(401\)/);
    await expect(stat(temp)).rejects.toThrow();
    expect(await readdir(secrets)).toEqual([]);
    await expect(readdir(keyDir)).rejects.toThrow();
    expect(await readFile(file, "utf8")).not.toContain("app-id");

    await host.callTool("github_app_use", { app: "9001" }, OWNER);
    await press("y");
    await pick(hidden.pem);
    await vi.waitFor(() => expect(toOwner.at(-1)?.text).toMatch(/hidden-app.*is the bot's now/));
    expect(await readFile(path.join(keyDir, "hidden-app.pem"), "utf8")).toBe(hidden.pem);
    expect(await readFile(file, "utf8")).toMatch(/app-id: 9001/);
  });

  it("refuses a key that isn't the named App's, or isn't a key at all", async () => {
    const { host, press, pick, file } = await start("        repos: [zmij/one]");
    await host.callTool("github_app_use", { app: "my-app" }, OWNER);
    await press("y");
    await pick("not a key at all");
    await vi.waitFor(() => expect(toOwner.at(-1)?.text).toMatch(/isn't a PEM private key/));
    await host.callTool("github_app_use", { app: "my-app" }, OWNER);
    await press("y");
    await pick(other.pem);
    await vi.waitFor(() => expect(toOwner.at(-1)?.text).toMatch(/wasn't taken/));
    expect(await readFile(file, "utf8")).not.toContain("app-id");
  });

  it("keeps an identical key file, refuses a different one, and an App already configured", async () => {
    const { host, press, pick, file, keyDir } = await start("        repos: [zmij/one]");
    await mkdir(keyDir, { recursive: true });
    await writeFile(path.join(keyDir, "other-app.pem"), mine.pem, { mode: 0o600 });
    await host.callTool("github_app_use", { app: "other-app" }, OWNER);
    await press("y");
    await pick(other.pem);
    await vi.waitFor(() => expect(toOwner.at(-1)?.text).toMatch(/with another key: move it away/));
    expect(await readFile(path.join(keyDir, "other-app.pem"), "utf8")).toBe(mine.pem);

    await writeFile(path.join(keyDir, "my-app.pem"), mine.pem, { mode: 0o600 });
    await host.callTool("github_app_use", { app: "my-app" }, OWNER);
    await press("y");
    await pick(mine.pem);
    await vi.waitFor(() =>
      expect(toOwner.at(-1)?.text).toMatch(/there already, with the same key/),
    );
    expect(await readFile(file, "utf8")).toMatch(/name: my-app/);

    const again = await host.callTool("github_app_use", { app: "github.com/apps/my-app" }, OWNER);
    expect(again).toMatchObject({
      error: true,
      text: "the bot already has a GitHub App named my-app",
    });
  });

  it("is the owner's only: their sessions, and their press", async () => {
    const { host, links, press } = await start("        repos: [zmij/one]");
    const refused = await host.callTool(
      "github_app_use",
      { app: "my-app" },
      { ...OWNER, owner: false },
    );
    expect(refused).toMatchObject({ error: true, text: expect.stringContaining("owner") });
    await host.callTool("github_app_use", { app: "my-app" }, OWNER);
    await press("y", 2002);
    expect(links).toHaveLength(0);
    const no = await press("n");
    expect(no.edit).toMatchObject({ text: expect.stringContaining("Not using My App") });
    expect(links).toHaveLength(0);
    const bad = await host.callTool("github_app_use", { app: "my-app", key: "x" }, OWNER);
    expect(bad).toMatchObject({ error: true, text: "unknown field(s) key" });
  });
});
