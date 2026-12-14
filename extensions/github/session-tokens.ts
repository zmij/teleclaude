/**
 * GitHub tokens for the sessions attached to the bot (README.md#whom-sessions-act-as),
 * so a session on any host can push and open pull requests without keys of its own:
 *
 * - **No App:** the bot's own token (its token source), as it is: the session
 *   acts as the owner on GitHub, and status says so.
 * - **With Apps** (`extensions.github.app`): an installation token of the
 *   first of the bot's Apps installed on the repository, with every
 *   permission that installation grants. The session acts as the App's bot.
 *
 * Tokens are minted once and handed out until shortly before they expire.
 * They are Secrets: never logged, never in an error.
 */

import { createPrivateKey, createSign, type KeyObject } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { Secret } from "../../src/shared/config.js";
import { GITHUB_REPO } from "./access.js";
import type { GithubAppConfig } from "./config.js";
import { GITHUB_API } from "./proxy.js";

/** Who a token acts as. */
export type TokenOwner =
  | {
      kind: "app";
      app: string;
      /** The account the App is installed on. */
      account?: string;
      /** What the installation grants, as GitHub reported it. */
      permissions: Record<string, string>;
      /** "all" or "selected": the installation's repositories. */
      repositories?: string;
    }
  | { kind: "personal" };

export interface SessionToken {
  token: Secret;
  /** When it expires (ISO), when GitHub said. */
  expiresAt?: string;
  as: TokenOwner;
}

/** A refusal for the session: the message says why, and never holds a token or key. */
export class TokenRefusal extends Error {}

export interface SessionTokensDeps {
  apps: GithubAppConfig[];
  /** The bot's own token from its token source, when it has one. */
  ownToken?: () => Promise<Secret | undefined>;
  /** Replaced in tests; never the real GitHub there. */
  fetch?: typeof fetch;
  now?: () => number;
  /** Reads an App's private key (tests replace it). */
  readKey?: (file: string) => Promise<KeyObject>;
  /** Logged: the App, the repository and the outcome; never a token. */
  log?: (event: string, text: string, attributes: Record<string, string | number>) => void;
}

/** A token is handed out until this long before it expires. */
export const EXPIRY_MARGIN_MS = 5 * 60_000;
/** Where an App is installed is remembered this long. */
export const INSTALLATION_MS = 10 * 60_000;
/** How long one request to GitHub may take. */
const TIMEOUT_MS = 15_000;

interface Installation {
  id: number;
  account?: string;
  at: number;
}

export class SessionTokens {
  readonly #deps: SessionTokensDeps;
  readonly #fetch: typeof fetch;
  readonly #now: () => number;
  readonly #keys = new Map<string, KeyObject>();
  /** `<app> <owner/name>` → where it is installed. */
  readonly #installations = new Map<string, Installation>();
  /** `<app> <installation id>` → its token. */
  readonly #tokens = new Map<string, SessionToken & { until: number }>();
  readonly #minting = new Map<string, Promise<SessionToken>>();

  constructor(deps: SessionTokensDeps) {
    this.#deps = deps;
    this.#fetch = deps.fetch ?? fetch;
    this.#now = deps.now ?? Date.now;
  }

  /** Whether sessions get App tokens (else the bot's own, when it has one). */
  get usesApps(): boolean {
    return this.#deps.apps.length > 0;
  }

  /** A status line: whom the sessions act as on GitHub. */
  describe(): string {
    if (this.usesApps) {
      const names = this.#deps.apps.map((app) => app.name).join(", ");
      return `sessions get GitHub App installation tokens (github_token, teleclaude git-credential) and act as the App on GitHub: ${names}`;
    }
    return "sessions get the owner's own GitHub token as it is (github_token, teleclaude git-credential): they act as the owner on GitHub";
  }

  /**
   * A token for `repo` (owner/name; needed with Apps), from `app` when named.
   * Throws a TokenRefusal saying why there is none.
   */
  async token(repo?: string, app?: string): Promise<SessionToken> {
    if (repo !== undefined && !GITHUB_REPO.test(repo)) {
      throw new TokenRefusal(`${JSON.stringify(repo)} is not owner/name`);
    }
    const apps = this.#deps.apps;
    if (apps.length === 0) {
      if (app !== undefined) {
        throw new TokenRefusal(
          "this bot uses no GitHub App: sessions get the owner's own token (leave app out)",
        );
      }
      const own = await this.#deps.ownToken?.();
      if (own === undefined) {
        throw new TokenRefusal("the bot's GitHub token couldn't be read (see its status)");
      }
      return { token: own, as: { kind: "personal" } };
    }
    if (repo === undefined) {
      throw new TokenRefusal(
        "name the repository (owner/name): the bot's GitHub Apps are installed per repository",
      );
    }
    const lower = repo.toLowerCase();
    const candidates =
      app === undefined ? apps : apps.filter((candidate) => candidate.name === app);
    if (candidates.length === 0) {
      throw new TokenRefusal(
        `this bot has no GitHub App ${app} (its Apps: ${apps.map((a) => a.name).join(", ")})`,
      );
    }
    for (const candidate of candidates) {
      const installation = await this.#installation(candidate, lower);
      if (installation !== undefined) {
        return this.#mint(candidate, installation);
      }
    }
    const names = candidates.map((a) => a.name).join(", ");
    throw new TokenRefusal(
      `${candidates.length === 1 ? `the GitHub App ${names} isn't` : `none of the bot's GitHub Apps (${names}) is`} installed on ${lower}: install it there`,
    );
  }

  /** Where `app` is installed for `repo`; undefined where it isn't. */
  async #installation(app: GithubAppConfig, repo: string): Promise<Installation | undefined> {
    const key = `${app.name} ${repo}`;
    const known = this.#installations.get(key);
    if (known !== undefined && this.#now() - known.at < INSTALLATION_MS) {
      return known;
    }
    // Not installed is never remembered: an App installed a minute ago works at once.
    const answer = await this.#call(app, `/repos/${repo}/installation`, undefined, repo);
    if (answer === undefined) {
      this.#installations.delete(key);
      return undefined;
    }
    const value = answer as { id?: unknown; account?: { login?: unknown } };
    if (typeof value.id !== "number") {
      throw new TokenRefusal(`GitHub answered without an installation for ${repo}`);
    }
    const installation: Installation = {
      id: value.id,
      ...(typeof value.account?.login === "string" && { account: value.account.login }),
      at: this.#now(),
    };
    this.#installations.set(key, installation);
    return installation;
  }

  async #mint(app: GithubAppConfig, installation: Installation): Promise<SessionToken> {
    const key = `${app.name} ${installation.id}`;
    const held = this.#tokens.get(key);
    if (held !== undefined && this.#now() < held.until) {
      const { until: _until, ...token } = held;
      return token;
    }
    const pending = this.#minting.get(key);
    if (pending !== undefined) {
      return pending;
    }
    const minting = (async (): Promise<SessionToken> => {
      const answer = (await this.#call(
        app,
        `/app/installations/${installation.id}/access_tokens`,
        "POST",
      )) as
        | {
            token?: unknown;
            expires_at?: unknown;
            permissions?: unknown;
            repository_selection?: unknown;
          }
        | undefined;
      if (answer === undefined || typeof answer.token !== "string" || answer.token === "") {
        throw new TokenRefusal(`GitHub minted no token for the App ${app.name}`);
      }
      const expiresAt = typeof answer.expires_at === "string" ? answer.expires_at : undefined;
      const expires = expiresAt === undefined ? Number.NaN : Date.parse(expiresAt);
      const permissions =
        typeof answer.permissions === "object" && answer.permissions !== null
          ? Object.fromEntries(
              Object.entries(answer.permissions as Record<string, unknown>).filter(
                (entry): entry is [string, string] => typeof entry[1] === "string",
              ),
            )
          : {};
      const token: SessionToken = {
        token: new Secret(answer.token),
        ...(expiresAt !== undefined && { expiresAt }),
        as: {
          kind: "app",
          app: app.name,
          ...(installation.account !== undefined && { account: installation.account }),
          permissions,
          ...(typeof answer.repository_selection === "string" && {
            repositories: answer.repository_selection,
          }),
        },
      };
      // GitHub's last an hour; one without an expiry is minted again after 50 minutes.
      const until = Number.isFinite(expires)
        ? expires - EXPIRY_MARGIN_MS
        : this.#now() + 50 * 60_000;
      this.#tokens.set(key, { ...token, until });
      this.#deps.log?.("github.session_token.minted", "minted a GitHub App token for sessions", {
        app: app.name,
        installation: installation.id,
      });
      return token;
    })().finally(() => {
      this.#minting.delete(key);
    });
    this.#minting.set(key, minting);
    return minting;
  }

  /**
   * One request as the App (its JWT); undefined on a 404 of an installation
   * lookup. Errors name the App and the status, never the key or a token.
   */
  async #call(
    app: GithubAppConfig,
    path: string,
    method: "POST" | undefined,
    repo?: string,
  ): Promise<unknown> {
    const jwt = appJwt(app.appId, await this.#key(app), this.#now());
    let response: Response;
    try {
      response = await this.#fetch(new URL(path, GITHUB_API), {
        method: method ?? "GET",
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          accept: "application/vnd.github+json",
          authorization: `Bearer ${jwt}`,
          "x-github-api-version": "2022-11-28",
          "user-agent": "teleclaude",
        },
      });
    } catch (error) {
      throw new TokenRefusal(`GitHub couldn't be reached: ${(error as Error).name}`);
    }
    if (response.status === 404 && repo !== undefined) {
      return undefined;
    }
    if (!response.ok) {
      this.#deps.log?.("github.session_token.failed", "GitHub refused the App", {
        app: app.name,
        status: response.status,
      });
      throw new TokenRefusal(
        response.status === 401
          ? `GitHub refused the App ${app.name}'s signature (401): check its app-id, its key and the clock`
          : `GitHub answered ${response.status} for the App ${app.name}`,
      );
    }
    try {
      return await response.json();
    } catch {
      throw new TokenRefusal(`GitHub's answer for the App ${app.name} wasn't JSON`);
    }
  }

  async #key(app: GithubAppConfig): Promise<KeyObject> {
    const known = this.#keys.get(app.keyFile);
    if (known !== undefined) {
      return known;
    }
    let key: KeyObject;
    try {
      key = await (this.#deps.readKey ?? readPrivateKey)(app.keyFile);
    } catch (error) {
      throw new TokenRefusal(`the App ${app.name}'s key: ${(error as Error).message}`);
    }
    this.#keys.set(app.keyFile, key);
    return key;
  }
}

/** Reads a PEM key only its owner may read. */
export async function readPrivateKey(file: string): Promise<KeyObject> {
  let info: Awaited<ReturnType<typeof stat>>;
  try {
    info = await stat(file);
  } catch {
    throw new Error(`cannot read ${file}`);
  }
  if (!info.isFile()) {
    throw new Error(`${file} is not a file`);
  }
  if (process.platform !== "win32" && (info.mode & 0o077) !== 0) {
    throw new Error(`${file} may be read by others; chmod 600 it`);
  }
  try {
    return createPrivateKey(await readFile(file));
  } catch {
    throw new Error(`${file} is not a PEM private key`);
  }
}

/** The App's JSON Web Token: valid ten minutes, back-dated a minute for clock drift. */
export function appJwt(appId: string, key: KeyObject, now: number): string {
  const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const seconds = Math.floor(now / 1000);
  const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({
    iat: seconds - 60,
    exp: seconds + 540,
    iss: appId,
  })}`;
  return `${unsigned}.${createSign("RSA-SHA256").update(unsigned).sign(key, "base64url")}`;
}

/** The token's text for the session's model: whose it is, when it ends, and how to use it. */
export function describeToken(token: SessionToken, repo: string | undefined): string {
  const as =
    token.as.kind === "personal"
      ? "the bot owner's own GitHub token: you act as the owner on GitHub"
      : `an installation token of the GitHub App ${token.as.app}${
          token.as.account === undefined ? "" : ` on ${token.as.account}`
        }: you act as the App's bot on GitHub${
          Object.keys(token.as.permissions).length === 0
            ? ""
            : ` (permissions: ${Object.entries(token.as.permissions)
                .map(([name, level]) => `${name}:${level}`)
                .join(", ")})`
        }`;
  return [
    `GitHub token${repo === undefined ? "" : ` for ${repo}`}, ${as}${
      token.expiresAt === undefined ? "" : `; it expires at ${token.expiresAt}`
    }.`,
    token.token.reveal(),
    "",
    "Use it as GH_TOKEN for gh, or let git get it itself with `teleclaude git-credential` (the teleclaude:extensions skill says how). Keep it out of files, commits, logs and messages.",
  ].join("\n");
}
