/**
 * Creating a GitHub App through GitHub's manifest flow (README.md#creating-an-app),
 * run whole in the switchboard: no session and no model is in the loop. The
 * Telegram command, the session tool and the CLI only start a flow and read
 * its state; the owner hears how it went from the extension in Telegram.
 *
 * Three modes, the best that can work picked by itself (the owner may name one):
 *
 * - **exposed** (the bot's listener has a public URL): the link opens a page
 *   the bot serves, which posts the manifest to GitHub; GitHub redirects back
 *   to the bot's endpoint with a code.
 * - **local**: an HTML file with the form, opened on this machine, and a
 *   one-shot listener on 127.0.0.1 (a random port) for the redirect, closed
 *   after use or when the flow times out.
 * - **manual** (nothing can reach teleclaude back): the owner gets the form as
 *   a file, creates the App, downloads its private key from GitHub and sends
 *   it to the bot. The switchboard takes that document straight to the key file,
 *   deletes the owner's message at once and never stores it; the App's id
 *   comes from GitHub with the key's own JWT. A poor flow: the owner is told.
 *
 * In every mode `state` is checked, a code is exchanged once, and the
 * secrets GitHub hands over (key, client secret, webhook secret) go only to
 * new files (mode 600, never overwriting), never to a log, a reply or a session.
 */

import { createPrivateKey, type KeyObject, randomBytes } from "node:crypto";
import { lstat, mkdir, readFile, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { homedir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type {
  EndpointDefinition,
  ExtensionButton,
  ExtensionLog,
  ReloadOutcome,
} from "../../src/extension-sdk/index.js";
import { APP_NAME } from "./access.js";
import {
  type AppCheck,
  type InstallationSeen,
  type InstallState,
  installationOf,
  installUrl,
  missingFrom,
  repoNames,
} from "./app-install.js";
import {
  type AppManifest,
  buildManifest,
  installLink,
  MAX_APP_NAME,
  manifestFormAction,
  manifestPage,
  PERMISSION_PRESETS,
  presetPermissions,
  resultPage,
} from "./app-manifest.js";
import {
  type AddAppResult,
  type AppBinding,
  type AppEntry,
  addGithubApp,
  ConfigEditError,
  configuredAppNames,
  writeExclusive,
} from "./config-edit.js";
import { escapeHtml, layoutPage } from "./page.js";
import { GITHUB_API } from "./proxy.js";
import { appJwt } from "./session-tokens.js";

export const APP_MODES = ["exposed", "local", "manual"] as const;
export type AppMode = (typeof APP_MODES)[number];

/** The endpoints of the exposed mode, under the listener's base path. */
export const NEW_APP_PATH = "/github/app/new";
export const CREATED_APP_PATH = "/github/app/created";
/** The page a Telegram button opens, which opens NEW_APP_PATH in the system browser. */
export const OPEN_APP_PATH = "/github/app/open";

/** How long a flow waits for the person (and the manual mode for the key). */
export const FLOW_MS = 30 * 60_000;
/** A private key is a few kilobytes. */
const MAX_KEY_BYTES = 64 * 1024;
const TIMEOUT_MS = 15_000;
/** A name both GitHub and `apps` take: lower-case letters, digits and -. */
export const NEW_APP_NAME = new RegExp(`^[a-z0-9][a-z0-9-]{0,${MAX_APP_NAME - 1}}$`);
const ORG = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/;
const CODE = /^[A-Za-z0-9_-]{1,200}$/;

/** What starting a flow asks for. */
export interface CreateRequest {
  name: string;
  presets: string[];
  /** The organization that owns the App; the person's own account without it. */
  org?: string;
  /** Forced; the best that can work without it. */
  mode?: AppMode;
  /** Mini Apps (ids) people sign in through, for the sign-in preset's callbacks. */
  signInApps?: string[];
  /**
   * The account GitHub should make it for (the owner's login, or the org): a
   * created App owned by another is noticed and said, and kept.
   */
  expectedOwner?: string;
  /** Whether the App gets the bot's webhook (default: when the bot has a public URL). */
  webhook?: boolean;
  /** "For": the bot (default), or a role, whose `github-app` it becomes. */
  binding?: AppBinding;
  /** Repositories to install it on: added to the bot's `extensions.github.repos`. */
  repos?: string[];
  /** Configured repositories the owner chose to remove from the config. */
  removeRepos?: string[];
}

/** Where a flow is, as the tool and the CLI read it (never a secret). */
export type FlowState =
  | { status: "waiting"; mode: AppMode; expiresAt: string; opened?: boolean }
  | { status: "working" }
  | { status: "created"; app: CreatedSummary }
  | { status: "failed"; error: string }
  | { status: "expired" }
  | { status: "cancelled" };

/** What is said about a created App: its name, id, key path and install link. */
export interface CreatedSummary {
  name: string;
  slug: string;
  id: number;
  keyFile: string;
  installLink: string;
  /** The account that owns it on GitHub. */
  owner?: string;
  /** The account it was meant for, when GitHub made it for another. */
  expectedOwner?: string;
  /** The repositories picked (to install it on). */
  repos: string[];
  /** Picked repositories the install link couldn't pre-select: ticked by hand. */
  unselected: string[];
  /** What was written, or why not: lines for the owner (never a secret). */
  lines: string[];
  /** Whether the config was written (a reload, else a restart, then loads it). */
  configWritten: boolean;
  /**
   * Whether the bot loaded it without a restart (a config reload), or what
   * still needs one; absent when the config wasn't written or can't be reloaded.
   */
  loaded?: { live: boolean; restart: string[]; error?: string };
  /** The installations seen, once the owner installed it. */
  install?: InstallState;
}

/** A started flow: what the starter shows. */
export interface Started {
  flow: string;
  mode: AppMode;
  /** The link (exposed), or the form's file (local, manual). */
  link?: string;
  /** The exposed mode's opener page, for a Telegram button (it opens `link` in the system browser). */
  openPage?: string;
  file?: string;
  expiresAt: string;
  /** For the starter: what to do now. */
  text: string;
  /** Whether the owner got the link in their private chat (a flow nobody watches). */
  toldOwner?: boolean;
  /** The waiting flow of the same name it took over (cancelled). */
  replaced?: string;
}

/** How a flow is started, besides its request. */
export interface StartOptions {
  /** Hears every change (the form's progress); while it returns true, the owner gets no messages of the flow's own. */
  watch?: (state: FlowState) => boolean;
  /** Cancels a flow of the same name still waiting, instead of refusing (the owner's form). */
  replace?: boolean;
}

export interface AppCreatorDeps {
  log: ExtensionLog;
  /** The bot's name on its pages (its Telegram name, else its username). */
  botName?: string;
  /** The bot's config file and section; without them nothing can be written. */
  config?: { file: string; section: readonly [string, string] };
  /** The listener's public URL (the exposed mode). */
  publicUrl?: string;
  /** The bot's repositories (`extensions.github.repos`), for the install gaps. */
  repos: () => string[];
  /** The Apps the running config has (more may be in the file already). */
  apps: () => string[];
  /** A Mini App's public URL (ending with /), for sign-in callbacks. */
  appUrl: (appId: string) => string | undefined;
  /** Where the form's file is written (the extension's data folder). */
  dataPath: (file: string) => string;
  owner: {
    send: (text: string, buttons?: ExtensionButton[][]) => Promise<unknown>;
    file: (file: string, caption: string) => Promise<unknown>;
    takeDocument: (claim: {
      timeoutMs: number;
      maxBytes: number;
      accepts: (fileName: string | undefined) => boolean;
    }) => {
      document: Promise<{ bytes: Buffer; caption?: string; deleted: boolean } | undefined>;
      cancel: () => void;
    };
    url: (text: string, url: string) => ExtensionButton;
  };
  /** Whether a browser can run on this machine (default: macOS, or a display). */
  hasBrowser?: () => boolean;
  /** Where the key and secret files go (default: the config file's folder). */
  keyDir?: string;
  /** A repository's numeric id, for the install link (undefined: not known). */
  repoId?: (repo: string) => Promise<number | undefined>;
  /**
   * Reads the bot's config again once the App is written to it (`sdk.bot.reloadConfig`),
   * so the bot uses the App without a restart.
   */
  reload?: () => Promise<ReloadOutcome>;
  /**
   * Mints a session token of the loaded App for a repository, as sessions get
   * one; throws why not. A check that the bot itself took the App.
   */
  sessionToken?: (app: string, repo: string) => Promise<void>;
  fetch?: typeof fetch;
  now?: () => number;
  flowMs?: number;
}

interface Flow {
  id: string;
  state: string;
  request: CreateRequest;
  mode: AppMode;
  manifest: AppManifest;
  expiresAt: number;
  status: FlowState;
  file?: string;
  timer?: NodeJS.Timeout;
  close?: () => void;
  /** Told of every change (the form's progress); false: nobody is there, so the owner is messaged. */
  watch?: (state: FlowState) => boolean;
  /** The created App's key file and owner's account id, for the installation check. */
  created?: { keyFile: string; appId: number; ownerId?: number };
  /** What its starter was given (the link to give again while it waits). */
  started?: Started;
}

/** The secrets of a new App, as GitHub handed them over (kept in memory only until written). */
interface Conversion {
  id: number;
  slug: string;
  name: string;
  owner?: string;
  ownerId?: number;
  pem: string;
  clientId?: string;
  clientSecret?: string;
  webhookSecret?: string;
}

/** An existing App, added (app-existing.ts): what is said of it (never a secret). */
export interface ExistingSummary {
  name: string;
  slug: string;
  id: number;
  owner?: string;
  keyFile: string;
  configWritten: boolean;
  loaded?: { live: boolean; restart: string[]; error?: string };
  /** For the owner. */
  lines: string[];
}

/** A refusal to start: the message says why. */
export class CreateRefusal extends Error {}

export class AppCreator {
  readonly #deps: AppCreatorDeps;
  readonly #fetch: typeof fetch;
  readonly #now: () => number;
  readonly #flows = new Map<string, Flow>();
  readonly #byState = new Map<string, Flow>();

  constructor(deps: AppCreatorDeps) {
    this.#deps = deps;
    this.#fetch = deps.fetch ?? fetch;
    this.#now = deps.now ?? Date.now;
  }

  /** The bot's name on its pages. */
  get #botName(): string {
    return this.#deps.botName ?? "teleclaude";
  }

  /** The mode a flow would take: the one named, else the best that can work. */
  modeFor(asked: AppMode | undefined): AppMode {
    if (asked !== undefined) {
      return asked;
    }
    if (this.#deps.publicUrl !== undefined) {
      return "exposed";
    }
    const browser =
      this.#deps.hasBrowser ??
      (() =>
        process.platform === "darwin" ||
        Boolean(process.env.DISPLAY) ||
        Boolean(process.env.WAYLAND_DISPLAY));
    return browser() ? "local" : "manual";
  }

  /** Whether a mode can work here: undefined, or why not. */
  modeProblem(mode: AppMode): string | undefined {
    if (mode === "exposed" && this.#deps.publicUrl === undefined) {
      return "the bot has no public URL (webhooks: in config.yaml and apps.public-url)";
    }
    if (mode === "local" && this.modeFor(undefined) === "manual") {
      return "the bot runs where no browser can open (no display)";
    }
    return undefined;
  }

  /** Whether the bot's listener has a public URL (the webhook and the exposed mode). */
  get hasPublicUrl(): boolean {
    return this.#deps.publicUrl !== undefined;
  }

  /** Where the key files go: the name check looks for `<slug>.pem` there. */
  get keyDir(): string | undefined {
    const config = this.#deps.config;
    return this.#deps.keyDir ?? (config === undefined ? undefined : path.dirname(config.file));
  }

  /**
   * Starts a flow; throws a CreateRefusal saying why it can't. `watch` hears
   * every change of it (the form's progress); while it returns true, the
   * owner gets no messages of the flow's own. With `replace`, a flow of the
   * same name still waiting is cancelled (its link dies) rather than refused.
   * An exposed flow nobody watches sends the owner its link.
   */
  async start(request: CreateRequest, options: StartOptions = {}): Promise<Started> {
    const watch = options.watch;
    const config = this.#deps.config;
    if (config === undefined) {
      throw new CreateRefusal(
        "this bot's section isn't in the config file (a managed bot): add the App by hand",
      );
    }
    if (!NEW_APP_NAME.test(request.name)) {
      throw new CreateRefusal(
        `name the App with lower-case letters, digits and - (up to ${MAX_APP_NAME})`,
      );
    }
    if (request.org !== undefined && !ORG.test(request.org)) {
      throw new CreateRefusal("org must be a GitHub organization's login");
    }
    const permissions = presetPermissions(request.presets);
    if (typeof permissions === "string") {
      throw new CreateRefusal(permissions);
    }
    const mode = this.modeFor(request.mode);
    if (mode === "exposed" && this.#deps.publicUrl === undefined) {
      throw new CreateRefusal(
        "the exposed mode needs the bot's listener with apps.public-url (webhooks: and apps:)",
      );
    }
    let written: string[];
    try {
      written = await configuredAppNames(config.file, config.section);
    } catch (error) {
      throw new CreateRefusal(`the config file: ${(error as Error).message}`);
    }
    if ([...written, ...this.#deps.apps()].includes(request.name)) {
      throw new CreateRefusal(`the bot already has a GitHub App named ${request.name}`);
    }
    const waiting = [...this.#flows.values()].filter(
      (other) => other.request.name === request.name && other.status.status === "waiting",
    );
    if (waiting.length > 0 && options.replace !== true) {
      throw new CreateRefusal(
        `an App named ${request.name} is being created already (flow ${waiting.map((other) => other.id).join(", ")}): cancel that flow first`,
      );
    }
    const callbackUrls = permissions.signIn
      ? (request.signInApps ?? []).map((id) => {
          const url = this.#deps.appUrl(id);
          if (url === undefined) {
            throw new CreateRefusal(`the bot has no Mini App ${id} (for sign-in)`);
          }
          return `${url}_tc/github/callback`;
        })
      : [];
    const id = randomBytes(9).toString("base64url");
    const state = randomBytes(24).toString("base64url");
    const expiresAt = this.#now() + (this.#deps.flowMs ?? FLOW_MS);
    const flow: Flow = {
      id,
      state,
      request,
      mode,
      ...(watch !== undefined && { watch }),
      // The redirect is set below, once it is known.
      manifest: undefined as unknown as AppManifest,
      expiresAt,
      status: { status: "waiting", mode, expiresAt: new Date(expiresAt).toISOString() },
    };
    // The webhook goes to the bot's public URL, unless the owner turned it off.
    const hook = request.webhook === false ? undefined : this.#deps.publicUrl;
    const manifestWith = (redirectUrl: string) =>
      buildManifest({
        name: request.name,
        presets: request.presets,
        redirectUrl,
        ...(hook !== undefined && { publicUrl: hook }),
        callbackUrls,
      });
    // Every check passed: a flow of the same name still waiting gives way.
    let replaced: string | undefined;
    for (const other of waiting) {
      this.cancel(other.id, "replaced");
      replaced = other.id;
    }
    let started: Started;
    if (mode === "exposed") {
      const base = this.#deps.publicUrl as string;
      flow.manifest = manifestWith(`${base}${CREATED_APP_PATH}`);
      const link = `${base}${NEW_APP_PATH}?state=${encodeURIComponent(state)}`;
      started = {
        flow: id,
        mode,
        link,
        openPage: `${base}${OPEN_APP_PATH}?state=${encodeURIComponent(state)}`,
        expiresAt: flow.status.status === "waiting" ? flow.status.expiresAt : "",
        text: `Open ${link} to create the GitHub App ${request.name} on GitHub${request.org === undefined ? "" : ` for ${request.org}`}; GitHub brings you back to the bot. The link works once, until ${new Date(expiresAt).toISOString()}.`,
      };
    } else if (mode === "local") {
      const listener = await this.#listen(flow);
      flow.close = listener.close;
      flow.manifest = manifestWith(`http://127.0.0.1:${listener.port}/created`);
      const file = await this.#writeForm(flow);
      started = {
        flow: id,
        mode,
        file,
        link: pathToFileURL(file).href,
        expiresAt: new Date(expiresAt).toISOString(),
        text: `Open ${pathToFileURL(file).href} in a browser on the bot's machine to create the GitHub App ${request.name}; GitHub brings you back to 127.0.0.1:${listener.port}, which waits until ${new Date(expiresAt).toISOString()}. If your browser is elsewhere, start again with mode manual.`,
      };
    } else {
      // Nothing comes back: GitHub's own page takes the redirect.
      flow.manifest = manifestWith(
        request.org === undefined
          ? "https://github.com/settings/apps"
          : `https://github.com/organizations/${request.org}/settings/apps`,
      );
      const file = await this.#writeForm(flow);
      started = {
        flow: id,
        mode,
        file,
        expiresAt: new Date(expiresAt).toISOString(),
        text: `The manual mode: nothing can reach teleclaude back, so the owner creates the App from the form file (sent to them in Telegram, and at ${file}), then downloads its private key on GitHub and sends the .pem to the bot in its private chat. The bot deletes that message at once and keeps only the key file.`,
      };
    }
    if (replaced !== undefined) {
      started.replaced = replaced;
    }
    flow.started = started;
    this.#flows.set(id, flow);
    this.#byState.set(state, flow);
    flow.timer = setTimeout(() => this.#expire(flow), expiresAt - this.#now());
    flow.timer.unref?.();
    this.#deps.log.info("github.app_create.started", "a GitHub App is being created", {
      flow: id,
      mode,
      app: request.name,
      // The form's choices, as sent (its message keeps only the first text): never a secret.
      webhook: flow.manifest.hook_attributes !== undefined,
      purpose: request.presets.join(","),
      for: request.binding?.kind ?? "bot",
      owner: request.org === undefined ? "own-account" : "org",
      repos: request.repos?.length ?? 0,
    });
    if (mode === "manual") {
      void this.#manual(flow);
    } else if (mode === "exposed" && watch === undefined) {
      started.toldOwner = await this.#sendLink(flow, started);
    }
    return started;
  }

  /** Sends the owner an exposed flow's link (started from a session or the CLI); whether it went. */
  async #sendLink(flow: Flow, started: Started): Promise<boolean> {
    const link = started.link as string;
    try {
      await this.#deps.owner.send(
        `Create the GitHub App ${flow.request.name}${flow.request.org === undefined ? "" : ` for ${flow.request.org}`} on GitHub: open it below (or copy ${link} into a browser where you're signed in to GitHub); GitHub brings you back to the bot. The link works once, until ${started.expiresAt}.`,
        [[this.#deps.owner.url("🌐 Open GitHub", started.openPage ?? link)]],
      );
      return true;
    } catch (error) {
      this.#deps.log.warn("github.app_create.link_not_sent", "couldn't send the owner the link", {
        flow: flow.id,
        error: (error as Error).message,
      });
      return false;
    }
  }

  /** Where a flow is; undefined for a flow this switchboard doesn't know. */
  state(id: string): FlowState | undefined {
    return this.#flows.get(id)?.status;
  }

  /** A flow still waiting: what its starter was given (its link again); else undefined. */
  waiting(id: string): Started | undefined {
    const flow = this.#flows.get(id);
    return flow?.status.status === "waiting" ? flow.started : undefined;
  }

  /**
   * Ends a flow still waiting for GitHub, killing its link: the form's Cancel
   * or the name taken there (`form`: the form says so itself), the tool's
   * cancel, or a form of the same name taking over (`replaced`). Its watcher
   * hears it, unless the form cancelled it. Whether it was waiting.
   */
  cancel(id: string, by: "form" | "tool" | "replaced" = "form"): boolean {
    const flow = this.#flows.get(id);
    if (flow === undefined || flow.status.status !== "waiting") {
      return false;
    }
    flow.status = { status: "cancelled" };
    this.#deps.log.info("github.app_create.cancelled", "a GitHub App flow was cancelled", {
      flow: id,
      by,
    });
    this.#end(flow);
    if (by !== "form") {
      this.#changed(flow);
    }
    return true;
  }

  /**
   * The read-only checks of the created App (docs/design/github-app-form.md#checking-the-new-app),
   * with its JWT: `GET /app` (its id, slug and owner as created), `GET
   * /app/installations` (where it is installed), and on each installation an
   * installation token and `GET /installation/repositories` (which repositories
   * it reaches, against those picked); then, when the bot loaded the App, a
   * session token for a picked repository it reaches. Nothing that writes. A
   * failed check is a ✕ line with GitHub's reason; this throws only when the
   * App's key can't be read.
   */
  async checkInstallation(id: string): Promise<InstallState> {
    const flow = this.#flows.get(id);
    if (flow?.created === undefined || flow.status.status !== "created") {
      throw new Error("no App of this flow to check");
    }
    const created = flow.status.app;
    const { keyFile, appId } = flow.created;
    let key: KeyObject;
    try {
      key = createPrivateKey(await readFile(keyFile));
    } catch (error) {
      throw new Error(
        `the App's key couldn't be read: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`,
      );
    }
    const jwt = appJwt(String(appId), key, this.#now());
    const checks: AppCheck[] = [];
    // The App itself, as GitHub has it.
    try {
      const app = (await this.#api("/app", "GET", jwt)) as {
        id?: unknown;
        slug?: unknown;
        owner?: { login?: unknown } | null;
      };
      const owner = typeof app.owner?.login === "string" ? app.owner.login : undefined;
      const problems = [
        ...(app.id === appId ? [] : [`its id is ${String(app.id)}, not ${appId}`]),
        ...(app.slug === created.slug
          ? []
          : [`its slug is ${String(app.slug)}, not ${created.slug}`]),
        ...(created.owner === undefined || owner?.toLowerCase() === created.owner.toLowerCase()
          ? []
          : [`it is owned by ${owner ?? "nobody GitHub names"}, not ${created.owner}`]),
      ];
      checks.push(
        problems.length === 0
          ? {
              ok: true,
              line: `GitHub knows the App: ${created.slug} (id ${appId})${owner === undefined ? "" : `, owned by ${owner}`}.`,
            }
          : { ok: false, line: `GitHub's App doesn't match: ${problems.join("; ")}.` },
      );
    } catch (error) {
      checks.push({ ok: false, line: `The App (GET /app): ${(error as Error).message}.` });
    }
    // Where it is installed.
    let listed: unknown;
    try {
      listed = await this.#api("/app/installations?per_page=100", "GET", jwt);
    } catch (error) {
      checks.push({
        ok: false,
        line: `Its installations (GET /app/installations): ${(error as Error).message}.`,
      });
      return this.#installed(flow, created.install?.installations ?? [], checks, false);
    }
    const installations = (Array.isArray(listed) ? listed : []).flatMap((raw) => {
      const installation = installationOf(raw);
      return installation === undefined ? [] : [installation];
    });
    if (installations.length === 0) {
      checks.push({ ok: false, line: "Not installed yet: install it, then press Done." });
      return this.#installed(flow, [], checks, true);
    }
    // What each installation reaches, with an installation token (read only).
    const seen: InstallationSeen[] = [];
    const reached: string[] = [];
    let unknown = false;
    for (const installation of installations) {
      let repos: string[] | undefined;
      try {
        const minted = (await this.#api(
          `/app/installations/${installation.id}/access_tokens`,
          "POST",
          jwt,
        )) as { token?: unknown };
        if (typeof minted.token !== "string") {
          throw new Error("GitHub gave no installation token");
        }
        const page = (await this.#api(
          "/installation/repositories?per_page=100",
          "GET",
          minted.token,
        )) as { repositories?: unknown };
        repos = repoNames(page.repositories);
      } catch (error) {
        unknown = true;
        checks.push({
          ok: false,
          line: `Its repositories on ${installation.account}: ${(error as Error).message}.`,
        });
      }
      reached.push(...(repos ?? []));
      seen.push({
        id: installation.id,
        account: installation.account,
        repos: installation.selection === "all" ? "all" : (repos ?? []),
      });
    }
    checks.push({
      ok: true,
      line: `Installed on ${seen
        .map(
          (installation) =>
            `${installation.account} (${installation.repos === "all" ? "all its repositories" : `${installation.repos.length} ${installation.repos.length === 1 ? "repository" : "repositories"}`})`,
        )
        .join(", ")}.`,
    });
    const missing = missingFrom(created.repos, seen);
    if (!unknown) {
      if (created.repos.length === 0) {
        checks.push({
          ok: true,
          line: `It reaches ${reached.length === 0 ? "no repositories" : reached.slice(0, 10).join(", ")}${reached.length > 10 ? ` and ${reached.length - 10} more` : ""}; none were asked for.`,
        });
      } else if (missing.length === 0) {
        checks.push({
          ok: true,
          line: `It reaches the repositories asked for: ${created.repos.join(", ")}.`,
        });
      } else {
        checks.push({
          ok: false,
          line: `It doesn't reach ${missing.join(", ")}${reached.length === 0 ? "" : ` (it reaches ${reached.slice(0, 10).join(", ")}${reached.length > 10 ? ", …" : ""})`}: add them to the installation on GitHub.`,
        });
      }
    }
    // The bot's own use of it: a session token, minted as sessions get one.
    const repo = created.repos.find((picked) => !missing.includes(picked));
    if (
      this.#deps.sessionToken !== undefined &&
      created.loaded?.live === true &&
      repo !== undefined
    ) {
      try {
        await this.#deps.sessionToken(created.name, repo);
        checks.push({ ok: true, line: `The bot mints its tokens for sessions (on ${repo}).` });
      } catch (error) {
        checks.push({
          ok: false,
          line: `The bot can't mint its tokens for sessions on ${repo}: ${(error as Error).message}.`,
        });
      }
    }
    return this.#installed(flow, seen, checks, true);
  }

  /**
   * An `installation` (or `installation_repositories`) webhook delivery: when it
   * is a created App's, the flow notes where it was installed.
   */
  installationEvent(event: string, payload: unknown): void {
    if (event !== "installation" && event !== "installation_repositories") {
      return;
    }
    const value = (payload ?? {}) as Record<string, unknown>;
    const installation = installationOf(value.installation);
    if (installation?.appId === undefined) {
      return;
    }
    const flow = [...this.#flows.values()].find(
      (candidate) => candidate.created?.appId === installation.appId,
    );
    if (flow === undefined || flow.status.status !== "created") {
      return;
    }
    if (value.action === "deleted") {
      return;
    }
    const listed = repoNames(
      event === "installation" ? value.repositories : value.repositories_added,
    );
    const before = flow.status.app.install?.installations.find(
      (seen) => seen.id === installation.id,
    );
    const earlier = before === undefined || before.repos === "all" ? [] : before.repos;
    const repos: InstallationSeen["repos"] =
      installation.selection === "all" ? "all" : [...new Set([...earlier, ...listed])];
    const others = (flow.status.app.install?.installations ?? []).filter(
      (seen) => seen.id !== installation.id,
    );
    this.#installed(flow, [
      ...others,
      { id: installation.id, account: installation.account, repos },
    ]);
    // What GitHub now says of it, checked again.
    this.#check(flow);
  }

  #installed(
    flow: Flow,
    installations: InstallationSeen[],
    checks?: AppCheck[],
    listed?: boolean,
  ): InstallState {
    if (flow.status.status !== "created") {
      throw new Error("no App of this flow");
    }
    const install: InstallState = {
      installations,
      missing: missingFrom(flow.status.app.repos, installations),
      ...(checks !== undefined && { checks }),
      ...(listed === false && { listed }),
    };
    flow.status = { status: "created", app: { ...flow.status.app, install } };
    this.#deps.log.info("github.app_create.installed", "a created GitHub App's installations", {
      flow: flow.id,
      installations: installations.length,
      missing: install.missing.length,
    });
    this.#changed(flow);
    return install;
  }

  /** Tells the flow's watcher; false when there is none, or it is gone. */
  #changed(flow: Flow): boolean {
    const watch = flow.watch;
    if (watch === undefined) {
      return false;
    }
    try {
      if (watch(flow.status)) {
        return true;
      }
    } catch (error) {
      this.#deps.log.warn("github.app_create.watch_failed", "a flow's watcher failed", {
        flow: flow.id,
        error: (error as Error).message,
      });
    }
    delete flow.watch;
    return false;
  }

  /** The exposed mode's endpoints: the opener, the form's page and GitHub's redirect. */
  endpoints(): EndpointDefinition[] {
    return [
      {
        path: OPEN_APP_PATH,
        methods: ["GET"],
        handle: async (request) => {
          const flow = this.#waiting(request.query.get("state"), "exposed");
          if (flow === undefined || flow.status.status !== "waiting") {
            return page(
              404,
              resultPage(
                this.#botName,
                "Link expired",
                [
                  "This link has expired or was already used. Start creating the App again from Telegram.",
                ],
                undefined,
                "error",
              ),
            );
          }
          if (flow.status.opened !== true) {
            flow.status = { ...flow.status, opened: true };
            this.#changed(flow);
          }
          const base = this.#deps.publicUrl as string;
          const link = `${base}${NEW_APP_PATH}?state=${encodeURIComponent(flow.state)}`;
          return page(
            200,
            openerPage(flow.request.name, link, randomBytes(16).toString("base64"), this.#botName),
          );
        },
      },
      {
        path: NEW_APP_PATH,
        methods: ["GET"],
        handle: async (request) => {
          const flow = this.#waiting(request.query.get("state"), "exposed");
          if (flow === undefined) {
            return page(
              404,
              resultPage(
                this.#botName,
                "Link expired",
                [
                  "This link has expired or was already used. Start creating the App again from Telegram.",
                ],
                undefined,
                "error",
              ),
            );
          }
          const nonce = randomBytes(16).toString("base64");
          return page(
            200,
            manifestPage(
              flow.manifest,
              manifestFormAction(flow.request.org, flow.state),
              nonce,
              this.#botName,
            ),
          );
        },
      },
      {
        path: CREATED_APP_PATH,
        methods: ["GET"],
        handle: async (request) => page(...(await this.#redirected(request.query, "exposed"))),
      },
    ];
  }

  /** Stops every flow (the switchboard stops). */
  stop(): void {
    for (const flow of this.#flows.values()) {
      this.#end(flow);
    }
  }

  #waiting(state: string | null, mode: AppMode): Flow | undefined {
    if (state === null) {
      return undefined;
    }
    const flow = this.#byState.get(state);
    return flow !== undefined &&
      flow.mode === mode &&
      flow.status.status === "waiting" &&
      this.#now() < flow.expiresAt
      ? flow
      : undefined;
  }

  /** GitHub's redirect with a code: checked, exchanged once, and answered with a page. */
  async #redirected(
    query: URLSearchParams,
    mode: AppMode,
  ): Promise<[number, { body: string; headers: Record<string, string> }]> {
    const flow = this.#waiting(query.get("state"), mode);
    if (flow === undefined) {
      // The same redirect again (the browser retried it, or the page was reloaded) while the
      // first is being set up or after it: told where it is, not that the link is unknown.
      const repeat = this.#redirectedBefore(query.get("state"), mode);
      if (repeat !== undefined) {
        return repeat;
      }
      this.#deps.log.warn("github.app_create.bad_state", "a redirect came with an unknown state", {
        mode,
      });
      return [
        400,
        resultPage(
          this.#botName,
          "Link not recognised",
          ["The bot isn't waiting for this link: it has expired, or was already used."],
          undefined,
          "error",
        ),
      ];
    }
    const code = query.get("code");
    if (code === null || !CODE.test(code)) {
      return [
        400,
        resultPage(
          this.#botName,
          "Nothing from GitHub",
          ["GitHub sent no code back, so the App couldn't be set up. Start again from Telegram."],
          undefined,
          "error",
        ),
      ];
    }
    flow.status = { status: "working" };
    this.#byState.delete(flow.state);
    this.#changed(flow);
    const done = await this.#finish(flow, () => this.#convert(code));
    if (done.status === "created") {
      return [
        200,
        resultPage(
          this.#botName,
          `Created ${done.app.name}`,
          [
            `The GitHub App ${done.app.name} (ID ${done.app.id}) is created and its key is saved.`,
            "Install it next; the bot has sent the rest to its owner in Telegram.",
          ],
          { text: `Install ${done.app.name}`, url: done.app.installLink },
          "ok",
        ),
      ];
    }
    return [
      500,
      resultPage(
        this.#botName,
        "Not finished",
        [done.status === "failed" ? done.error : "The App couldn't be set up."],
        undefined,
        "error",
      ),
    ];
  }

  /**
   * A redirect whose flow already took its code (its state is a secret only
   * GitHub's redirect carries): the page says where that flow is. Undefined
   * for a state no flow had.
   */
  #redirectedBefore(
    state: string | null,
    mode: AppMode,
  ): [number, { body: string; headers: Record<string, string> }] | undefined {
    if (state === null) {
      return undefined;
    }
    const flow = [...this.#flows.values()].find(
      (candidate) => candidate.state === state && candidate.mode === mode,
    );
    const status = flow?.status.status;
    if (flow === undefined || (status !== "working" && status !== "created")) {
      return undefined;
    }
    this.#deps.log.info("github.app_create.repeated_redirect", "GitHub's redirect came again", {
      flow: flow.id,
      status,
    });
    if (flow.status.status === "created") {
      const app = flow.status.app;
      return [
        200,
        resultPage(
          this.#botName,
          `Created ${app.name}`,
          [
            `The GitHub App ${app.name} (ID ${app.id}) is created and its key is saved.`,
            "Install it next; the bot has sent the rest to its owner in Telegram.",
          ],
          { text: `Install ${app.name}`, url: app.installLink },
          "ok",
        ),
      ];
    }
    return [
      200,
      resultPage(
        this.#botName,
        "Setting it up",
        ["The bot got the App from GitHub and is setting it up: the rest comes in Telegram."],
        undefined,
        "ok",
      ),
    ];
  }

  /** The manual mode: the form to the owner, then the key from them. */
  async #manual(flow: Flow): Promise<void> {
    try {
      await this.#deps.owner.file(
        flow.file as string,
        `The form to create the GitHub App ${flow.request.name}: open it in a browser.`,
      );
    } catch (error) {
      this.#deps.log.warn("github.app_create.form_not_sent", "couldn't send the form", {
        flow: flow.id,
        error: (error as Error).message,
      });
    }
    await this.#deps.owner.send(
      [
        `Creating the GitHub App ${flow.request.name} the manual way: nothing can reach teleclaude back from GitHub here. This is the poor way: the key travels through Telegram.`,
        `1. Open the form file (above, or ${flow.file}) in a browser and create the App on GitHub.`,
        "2. On the App's page on GitHub, under Private keys, generate a private key: a .pem file downloads.",
        "3. Send that .pem to me here, as a file, with the App's ID (on the App's page, under About) as its caption. I save it as the App's key, delete your message at once, and keep no copy of it in Telegram or in my store.",
        `I wait until ${new Date(flow.expiresAt).toISOString()}.`,
      ].join("\n"),
    );
    const claim = this.#deps.owner.takeDocument({
      timeoutMs: flow.expiresAt - this.#now(),
      maxBytes: MAX_KEY_BYTES,
      accepts: (name) => name?.toLowerCase().endsWith(".pem") === true,
    });
    flow.close = claim.cancel;
    let taken: { bytes: Buffer; caption?: string; deleted: boolean } | undefined;
    try {
      taken = await claim.document;
    } catch (error) {
      await this.#fail(flow, `the key couldn't be taken: ${(error as Error).message}`);
      return;
    }
    if (taken === undefined) {
      return; // expired or stopped
    }
    if (!taken.deleted) {
      await this.#deps.owner.send(
        "I couldn't delete your message with the key: delete it yourself now, in this chat.",
      );
    }
    flow.status = { status: "working" };
    this.#changed(flow);
    const pem = taken.bytes.toString("utf8");
    taken.bytes.fill(0);
    const appId = taken.caption?.trim().match(/^[1-9][0-9]{0,15}$/)?.[0];
    if (appId === undefined) {
      await this.#fail(
        flow,
        "the key came without the App's ID as its caption: start again, and send the key with the ID (on the App's page, under About) as the caption",
      );
      return;
    }
    await this.#finish(flow, () => this.#fromKey(pem, appId));
  }

  /**
   * The App behind a private key and the id the owner gave: GitHub's GET /app
   * with a JWT the key signs, which also proves the key is that App's.
   */
  async #fromKey(pem: string, appId: string): Promise<Conversion> {
    let key: KeyObject;
    try {
      key = createPrivateKey(pem);
    } catch {
      throw new Error("that file isn't a PEM private key");
    }
    const answer = await this.#api("/app", "GET", appJwt(appId, key, this.#now()));
    const value = answer as {
      id?: unknown;
      slug?: unknown;
      name?: unknown;
      owner?: unknown;
      client_id?: unknown;
    };
    if (value.id !== Number(appId) || typeof value.slug !== "string" || !SLUG.test(value.slug)) {
      throw new Error("GitHub didn't confirm the key is that App's");
    }
    return {
      id: value.id,
      slug: value.slug,
      name: typeof value.name === "string" ? value.name : value.slug,
      ...ownerOf(value.owner),
      pem,
      ...(typeof value.client_id === "string" && { clientId: value.client_id }),
    };
  }

  /**
   * Why an existing App (app-existing.ts) can't be added, before its key is
   * asked for: no config section, or an App of that name in the config
   * already (its slug is its name there). Undefined: nothing in the way.
   */
  async existingProblem(slug?: string): Promise<string | undefined> {
    const config = this.#deps.config;
    if (config === undefined) {
      return "this bot's section isn't in the config file (a managed bot): add the App by hand";
    }
    if (slug === undefined) {
      return undefined;
    }
    if (!APP_NAME.test(slug)) {
      return `its name on GitHub, ${slug}, is longer than an App's name in the config takes (39): add it by hand under another name`;
    }
    let written: string[];
    try {
      written = await configuredAppNames(config.file, config.section);
    } catch (error) {
      return `the config file: ${(error as Error).message}`;
    }
    return [...written, ...this.#deps.apps()].includes(slug)
      ? `the bot already has a GitHub App named ${slug}`
      : undefined;
  }

  /**
   * Adds an existing App (app-existing.ts) from its private key: GitHub's
   * `GET /app` with a JWT the key signs must answer with the App's id (and
   * slug, when it is known), else this throws and nothing is written. Then
   * the key is saved `0600` as `<slug>.pem` beside the config (an identical
   * file already there is kept; a different one is refused), the App goes in
   * `extensions.github.apps` (backup, edit, checks as for a created App) and
   * the config is reloaded. Never logs or answers with the key.
   */
  async useExisting(
    pem: string,
    expected: { id: number; slug?: string },
    binding?: AppBinding,
  ): Promise<ExistingSummary> {
    const config = this.#deps.config;
    if (config === undefined) {
      throw new CreateRefusal(
        "this bot's section isn't in the config file (a managed bot): add the App by hand",
      );
    }
    const app = await this.#fromKey(pem, String(expected.id));
    if (expected.slug !== undefined && app.slug !== expected.slug) {
      throw new CreateRefusal(
        `that key is of the App ${app.slug}, not ${expected.slug}: generate a key on ${expected.slug}'s page`,
      );
    }
    const problem = await this.existingProblem(app.slug);
    if (problem !== undefined) {
      throw new CreateRefusal(problem);
    }
    const dir = this.keyDir ?? path.dirname(config.file);
    const keyFile = path.join(dir, `${app.slug}.pem`);
    let kept = false;
    try {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const there = await lstat(keyFile).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") {
          return undefined;
        }
        throw error;
      });
      if (there !== undefined) {
        if (!there.isFile()) {
          throw new CreateRefusal(`${keyFile} is there and isn't a plain file: move it away first`);
        }
        if ((await readFile(keyFile, "utf8")).trim() !== pem.trim()) {
          throw new CreateRefusal(
            `${keyFile} is there with another key: move it away first (the bot never replaces a key file)`,
          );
        }
        kept = true;
      } else {
        await writeExclusive(keyFile, pem);
      }
    } catch (error) {
      if (error instanceof CreateRefusal) {
        throw error;
      }
      throw new CreateRefusal(
        `the key couldn't be saved in ${dir}: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`,
      );
    }
    const entry: AppEntry = { name: app.slug, "app-id": app.id, key: tildePath(keyFile) };
    let edit: AddAppResult | undefined;
    let editError: string | undefined;
    try {
      edit = await addGithubApp({
        file: config.file,
        section: config.section,
        entry,
        ...(binding !== undefined && { binding }),
        now: this.#now,
      });
    } catch (error) {
      editError =
        error instanceof ConfigEditError
          ? error.message
          : `the config couldn't be written: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`;
    }
    let loaded: CreatedSummary["loaded"];
    if (edit !== undefined && this.#deps.reload !== undefined) {
      try {
        const outcome = await this.#deps.reload();
        const restart = outcome.restart.filter(
          (item) => item.startsWith("extensions.github") || item.startsWith("roles"),
        );
        loaded = { live: restart.length === 0, restart };
      } catch (error) {
        loaded = { live: false, restart: [], error: (error as Error).message };
      }
    }
    this.#deps.log.info("github.app_use.added", "an existing GitHub App was added", {
      app: app.slug,
      app_id: app.id,
      key: kept ? "kept" : "written",
      config: edit === undefined ? "not written" : "written",
      ...(loaded !== undefined && { live: loaded.live }),
    });
    const lines = [
      `The GitHub App ${app.name} (${app.slug}, id ${app.id}${app.owner === undefined ? "" : `, owned by ${app.owner}`}) is the bot's now: GitHub took its key.`,
      kept
        ? `Its private key: ${keyFile} (that file was there already, with the same key).`
        : `Its private key: ${keyFile}.`,
      edit !== undefined
        ? `Added it to the bot's extensions.github.apps as ${app.slug} (backup: ${edit.backup}${edit.settingsBackup === undefined ? "" : `, and ${edit.settingsBackup}`}).${loaded === undefined ? " Restart the bot's switchboard to load it." : loaded.live ? " The bot uses it now, without a restart." : ` Restart the bot's switchboard to load it${loaded.error !== undefined ? ` (the config couldn't be reloaded: ${loaded.error})` : loaded.restart.length === 0 ? "" : ` (${loaded.restart.join("; ")})`}.`}`
        : `The config wasn't changed: ${editError}. Add it to the bot's extensions.github.apps yourself: ${JSON.stringify(entry)}`,
      `Sessions get its tokens for the repositories it is installed on and the bot lists (extensions.github.repos); install it on more: ${installLink(app.slug)}.`,
    ];
    return {
      name: app.name,
      slug: app.slug,
      id: app.id,
      ...(app.owner !== undefined && { owner: app.owner }),
      keyFile,
      configWritten: edit !== undefined,
      ...(loaded !== undefined && { loaded }),
      lines,
    };
  }

  /** The code's exchange: POST /app-manifests/{code}/conversions (no auth; the code is it). */
  async #convert(code: string): Promise<Conversion> {
    const answer = (await this.#api(
      `/app-manifests/${encodeURIComponent(code)}/conversions`,
      "POST",
    )) as Record<string, unknown>;
    const { id, slug, pem } = answer;
    if (
      typeof id !== "number" ||
      typeof slug !== "string" ||
      !SLUG.test(slug) ||
      typeof pem !== "string" ||
      !pem.includes("PRIVATE KEY")
    ) {
      throw new Error("GitHub's answer had no App in it");
    }
    const text = (field: unknown) =>
      typeof field === "string" && field !== "" ? field : undefined;
    const clientId = text(answer.client_id);
    const clientSecret = text(answer.client_secret);
    const webhookSecret = text(answer.webhook_secret);
    return {
      id,
      slug,
      name: text(answer.name) ?? slug,
      ...ownerOf(answer.owner),
      pem,
      ...(clientId !== undefined && { clientId }),
      ...(clientSecret !== undefined && { clientSecret }),
      ...(webhookSecret !== undefined && { webhookSecret }),
    };
  }

  async #api(apiPath: string, method: "GET" | "POST", bearer?: string): Promise<unknown> {
    let response: Response;
    try {
      response = await this.#fetch(new URL(apiPath, GITHUB_API), {
        method,
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          accept: "application/vnd.github+json",
          "x-github-api-version": "2022-11-28",
          "user-agent": "teleclaude",
          ...(bearer !== undefined && { authorization: `Bearer ${bearer}` }),
        },
      });
    } catch (error) {
      throw new Error(`GitHub couldn't be reached: ${(error as Error).name}`);
    }
    if (!response.ok) {
      throw new Error(
        response.status === 404 && apiPath.startsWith("/app-manifests/")
          ? "GitHub didn't take the code (used already, or over an hour old)"
          : response.status === 401 && apiPath === "/app"
            ? "GitHub refused the key for that App ID (401): check the ID and the key"
            : `GitHub answered ${response.status}${await githubReason(response)}`,
      );
    }
    try {
      return await response.json();
    } catch {
      throw new Error("GitHub's answer wasn't JSON");
    }
  }

  /** Runs the last steps (secrets to files, the config entry) and tells the owner. */
  async #finish(flow: Flow, get: () => Promise<Conversion>): Promise<FlowState> {
    let app: Conversion;
    try {
      app = await get();
    } catch (error) {
      return this.#fail(flow, (error as Error).message);
    }
    const config = this.#deps.config as { file: string; section: readonly [string, string] };
    const dir = this.#deps.keyDir ?? path.dirname(config.file);
    let keyFile: string;
    let clientSecretFile: string | undefined;
    let webhookSecretFile: string | undefined;
    try {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      keyFile = await writeNew(dir, app.slug, app.id, "pem", app.pem);
      if (app.clientSecret !== undefined) {
        clientSecretFile = await writeNew(dir, app.slug, app.id, "client-secret", app.clientSecret);
      }
      if (app.webhookSecret !== undefined) {
        webhookSecretFile = await writeNew(
          dir,
          app.slug,
          app.id,
          "webhook-secret",
          app.webhookSecret,
        );
      }
    } catch (error) {
      return this.#fail(
        flow,
        `the App ${app.slug} (id ${app.id}) was created on GitHub, but its key couldn't be saved in ${dir}: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}. Generate a new private key on the App's page on GitHub.`,
      );
    }
    const signIn = presetPermissions(flow.request.presets);
    const entry: AppEntry = {
      name: flow.request.name,
      "app-id": app.id,
      key: tildePath(keyFile),
      ...(typeof signIn !== "string" &&
        signIn.signIn &&
        app.clientId !== undefined &&
        clientSecretFile !== undefined && {
          "client-id": app.clientId,
          "client-secret-file": tildePath(clientSecretFile),
        }),
      // Its deliveries are verified with its own secret, whatever the bot-wide one is.
      ...(webhookSecretFile !== undefined && {
        "webhook-secret-file": tildePath(webhookSecretFile),
      }),
    };
    let edit: AddAppResult | undefined;
    let editError: string | undefined;
    try {
      edit = await addGithubApp({
        file: config.file,
        section: config.section,
        entry,
        ...(webhookSecretFile !== undefined && { webhookSecretFile: tildePath(webhookSecretFile) }),
        ...(flow.request.binding !== undefined && { binding: flow.request.binding }),
        ...(flow.request.repos !== undefined && { repos: flow.request.repos }),
        ...(flow.request.removeRepos !== undefined && { removeRepos: flow.request.removeRepos }),
        now: this.#now,
      });
    } catch (error) {
      editError =
        error instanceof ConfigEditError
          ? error.message
          : `the config couldn't be written: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`;
    }
    // The bot takes the App at once when its config can be reloaded; else after a restart.
    let loaded: CreatedSummary["loaded"];
    if (edit !== undefined && this.#deps.reload !== undefined) {
      try {
        const outcome = await this.#deps.reload();
        // What the App touched: the extension's section, and a role's binding.
        const restart = outcome.restart.filter(
          (item) => item.startsWith("extensions.github") || item.startsWith("roles"),
        );
        loaded = { live: restart.length === 0, restart };
      } catch (error) {
        loaded = { live: false, restart: [], error: (error as Error).message };
      }
      this.#deps.log.info("github.app_create.reloaded", "read the config again for a new App", {
        flow: flow.id,
        live: loaded.live,
      });
    }
    // The repositories to install it on: those picked, else the bot's.
    const repos = flow.request.repos ?? this.#deps.repos();
    const install = await this.#installLink(app, repos);
    const expected = flow.request.org ?? flow.request.expectedOwner;
    const otherAccount =
      expected !== undefined &&
      app.owner !== undefined &&
      app.owner.toLowerCase() !== expected.toLowerCase();
    const summary: CreatedSummary = {
      name: flow.request.name,
      slug: app.slug,
      id: app.id,
      keyFile,
      installLink: install.link,
      ...(app.owner !== undefined && { owner: app.owner }),
      ...(otherAccount && { expectedOwner: expected }),
      repos,
      unselected: install.unselected,
      lines: [],
      configWritten: edit !== undefined,
      ...(loaded !== undefined && { loaded }),
    };
    summary.lines = this.#createdLines(flow, app, summary, entry, {
      ...(clientSecretFile !== undefined && { clientSecretFile }),
      ...(webhookSecretFile !== undefined && { webhookSecretFile }),
      ...(edit !== undefined && { edit }),
      ...(editError !== undefined && { editError }),
    });
    flow.created = {
      keyFile,
      appId: app.id,
      ...(app.ownerId !== undefined && { ownerId: app.ownerId }),
    };
    flow.status = { status: "created", app: summary };
    this.#deps.log.info("github.app_create.created", "a GitHub App was created", {
      flow: flow.id,
      app: flow.request.name,
      app_id: app.id,
      config: edit === undefined ? "not written" : "written",
      other_account: otherAccount,
    });
    this.#end(flow);
    if (!this.#changed(flow)) {
      await this.#tellCreated(flow, summary);
    }
    // The read-only checks, right away (in the background): the form shows them when they come.
    this.#check(flow);
    return flow.status;
  }

  /** Runs the checks in the background; a failure to run them at all is logged. */
  #check(flow: Flow): void {
    this.checkInstallation(flow.id).catch((error: unknown) => {
      this.#deps.log.warn("github.app_create.check_failed", "a new App couldn't be checked", {
        flow: flow.id,
        error: (error as Error).message,
      });
    });
  }

  /**
   * The install link, with the owner's account and the repositories picked
   * pre-selected where their ids are known; the others are ticked by hand.
   */
  async #installLink(
    app: Conversion,
    repos: readonly string[],
  ): Promise<{ link: string; unselected: string[] }> {
    if (app.ownerId === undefined) {
      return { link: installLink(app.slug), unselected: [...repos] };
    }
    const ids: number[] = [];
    const unselected: string[] = [];
    for (const repo of repos) {
      let id: number | undefined;
      try {
        id = await this.#deps.repoId?.(repo);
      } catch {
        id = undefined;
      }
      if (id === undefined) {
        unselected.push(repo);
      } else {
        ids.push(id);
      }
    }
    return { link: installUrl(app.slug, app.ownerId, ids), unselected };
  }

  async #tellCreated(flow: Flow, summary: CreatedSummary): Promise<void> {
    try {
      await this.#deps.owner.send(summary.lines.join("\n"), [
        [this.#deps.owner.url(`Install ${summary.name}`, summary.installLink)],
      ]);
    } catch (error) {
      this.#deps.log.warn("github.app_create.not_told", "couldn't tell the owner", {
        flow: flow.id,
        error: (error as Error).message,
      });
    }
  }

  /** What is said about a created App (never a secret). */
  #createdLines(
    flow: Flow,
    app: Conversion,
    summary: CreatedSummary,
    entry: AppEntry,
    files: {
      clientSecretFile?: string;
      webhookSecretFile?: string;
      edit?: AddAppResult;
      editError?: string;
    },
  ): string[] {
    const repos = summary.repos;
    const foreign =
      app.owner === undefined
        ? []
        : repos.filter((repo) => repo.split("/")[0] !== app.owner?.toLowerCase());
    const binding = flow.request.binding;
    const bound =
      binding === undefined || binding.kind === "bot"
        ? ""
        : `, as the github-app of the role ${binding.role}${binding.create === true ? " (a new role, dispatch first-available)" : ""}`;
    return [
      `Created the GitHub App ${summary.name} (id ${summary.id}${app.owner === undefined ? "" : `, owned by ${app.owner}`}).`,
      ...(summary.expectedOwner === undefined
        ? []
        : [
            `GitHub made it for ${app.owner}, not ${summary.expectedOwner}: the browser was signed in as ${app.owner}. It is kept: use it, or delete it on GitHub (the App's settings, Advanced) and create it again signed in as ${summary.expectedOwner}.`,
          ]),
      `Its private key: ${summary.keyFile}.`,
      ...(files.clientSecretFile === undefined
        ? []
        : [`Its client secret: ${files.clientSecretFile}.`]),
      ...(files.webhookSecretFile === undefined
        ? // Only when the manifest asked for a webhook (the form's Webhook on): turned off, nothing
          // is said. The manual mode never sees the secret: GitHub hands it over only to the code's exchange.
          flow.manifest.hook_attributes === undefined || flow.mode === "manual"
          ? []
          : [
              `The webhook was on in the form, but GitHub's answer has no webhook secret, so the App has no webhook the bot can verify: its events don't reach the bot. To have them, turn its webhook on in the App's settings on GitHub with the URL ${flow.manifest.hook_attributes.url} and a secret, and save that secret in a file only you can read, named in its entry as webhook-secret-file.`,
            ]
        : [
            files.edit?.webhookSecret === "set"
              ? `Its webhook secret: ${files.webhookSecretFile}, its webhook-secret-file (its deliveries come to its own path), and set as the bot's webhooks.github.secret-file.`
              : files.edit?.webhookSecret === "kept"
                ? `Its webhook secret: ${files.webhookSecretFile}, its webhook-secret-file: its deliveries come to its own path, and the bot verifies them with it.`
                : `Its webhook secret: ${files.webhookSecretFile} (the bot has no webhooks: to take its deliveries).`,
          ]),
      files.edit !== undefined
        ? `Added it to the bot's extensions.github.apps in the config${bound}${flow.request.repos === undefined || flow.request.repos.length === 0 ? "" : ", with its repositories"} (backup: ${files.edit.backup}${files.edit.settingsBackup === undefined ? "" : `, and ${files.edit.settingsBackup}`}).${summary.loaded === undefined ? " Restart the bot's switchboard to load it." : summary.loaded.live ? " The bot loaded it without a restart." : ` Restart the bot's switchboard to load it${summary.loaded.error !== undefined ? ` (the config couldn't be reloaded: ${summary.loaded.error})` : summary.loaded.restart.length === 0 ? "" : ` (${summary.loaded.restart.join("; ")})`}.`}`
        : `The config wasn't changed: ${files.editError}. Add it to the bot's extensions.github.apps yourself: ${JSON.stringify(entry)}`,
      repos.length === 0
        ? "The bot lists no repositories (extensions.github.repos): add the ones sessions work on."
        : `Install it on ${flow.request.repos === undefined ? "the bot's repositories" : "the repositories picked"}, none of which it is on yet: ${repos.join(", ")}.`,
      ...(summary.unselected.length === 0 || summary.unselected.length === repos.length
        ? []
        : [`Tick these on GitHub's install page yourself: ${summary.unselected.join(", ")}.`]),
      ...(foreign.length === 0
        ? []
        : [
            `A private App installs only on its owner's account: ${foreign.join(", ")} belong to others (make the App public on GitHub, or create one there).`,
          ]),
    ];
  }

  async #fail(flow: Flow, error: string): Promise<FlowState> {
    flow.status = { status: "failed", error };
    this.#deps.log.warn("github.app_create.failed", "creating a GitHub App failed", {
      flow: flow.id,
      error,
    });
    this.#end(flow);
    if (this.#changed(flow)) {
      return flow.status;
    }
    try {
      await this.#deps.owner.send(`Creating the GitHub App ${flow.request.name} failed: ${error}`);
    } catch {
      // Logged above; the state says it too.
    }
    return flow.status;
  }

  #expire(flow: Flow): void {
    if (flow.status.status === "waiting") {
      flow.status = { status: "expired" };
      this.#deps.log.info("github.app_create.expired", "a GitHub App flow timed out", {
        flow: flow.id,
      });
      this.#end(flow);
      this.#changed(flow);
      return;
    }
    this.#end(flow);
  }

  /** Closes what a flow holds: its listener or claim, its timer and its form's file. */
  #end(flow: Flow): void {
    this.#byState.delete(flow.state);
    if (flow.timer !== undefined) {
      clearTimeout(flow.timer);
    }
    flow.close?.();
    delete flow.close;
    if (flow.file !== undefined) {
      void rm(flow.file, { force: true });
    }
  }

  async #writeForm(flow: Flow): Promise<string> {
    const file = this.#deps.dataPath(`new-app-${flow.id}.html`);
    await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    const nonce = randomBytes(16).toString("base64");
    const { body } = manifestPage(
      flow.manifest,
      manifestFormAction(flow.request.org, flow.state),
      nonce,
      this.#botName,
    );
    await writeExclusive(file, body);
    flow.file = file;
    return file;
  }

  /** The local mode's one-shot listener on 127.0.0.1, at a port the system picks. */
  async #listen(flow: Flow): Promise<{ port: number; close: () => void }> {
    const server: Server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      const answer = (
        status: number,
        content: { body: string; headers: Record<string, string> },
      ) => {
        response.writeHead(status, {
          "content-type": "text/html; charset=utf-8",
          ...content.headers,
        });
        response.end(content.body);
      };
      if (request.method !== "GET" || url.pathname !== "/created") {
        answer(
          404,
          resultPage(this.#botName, "Not found", ["There is nothing here."], undefined, "error"),
        );
        return;
      }
      // No new connection reaches the listener while the code is exchanged; this
      // one stays until its answer is out, then the listener is gone.
      void this.#redirected(url.searchParams, "local").then(([status, content]) => {
        if (flow.status.status !== "waiting") {
          response.once("finish", () => server.closeAllConnections());
          response.setHeader("connection", "close");
        }
        answer(status, content);
      });
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });
    server.unref();
    const address = server.address();
    if (address === null || typeof address === "string") {
      server.close();
      throw new CreateRefusal("the local listener couldn't start");
    }
    return {
      port: address.port,
      // Answers being written finish; idle connections go at once.
      close: () => {
        server.close();
        server.closeIdleConnections();
      },
    };
  }
}

/** An endpoint answer of a page. */
function page(
  status: number,
  content: { body: string; headers: Record<string, string> },
): { status: number; body: string; contentType: string; headers: Record<string, string> } {
  return {
    status,
    body: content.body,
    contentType: "text/html; charset=utf-8",
    headers: content.headers,
  };
}

function ownerOf(owner: unknown): { owner?: string; ownerId?: number } {
  const value = owner as { login?: unknown; id?: unknown } | null | undefined;
  return {
    ...(typeof value?.login === "string" && { owner: value.login }),
    ...(typeof value?.id === "number" && Number.isSafeInteger(value.id) && { ownerId: value.id }),
  };
}

/**
 * The page a Telegram button opens (as a Mini App page): it opens the
 * manifest's page in the system browser with `Telegram.WebApp.openLink`, where
 * the owner is usually signed in to GitHub, and gives the link to copy.
 */
export function openerPage(
  name: string,
  link: string,
  nonce: string,
  botName: string,
): { body: string; headers: Record<string, string> } {
  const csp = `default-src 'none'; script-src 'nonce-${nonce}' https://telegram.org; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'`;
  const body = layoutPage({
    botName,
    head: `<script src="https://telegram.org/js/telegram-web-app.js" nonce="${nonce}"></script>`,
    body:
      `<h1>Create a GitHub App</h1>` +
      `<p>The bot is creating the GitHub App <b class="name">${escapeHtml(name)}</b>.</p>` +
      `<p class="muted">GitHub opens in your browser, where you're signed in. If it doesn't, open it or copy the link.</p>` +
      `<div class="actions">` +
      `<a class="btn btn-primary" id="go" href="${escapeHtml(link)}" target="_blank" rel="noreferrer">Open GitHub</a>` +
      `<button class="btn" id="copy" type="button">Copy the link</button>` +
      `</div><p class="muted note" id="note"></p>`,
    scripts:
      `<script nonce="${nonce}">` +
      `const link=${JSON.stringify(link).replaceAll("<", "\\u003c")};` +
      `const tg=window.Telegram&&window.Telegram.WebApp;` +
      `const open=()=>{if(tg&&tg.openLink){tg.openLink(link)}else{window.open(link,"_blank","noreferrer")}};` +
      `if(tg){tg.ready();open()}` +
      `document.getElementById("go").addEventListener("click",(e)=>{e.preventDefault();open()});` +
      `document.getElementById("copy").addEventListener("click",()=>{navigator.clipboard.writeText(link).then(()=>{document.getElementById("note").textContent="Copied."},()=>{document.getElementById("note").textContent=link})});` +
      `</script>`,
  });
  return {
    body,
    headers: {
      "content-security-policy": csp,
      "referrer-policy": "no-referrer",
      "cache-control": "no-store",
    },
  };
}

/** A new file in `dir`: `<slug>.<ext>`, else `<slug>-<id>.<ext>`, else numbered; never replaces one. */
async function writeNew(
  dir: string,
  slug: string,
  id: number,
  ext: string,
  text: string,
): Promise<string> {
  const names = [`${slug}.${ext}`, `${slug}-${id}.${ext}`];
  for (let n = 2; n <= 9; n++) {
    names.push(`${slug}-${id}-${n}.${ext}`);
  }
  for (const name of names) {
    const file = path.join(dir, name);
    try {
      await writeExclusive(file, text);
      return file;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
        throw error;
      }
    }
  }
  throw new Error(`every name for ${slug}.${ext} is taken in ${dir}`);
}

/** `~/…` for paths under the home folder, as the config's other paths are written. */
function tildePath(file: string): string {
  const home = homedir();
  return file.startsWith(`${home}${path.sep}`) ? `~/${path.relative(home, file)}` : file;
}

/** The presets' names, for help texts. */
export function presetHelp(): string {
  return Object.entries(PERMISSION_PRESETS)
    .map(([name, preset]) => `${name} (${preset.description})`)
    .join("; ");
}

/** GitHub's own reason for a refusal (its JSON `message`), short, for the owner to read. */
async function githubReason(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { message?: unknown };
    return typeof body.message === "string" && body.message.trim() !== ""
      ? `: ${body.message.trim().slice(0, 200)}`
      : "";
  } catch {
    return "";
  }
}
