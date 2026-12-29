import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppsConfig } from "../shared/apps.js";
import { type BotConfig, loadConfig } from "../shared/config.js";
import { DEFAULT_SECRET_EXPIRY_MS } from "../shared/one-shot-links.js";
import { Logger } from "../shared/telemetry/logger.js";
import type { LogRecord } from "../shared/telemetry/otlp.js";
import { Drops } from "./drops.js";
import { FormEngine, type FormMessage, type FormPort } from "./form-engine.js";
import { HttpRoutes } from "./http-routes.js";
import { SettingsEditor } from "./settings-edit.js";
import { MessageStore } from "./store.js";
import {
  CLIENT_SECRET_FILE,
  checkSecretFile,
  isTelegramLoginCommand,
  NO_PUBLIC_URL,
  onlyTelegramLoginChanged,
  receivedName,
  TEST_SERVER_REFUSAL,
  type TelegramLoginInput,
  type TelegramLoginState,
  telegramLoginForm,
} from "./telegram-login-form.js";
import { WebhookServer } from "./webhook-server.js";

const OWNER = 1001;
const STRANGER = 3003;
const PUBLIC = "https://bot.example/tlc";
const CALLBACK = `${PUBLIC}/_tc/auth/telegram/callback`;
// A fake token in the shape BotFather issues, and a fake client secret.
const TOKEN = "111111:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const SECRET = "tg-oidc-Sup3rS3cretValue_0123456789";

function configText(options: { settingsFile?: string; apps?: boolean; login?: string }): string {
  const apps =
    options.apps === false || options.settingsFile !== undefined
      ? ""
      : `    apps:                      # the Mini Apps
      public-url: ${PUBLIC}   # the tunnel's
${options.login === undefined ? "" : `      telegram-login: { client-secret-file: ${options.login} }\n`}`;
  return `# my bots
telegram:
  alpha_bot:
    api-key: "${TOKEN}"
    owner-id: ${OWNER}           # me
${options.settingsFile === undefined ? "" : `    settings: ${options.settingsFile}\n`}    webhooks: { listen: 127.0.0.1:8470, base-path: /tlc }
${apps}`;
}

const SETTINGS = `# alpha's settings, in git
apps:
  public-url: ${PUBLIC}        # the tunnel's
`;

describe("/telegram_login", () => {
  let dir: string;
  let configFile: string;
  let secretsDir: string;
  let store: MessageStore;
  let server: WebhookServer;
  let base: string;
  let drops: Drops;
  let clock: number;
  let records: LogRecord[];
  let messages: Map<number, FormMessage>;
  let told: string[];
  let reloads: number;
  let edits = 0;
  /** The running config, as a reload leaves it; `live` as the apps service would have it. */
  let running: BotConfig;
  let live: boolean;
  let engine: FormEngine<TelegramLoginState, TelegramLoginInput>;

  const loadBot = async (): Promise<BotConfig> =>
    (await loadConfig(configFile)).bots.get("alpha_bot") as BotConfig;

  async function setup(
    options: {
      settings?: boolean;
      apps?: boolean;
      login?: string;
      testServer?: boolean;
      managed?: boolean;
    } = {},
  ): Promise<void> {
    const settingsFile = options.settings === true ? path.join(dir, "alpha.yaml") : undefined;
    if (settingsFile !== undefined) {
      await writeFile(settingsFile, SETTINGS, { mode: 0o600 });
    }
    await writeFile(
      configFile,
      configText({
        ...(settingsFile !== undefined && { settingsFile }),
        ...(options.apps !== undefined && { apps: options.apps }),
        ...(options.login !== undefined && { login: options.login }),
      }),
      { mode: 0o600 },
    );
    running = await loadBot();
    live = running.apps?.telegramLogin !== undefined;
    const editor = new SettingsEditor({
      configFile,
      section: ["telegram", "alpha_bot"],
      bot: "alpha_bot",
      // A second apart each edit, so their backups' names (by the second) never collide.
      now: () => {
        edits++;
        return Date.now() + edits * 1000;
      },
    });
    const port: FormPort = {
      ownerId: OWNER,
      send: async (_chat, _thread, message) => {
        const id = 100 + messages.size;
        messages.set(id, message);
        return id;
      },
      edit: async (_chat, id, message) => {
        messages.set(id, message);
      },
      prompt: async () => 999,
      delete: async (_chat, id) => {
        messages.delete(id);
      },
      dialog: () => 1,
      endDialog: () => {},
      removeButtons: async () => {},
      log: () => {},
    };
    engine = new FormEngine(
      telegramLoginForm({
        testServer: options.testServer === true,
        config: async () => {
          const apps = (await loadBot()).apps;
          return {
            ...(apps?.publicUrl !== undefined && { publicUrl: apps.publicUrl }),
            ...(apps?.telegramLogin !== undefined && {
              clientSecretFile: apps.telegramLogin.clientSecretFile,
            }),
          };
        },
        live: () => live,
        secretsDir,
        secretLink: async (received) => {
          const made = await drops.mint(
            {
              kind: "secret",
              label: "Log In with Telegram: client secret",
              target: receivedName(),
              returnUrl: true,
            },
            undefined,
            received,
          );
          return { url: made.url as string, expiresAt: made.expiresAt };
        },
        ...(options.managed !== true && { editSettings: (edits) => editor.edit(edits) }),
        // As the switchboard's reload part for apps: telegram-login alone goes live.
        reload: async () => {
          reloads++;
          const next = await loadBot();
          if (onlyTelegramLoginChanged(running.apps, next.apps)) {
            live = next.apps?.telegramLogin !== undefined;
            running = next;
            return { applied: ["apps.telegram-login"], restart: [] };
          }
          return { applied: [], restart: ["apps"] };
        },
        tell: async (html) => {
          told.push(html);
        },
        log: () => {},
        now: () => clock,
      }),
      port,
    );
  }

  const form = (): FormMessage => messages.get(Math.max(...messages.keys())) as FormMessage;
  const text = (): string => form().html;
  const buttons = () => (form().rows ?? []).flat();
  const button = (label: string) => {
    const found = buttons().find((candidate) => candidate.text === label);
    if (found === undefined) {
      throw new Error(
        `no button ${label}: ${buttons()
          .map((b) => b.text)
          .join(" | ")}`,
      );
    }
    return found;
  };
  const press = async (label: string, from = OWNER) => {
    const pressed = engine.press(button(label).data, from);
    await engine.idle();
    return pressed;
  };
  const open = async (): Promise<void> => {
    await engine.open({ chatId: OWNER, threadId: undefined, input: {} });
    await engine.idle();
  };
  const settle = async (): Promise<void> => {
    for (let round = 0; round < 5; round++) {
      await new Promise((resolve) => setImmediate(resolve));
      await engine.idle();
    }
  };
  const local = (url: string): string => url.replace(PUBLIC, base);
  const sendSecret = (url: string, value: string) =>
    fetch(local(url), {
      method: "POST",
      body: value,
      headers: { "x-teleclaude": "1", origin: "https://bot.example", "x-kind": "text" },
    });
  /** Presses 🔑 and gives the one-time page's URL from the dialogue's button. */
  const linkUrl = async (label = "🔑 Enter the client secret"): Promise<string> => {
    await press(label);
    const url = button("🔐 Enter it privately").url as string;
    expect(url.startsWith(`${PUBLIC}/_tc/drop/`)).toBe(true);
    return url;
  };
  const ownFile = async (): Promise<string> =>
    path.join(await realpath(secretsDir), CLIENT_SECRET_FILE);

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-telegram-login-"));
    configFile = path.join(dir, "config.yaml");
    secretsDir = path.join(dir, "secrets");
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    clock = Date.now();
    records = [];
    messages = new Map();
    told = [];
    reloads = 0;
    drops = new Drops({
      store: store.oneShotLinks,
      publicUrl: PUBLIC,
      uploadsDir: path.join(dir, "uploads"),
      secretsDir,
      ownerId: OWNER,
      mayUse: async (userId) => userId === OWNER,
      sendLink: async () => {
        throw new Error("the dialogue's links are never sent as messages");
      },
      sender: () => ({ access: "owner" }),
      notify: () => {
        throw new Error("no session hears of the dialogue's secret");
      },
      events: new Logger({ level: "debug", sinks: [(record) => records.push(record)] }, "links"),
      now: () => clock,
    });
    const routes = new HttpRoutes();
    routes.register("core", drops.route());
    server = new WebhookServer({
      config: { host: "127.0.0.1", port: 0, basePath: "/tlc" },
      events: new Logger({ level: "debug", sinks: [(record) => records.push(record)] }),
      routes,
    });
    await server.start();
    base = `http://127.0.0.1:${server.port}/tlc`;
  });

  afterEach(async () => {
    await server.close();
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("shows the callback URL with a copy button, BotFather's steps and that it is off", async () => {
    await setup();
    await open();
    expect(text()).toContain(`Callback URL: <code>${CALLBACK}</code>`);
    expect(button("📋 Copy the callback URL").copy).toBe(CALLBACK);
    expect(text()).toContain("Client secret: <i>not set</i>");
    expect(text()).toContain("State: ⚪ off");
    expect(text()).toContain("<b>Login Widget</b>");
    expect(text()).toContain("<b>Switch to OpenID Connect Login</b>");
    expect(text()).toContain("<b>Redirect URIs</b>");
    expect(buttons().map((b) => b.text)).toEqual([
      "📋 Copy the callback URL",
      "🔑 Enter the client secret",
      "↻ Refresh",
      "✖️ Close",
    ]);
  });

  it("stores the secret from the one-time page: 0600, exact, used once, the config written and applied", async () => {
    await setup();
    const before = await readFile(configFile, "utf8");
    await open();
    const url = await linkUrl();
    expect(text()).toContain("The page works once, until");
    // Opening the page uses nothing up.
    const page = await fetch(local(url));
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("Log In with Telegram: client secret");

    const answer = await sendSecret(url, `${SECRET}\n`);
    expect(answer.status).toBe(200);
    const file = await ownFile();
    await vi.waitFor(async () => expect(await readFile(file, "utf8")).toBe(`${SECRET}\n`));
    // The file lands before the config is written and applied: wait for the end of the flow.
    await vi.waitFor(() => expect(live).toBe(true));
    await settle();
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect((await stat(path.dirname(file))).mode & 0o777).toBe(0o700);
    // Only the one file: the link's own name was moved over it, no temporary files left.
    expect(await readdir(path.dirname(file))).toEqual([CLIENT_SECRET_FILE]);

    // The config points at it, in the bot's section of config.yaml, its comments kept.
    const after = await readFile(configFile, "utf8");
    expect(after).toContain("# my bots");
    expect(after).toContain("# the Mini Apps");
    expect(after).toContain("# the tunnel's");
    expect((await loadBot()).apps?.telegramLogin).toEqual({ clientSecretFile: file });
    expect(after).not.toBe(before);
    expect(reloads).toBe(1);
    expect(live).toBe(true);
    expect(text()).toContain("✅ Saved: the apps' pages offer Log In with Telegram now.");
    expect(text()).toContain("State: 🟢 on");
    expect(text()).toContain(`<code>${file}</code> ✅`);
    expect(buttons().map((b) => b.text)).toContain("🔑 Replace the secret");
    expect(buttons().map((b) => b.text)).toContain("⏻ Turn it off");

    // Single use.
    expect((await sendSecret(url, "another-secret-value")).status).toBe(409);
    expect(await readFile(file, "utf8")).toBe(`${SECRET}\n`);

    // The value is nowhere but the file.
    const everywhere = [JSON.stringify(records), after, JSON.stringify([...messages.values()])];
    expect(everywhere.join("\n")).not.toContain(SECRET);
    expect(told).toEqual([]);
  });

  it("writes the key into the bot's settings file when apps: is there", async () => {
    await setup({ settings: true });
    const config = await readFile(configFile, "utf8");
    await open();
    const url = await linkUrl();
    expect((await sendSecret(url, SECRET)).status).toBe(200);
    await vi.waitFor(() => expect(live).toBe(true));
    await settle();
    const settings = await readFile(path.join(dir, "alpha.yaml"), "utf8");
    expect(settings).toContain("# alpha's settings, in git");
    expect(settings).toContain("telegram-login:");
    expect(settings).toContain(`client-secret-file: ${await ownFile()}`);
    expect(await readFile(configFile, "utf8")).toBe(config);
  });

  it("replaces the secret in place, without writing the config again", async () => {
    await setup();
    await open();
    expect((await sendSecret(await linkUrl(), SECRET)).status).toBe(200);
    await vi.waitFor(() => expect(live).toBe(true));
    await settle();
    const config = await readFile(configFile, "utf8");
    const url = await linkUrl("🔑 Replace the secret");
    expect((await sendSecret(url, "the-second-secret")).status).toBe(200);
    await vi.waitFor(async () =>
      expect(await readFile(await ownFile(), "utf8")).toBe("the-second-secret"),
    );
    await settle();
    expect(await readFile(configFile, "utf8")).toBe(config);
    expect(text()).toContain("✅ Saved");
  });

  it("lets a link expire as secret links do", async () => {
    await setup();
    await open();
    const start = clock;
    const url = await linkUrl();
    expect(text()).toContain(
      new Date(start + DEFAULT_SECRET_EXPIRY_MS).toISOString().slice(11, 16),
    );
    clock = start + DEFAULT_SECRET_EXPIRY_MS + 1;
    expect((await sendSecret(url, SECRET)).status).toBe(410);
    await settle();
    expect(await readdir(secretsDir)).toEqual([]);
    expect((await loadBot()).apps?.telegramLogin).toBeUndefined();
  });

  it("refuses a paste that can't be a client secret, and changes nothing", async () => {
    await setup();
    const config = await readFile(configFile, "utf8");
    await open();
    expect((await sendSecret(await linkUrl(), "two words\nand a line")).status).toBe(200);
    await vi.waitFor(() => expect(text()).toContain("wasn't taken"));
    expect(await readdir(secretsDir)).toEqual([]);
    expect(await readFile(configFile, "utf8")).toBe(config);
    expect(text()).not.toContain("two words");
    expect(live).toBe(false);
  });

  it("tells the owner in a message when the dialogue is gone by the time the secret comes", async () => {
    await setup();
    await open();
    const url = await linkUrl();
    await press("⬅️ Back");
    await press("✖️ Close");
    expect((await sendSecret(url, SECRET)).status).toBe(200);
    await vi.waitFor(() => expect(told).toHaveLength(1));
    expect(told[0]).toContain("✅ Saved");
  });

  it("shows the file's state: missing, readable by others, empty, fine", async () => {
    const file = path.join(dir, "manual-secret");
    await setup({ login: file });
    await open();
    expect(text()).toContain("❌ the file isn't there");
    expect(text()).toContain("State: 🟢 on");

    await writeFile(file, SECRET, { mode: 0o644 });
    await chmod(file, 0o644);
    await press("↻ Refresh");
    expect(text()).toContain("⚠️ others may read it (mode 0644): chmod 600 it");

    await writeFile(file, "  \n");
    await chmod(file, 0o600);
    await press("↻ Refresh");
    expect(text()).toContain("⚠️ it is empty");

    await writeFile(file, SECRET);
    await press("↻ Refresh");
    expect(text()).toContain(`<code>${file}</code> ✅`);
    expect(await checkSecretFile(file)).toEqual({ state: "ok" });
    await mkdir(path.join(dir, "folder"));
    expect(await checkSecretFile(path.join(dir, "folder"))).toEqual({
      state: "problem",
      problem: "it isn't a plain file",
    });
  });

  it("says when it is set but waits for a restart", async () => {
    const file = path.join(dir, "manual-secret");
    await writeFile(file, SECRET, { mode: 0o600 });
    await setup({ login: file });
    live = false;
    await open();
    expect(text()).toContain("State: 🟡 set, not running yet");
    expect(buttons().map((b) => b.text)).toContain("🔄 Restart the switchboard");
  });

  it("turns the login off: the key goes, its own file is deleted, the pages stop offering it", async () => {
    await setup();
    await open();
    expect((await sendSecret(await linkUrl(), SECRET)).status).toBe(200);
    await vi.waitFor(() => expect(live).toBe(true));
    await settle();
    await press("⏻ Turn it off");
    expect(text()).toContain("Turn Log In with Telegram off?");
    expect(text()).toContain("the stored client secret is deleted");
    await press("⏻ Turn it off");
    expect(live).toBe(false);
    expect((await loadBot()).apps?.telegramLogin).toBeUndefined();
    expect((await loadBot()).apps?.publicUrl).toBe(PUBLIC);
    expect(await readdir(secretsDir)).toEqual([]);
    expect(text()).toContain("✅ Turned off");
    expect(text()).toContain("The stored client secret was deleted.");
    expect(text()).toContain("State: ⚪ off");
    expect(await readFile(configFile, "utf8")).toContain("# my bots");
  });

  it("keeps a secret file of the owner's own when turned off", async () => {
    const file = path.join(dir, "manual-secret");
    await writeFile(file, SECRET, { mode: 0o600 });
    await setup({ login: file });
    await open();
    await press("⏻ Turn it off");
    expect(text()).not.toContain("the stored client secret is deleted");
    await press("⏻ Turn it off");
    expect(await readFile(file, "utf8")).toBe(SECRET);
    expect(live).toBe(false);
  });

  it("locks the secret for a bot without a config section of its own", async () => {
    await setup({ managed: true });
    await open();
    expect((await press("🔒 🔑 Enter the client secret")).toast).toContain(
      "no config section of its own",
    );
  });

  it("is the owner's alone", async () => {
    await setup();
    await open();
    const pressed = await press("🔑 Enter the client secret", STRANGER);
    expect(pressed.toast).toBe("Only the bot's owner can do this.");
    expect(buttons().map((b) => b.text)).not.toContain("🔐 Enter it privately");
    const message = { chatId: OWNER, chatType: "private", fromId: OWNER, text: "/telegram_login" };
    expect(isTelegramLoginCommand(message, OWNER, "alpha_bot")).toBe(true);
    expect(
      isTelegramLoginCommand({ ...message, text: "/telegram_login@Alpha_Bot" }, OWNER, "alpha_bot"),
    ).toBe(true);
    expect(isTelegramLoginCommand({ ...message, fromId: STRANGER }, OWNER, "alpha_bot")).toBe(
      false,
    );
    expect(
      isTelegramLoginCommand(
        { ...message, chatId: STRANGER, fromId: STRANGER },
        OWNER,
        "alpha_bot",
      ),
    ).toBe(false);
    expect(
      isTelegramLoginCommand(
        { ...message, chatId: -100, chatType: "supergroup" },
        OWNER,
        "alpha_bot",
      ),
    ).toBe(false);
    expect(
      isTelegramLoginCommand({ ...message, text: "/telegram_login@other_bot" }, OWNER, "alpha_bot"),
    ).toBe(false);
    expect(
      isTelegramLoginCommand({ ...message, text: "/telegram_login now" }, OWNER, "alpha_bot"),
    ).toBe(false);
  });

  it("refuses a test-server bot, and a bot without a public URL says how to set one", async () => {
    await setup({ testServer: true });
    await open();
    expect(text()).toBe(TEST_SERVER_REFUSAL);
    expect(text()).toContain("oauth.telegram.org");
    messages.clear();
    await setup({ apps: false });
    await open();
    expect(text()).toBe(NO_PUBLIC_URL);
    expect(text()).toContain("apps.public-url");
  });
});

describe("a reload of apps:", () => {
  const apps = (extra: Partial<AppsConfig> = {}): AppsConfig =>
    ({ publicUrl: PUBLIC, ...extra }) as AppsConfig;

  it("is live only when telegram-login alone changes", () => {
    const login = { telegramLogin: { clientSecretFile: "/s" } };
    expect(onlyTelegramLoginChanged(apps(), apps(login))).toBe(true);
    expect(onlyTelegramLoginChanged(apps(login), apps())).toBe(true);
    expect(
      onlyTelegramLoginChanged(apps(login), apps({ telegramLogin: { clientSecretFile: "/t" } })),
    ).toBe(true);
    expect(onlyTelegramLoginChanged(apps(), apps({ publicUrl: "https://other.example" }))).toBe(
      false,
    );
    expect(onlyTelegramLoginChanged(undefined, apps(login))).toBe(false);
    expect(onlyTelegramLoginChanged(apps(login), undefined)).toBe(false);
  });
});
