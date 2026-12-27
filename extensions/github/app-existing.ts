/**
 * Using a GitHub App that already exists (README.md#using-an-existing-app):
 * the owner names it (its name, a link to it, or its numeric ID), the bot
 * looks it up on GitHub's public `GET /apps/{slug}` (no auth) and asks the
 * owner to confirm, then sends them a one-time secret link
 * (docs/one-shot-links.md#secret-links) to pick the App's private key file
 * on. The key is written once, `0600`, to the bot's secrets folder; this gets
 * only the path, reads the key, removes that file at once, and hands the key
 * to AppCreator.useExisting, which checks it with GitHub (`GET /app` with a
 * JWT it signs: the same App id, else nothing is written), saves it beside
 * the config as `<slug>.pem`, adds the App to `extensions.github.apps` and
 * reloads the config. The key never goes through Telegram, a log, a tool's
 * answer or a session.
 *
 * Entry points: "Use an existing App" in the `/github_app` form (its own
 * confirmation), the `github_app_use` tool and `teleclaude github-app use`
 * (the owner confirms in Telegram, with buttons). Only the bot's owner may,
 * as only the owner creates its Apps.
 */

import { randomBytes } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import type {
  ButtonAnswer,
  ButtonPress,
  ExtensionButton,
  ExtensionLog,
  ExtensionSdk,
  ExtensionSecretLink,
} from "../../src/extension-sdk/index.js";
import { type AppCreator, CreateRefusal, type ExistingSummary } from "./app-create.js";
import { GITHUB_API } from "./proxy.js";

/** A GitHub App's slug: lower-case letters, digits and -. */
const SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/;
const ORG = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
/** An App's numeric ID, as its page shows it. */
const APP_ID = /^[1-9][0-9]{0,15}$/;
/** The longest name or link taken (a link with a query and all is far shorter). */
const MAX_REF = 300;
const TIMEOUT_MS = 15_000;

/** What the owner named: an App's slug, or its numeric ID. */
export type AppRef = { kind: "slug"; slug: string } | { kind: "id"; id: number };

/**
 * The App the owner named (untrusted text): its numeric ID; a link to it on
 * github.com (`/apps/<slug>`, `/settings/apps/<slug>`,
 * `/organizations/<org>/settings/apps/<slug>`, with or without the scheme);
 * or its name, made a slug as GitHub makes one. A string says what is wrong.
 */
export function parseAppRef(text: string): AppRef | string {
  const value = text.trim();
  if (value === "") {
    return "give the App's name, a link to it, or its ID";
  }
  if (value.length > MAX_REF) {
    return "that is too long for an App's name or link";
  }
  if (/^[0-9]+$/.test(value)) {
    const id = Number(value);
    return APP_ID.test(value) && Number.isSafeInteger(id)
      ? { kind: "id", id }
      : "that isn't an App's ID";
  }
  if (value.includes("/") || /^[a-z][a-z0-9+.-]*:/i.test(value)) {
    return slugOfLink(value);
  }
  // A name: GitHub's slug of it (lower-case, runs of anything else a dash).
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!SLUG.test(slug) || /[^\x20-\x7e]/.test(value)) {
    return "that isn't a GitHub App's name: give a link to it (github.com/apps/<name>), or its ID";
  }
  return { kind: "slug", slug };
}

/** The slug in a link to an App on github.com; a string says why not. */
function slugOfLink(value: string): AppRef | string {
  const wrong =
    "that isn't a link to a GitHub App (github.com/apps/<name>, or its settings page on github.com)";
  if (/\s/.test(value)) {
    return wrong;
  }
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`);
  } catch {
    return wrong;
  }
  const host = url.hostname.toLowerCase();
  if (
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    (host !== "github.com" && host !== "www.github.com") ||
    url.port !== "" ||
    url.username !== "" ||
    url.password !== ""
  ) {
    return wrong;
  }
  let parts: string[];
  try {
    parts = url.pathname
      .split("/")
      .filter((part) => part !== "")
      .map((part) => decodeURIComponent(part));
  } catch {
    return wrong;
  }
  let slug: string | undefined;
  if (parts[0] === "apps") {
    slug = parts[1];
  } else if (parts[0] === "settings" && parts[1] === "apps") {
    slug = parts[2];
  } else if (
    parts[0] === "organizations" &&
    ORG.test(parts[1] ?? "") &&
    parts[2] === "settings" &&
    parts[3] === "apps"
  ) {
    slug = parts[4];
  }
  const lower = slug?.toLowerCase();
  return lower !== undefined && SLUG.test(lower) ? { kind: "slug", slug: lower } : wrong;
}

/** An App as GitHub's public `GET /apps/{slug}` shows it (never a secret). */
export interface PublicApp {
  id: number;
  slug: string;
  name: string;
  owner?: string;
}

/**
 * GitHub's public view of an App by its slug (no auth): its id, name and
 * owner. Throws why not, for the owner to read; a private App isn't there.
 */
export async function lookupPublicApp(slug: string, fetchFn: typeof fetch): Promise<PublicApp> {
  if (!SLUG.test(slug)) {
    throw new CreateRefusal("that isn't a GitHub App's name");
  }
  let response: Response;
  try {
    response = await fetchFn(new URL(`/apps/${encodeURIComponent(slug)}`, GITHUB_API), {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "user-agent": "teleclaude",
      },
    });
  } catch (error) {
    throw new CreateRefusal(`GitHub couldn't be reached: ${(error as Error).name}`);
  }
  if (response.status === 404) {
    throw new CreateRefusal(
      `GitHub shows no App ${slug}: a private App isn't found by its name, so give its ID (on the App's page on GitHub, under About)`,
    );
  }
  if (!response.ok) {
    throw new CreateRefusal(`GitHub answered ${response.status} for the App ${slug}`);
  }
  let body: Record<string, unknown>;
  try {
    body = (await response.json()) as Record<string, unknown>;
  } catch {
    throw new CreateRefusal("GitHub's answer wasn't JSON");
  }
  const id = body?.id;
  const found = body?.slug;
  if (
    typeof id !== "number" ||
    !Number.isSafeInteger(id) ||
    id <= 0 ||
    typeof found !== "string" ||
    !SLUG.test(found)
  ) {
    throw new CreateRefusal("GitHub's answer had no App in it");
  }
  const owner = (body.owner as { login?: unknown } | null | undefined)?.login;
  return {
    id,
    slug: found,
    name: typeof body.name === "string" && body.name.trim() !== "" ? body.name.trim() : found,
    ...(typeof owner === "string" && ORG.test(owner) && { owner }),
  };
}

/** The App to use: what is known of it before its key comes (the id always). */
export interface ExistingTarget {
  id: number;
  slug?: string;
  name?: string;
  owner?: string;
}

/** The App in words: "My App (my-app, ID 123) by zmij", or "the App with ID 123". */
export function describeTarget(target: ExistingTarget): string {
  if (target.slug === undefined) {
    return `the GitHub App with ID ${target.id}`;
  }
  const name = target.name ?? target.slug;
  return `${name} (${name === target.slug ? "" : `${target.slug}, `}ID ${target.id})${target.owner === undefined ? "" : ` by ${target.owner}`}`;
}

export interface ExistingAppsDeps {
  creator: Pick<AppCreator, "existingProblem" | "useExisting">;
  /** The bot's secret links (`sdk.links.secret`). */
  secretLink: (
    link: ExtensionSecretLink,
    received: (path: string) => void | Promise<void>,
  ) => Promise<{ summary: string }>;
  owner: {
    id: number;
    send: (text: string, buttons?: ExtensionButton[][]) => Promise<unknown>;
  };
  buttons: {
    callback: (text: string, data: string) => ExtensionButton;
    url: (text: string, url: string) => ExtensionButton;
  };
  log: ExtensionLog;
  fetch?: typeof fetch;
}

/** Where a key's link goes (default: the owner's private chat). */
export interface ExistingAsk {
  chatId?: number;
  threadId?: number;
}

/** The callback data's prefix of the owner's confirmation. */
export const USE_PRESS = "u:";

export class ExistingApps {
  readonly #deps: ExistingAppsDeps;
  /** Confirmations asked of the owner in Telegram, by id (in memory: a restart drops them). */
  readonly #asked = new Map<string, ExistingTarget>();

  constructor(deps: ExistingAppsDeps) {
    this.#deps = deps;
  }

  /**
   * The App the owner named, as GitHub shows it (an ID is taken as it is:
   * GitHub shows a private App only to its key). Throws a CreateRefusal
   * saying why it can't be used.
   */
  async resolve(text: string): Promise<ExistingTarget> {
    const ref = parseAppRef(text);
    if (typeof ref === "string") {
      throw new CreateRefusal(ref);
    }
    const target: ExistingTarget =
      ref.kind === "id" ? { id: ref.id } : await lookupPublicApp(ref.slug, this.#fetch);
    const problem = await this.#deps.creator.existingProblem(target.slug);
    if (problem !== undefined) {
      throw new CreateRefusal(problem);
    }
    return target;
  }

  get #fetch(): typeof fetch {
    return this.#deps.fetch ?? fetch;
  }

  /**
   * Asks the owner in Telegram to confirm the App (a session's request, or
   * the CLI's); their "Use it" sends the key's link. Says what was asked.
   */
  async confirm(target: ExistingTarget): Promise<string> {
    const id = randomBytes(6).toString("base64url");
    this.#asked.set(id, target);
    const { callback, url } = this.#deps.buttons;
    try {
      await this.#deps.owner.send(
        [
          `Use ${describeTarget(target)} as one of the bot's GitHub Apps?`,
          target.slug === undefined
            ? "GitHub shows a private App only to its key: the key you give is checked to be this App's."
            : "",
          "Then I send you a one-time private link to pick its private key file on (generate one on the App's page on GitHub, under Private keys). It never goes through Telegram.",
        ]
          .filter((line) => line !== "")
          .join("\n"),
        [
          [callback("✅ Use it", `${USE_PRESS}${id}:y`), callback("✖️ No", `${USE_PRESS}${id}:n`)],
          ...(target.slug === undefined
            ? []
            : [[url("Its page on GitHub", `https://github.com/apps/${target.slug}`)]]),
        ],
      );
    } catch (error) {
      this.#asked.delete(id);
      throw error;
    }
    return `Asked the owner in Telegram to confirm ${describeTarget(target)}; once they do, they get a one-time private link for its private key, and the bot adds the App and tells them how it went. The key never reaches you.`;
  }

  /** A press of the confirmation's buttons (`u:<id>:y|n`). */
  async press(press: ButtonPress): Promise<ButtonAnswer> {
    if (press.user.id !== this.#deps.owner.id) {
      return { toast: "Only the bot's owner adds its GitHub Apps.", alert: true };
    }
    const match = /^u:([A-Za-z0-9_-]{1,16}):([yn])$/.exec(press.data);
    const target = match === null ? undefined : this.#asked.get(match[1] as string);
    if (match === null || target === undefined) {
      return { toast: "This question is too old: ask again.", alert: true, edit: {} };
    }
    this.#asked.delete(match[1] as string);
    const what = describeTarget(target);
    if (match[2] === "n") {
      return { toast: "Not used.", edit: { text: `Not using ${what}.` } };
    }
    try {
      await this.sendLink(target, {
        chatId: press.chatId,
        ...(press.threadId !== undefined && { threadId: press.threadId }),
      });
    } catch (error) {
      return {
        toast: `No link: ${(error as Error).message}`.slice(0, 190),
        alert: true,
        edit: { text: `Using ${what}: no link (${(error as Error).message}).` },
      };
    }
    return {
      toast: "The link is on its way.",
      edit: { text: `Using ${what}: the link for its private key is below.` },
    };
  }

  /** Sends the owner the link for the App's key; says where it went. */
  async sendLink(target: ExistingTarget, ask: ExistingAsk = {}): Promise<string> {
    const problem = await this.#deps.creator.existingProblem(target.slug);
    if (problem !== undefined) {
      throw new CreateRefusal(problem);
    }
    const what = describeTarget(target);
    const page =
      target.slug === undefined ? "the App's page" : `https://github.com/apps/${target.slug}`;
    const sent = await this.#deps.secretLink(
      {
        label: `GitHub App ${target.slug ?? target.id}: private key`.slice(0, 100),
        // Its own name each time: read and removed as soon as it comes.
        target: `github-app-key-${randomBytes(6).toString("hex")}`,
        text: `The private key of ${what}: on its settings page on GitHub (${page}, then App settings), under Private keys, generate a private key: a .pem file downloads. Tap the button and pick that file on the private page. It goes to the bot's machine only, never through Telegram; the bot checks with GitHub that it is this App's key, saves it, adds the App to its config and uses it at once. The link works once.`,
        ...(ask.chatId !== undefined && { chatId: ask.chatId }),
        ...(ask.threadId !== undefined && { threadId: ask.threadId }),
      },
      (file) => this.#received(file, target),
    );
    this.#deps.log.info("github.app_use.link_sent", "a key link for an existing App was sent", {
      app_id: target.id,
      ...(target.slug !== undefined && { app: target.slug }),
    });
    return sent.summary;
  }

  /** The key's file came: read, removed at once, checked and used; the owner hears how it went. */
  async #received(file: string, target: ExistingTarget): Promise<void> {
    let pem: string | undefined;
    let readError: string | undefined;
    try {
      const bytes = await readFile(file);
      pem = bytes.toString("utf8");
      bytes.fill(0);
    } catch (error) {
      readError = (error as NodeJS.ErrnoException).code ?? (error as Error).message;
    } finally {
      await rm(file, { force: true }).catch((error: unknown) => {
        this.#deps.log.warn("github.app_use.not_removed", "a key's file couldn't be removed", {
          error: (error as NodeJS.ErrnoException).code ?? (error as Error).message,
        });
      });
    }
    const what = describeTarget(target);
    if (pem === undefined) {
      await this.#tell(`The key for ${what} came, but couldn't be read (${readError}).`);
      return;
    }
    let used: ExistingSummary;
    try {
      used = await this.#deps.creator.useExisting(pem, {
        id: target.id,
        ...(target.slug !== undefined && { slug: target.slug }),
      });
    } catch (error) {
      const why = (error as Error).message;
      this.#deps.log.warn("github.app_use.refused", "an existing App's key wasn't taken", {
        app_id: target.id,
        error: why,
      });
      await this.#tell(
        `The key for ${what} wasn't taken: ${why}. It was deleted from the bot's machine; nothing was added. Start again with the right key (or App).`,
      );
      return;
    }
    await this.#tell(used.lines.join("\n"));
  }

  async #tell(text: string): Promise<void> {
    try {
      await this.#deps.owner.send(text);
    } catch (error) {
      this.#deps.log.warn("github.app_use.not_told", "couldn't tell the owner", {
        error: (error as Error).message,
      });
    }
  }
}

/**
 * Registers the `github_app_use` tool (which `teleclaude github-app use`
 * calls): the owner's own sessions name the App; the owner confirms it in
 * Telegram and gets the key's link there.
 */
export function registerExistingApp<C>(sdk: ExtensionSdk<C>, existing: ExistingApps): void {
  sdk.tools.register({
    name: "app_use",
    description:
      "Use a GitHub App that already exists as one of the bot's (the owner's own sessions only). `app` is its name, a link to it (github.com/apps/<name>, or its settings page) or its numeric ID (for a private App). The bot looks it up on GitHub, asks the owner in Telegram to confirm, then sends them a one-time private link to pick the App's private key file on; it checks the key with GitHub, saves it, adds the App to extensions.github.apps and reloads, so the bot uses it at once. No key reaches you: you get only what was asked.",
    inputSchema: {
      type: "object",
      properties: {
        app: {
          type: "string",
          description: "The App's name, a link to it on github.com, or its numeric ID.",
        },
      },
      required: ["app"],
    },
    handle: async (input, caller) => {
      if (caller.owner !== true) {
        return { text: "only the owner's own sessions may add GitHub Apps", error: true };
      }
      const value = (input ?? {}) as Record<string, unknown>;
      const unknown = Object.keys(value).filter((key) => key !== "app");
      if (unknown.length > 0) {
        return { text: `unknown field(s) ${unknown.join(", ")}`, error: true };
      }
      if (typeof value.app !== "string") {
        return { text: "app names the App (its name, a link to it, or its ID)", error: true };
      }
      try {
        const target = await existing.resolve(value.app);
        const text = await existing.confirm(target);
        return { text, data: { ...target } };
      } catch (error) {
        return { text: (error as Error).message, error: true };
      }
    },
  });
  sdk.skills.add(
    '`github_app_use` adds a GitHub App that already exists to the bot (the owner\'s own sessions only): give its name, a link to it or its numeric ID. The owner confirms it in Telegram and gets a one-time private link to pick its private key file on; the bot checks the key with GitHub, saves it, adds the App to `extensions.github.apps` and uses it at once. Never ask for a key in the chat. The owner can also choose "Use an existing App" in `/github_app`, or run `teleclaude github-app use <name|link|id>` in a shell.',
  );
}
