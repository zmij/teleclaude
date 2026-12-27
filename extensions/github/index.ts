import type { KeyObject } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import {
  defineExtension,
  type EventSource,
  type ExtensionDefinition,
  type ExtensionSdk,
} from "../../src/extension-sdk/index.js";
import { watchValues } from "../../src/shared/watch.js";
import { GITHUB_REPO, hasGithubAccess, NO_GITHUB_ACCESS } from "./access.js";
import { registerAppCreation } from "./app-commands.js";
import { AppCreator } from "./app-create.js";
import { ExistingApps, registerExistingApp, USE_PRESS } from "./app-existing.js";
import { checkAppName } from "./app-name.js";
import { ApproveButtons, type ApproveTarget, watchApproveOf } from "./approve.js";
import { type GithubConfig, parseGithubSection } from "./config.js";
import { configuredAppNames, readBotSetup } from "./config-edit.js";
import { importHandoff } from "./handoff.js";
import {
  issueBranchOf,
  OpenItems,
  parseIssueBranchInput,
  parseOpenItemsInput,
} from "./open-items.js";
import { fetchGet, type HttpGet } from "./poll.js";
import { GITHUB_API as GITHUB_API_URL, GithubProxy } from "./proxy.js";
import { callbackPage, finishPage, githubReadRoute, githubUserRoute } from "./routes.js";
import {
  configuredSource,
  describeToken,
  type SessionToken,
  SessionTokens,
  TokenRefusal,
} from "./session-tokens.js";
import { GITHUB_CORE_SETTINGS, registerSettingsTools } from "./settings-tools.js";
import { registerTokenLink } from "./token-link.js";
import { GITHUB_USERS_SCHEMA, GithubUserStore } from "./user-store.js";
import { GithubUsers } from "./users.js";
import { GithubWatch, itemOf, sourceWatchOf } from "./watch.js";
import { GithubWebhook } from "./webhook.js";

/**
 * The GitHub extension (README.md): repository watches, polled or by
 * webhook, on its `github` event source.
 */

/** What tests replace: nothing reaches GitHub there. */
export interface GithubExtensionOptions {
  http?: HttpGet;
  api?: string;
  /** The first watch poll this long after start (default 10 s). */
  startDelayMs?: number;
  now?: () => number;
  /** GitHub's API for app routes, sign-ins and approvals (tests: a fake). */
  fetch?: typeof fetch;
  /** The token source's environment (tests). */
  env?: NodeJS.ProcessEnv;
  /** Reads the client secret and key files (tests). */
  readFile?: (file: string) => Promise<Buffer>;
  /** Reads a GitHub App's private key (tests). */
  readKey?: (file: string) => Promise<KeyObject>;
  /** Creating Apps: whether a browser runs here, and where key files go (tests). */
  hasBrowser?: () => boolean;
  keyDir?: string;
}

/** How often sign-ins of people who lost access to the bot are forgotten. */
const SWEEP_MS = 10 * 60_000;

/** The running extension, for tests. */
export interface GithubExtensionHandle {
  watch?: GithubWatch;
  webhook?: GithubWebhook;
  proxy?: GithubProxy;
  users?: GithubUsers;
  approve?: ApproveButtons;
  tokens?: SessionTokens;
  creator?: AppCreator;
  existing?: ExistingApps;
}

export function githubExtension(
  options: GithubExtensionOptions = {},
  handle: GithubExtensionHandle = {},
): ExtensionDefinition<GithubConfig> {
  let watch: GithubWatch | undefined;
  let creator: AppCreator | undefined;
  let usersDb: DatabaseSync | undefined;
  let sweep: NodeJS.Timeout | undefined;
  return defineExtension<GithubConfig>({
    name: "github",
    description:
      "GitHub repository watches and webhooks, Mini App routes, sign-ins and Approve buttons.",
    parseConfig: parseGithubSection,
    coreSettings: GITHUB_CORE_SETTINGS,
    activate: async (sdk) => {
      // The name on the extension's web pages: the bot's Telegram name, else its config name.
      const botName = sdk.bot.displayName ?? sdk.bot.name;
      // The section as it runs: replaced by a config reload (onConfigChanged below).
      let config = sdk.config;
      /** Using existing Apps (made with the App creator, below). */
      let existing: ExistingApps | undefined;
      const openUsers = (): DatabaseSync => {
        if (usersDb === undefined) {
          usersDb = new DatabaseSync(sdk.dataPath("users.sqlite"));
          usersDb.exec(GITHUB_USERS_SCHEMA);
        }
        return usersDb;
      };
      // What the bot's store handed over when GitHub moved here: kept, then the file goes.
      const handedOver = sdk.handoff.read();
      if (handedOver !== undefined) {
        try {
          const counts = importHandoff(handedOver, sdk.storage, openUsers);
          sdk.handoff.remove();
          sdk.log.info("github.handoff_imported", "took over GitHub data from the bot's store", {
            ...counts,
          });
        } catch (error) {
          sdk.log.warn(
            "github.handoff_failed",
            "could not import GitHub data from the bot's store",
            {
              error: (error as Error).message,
            },
          );
        }
      }
      let source: EventSource | undefined;
      let access = config.access;
      const logAt = (event: string, text: string, attributes: Record<string, string | number>) => {
        if (event.endsWith(".failed")) {
          sdk.log.warn(event, text, attributes);
        } else {
          sdk.log.debug(event, text, attributes);
        }
      };
      // With no token and no App the parts below run, refusing with NO_GITHUB_ACCESS, until a
      // config reload adds either (onConfigChanged): no restart either way.
      if (!hasGithubAccess(access)) {
        sdk.log.info("github.no_access", NO_GITHUB_ACCESS, {});
      }
      // Reads for app routes and Approve buttons, with the bot's token (or an App's).
      const proxy = new GithubProxy({
        config: access,
        ...(options.fetch !== undefined && { fetch: options.fetch }),
        ...(options.env !== undefined && { env: options.env }),
        log: logAt,
        appToken: async (repo) => (await tokens.token(repo)).token,
      });
      // Tokens for sessions: the bot's own, or its Apps' installation tokens.
      const tokens: SessionTokens = new SessionTokens({
        apps: config.apps,
        repos: access.repos,
        ownToken: () => proxy.ownToken(),
        ...(access.token !== undefined && { ownSource: configuredSource(access.token) }),
        ...(options.fetch !== undefined && { fetch: options.fetch }),
        ...(options.now !== undefined && { now: options.now }),
        ...(options.readKey !== undefined && { readKey: options.readKey }),
        log: logAt,
      });
      handle.tokens = tokens;
      registerTokenTool(sdk, tokens);
      // Which configured repositories no App covers, for status; never in the way of starting.
      void tokens.checkCoverage();
      registerSpawnMethods(
        sdk,
        () => access.repos,
        () => access.slug ?? {},
        options,
        (repo) => tokenFor(tokens, repo),
      );
      // People's own sign-ins (user-auth), in a database of the extension's own.
      let users: GithubUsers | undefined;
      if (access.userAuth !== undefined) {
        users = new GithubUsers({
          config: access.userAuth,
          store: new GithubUserStore(openUsers()),
          ...(options.fetch !== undefined && { fetch: options.fetch }),
          ...(options.now !== undefined && { now: options.now }),
          ...(options.readFile !== undefined && { readFile: options.readFile }),
          log: (level, event, text, attributes) => sdk.log[level](event, text, attributes),
        });
        const signedIn = users;
        // People who lost access to the bot lose their GitHub sign-in (revoked on GitHub too).
        sweep = setInterval(() => {
          void signedIn.forgetWithoutAccess((userId) => sdk.bot.hasAccess(userId));
        }, SWEEP_MS);
        sweep.unref();
      }
      const approve = new ApproveButtons({
        apps: sdk.apps,
        proxy: () => proxy,
        users: () => users,
        storage: sdk.storage,
        ...(options.now !== undefined && { now: options.now }),
        warn: (event, text, attributes) => sdk.log.warn(event, text, attributes),
      });
      Object.assign(handle, { proxy, users, approve });
      const routeDeps = {
        proxy: () => proxy,
        users: () => users,
        approve,
        push: sdk.apps.push,
      };
      sdk.appRoutes.register(githubReadRoute(routeDeps));
      sdk.appRoutes.register(githubUserRoute(routeDeps));
      sdk.apps.pages.register(callbackPage(botName));
      sdk.apps.pages.register(finishPage(routeDeps));
      /** The Approve button (and the app's link) for a target, its head read now. */
      const approveRows = async (target: Omit<ApproveTarget, "sha">, link: boolean) => {
        const sha = await approve.head(target);
        const id = approve.remember({ ...target, sha });
        const open = link ? sdk.apps.directLink(target.app, `pr-${target.pr}`) : undefined;
        return [
          [sdk.buttons.callback(`✅ Approve #${target.pr}`, `a:${id}`)],
          ...(open === undefined ? [] : [[sdk.buttons.url("Open in app", open)]]),
        ];
      };
      sdk.buttons.onPress(async (press) => {
        // `u:<id>:y|n`: the owner's confirmation of an existing App (app-existing.ts).
        if (press.data.startsWith(USE_PRESS)) {
          return (
            (await existing?.press(press)) ?? {
              toast: "This question is too old: ask again.",
              alert: true,
            }
          );
        }
        // `a:<id>`: a button this extension sent; `approve:…`: one the core sent before.
        const target = press.data.startsWith("a:")
          ? approve.recall(press.data.slice(2))
          : legacyTarget(press.data);
        if (target === undefined) {
          return {
            toast: "This button is too old: open the pull request in the app.",
            alert: true,
          };
        }
        const result = await approve.press({ userId: press.user.id, key: press.data, target });
        sdk.log.info("approve.pressed", "an Approve button was pressed", {
          user_id: press.user.id,
          repo: target.repo,
          pr: target.pr,
          outcome: result.outcome,
        });
        return {
          toast: result.toast,
          alert: result.alert,
          ...(result.signInLink !== undefined && {
            ephemeral: {
              text: `${result.toast} Then come back and tap Approve again.`,
              buttons: [[sdk.buttons.url(`Open #${target.pr} to sign in`, result.signInLink)]],
            },
          }),
        };
      });
      sdk.tools.register({
        name: "post_approve",
        description:
          "Post a message with a button that approves a GitHub pull request as whoever presses it (twice, to confirm), through their GitHub sign-in in a Mini App with a github-user route for the repository.",
        inputSchema: {
          type: "object",
          properties: {
            chat_id: { type: "integer", description: "The chat to post in." },
            thread_id: { type: "integer", description: "Its forum topic, if any." },
            text: { type: "string", description: "The message." },
            format: { type: "string", enum: ["plain", "markdown", "html"] },
            repo: { type: "string", description: "owner/name" },
            pr: { type: "integer", description: "The pull request's number." },
            app: { type: "string", description: "The app whose GitHub sign-in approves." },
            link: {
              type: "boolean",
              description: 'Also an "Open in app" link under it (default true).',
            },
          },
          required: ["chat_id", "text", "repo", "pr", "app"],
        },
        handle: async (input, caller) => {
          const asked = parsePostApprove(input);
          if (typeof asked === "string") {
            return { text: asked, error: true };
          }
          if (!caller.maySendTo(asked.chatId)) {
            return { text: "this bot may not post in that chat", error: true };
          }
          let buttons: Awaited<ReturnType<typeof approveRows>>;
          try {
            buttons = await approveRows(asked.target, asked.link);
          } catch (error) {
            return { text: (error as Error).message, error: true };
          }
          const ids = await sdk.telegram.send(asked.chatId, asked.text, {
            ...(asked.threadId !== undefined && { threadId: asked.threadId }),
            ...(asked.format !== undefined && { format: asked.format }),
            buttons,
          });
          return { text: `sent message ${ids.join(", ")} with an Approve button` };
        },
      });
      sdk.skills.add(
        "`github_post_approve` posts a message with an Approve button for a pull request: whoever presses it (twice, to confirm) approves it as themselves, through their GitHub sign-in in the app you name (which needs a `github-user` route for the repository; the bot needs `extensions.github.user-auth` with `actions: [approve]`). The pull request's head is read when the message goes out, so a press approves only that commit. Its presses never reach you.",
      );
      watch = new GithubWatch({
        config: () => config.watch,
        storage: sdk.storage,
        source: () => source,
        http: options.http ?? fetchGet(),
        log: sdk.log,
        ...(options.now !== undefined && { now: options.now }),
        ...(options.api !== undefined && { api: options.api }),
        ...(options.startDelayMs !== undefined && { startDelayMs: options.startDelayMs }),
      });
      handle.watch = watch;
      const github = watch;
      source = sdk.events.source({
        name: "github",
        watchFor: (repo, event) => {
          const found = github.watchFor(repo, event);
          return found === undefined ? undefined : sourceWatchOf(found, itemOf(event));
        },
        values: (event) => {
          const item = itemOf(event);
          return item === undefined ? {} : watchValues(item);
        },
        buttons: async (_watch, event) => {
          const target = watchApproveOf(config.watch, itemOf(event));
          if (target === undefined) {
            return undefined;
          }
          try {
            return await approveRows(target, true);
          } catch (error) {
            // The Approve button couldn't be made (set-up, or GitHub): post without it.
            sdk.log.warn(
              "watch.approve_button_failed",
              "a watch post went out without its Approve button",
              { repo: target.repo, number: target.pr, error: (error as Error).message },
            );
            const open = sdk.apps.directLink(target.app, `pr-${target.pr}`);
            return open === undefined ? undefined : [[sdk.buttons.url("Open in app", open)]];
          }
        },
      });
      /** The bot's configured token (no App), as text; undefined without one. */
      const ownToken = async (): Promise<string | undefined> => {
        try {
          return (await proxy.ownToken())?.reveal();
        } catch {
          return undefined;
        }
      };
      /** A GET of GitHub's API: its JSON, or undefined when it isn't there or GitHub can't say. */
      const githubGet = async (apiPath: string, token?: string): Promise<unknown> => {
        try {
          const response = await (options.fetch ?? fetch)(new URL(apiPath, GITHUB_API_URL), {
            redirect: "error",
            signal: AbortSignal.timeout(10_000),
            headers: {
              accept: "application/vnd.github+json",
              "x-github-api-version": "2022-11-28",
              "user-agent": "teleclaude",
              ...(token !== undefined && { authorization: `Bearer ${token}` }),
            },
          });
          return response.ok ? await response.json() : undefined;
        } catch {
          return undefined;
        }
      };
      // Creating Apps (manifest flow), run here in the switchboard; the owner hears how it went.
      creator = new AppCreator({
        log: sdk.log,
        botName,
        ...(sdk.bot.config !== undefined && { config: sdk.bot.config }),
        ...(sdk.bot.publicUrl !== undefined && { publicUrl: sdk.bot.publicUrl }),
        repos: () => access.repos,
        apps: () => config.apps.map((app) => app.name),
        appUrl: (appId) => sdk.apps.get(appId)?.url,
        dataPath: sdk.dataPath,
        owner: {
          send: (text, buttons) =>
            sdk.telegram.owner(text, buttons === undefined ? {} : { buttons }),
          file: (file, caption) => sdk.telegram.ownerFile(file, caption),
          takeDocument: (claim) => sdk.telegram.takeOwnerDocument(claim),
          url: (text, url) => sdk.buttons.url(text, url),
        },
        // A repository's id for the install link: with an App's token on it, the bot's, or none.
        repoId: async (repo) => {
          const token = (await tokenFor(tokens, repo)) ?? (await ownToken());
          const answer = await githubGet(`/repos/${repo}`, token);
          const id = (answer as { id?: unknown } | undefined)?.id;
          return typeof id === "number" && Number.isSafeInteger(id) ? id : undefined;
        },
        // A new App goes live by reloading the config, and is checked through the bot's own tokens.
        reload: () => sdk.bot.reloadConfig(),
        sessionToken: async (app, repo) => {
          const token = await tokens.token(repo, app);
          if (token.as.kind !== "app") {
            throw new Error(token.note ?? "it gave the bot's own token, not the App's");
          }
        },
        ...(options.fetch !== undefined && { fetch: options.fetch }),
        ...(options.now !== undefined && { now: options.now }),
        ...(options.hasBrowser !== undefined && { hasBrowser: options.hasBrowser }),
        ...(options.keyDir !== undefined && { keyDir: options.keyDir }),
      });
      handle.creator = creator;
      const made = creator;
      const botConfig = sdk.bot.config;
      // Using an App that already exists: its key through a secret link, checked like a created one's.
      existing = new ExistingApps({
        creator,
        secretLink: (link, received) => sdk.links.secret(link, received),
        owner: {
          id: sdk.bot.ownerId,
          send: (text, buttons) =>
            sdk.telegram.owner(text, buttons === undefined ? {} : { buttons }),
        },
        buttons: { callback: sdk.buttons.callback, url: sdk.buttons.url },
        log: sdk.log,
        ...(options.fetch !== undefined && { fetch: options.fetch }),
      });
      handle.existing = existing;
      registerExistingApp(sdk, existing);
      registerAppCreation(sdk, creator, {
        existing,
        bot: sdk.bot.name,
        creator,
        setup: async () =>
          botConfig === undefined ? undefined : readBotSetup(botConfig.file, botConfig.section),
        checkName: (name, owner) =>
          checkAppName(name, owner, {
            configured: async () => [
              ...config.apps.map((app) => app.name),
              ...(botConfig === undefined
                ? []
                : await configuredAppNames(botConfig.file, botConfig.section)),
            ],
            keyDir: made.keyDir ?? sdk.dataPath("keys"),
            token: ownToken,
            ...(options.fetch !== undefined && { fetch: options.fetch }),
          }),
        ownerLogin: () => {
          const link = users?.linkOf(sdk.bot.ownerId);
          return link?.state === "active" ? link.login : undefined;
        },
        ownerOrgs: async () => {
          const token = await users?.token(sdk.bot.ownerId);
          if (token === undefined) {
            return [];
          }
          const orgs = await githubGet("/user/orgs?per_page=100", token.reveal());
          return Array.isArray(orgs)
            ? orgs.flatMap((org) => {
                const login = (org as { login?: unknown } | null)?.login;
                return typeof login === "string" ? [login] : [];
              })
            : [];
        },
        isOrganization: async (login) => {
          const account = (await githubGet(
            `/users/${encodeURIComponent(login)}`,
            await ownToken(),
          )) as { type?: unknown } | undefined;
          return typeof account?.type === "string" ? account.type === "Organization" : undefined;
        },
        miniApps: () =>
          sdk.apps
            .list()
            .filter((app) => !app.discarded)
            .map((app) => ({ id: app.id, title: app.title })),
      });
      // The bot's token, handed over through a one-shot secret link (the owner's).
      registerTokenLink(sdk, {
        current: () => (access.token === undefined ? undefined : configuredSource(access.token)),
        taken: async () => {
          // The same file again changes no config: a token read before is forgotten here.
          proxy.update(access);
          const token = await ownToken();
          if (token === undefined) {
            return "but its token couldn't be read (see the extension's status)";
          }
          const user = (await githubGet("/user", token)) as { login?: unknown } | undefined;
          return typeof user?.login === "string"
            ? `GitHub knows it as @${user.login}`
            : "GitHub didn't say whose it is (a token of an App's, or GitHub refused it)";
        },
      });
      // Binding Apps to roles and the repositories, for sessions holding a settings role.
      registerSettingsTools(sdk, { config: () => config });
      // Back after the form's restart (an App the reload couldn't load): the form's message says so.
      sdk.bot.onRestarted((restarted) => {
        const app = (restarted.data as { app?: unknown } | undefined)?.app;
        sdk.log.info("github.app_create.restarted", "the switchboard is back after a new App", {
          ...(typeof app === "string" && { app }),
        });
      });
      // The endpoint is there whenever the extension is on: without a secret it refuses (403).
      const webhook = new GithubWebhook({
        config: config.webhook,
        apps: config.apps,
        log: sdk.log,
        onDelivery: (event, payload) => github.handleWebhook(event, payload),
        onInstallation: (event, payload) => {
          made.installationEvent(event, payload);
          void handle.tokens?.installationsChanged();
        },
        ...(options.now !== undefined && { now: options.now }),
      });
      handle.webhook = webhook;
      await webhook.loadSecret();
      // A config reload (an App the form just created, say): the new section goes live here.
      sdk.onConfigChanged(async (next) => {
        const restart: string[] = [];
        // A token source or Apps added (or taken away) take effect here: the proxy and the
        // session tokens are always there, with the access they are given.
        const before = access.userAuth;
        const after = next.access.userAuth;
        if ((before === undefined) !== (after === undefined)) {
          restart.push("user-auth turned on or off");
        } else if (after !== undefined && users?.update(after) === false) {
          restart.push("user-auth's key file");
        }
        const had = hasGithubAccess(access);
        proxy.update(next.access);
        tokens.update({
          apps: next.apps,
          repos: next.access.repos,
          ...(next.access.token !== undefined && {
            ownSource: configuredSource(next.access.token),
          }),
        });
        access = next.access;
        config = next;
        // A new App's own webhook secret is taken here too.
        await webhook.update(config.webhook, next.apps);
        void tokens.checkCoverage();
        const has = hasGithubAccess(access);
        if (had !== has) {
          sdk.log.info(
            "github.access_changed",
            has ? "the extension has GitHub access now" : NO_GITHUB_ACCESS,
            {},
          );
        }
        sdk.log.info("github.reconfigured", "took the reloaded config", {
          apps: config.apps.length,
          restart: restart.length,
        });
        return { restart };
      });
      sdk.endpoints.register(webhook.endpoint());
      for (const endpoint of creator.endpoints()) {
        sdk.endpoints.register(endpoint);
      }
      sdk.status(() => ({
        ok: true,
        lines: [
          ...(config.webhook !== undefined ? [webhook.describe()] : []),
          ...github.describe(),
          tokens.describe(),
        ],
      }));
      watch.start();
    },
    deactivate: () => {
      watch?.stop();
      creator?.stop();
      if (sweep !== undefined) {
        clearInterval(sweep);
      }
      usersDb?.close();
    },
  });
}

/** A token for a repository, as text for a request's header; undefined when there is none. */
async function tokenFor(tokens: SessionTokens, repo: string): Promise<string | undefined> {
  try {
    return (await tokens.token(repo)).token.reveal();
  } catch {
    return undefined;
  }
}

/**
 * What the runner parts call for the spawn form
 * (docs/design/runner-extensions.md#how-the-github-extension-uses-it): only for
 * the configured `repos`; a runner part's input is untrusted.
 */
function registerSpawnMethods(
  sdk: ExtensionSdk<GithubConfig>,
  repos: () => readonly string[],
  slug: () => { off: true } | { model?: string },
  options: GithubExtensionOptions,
  token: (repo: string) => Promise<string | undefined>,
): OpenItems {
  const items = new OpenItems({
    http: options.http ?? fetchGet(),
    token,
    log: sdk.log,
    ...(options.now !== undefined && { now: options.now }),
    ...(options.api !== undefined && { api: options.api }),
  });
  const allowed = (repo: string): void => {
    if (!repos().includes(repo)) {
      throw new Error(`${repo} is not in the bot's extensions.github.repos`);
    }
  };
  const openItems = async (input: unknown) => {
    const asked = parseOpenItemsInput(input);
    allowed(asked.repo);
    return items.page(asked.repo, asked.kind, asked.offset, asked.limit);
  };
  sdk.methods.register("open-items", openItems);
  // The same list for Mini Apps' `method` routes (a board's open pull requests), POSTed as JSON.
  sdk.apps.methods.register("open-items", openItems);
  sdk.methods.register("issue-branch", async (input) => {
    const asked = parseIssueBranchInput(input);
    allowed(asked.repo);
    return issueBranchOf(
      {
        items,
        storage: sdk.storage,
        slug: slug(),
        ask: (request) => sdk.helpers.ask(request),
        log: sdk.log,
      },
      asked.repo,
      asked.number,
    );
  });
  return items;
}

/** The help the sessions' `teleclaude:extensions` skill gets about tokens. */
const TOKEN_SKILL = [
  "`github_token` gives you a GitHub token, so you can push and open pull requests without keys of your own: an installation token of one of the bot's GitHub Apps (you then act as that App's bot), or, on a bot without Apps, the bot's configured token (token-env, token-file or token-command; whose it is depends on what the owner configured). With Apps, name the repository (`repo: owner/name`). The App is chosen in this order: the App of your roles (a role's `github-app` in the bot's config, the first installed on the repository), else the bot's default App for the repository (the first of its Apps installed there); the answer says which App and why. The owner's own sessions may name another (`app: <name>`); a sandbox session never can. `teleclaude git-credential` and `teleclaude github-token` choose the same way (and take `--app=<name>`). Use the token as `GH_TOKEN` for one command (`GH_TOKEN=<token> gh pr create ...`); never write it into files, commits, logs or messages.",
  "For git, let it ask teleclaude itself, once per clone (the session must stay attached to the bot):",
  "```sh\ngit config credential.https://github.com.helper '!teleclaude git-credential --bot=<bot>'\ngit config credential.https://github.com.useHttpPath true\n```",
  "and for gh, `GH_TOKEN=\"$(teleclaude github-token --bot=<bot> --repo=owner/name)\" gh ...`. They ask as the session whose shell runs them (`CLAUDE_CODE_SESSION_ID`), so they get the App of that session's roles. Without `teleclaude` on PATH, the plugin's `bin/teleclaude` works the same.",
].join("\n\n");

/** The Apps a caller's roles are bound to (`roles.<role>.github-app`), in the order it holds them. */
export function roleAppsOf(
  roles: readonly { name: string; githubApp?: string }[],
  held: readonly string[],
): { role: string; app: string }[] {
  return held.flatMap((role) => {
    const app = roles.find((entry) => entry.name === role)?.githubApp;
    return app === undefined ? [] : [{ role, app }];
  });
}

/** `github_token`: a token for the calling session (README.md#whom-sessions-act-as). */
function registerTokenTool(sdk: ExtensionSdk<GithubConfig>, tokens: SessionTokens): void {
  sdk.tools.register({
    name: "token",
    description:
      "A GitHub token for this session, to push and open pull requests without keys of its own: an installation token of one of the bot's GitHub Apps for the repository (then it acts as that App's bot), or, on a bot without Apps, the bot's configured token (token-env, token-file or token-command). The App is your roles' App (a role's github-app), else the bot's default App for the repository; the answer says which and why. The owner's own sessions may name another with `app`.",
    inputSchema: {
      type: "object",
      properties: {
        repo: {
          type: "string",
          description: "owner/name: the repository (needed when the bot uses a GitHub App).",
        },
        app: {
          type: "string",
          description:
            "The name of the bot's GitHub App to act as (the owner's sessions; a sandbox only one of its roles' Apps). Without it, your roles' App, else the first of the bot's Apps installed on the repository.",
        },
      },
    },
    handle: async (input, caller) => {
      const asked = parseTokenInput(input);
      if (typeof asked === "string") {
        return { text: asked, error: true };
      }
      if (caller.outside === true && asked.app === undefined) {
        return {
          text: "outside a session, name the App (--app): no session's roles choose it",
          error: true,
        };
      }
      let token: SessionToken;
      try {
        token = await tokens.token(asked.repo, {
          ...(asked.app !== undefined && { app: asked.app }),
          roles: roleAppsOf(sdk.bot.roles(), caller.roles),
          ...(caller.sandbox === true && { sandbox: true }),
        });
      } catch (error) {
        if (error instanceof TokenRefusal) {
          return { text: error.message, error: true };
        }
        throw error;
      }
      sdk.log.info("session_token.given", "a session got a GitHub token", {
        kind: token.as.kind,
        ...(token.as.kind === "app" && { app: token.as.app }),
        ...(asked.repo !== undefined && { repo: asked.repo.toLowerCase() }),
        ...(caller.name !== undefined && { session: caller.name }),
      });
      return {
        text: describeToken(token, asked.repo?.toLowerCase()),
        data: {
          token: token.token.reveal(),
          ...(token.expiresAt !== undefined && { expiresAt: token.expiresAt }),
          as:
            token.as.kind === "app"
              ? { app: token.as.app }
              : { configured: token.as.source ?? "token" },
          ...(token.why !== undefined && { why: token.why }),
          ...(token.note !== undefined && { note: token.note }),
        },
      };
    },
  });
  sdk.skills.add(TOKEN_SKILL);
}

/** `github_token`'s input; a string says what is wrong. */
export function parseTokenInput(input: unknown): { repo?: string; app?: string } | string {
  const value = (input ?? {}) as Record<string, unknown>;
  const unknown = Object.keys(value).filter((key) => key !== "repo" && key !== "app");
  if (unknown.length > 0) {
    return `unknown field(s) ${unknown.join(", ")}`;
  }
  if (
    value.repo !== undefined &&
    (typeof value.repo !== "string" || !GITHUB_REPO.test(value.repo))
  ) {
    return "repo must be owner/name";
  }
  if (
    value.app !== undefined &&
    (typeof value.app !== "string" || !/^[a-z0-9][a-z0-9-]{0,38}$/.test(value.app))
  ) {
    return "app must name one of the bot's GitHub Apps";
  }
  return {
    ...(typeof value.repo === "string" && { repo: value.repo }),
    ...(typeof value.app === "string" && { app: value.app }),
  };
}

/** An Approve button the core sent before the move: `approve:<app>:<owner/name>#<pr>@<sha>`. */
function legacyTarget(data: string): ApproveTarget | undefined {
  const match =
    /^approve:([a-z][a-z0-9-]{2,39}):([a-z0-9][a-z0-9-]{0,38}\/[a-z0-9._-]{1,100})#([1-9][0-9]{0,9})@([0-9a-f]{40}|[0-9a-f]{64})$/.exec(
      data,
    );
  return match === null
    ? undefined
    : {
        app: match[1] as string,
        repo: match[2] as string,
        pr: Number(match[3]),
        sha: match[4] as string,
      };
}

/** The post_approve tool's input, checked; a string says what is wrong. */
/** Reads `post_approve`'s input; a string names what is wrong. */
export function parsePostApprove(input: unknown):
  | {
      chatId: number;
      threadId?: number;
      text: string;
      format?: "plain" | "markdown" | "html";
      target: Omit<ApproveTarget, "sha">;
      link: boolean;
    }
  | string {
  const value = (input ?? {}) as Record<string, unknown>;
  // The head is read when the message goes out, never taken from the request.
  const known = ["chat_id", "thread_id", "text", "format", "repo", "pr", "app", "link"];
  const unknown = Object.keys(value).filter((key) => !known.includes(key));
  if (unknown.length > 0) {
    return `unknown field(s) ${unknown.join(", ")}`;
  }
  const integer = (field: unknown) => typeof field === "number" && Number.isSafeInteger(field);
  if (!integer(value.chat_id) || value.chat_id === 0) {
    return "chat_id must be a chat id";
  }
  if (value.thread_id !== undefined && !integer(value.thread_id)) {
    return "thread_id must be a topic id";
  }
  if (typeof value.text !== "string" || value.text.trim() === "") {
    return "text must be the message";
  }
  if (
    value.format !== undefined &&
    value.format !== "plain" &&
    value.format !== "markdown" &&
    value.format !== "html"
  ) {
    return "format must be plain, markdown or html";
  }
  if (typeof value.repo !== "string" || !GITHUB_REPO.test(value.repo)) {
    return "repo must be owner/name";
  }
  if (!integer(value.pr) || (value.pr as number) < 1) {
    return "pr must be a pull request's number";
  }
  if (typeof value.app !== "string" || !/^[a-z][a-z0-9-]{2,39}$/.test(value.app)) {
    return "app must be an app's id";
  }
  if (value.link !== undefined && typeof value.link !== "boolean") {
    return "link must be true or false";
  }
  return {
    chatId: value.chat_id as number,
    ...(value.thread_id !== undefined && { threadId: value.thread_id as number }),
    text: value.text,
    ...(value.format !== undefined && { format: value.format as "plain" | "markdown" | "html" }),
    target: { repo: value.repo.toLowerCase(), pr: value.pr as number, app: value.app },
    link: value.link !== false,
  };
}

export default githubExtension();
