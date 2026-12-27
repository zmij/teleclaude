import { describe, expect, it } from "vitest";
import {
  FormEngine,
  type FormMessage,
  type FormPort,
  type FormRestartNotice,
} from "../../src/switchboard/form-engine.js";
import type {
  AppCreator,
  CreatedSummary,
  CreateRequest,
  FlowState,
  Started,
  StartOptions,
} from "./app-create.js";
import {
  type AppFormDeps,
  type AppFormInput,
  type AppFormState,
  appForm,
  parseAppCommand,
} from "./app-form.js";
import type { NameCheck } from "./app-name.js";
import type { BotSetup } from "./config-edit.js";

const SETUP: BotSetup = {
  apps: ["first"],
  repos: ["zmij/one", "zmij/two"],
  roles: [{ name: "playground", githubApp: "first" }, { name: "dev" }],
  sandboxRepos: ["zmij/play", "alice/stuff"],
};

const CREATED: CreatedSummary = {
  name: "alpha-bot-sessions",
  slug: "alpha-bot-sessions",
  id: 42,
  keyFile: "/keys/alpha-bot-sessions.pem",
  installLink: "https://github.com/apps/alpha-bot-sessions/installations/new",
  owner: "someone-else",
  expectedOwner: "zmij",
  repos: ["zmij/one", "zmij/two"],
  unselected: [],
  lines: [
    "Created the GitHub App alpha-bot-sessions (id 42, owned by someone-else).",
    "GitHub made it for someone-else, not zmij: it is kept.",
  ],
  configWritten: true,
};

function setup(
  options: {
    names?: Record<string, NameCheck>;
    publicUrl?: boolean;
    login?: string;
    existing?: AppFormDeps["existing"];
  } = {},
) {
  const messages = new Map<number, FormMessage>();
  let next = 1;
  const prompts: string[] = [];
  const restarts: { reason: string; notice: FormRestartNotice }[] = [];
  const port: FormPort = {
    ownerId: 1,
    send: async (_c, _t, message) => {
      messages.set(next, message);
      return next++;
    },
    edit: async (_c, id, message) => {
      messages.set(id, message);
    },
    prompt: async (_c, _t, text) => {
      prompts.push(text.text);
      return next++;
    },
    delete: async (_c, id) => {
      messages.delete(id);
    },
    dialog: () => 9,
    endDialog: () => {},
    removeButtons: async (_c, id) => {
      const message = messages.get(id);
      if (message !== undefined) {
        messages.set(id, { html: message.html });
      }
    },
    log: () => {},
    restart: async (reason, notice) => {
      restarts.push({ reason, notice });
    },
  };
  const started: CreateRequest[] = [];
  const cancelled: string[] = [];
  const checked: string[] = [];
  let watch: ((state: FlowState) => boolean) | undefined;
  const publicUrl = options.publicUrl ?? true;
  const creator: AppFormDeps["creator"] = {
    start: async (request: CreateRequest, how: StartOptions = {}) => {
      started.push(request);
      // The form takes over a flow of the same name still waiting.
      expect(how.replace).toBe(true);
      watch = how.watch;
      return {
        flow: "f1",
        mode: request.mode ?? "exposed",
        link: "https://example.com/tlc/github/app/new?state=s",
        openPage: "https://example.com/tlc/github/app/open?state=s",
        expiresAt: "2026-12-16T12:30:00.000Z",
        text: "Open the link",
      } satisfies Started;
    },
    cancel: (id: string) => {
      cancelled.push(id);
    },
    checkInstallation: async (id: string) => {
      checked.push(id);
      const install = {
        installations: [{ id: 7, account: "zmij", repos: ["zmij/one"] }],
        missing: ["zmij/two"],
      };
      watch?.({ status: "created", app: { ...CREATED, install } });
      return install;
    },
    modeFor: () => (publicUrl ? "exposed" : "local"),
    modeProblem: (mode: string) =>
      mode === "exposed" && !publicUrl ? "needs a public URL" : undefined,
    hasPublicUrl: publicUrl,
  } as unknown as Pick<
    AppCreator,
    "start" | "cancel" | "checkInstallation" | "modeFor" | "modeProblem" | "hasPublicUrl"
  >;
  const deps: AppFormDeps = {
    bot: "alpha_bot",
    creator,
    setup: async () => SETUP,
    checkName: async (name) => options.names?.[name] ?? { status: "free" },
    ownerLogin: () => options.login,
    ownerOrgs: async () => ["zmij-org"],
    isOrganization: async (login) => login.endsWith("-org"),
    miniApps: () => [{ id: "board", title: "Board" }],
    ...(options.existing !== undefined && { existing: options.existing }),
  };
  const engine = new FormEngine<AppFormState, AppFormInput>(appForm(deps), port);
  const last = (): FormMessage => [...messages.values()].at(-1) as FormMessage;
  const buttons = () => (last().rows ?? []).flat();
  const press = async (text: string | RegExp) => {
    const button = buttons().find((candidate) =>
      typeof text === "string" ? candidate.text === text : text.test(candidate.text),
    );
    if (button === undefined) {
      throw new Error(
        `no button ${text} in ${buttons()
          .map((b) => b.text)
          .join(" | ")}`,
      );
    }
    const result = engine.press(button.data, 1);
    await engine.idle();
    return result.toast;
  };
  const answer = async (text: string) => {
    await engine.answer(text);
    await engine.idle();
  };
  const open = async (input: AppFormInput = {}) => {
    await engine.open({ chatId: 1, threadId: undefined, input });
    await engine.idle();
  };
  return {
    engine,
    last,
    buttons,
    press,
    answer,
    open,
    prompts,
    started,
    cancelled,
    restarts,
    checked,
    watch: (state: FlowState) => watch?.(state),
  };
}

/** The form's input from a command's arguments. */
function prefilled(args: string): AppFormInput {
  const prefill = parseAppCommand(args);
  return prefill === undefined ? {} : { prefill };
}

describe("the /github_app form: an existing App", () => {
  const MY_APP = { id: 42, slug: "my-app", name: "My <App>", owner: "zmij" };
  const existing = (sent: unknown[]): NonNullable<AppFormDeps["existing"]> => ({
    resolve: async (text: string) => {
      if (text.includes("my-app")) {
        return MY_APP;
      }
      throw new Error("GitHub shows no App nope: give its ID");
    },
    sendLink: async (target) => {
      sent.push(target);
      return "Sent the owner a secret link.";
    },
  });

  it("looks the App up, asks to confirm, and sends the key's link", async () => {
    const sent: unknown[] = [];
    const t = setup({ existing: existing(sent) });
    await t.open();
    expect(t.buttons().map((b) => b.text)).toContain("🔗 Use an existing App");
    await t.press("🔗 Use an existing App");
    expect(t.last().html).toContain("Use an existing GitHub App");
    await t.press("✍️ Name, link or ID");
    await t.answer("nope");
    expect(t.prompts.length).toBeGreaterThan(1);
    await t.answer("https://github.com/apps/my-app");
    expect(t.last().html).toContain("Use <b>My &lt;App&gt; (my-app, ID 42) by zmij</b>?");
    expect(sent).toEqual([]);
    await t.press("✅ Use it");
    expect(sent).toEqual([MY_APP]);
    expect(t.last().html).toContain("I sent you a one-time private link for its private key");
    expect(t.last().rows ?? []).toEqual([]);
  });

  it("opens on the App with use:, and has no such choice without it", async () => {
    const t = setup({ existing: existing([]) });
    await t.open(prefilled("use:github.com/apps/my-app"));
    expect(t.last().html).toContain("Use <b>My &lt;App&gt; (my-app, ID 42) by zmij</b>?");
    const plain = setup();
    await plain.open();
    expect(plain.buttons().map((b) => b.text)).not.toContain("🔗 Use an existing App");
  });
});

describe("the /github_app form", () => {
  it("opens pre-filled: every field with its default", async () => {
    const t = setup({ login: "zmij" });
    await t.open();
    const html = t.last().html;
    expect(html).toContain("GitHub will ask you to be signed in as <code>zmij</code>.");
    expect(html).toContain("📛 <b>Name</b>: <code>alpha-bot-sessions</code> ✅");
    expect(html).toContain(
      "👤 <b>Owner</b>: your account, <code>zmij</code> <i>(or an organization you administer)</i>",
    );
    expect(html).toContain("🎯 <b>Purpose</b>: sessions");
    expect(html).toContain("📦 <b>For</b>: the bot");
    expect(html).toContain("📚 <b>Repositories</b>: <code>zmij/one</code>, <code>zmij/two</code>");
    expect(html).toContain("🔔 <b>Webhook</b>: on");
    expect(html).not.toContain("Sign-in apps");
    expect(html).toContain("🛠 <b>How to create</b>: through the bot");
    expect(t.buttons().map((b) => b.text)).toEqual([
      "📛 Name",
      "👤 Owner: you",
      "🎯 Purpose",
      "📦 For",
      "📚 Repositories",
      "🔔 Webhook",
      "🛠 How to create",
      "🐙 Create on GitHub",
      "✖️ Cancel",
    ]);
    // The webhook toggles; the sign-in purpose brings its apps.
    await t.press("🔔 Webhook");
    expect(t.last().html).toContain("🔔 <b>Webhook</b>: off");
    await t.press("🎯 Purpose");
    await t.press("⬜️ sign-in");
    await t.press("⬅️ Back");
    expect(t.last().html).toContain("🎯 <b>Purpose</b>: sessions, sign-in");
    await t.press("🔑 Sign-in apps");
    await t.press("⬜️ Board");
    await t.press("⬅️ Back");
    expect(t.last().html).toContain("🔑 <b>Sign-in apps</b>: <code>board</code>");
  });

  it("locks the webhook and the exposed mode without a public URL, and names no account it doesn't know", async () => {
    const t = setup({ publicUrl: false });
    await t.open();
    expect(t.last().html).toContain("🔔 <b>Webhook</b>: off");
    expect(t.last().html).toContain("🛠 <b>How to create</b>: in a browser on the bot's machine");
    expect(t.last().html).toContain("signed in as the account that will own the App (your own)");
    expect(await t.press("🔒 🔔 Webhook")).toMatch(/no public URL/);
    await t.press("🛠 How to create");
    // Each way is explained, and why one is locked is in the text, not only on a press.
    expect(t.last().html).toContain("<b>through the bot</b>");
    expect(t.last().html).toContain("🔒 <i>Not here: needs a public URL.</i>");
    expect(await t.press("🔒 Through the bot")).toMatch(
      /through the bot: not here, needs a public URL/,
    );
  });

  it("checks a typed name: the form's limits, the config, GitHub, and couldn't check", async () => {
    const t = setup({
      names: {
        first: { status: "taken", reason: "The bot already has a GitHub App named first." },
        "on-github": { status: "taken", reason: "A GitHub App named on-github exists on GitHub." },
        unsure: { status: "unknown", reason: "GitHub answered 403" },
      },
    });
    await t.open();
    await t.press("📛 Name");
    await t.press("✍️ Type a name");
    await t.answer("Bad Name");
    expect(t.prompts.at(-1)).toMatch(/^⚠️ Lower-case letters/);
    await t.answer("first");
    expect(t.prompts.at(-1)).toMatch(/already has a GitHub App named first/);
    await t.answer("on-github");
    expect(t.prompts.at(-1)).toMatch(/exists on GitHub/);
    await t.answer("unsure");
    expect(t.last().html).toContain(
      "<code>unsure</code> ⚠️ couldn't check on GitHub (GitHub answered 403)",
    );
    expect(t.last().html).toContain("it may still be taken there");
    // Couldn't check doesn't block the action.
    await t.press("🐙 Create on GitHub");
    expect(t.started.map((request) => request.name)).toEqual(["unsure"]);
  });

  it("takes the name back when GitHub refused it late, or no App came back", async () => {
    const t = setup({ login: "zmij" });
    await t.open();
    await t.press("🐙 Create on GitHub");
    expect(t.last().html).toContain("Waiting for GitHub");
    expect(t.last().html).toContain("signed in as <code>zmij</code>");
    expect(t.last().rows?.[0]).toEqual([
      { text: "🌐 Open GitHub", webApp: "https://example.com/tlc/github/app/open?state=s" },
      { text: "📋 Copy the link", copy: "https://example.com/tlc/github/app/new?state=s" },
    ]);
    // The page was opened: the button offers it again.
    t.watch({
      status: "waiting",
      mode: "exposed",
      expiresAt: "2026-12-16T12:30:00.000Z",
      opened: true,
    });
    await t.engine.idle();
    expect(t.last().rows?.[0]?.[0]?.text).toBe("🔁 Open GitHub again");
    await t.press("🚫 GitHub said the name is taken");
    expect(t.cancelled).toEqual(["f1"]);
    expect(t.last().html).toContain("❌ taken on GitHub (GitHub refused it)");
    await t.press("alpha-bot-sessions-app");
    expect(t.last().html).toContain("<code>alpha-bot-sessions-app</code> ✅");
    await t.press("🐙 Create on GitHub");
    t.watch({ status: "expired" });
    await t.engine.idle();
    expect(t.last().html).toContain("❌ taken on GitHub (no App came back");
    expect(t.last().html).toContain("No App came back from GitHub");
    await t.press("🐙 Create on GitHub");
    expect(t.last().html).toContain("GitHub refused that name: pick another.");
    expect(t.started).toHaveLength(2);
  });

  it("follows 'For': a role, existing or new, its name, and asks before removing", async () => {
    const t = setup();
    await t.open();
    await t.press("📦 For");
    await t.press("🎭 playground (now first)");
    expect(t.last().html).toContain("📦 <b>For</b>: the role playground");
    expect(t.last().html).toContain("<code>alpha-bot-playground</code>");
    expect(t.last().html).toContain(
      "📚 <b>Repositories</b>: <code>zmij/one</code>, <code>zmij/two</code>",
    );
    // A new role, typed: added to roles: when the App is written.
    await t.press("📦 For");
    await t.press("✍️ New role");
    await t.answer("Not A Role");
    expect(t.prompts.at(-1) ?? t.last().html).toMatch(/isn't a role's name/);
    await t.answer("alice");
    expect(t.last().html).toContain("📦 <b>For</b>: the role alice (new)");
    expect(t.last().html).toContain("<code>alpha-bot-alice</code>");
    // Unticking a configured repository asks first; the sandboxes' are offered.
    await t.press("📚 Repositories");
    await t.press("☑️ zmij/two");
    expect(t.last().html).toContain("is in the bot's extensions.github.repos");
    await t.press("🗑 Also from the config");
    await t.press("⬜️ alice/stuff");
    await t.press("✍️ Type one");
    await t.answer("Some/Repo");
    expect(t.last().html).toContain(
      "<code>zmij/one</code>, <code>alice/stuff</code>, <code>some/repo</code> (removing from the config: <code>zmij/two</code>)",
    );
    await t.press("🐙 Create on GitHub");
    expect(t.started[0]).toMatchObject({
      name: "alpha-bot-alice",
      binding: { kind: "role", role: "alice", create: true },
      repos: ["zmij/one", "alice/stuff", "some/repo"],
      removeRepos: ["zmij/two"],
      webhook: true,
    });
  });

  it("picks an organization for the owner, and names it as the account GitHub expects", async () => {
    const t = setup({ login: "zmij" });
    await t.open();
    await t.press("👤 Owner: you");
    expect(t.last().html).toContain("press ✍️ Organization and type its login");
    expect(t.buttons()[0]?.text).toBe("👤 zmij (you)");
    expect(t.buttons()[1]?.text).toBe("✍️ Organization");
    expect(await t.press("🔒 🏢 alice")).toMatch(/alice is a user's account/);
    await t.press("🏢 zmij-org");
    expect(t.last().html).toContain("👤 <b>Owner</b>: the organization <code>zmij-org</code>");
    expect(t.last().html).not.toContain("or an organization you administer");
    expect(t.last().html).toContain("signed in as an admin of <code>zmij-org</code>");
    expect(t.buttons().map((b) => b.text)).toContain("👤 Owner: zmij-org");
    await t.press("🐙 Create on GitHub");
    expect(t.started[0]).toMatchObject({ org: "zmij-org", expectedOwner: "zmij-org" });
  });

  it("shows the App created (for another account), checks the install on Done, and restarts", async () => {
    {
      const t = setup({ login: "zmij" });
      await t.open();
      await t.press("🐙 Create on GitHub");
      t.watch({ status: "working" });
      await t.engine.idle();
      expect(t.last().html).toContain("saving it");
      t.watch({ status: "created", app: CREATED });
      await t.engine.idle();
      expect(t.last().html).toContain("GitHub made it for someone-else, not zmij: it is kept.");
      expect(t.last().rows?.[0]?.[0]).toEqual({
        text: "📦 Install on GitHub",
        url: CREATED.installLink,
      });
      await t.press("✅ Done");
      expect(t.checked).toEqual(["f1"]);
      expect(t.last().html).toContain("✅ Installed on <code>zmij</code> (<code>zmij/one</code>)");
      expect(t.last().html).toContain("Not on: <code>zmij/two</code>");
      expect(t.last().html).toContain("🔄 Restart the switchboard to load it.");
      await t.press("🔄 Restart");
      expect(t.last()).toEqual({ html: expect.stringContaining("Restarting the switchboard") });
      // The notice core keeps: this message, as it reads once the switchboard is back.
      expect(t.restarts).toEqual([
        {
          reason: "load the GitHub App alpha-bot-sessions",
          notice: {
            chatId: 1,
            messageId: expect.any(Number),
            html: expect.stringContaining("Created the GitHub App alpha-bot-sessions"),
            data: { app: "alpha-bot-sessions" },
          },
        },
      ]);
      expect(t.restarts[0]?.notice.html).not.toContain("Restarting");
    }
  });

  it("drops the Restart button when a reload loaded the App, and shows the checks", async () => {
    const t = setup({ login: "zmij" });
    await t.open();
    await t.press("🐙 Create on GitHub");
    const loaded: CreatedSummary = { ...CREATED, loaded: { live: true, restart: [] } };
    t.watch({ status: "created", app: loaded });
    await t.engine.idle();
    expect(t.buttons().map((button) => button.text)).not.toContain("🔄 Restart");
    expect(t.last().html).not.toContain("Restart the switchboard");
    t.watch({
      status: "created",
      app: {
        ...loaded,
        install: {
          installations: [{ id: 7, account: "zmij", repos: ["zmij/one"] }],
          missing: ["zmij/two"],
          checks: [
            { ok: true, line: "GitHub knows the App: alpha-bot-sessions (id 42)." },
            { ok: false, line: "It doesn't reach zmij/two (it reaches zmij/one)." },
          ],
        },
      },
    });
    await t.engine.idle();
    expect(t.last().html).toContain("✅ GitHub knows the App: alpha-bot-sessions (id 42).");
    expect(t.last().html).toContain("❌ It doesn't reach zmij/two (it reaches zmij/one).");
  });

  it("ends the form once the App is installed where asked and every check passed", async () => {
    const t = setup({ login: "zmij" });
    await t.open();
    await t.press("🐙 Create on GitHub");
    const loaded: CreatedSummary = { ...CREATED, loaded: { live: true, restart: [] } };
    // Created, not installed yet: the buttons stay (Install, Done, Close).
    t.watch({
      status: "created",
      app: {
        ...loaded,
        install: {
          installations: [],
          missing: ["zmij/one", "zmij/two"],
          checks: [{ ok: false, line: "Not installed yet: install it, then press Done." }],
        },
      },
    });
    await t.engine.idle();
    expect(t.buttons().map((button) => button.text)).toEqual([
      "📦 Install on GitHub",
      "✅ Done",
      "Close",
    ]);
    const stale = t.buttons().find((button) => button.text === "✅ Done")?.data;
    // Installed on both, every check passed: nothing is left to press.
    const installs = {
      installations: [{ id: 7, account: "zmij", repos: ["zmij/one", "zmij/two"] }],
      missing: [],
      checks: [
        { ok: true, line: "GitHub knows the App: alpha-bot-sessions (id 42)." },
        { ok: true, line: "It reaches the repositories asked for: zmij/one, zmij/two." },
      ],
    };
    t.watch({ status: "created", app: { ...loaded, install: installs } });
    await t.engine.idle();
    expect(t.last().rows).toBeUndefined();
    expect(t.last().html).toContain("Created <code>alpha-bot-sessions</code>");
    expect(t.last().html).toContain(
      "✅ It reaches the repositories asked for: zmij/one, zmij/two.",
    );
    expect(t.engine.press(stale, 1).toast).toMatch(/out of date/);
  });

  it("keeps the buttons while a check failed or a restart is still needed", async () => {
    const installs = {
      installations: [{ id: 7, account: "zmij", repos: ["zmij/one", "zmij/two"] }],
      missing: [],
      checks: [{ ok: true, line: "GitHub knows the App: alpha-bot-sessions (id 42)." }],
    };
    {
      const t = setup({ login: "zmij" });
      await t.open();
      await t.press("🐙 Create on GitHub");
      // Not loaded: the Restart button is still needed.
      t.watch({ status: "created", app: { ...CREATED, install: installs } });
      await t.engine.idle();
      expect(t.buttons().map((button) => button.text)).toContain("🔄 Restart");
    }
    {
      const t = setup({ login: "zmij" });
      await t.open();
      await t.press("🐙 Create on GitHub");
      t.watch({
        status: "created",
        app: {
          ...CREATED,
          loaded: { live: true, restart: [] },
          install: {
            ...installs,
            checks: [...installs.checks, { ok: false, line: "The bot can't mint its tokens." }],
          },
        },
      });
      await t.engine.idle();
      expect(t.buttons().map((button) => button.text)).toContain("✅ Done");
    }
  });

  it("keeps the Restart button, with the reason, when the reload couldn't load it", async () => {
    const t = setup({ login: "zmij" });
    await t.open();
    await t.press("🐙 Create on GitHub");
    t.watch({
      status: "created",
      app: { ...CREATED, loaded: { live: false, restart: ["sandboxes (profiles added)"] } },
    });
    await t.engine.idle();
    expect(t.last().html).toContain(
      "🔄 Restart the switchboard to load it (sandboxes (profiles added)).",
    );
    expect(t.buttons().map((button) => button.text)).toContain("🔄 Restart");
  });

  it("acts at once on clear arguments, and opens the form on unclear ones", async () => {
    const clear = setup();
    await clear.open(prefilled("team-bot read for:playground repo:o/r"));
    expect(clear.started).toEqual([
      expect.objectContaining({
        name: "team-bot",
        presets: ["read"],
        binding: { kind: "role", role: "playground" },
        repos: ["o/r"],
      }),
    ]);
    expect(clear.last().html).toContain("Waiting for GitHub");
    const unclear = setup({
      names: { "on-github": { status: "taken", reason: "Taken on GitHub." } },
    });
    await unclear.open(prefilled("on-github for:generic"));
    expect(unclear.started).toEqual([]);
    expect(unclear.last().html).toContain("for:generic: for:&lt;role&gt;");
    expect(unclear.last().html).toContain("Taken on GitHub.");
    const unsure = setup({
      names: { maybe: { status: "unknown", reason: "GitHub answered 500" } },
    });
    await unsure.open(prefilled("maybe"));
    expect(unsure.started).toEqual([]);
    expect(unsure.last().html).toContain("press Create if you're sure");
  });
});

describe("parseAppCommand", () => {
  it("fills what it can and notes the rest", () => {
    expect(parseAppCommand("")).toBeUndefined();
    expect(
      parseAppCommand("my-app sessions sign-in org:acme mode:local apps:a,b for:reviewer repo:O/R"),
    ).toEqual({
      name: "my-app",
      presets: ["sessions", "sign-in"],
      org: "acme",
      mode: "local",
      signInApps: ["a", "b"],
      for: { role: "reviewer" },
      repos: ["o/r"],
      notes: [],
    });
    expect(parseAppCommand("x admin mode:cloud for:a/b/c repo:nope what:1")?.notes).toEqual([
      "admin isn't a purpose (sessions, read, sign-in).",
      "mode is one of exposed, local, manual.",
      "for:a/b/c: for:<role>, a role's name (an existing one or a new one).",
      "repo:nope: a repository is owner/name.",
      "Unknown what: (org:, mode:, apps:, for:, repo:, use:).",
    ]);
  });
});
