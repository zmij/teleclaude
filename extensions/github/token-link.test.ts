import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Caller, ExtensionDefinition, ReloadOutcome } from "../../src/extension-sdk/index.js";
import { parseConfig } from "../../src/shared/config.js";
import type { OneShotLinkSpec } from "../../src/shared/one-shot-links.js";
import { Logger } from "../../src/shared/telemetry/logger.js";
import { EventRouter } from "../../src/switchboard/event-router.js";
import { ExtensionHost } from "../../src/switchboard/extensions.js";
import { MessageStore } from "../../src/switchboard/store.js";
import { githubExtension } from "./index.js";

// A fake token in the shape BotFather issues, and a fake GitHub token; GitHub is a fake.
const BOT_TOKEN = "111111:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const GH_TOKEN = "ghp_fake_token_from_the_link_for_tests";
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

describe("the bot's GitHub token through a secret link", () => {
  let dir: string;
  let store: MessageStore;
  let logs: string[];
  let toOwner: string[];
  const hosts: ExtensionHost[] = [];

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-token-link-"));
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

  /**
   * The extension on a bot whose config file has `github`; links are a fake
   * of the switchboard's (drops.test.ts tests the real ones): it writes the
   * secret where the link says and hands the path on, as they do.
   */
  async function start(github: string, options: { links?: boolean } = {}) {
    const file = path.join(dir, "config.yaml");
    await writeFile(file, CONFIG(github), { mode: 0o600 });
    const secrets = path.join(dir, "secrets");
    const links: {
      spec: OneShotLinkSpec;
      identity: string | undefined;
      received: (path: string) => void | Promise<void>;
    }[] = [];
    const fetchFake = (async (input: URL | string, init?: RequestInit) => {
      const url = new URL(String(input));
      const auth = ((init?.headers ?? {}) as Record<string, string>).authorization ?? "";
      if (url.pathname === "/user" && auth === `Bearer ${GH_TOKEN}`) {
        return Response.json({ login: "octo" });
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
    const definition = githubExtension({ fetch: fetchFake, env: { GH: "ghp_from_env" } });
    const sectionsOf = (text: string) =>
      (parseConfig(text, file).bots.get("alpha_bot")?.extensions ?? []).filter(
        (section) => section.name === "github",
      );
    let host: ExtensionHost;
    // The switchboard's reload, as far as the extension sees it: the file read again, its section applied.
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
        send: async (chatId, text) => {
          if (chatId === OWNER_ID) {
            toOwner.push(text);
          }
          return [1];
        },
      },
      reloadConfig,
      ...(options.links !== false && {
        secretLink: async (spec, identity, received) => {
          links.push({ spec, identity, received });
          return { summary: `Sent the owner a secret link for ${spec.label}.`, expiresAt: 0 };
        },
      }),
    });
    hosts.push(host);
    await host.start();
    /** The person enters the token on the link's page: written as the switchboard writes it. */
    const enter = async (value: string) => {
      const link = links.at(-1);
      if (link === undefined) {
        throw new Error("no link");
      }
      await mkdir(secrets, { recursive: true, mode: 0o700 });
      const target = path.join(secrets, String(link.spec.target));
      await writeFile(target, value, { mode: 0o600 });
      await link.received(target);
      return target;
    };
    return { host, links, enter, file };
  }

  it("takes a token from no access, writes token-file, reloads, and the token works at once", async () => {
    const { host, links, enter, file } = await start("        repos: [zmij/one]");
    const before = await host.callTool("github_token", {}, OWNER);
    expect(before.text).toMatch(/^no GitHub access yet/);
    expect(before.text).toContain("/github_token");

    const sent = await host.callTool("github_token_link", {}, OWNER);
    expect(sent.error).toBeUndefined();
    expect(sent.text).toMatch(/secret link for GitHub token/);
    expect(links[0]?.spec).toMatchObject({
      kind: "secret",
      label: "GitHub token",
      target: "github-token",
    });
    expect(links[0]?.identity).toBe("id-1");

    const target = await enter(GH_TOKEN);
    await vi.waitFor(() => expect(toOwner).toHaveLength(1));
    const config = await readFile(file, "utf8");
    expect(config).toContain(`token-file: ${target}`);
    expect(config).toContain("repos: [zmij/one]");
    expect(toOwner[0]).toMatch(/The GitHub token arrived/);
    expect(toOwner[0]).toMatch(/uses it now, without a restart: GitHub knows it as @octo/);

    const after = await host.callTool("github_token", {}, OWNER);
    expect(after.error).toBeUndefined();
    expect(after.data).toMatchObject({ token: GH_TOKEN, as: { configured: "token-file" } });
    // Only the answer that hands a session its token holds it: no log, no message, no config.
    expect(logs.join("\n")).not.toContain(GH_TOKEN);
    expect(toOwner.join("\n")).not.toContain(GH_TOKEN);
    expect(sent.text).not.toContain(GH_TOKEN);
    expect(config).not.toContain(GH_TOKEN);
  });

  it("replaces another token source, and a second token in the same file is used at once", async () => {
    const { host, enter, file } = await start("        token-env: GH\n        repos: [zmij/one]");
    const first = await host.callTool("github_token", {}, OWNER);
    expect(first.data).toMatchObject({ token: "ghp_from_env" });
    await host.callTool("github_token_link", {}, OWNER);
    await enter(GH_TOKEN);
    await vi.waitFor(() => expect(toOwner).toHaveLength(1));
    expect(toOwner[0]).toMatch(/in place of its token-env/);
    const config = await readFile(file, "utf8");
    expect(config).not.toContain("token-env");
    expect((await host.callTool("github_token", {}, OWNER)).data).toMatchObject({
      token: GH_TOKEN,
      as: { configured: "token-file" },
    });
    // The same path again: no config change, but the new token is read.
    await host.callTool("github_token_link", {}, OWNER);
    await enter(`${GH_TOKEN}_2`);
    await vi.waitFor(() => expect(toOwner).toHaveLength(2));
    expect((await host.callTool("github_token", {}, OWNER)).data).toMatchObject({
      token: `${GH_TOKEN}_2`,
    });
  });

  it("is the owner's only, and says so without one-shot links", async () => {
    const { host } = await start("        repos: [zmij/one]");
    const refused = await host.callTool("github_token_link", {}, { ...OWNER, owner: false });
    expect(refused).toMatchObject({ error: true, text: expect.stringContaining("owner") });
    const other = await start("        repos: [zmij/one]", { links: false });
    const none = await other.host.callTool("github_token_link", {}, OWNER);
    expect(none).toMatchObject({ error: true, text: expect.stringContaining("apps.public-url") });
  });
});
