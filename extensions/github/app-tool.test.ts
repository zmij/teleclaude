import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Caller, ExtensionDefinition } from "../../src/extension-sdk/index.js";
import { Logger } from "../../src/shared/telemetry/logger.js";
import { EventRouter } from "../../src/switchboard/event-router.js";
import { ExtensionHost } from "../../src/switchboard/extensions.js";
import { MessageStore } from "../../src/switchboard/store.js";
import { type GithubExtensionHandle, githubExtension } from "./index.js";

// A fake token in the shape BotFather issues; GitHub is a fake.
const TOKEN = "111111:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const OWNER: Caller = { identity: "id-1", roles: [], owner: true, maySendTo: () => true };
const CONFIG = `telegram:
  alpha_bot:
    api-key: "${TOKEN}"
    owner-id: 1001
    extensions:
      github:
        repos: [zmij/one]
        token-env: GH
    sandboxes:
      playground: {}
    creators:
      2001: { name: Alice, sandbox: playground }
`;

describe("github_app_create, through the extension host", () => {
  let dir: string;
  let store: MessageStore;
  const hosts: ExtensionHost[] = [];

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-app-tool-"));
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    await writeFile(path.join(dir, "config.yaml"), CONFIG, { mode: 0o600 });
  });

  afterEach(async () => {
    for (const host of hosts.splice(0)) {
      await host.stop();
    }
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  async function start() {
    const asked: string[] = [];
    const auth: string[] = [];
    const fetchFake = (async (input: URL | string, init?: RequestInit) => {
      const url = new URL(String(input));
      asked.push(url.pathname);
      auth.push(((init?.headers ?? {}) as Record<string, string>).authorization ?? "");
      if (url.pathname === "/apps/taken-on-github") {
        return Response.json({ slug: "taken-on-github" });
      }
      return new Response("{}", { status: 404 });
    }) as typeof fetch;
    const events = new Logger({ level: "warn", sinks: [] });
    const router = new EventRouter({
      store: store.watch,
      events,
      toSession: () => true,
      staleAfterMs: () => 0,
      post: async () => {},
      now: () => Date.now(),
    });
    const handle: GithubExtensionHandle = {};
    const definition = githubExtension(
      {
        fetch: fetchFake,
        env: { GH: "ghp_fake_bot_token" },
        keyDir: path.join(dir, "keys"),
        hasBrowser: () => true,
      },
      handle,
    );
    const host = new ExtensionHost({
      bot: {
        name: "alpha_bot",
        ownerId: 1001,
        fileKey: "alpha_bot",
        publicUrl: "https://example.com/tlc",
        config: { file: path.join(dir, "config.yaml"), section: ["telegram", "alpha_bot"] },
      },
      sections: [
        {
          name: "github",
          value: { access: { "token-env": "GH", repos: ["zmij/one"] } },
          where: "test",
        },
      ],
      load: async () => definition as unknown as ExtensionDefinition,
      events,
      dataDir: dir,
      router,
      telegram: { send: async () => [1] },
    });
    hosts.push(host);
    await host.start();
    return { host, handle, asked, auth };
  }

  it("checks the name, resolves For, and starts the flow with the repositories", async () => {
    const { host, handle, asked, auth } = await start();
    const refused = await host.callTool("github_app_create", { name: "taken-on-github" }, OWNER);
    expect(refused).toMatchObject({
      error: true,
      text: expect.stringContaining("exists on GitHub"),
    });
    const nowhere = await host.callTool(
      "github_app_create",
      { name: "free-name", for: "nowhere" },
      OWNER,
    );
    expect(nowhere).toMatchObject({
      error: true,
      text: expect.stringContaining("no sandbox profile nowhere"),
    });
    const badRepo = await host.callTool(
      "github_app_create",
      { name: "free-name", repos: ["not a repo"] },
      OWNER,
    );
    expect(badRepo).toMatchObject({
      error: true,
      text: expect.stringContaining("isn't owner/name"),
    });
    const notOwner = await host.callTool(
      "github_app_create",
      { name: "free-name" },
      { ...OWNER, owner: false },
    );
    expect(notOwner).toMatchObject({ error: true });
    const started = await host.callTool(
      "github_app_create",
      { name: "free-name", for: "playground/alice", repos: ["Zmij/Two"] },
      OWNER,
    );
    expect(started.error).toBeUndefined();
    expect(started.data).toMatchObject({ mode: "exposed", flow: expect.any(String) });
    expect(asked).toContain("/apps/free-name");
    expect(asked).toContain("/users/free-name");
    // Asked with the bot's configured token.
    expect(auth[0]).toBe("Bearer ghp_fake_bot_token");
    const flow = String(started.data?.flow);
    expect(handle.creator?.state(flow)).toMatchObject({ status: "waiting", mode: "exposed" });
    const status = await host.callTool("github_app_create", { flow }, OWNER);
    expect(status.text).toMatch(/^waiting for the owner/);
  });
});
