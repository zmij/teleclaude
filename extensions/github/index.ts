import { DatabaseSync } from "node:sqlite";
import {
  defineExtension,
  type EventSource,
  type ExtensionDefinition,
} from "../../src/extension-sdk/index.js";
import { GITHUB_REPO, type GithubAccessConfig } from "../../src/shared/github-access.js";
import { type GithubWatchConfig, watchValues } from "../../src/shared/watch.js";
import { ApproveButtons, type ApproveTarget, watchApproveOf } from "./approve.js";
import { fetchGet, type HttpGet } from "./poll.js";
import { GithubProxy } from "./proxy.js";
import { callbackPage, finishPage, githubReadRoute, githubUserRoute } from "./routes.js";
import { GITHUB_USERS_SCHEMA, GithubUserStore } from "./user-store.js";
import { GithubUsers } from "./users.js";
import { GithubWatch, itemOf, sourceWatchOf } from "./watch.js";
import { GithubWebhook, type GithubWebhookConfig } from "./webhook.js";

/**
 * The GitHub extension (README.md): repository watches, polled or by
 * webhook, on its `github` event source.
 */

/**
 * Its config section: the access (`extensions.github`, or the old bot-level
 * `github:`), and the watch and webhook keys, which stay where they are in the
 * bot's config (`watch.github`, `webhooks.github`). The core hands them over
 * as parsed; `error` when the access was wrong, which turns the extension off.
 */
export interface GithubSection {
  watch?: GithubWatchConfig;
  webhook?: GithubWebhookConfig;
  access?: GithubAccessConfig;
  error?: string;
}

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
}

export function githubExtension(
  options: GithubExtensionOptions = {},
  handle: GithubExtensionHandle = {},
): ExtensionDefinition<GithubSection> {
  let watch: GithubWatch | undefined;
  let usersDb: DatabaseSync | undefined;
  let sweep: NodeJS.Timeout | undefined;
  return defineExtension<GithubSection>({
    name: "github",
    description:
      "GitHub repository watches and webhooks, Mini App routes, sign-ins and Approve buttons.",
    parseConfig: (section) => {
      const value = (section ?? {}) as GithubSection;
      if (value.error !== undefined) {
        throw new Error(value.error);
      }
      return {
        ...(value.access !== undefined && { access: value.access }),
        ...(value.watch !== undefined && { watch: value.watch }),
        ...(value.webhook !== undefined && { webhook: value.webhook }),
      };
    },
    activate: async (sdk) => {
      const config = sdk.config;
      let source: EventSource | undefined;
      const access = config.access;
      // Reads for app routes and Approve buttons, with the bot's token.
      const proxy =
        access === undefined
          ? undefined
          : new GithubProxy({
              config: access,
              ...(options.fetch !== undefined && { fetch: options.fetch }),
              ...(options.env !== undefined && { env: options.env }),
              log: (event, text, attributes) => {
                if (event.endsWith(".failed")) {
                  sdk.log.warn(event, text, attributes);
                } else {
                  sdk.log.debug(event, text, attributes);
                }
              },
            });
      // People's own sign-ins (user-auth), in a database of the extension's own.
      let users: GithubUsers | undefined;
      if (access?.userAuth !== undefined) {
        usersDb = new DatabaseSync(sdk.dataPath("users.sqlite"));
        usersDb.exec(GITHUB_USERS_SCHEMA);
        users = new GithubUsers({
          config: access.userAuth,
          store: new GithubUserStore(usersDb),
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
      sdk.apps.pages.register(callbackPage());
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
          return found === undefined ? undefined : sourceWatchOf(found);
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
      // The endpoint is there whenever the extension is on: without a secret it refuses (403).
      const webhook = new GithubWebhook({
        config: config.webhook,
        log: sdk.log,
        onDelivery: (event, payload) => github.handleWebhook(event, payload),
        ...(options.now !== undefined && { now: options.now }),
      });
      handle.webhook = webhook;
      await webhook.loadSecret();
      sdk.endpoints.register(webhook.endpoint());
      sdk.status(() => ({
        ok: true,
        lines: [
          ...(config.webhook !== undefined ? [webhook.describe()] : []),
          ...github.describe(),
        ],
      }));
      watch.start();
    },
    deactivate: () => {
      watch?.stop();
      if (sweep !== undefined) {
        clearInterval(sweep);
      }
      usersDb?.close();
    },
  });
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
