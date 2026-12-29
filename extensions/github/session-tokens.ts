/**
 * GitHub tokens for the sessions attached to the bot (README.md#whom-sessions-act-as),
 * so a session on any host can push and open pull requests without keys of its own:
 *
 * - **No App:** the bot's configured token (token-env, token-file or
 *   token-command), as it is. Whose it is the extension can't know: status
 *   and the answers name its source.
 * - **With Apps** (`extensions.github.apps`): an installation token, narrowed
 *   to the repository, with every permission the installation grants there.
 *   Which App, in this order: the one the caller names (the owner's sessions;
 *   a sandbox only one of its roles' Apps), else the App of the caller's
 *   roles (`roles.<role>.github-app`, the first installed there, in the order
 *   it holds them), else the bot's default App for the repository (the first
 *   of its Apps installed there). The session acts as the App's bot, and the
 *   answer says which App and why. On a configured repository none of the
 *   Apps is installed on, the bot's configured token, saying so; never for a
 *   sandbox session, which acts only as an App.
 *
 * A sign-in-only App (an entry of `apps` without `key`) is never chosen: it
 * has no key to mint with. Naming it, as a caller or a role's `github-app`,
 * is refused with that reason.
 *
 * Only the repositories the bot is configured for (`extensions.github.repos`)
 * get a token. Tokens are minted once and handed out until shortly before they
 * expire.
 * They are Secrets: never logged, never in an error.
 */

import { createPrivateKey, createSign, type KeyObject } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { Secret } from "../../src/shared/config.js";
import {
  canMintTokens,
  GITHUB_REPO,
  type GithubAppConfig,
  type GithubTokenApp,
  type GithubTokenSource,
  NO_GITHUB_ACCESS,
  signInOnly,
} from "./access.js";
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
  /** The bot's configured token, from this source: whose it is isn't known. */
  | { kind: "configured"; source?: ConfiguredSource };

/** The config key a configured token comes from. */
export type ConfiguredSource = "token-env" | "token-file" | "token-command";

/** The config key of a token source. */
export function configuredSource(token: GithubTokenSource): ConfiguredSource {
  return token.kind === "env"
    ? "token-env"
    : token.kind === "file"
      ? "token-file"
      : "token-command";
}

/** How the configured token is named to sessions and in status. */
export function configuredToken(source: ConfiguredSource | undefined): string {
  return `the bot's configured GitHub token${source === undefined ? "" : ` (${source})`}`;
}

export interface SessionToken {
  token: Secret;
  /** When it expires (ISO), when GitHub said. */
  expiresAt?: string;
  as: TokenOwner;
  /** Why this App (or the configured token): named, a role's, the bot's default. */
  why?: string;
  /** Said to the session with the token: why it isn't what it might expect. */
  note?: string;
}

/** Who asks for a token, and how it chooses (README.md#whom-sessions-act-as). */
export interface TokenAsk {
  /** The App it names. */
  app?: string;
  /** Its roles' Apps (`roles.<role>.github-app`), in the order it holds the roles. */
  roles?: readonly { role: string; app: string }[];
  /** A sandbox session: only its roles' Apps (else the bot's default App), never the configured token. */
  sandbox?: boolean;
}

/** A refusal for the session: the message says why, and never holds a token or key. */
export class TokenRefusal extends Error {}

export interface SessionTokensDeps {
  apps: GithubAppConfig[];
  /** The repositories the bot is configured for (owner/name, lower case). */
  repos: string[];
  /** The bot's configured token from its token source, when it has one. */
  ownToken?: () => Promise<Secret | undefined>;
  /** Where that token is configured (named in status and answers). */
  ownSource?: ConfiguredSource;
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
  #deps: SessionTokensDeps;
  readonly #fetch: typeof fetch;
  readonly #now: () => number;
  readonly #keys = new Map<string, KeyObject>();
  /** `<app> <owner/name>` → where it is installed. */
  readonly #installations = new Map<string, Installation>();
  /** `<app> <installation id> <owner/name>` → its token, narrowed to that repository. */
  readonly #tokens = new Map<string, SessionToken & { until: number }>();
  readonly #minting = new Map<string, Promise<SessionToken>>();
  readonly #looking = new Map<string, Promise<Installation | undefined>>();
  /** Configured repositories none of the Apps is installed on, as last seen. */
  readonly #uncovered = new Set<string>();
  /** Per App, the configured repositories it isn't installed on, as last seen. */
  readonly #gaps = new Map<string, Set<string>>();

  constructor(deps: SessionTokensDeps) {
    this.#deps = deps;
    this.#fetch = deps.fetch ?? fetch;
    this.#now = deps.now ?? Date.now;
  }

  /**
   * Takes a reloaded config: its Apps, repositories and token source. What was
   * looked up and minted for the Apps before is forgotten, so a changed App
   * (a new key) is asked afresh.
   */
  update(next: Pick<SessionTokensDeps, "apps" | "repos" | "ownSource">): void {
    const { ownSource: _ownSource, ...rest } = this.#deps;
    this.#deps = {
      ...rest,
      apps: next.apps,
      repos: next.repos,
      ...(next.ownSource !== undefined && { ownSource: next.ownSource }),
    };
    this.#keys.clear();
    this.#installations.clear();
    this.#tokens.clear();
    this.#uncovered.clear();
    this.#gaps.clear();
  }

  /** The Apps that mint installation tokens: those with a key (sign-in-only Apps never do). */
  get #tokenApps(): GithubTokenApp[] {
    return this.#deps.apps.filter(canMintTokens);
  }

  /** Whether sessions get App tokens (else the bot's own, when it has one). */
  get usesApps(): boolean {
    return this.#tokenApps.length > 0;
  }

  /** Whether there is any way to GitHub: an App, or a configured token source. */
  get hasAccess(): boolean {
    return this.usesApps || this.#deps.ownSource !== undefined;
  }

  /** A status line: whom the sessions act as on GitHub. */
  describe(): string {
    const keyless = this.#deps.apps.filter((app) => !canMintTokens(app)).map((app) => app.name);
    const signIn =
      keyless.length === 0
        ? ""
        : `; sign-in only (no key, never used for tokens): ${keyless.join(", ")}`;
    if (!this.hasAccess) {
      return `on, but ${NO_GITHUB_ACCESS}; sessions get no GitHub token until then${signIn}`;
    }
    const apps = this.#tokenApps;
    if (apps.length > 0) {
      const names = apps.map((app) => app.name).join(", ");
      const line = `sessions get GitHub App installation tokens (github_token, teleclaude git-credential) and act as the App on GitHub: ${names}${signIn}`;
      const uncovered = this.#deps.repos.filter((repo) => this.#uncovered.has(repo));
      // With several Apps, each one's own gaps: a repository another App covers still lacks it.
      const gaps =
        apps.length < 2
          ? ""
          : apps
              .map((app) => [app.name, this.gaps(app.name)] as const)
              .filter(([, repos]) => repos.length > 0)
              .map(([name, repos]) => `; ${name} isn't installed on ${repos.join(", ")}`)
              .join("");
      if (uncovered.length === 0) {
        return `${line}${gaps}`;
      }
      return `${line}${gaps}; no App is installed on ${uncovered.join(", ")}: ${
        this.#deps.ownSource === undefined
          ? "sessions get no token there (install the App)"
          : `sessions get ${configuredToken(this.#deps.ownSource)} there`
      }`;
    }
    return `sessions get ${configuredToken(this.#deps.ownSource)} as it is (github_token, teleclaude git-credential): they act on GitHub as whoever it belongs to${signIn}`;
  }

  /** The configured token, as a session's answer carries it. */
  #configured(): TokenOwner {
    return {
      kind: "configured",
      ...(this.#deps.ownSource !== undefined && { source: this.#deps.ownSource }),
    };
  }

  /**
   * A token for `repo` (owner/name; needed with Apps), chosen as {@link TokenAsk}
   * says (a string names the App). Throws a TokenRefusal saying why there is none.
   */
  async token(repo?: string, asked: TokenAsk | string = {}): Promise<SessionToken> {
    const ask: TokenAsk = typeof asked === "string" ? { app: asked } : asked;
    const app = ask.app;
    const sandbox = ask.sandbox === true;
    const roleApps = ask.roles ?? [];
    if (repo !== undefined && !GITHUB_REPO.test(repo)) {
      throw new TokenRefusal(`${JSON.stringify(repo)} is not owner/name`);
    }
    if (!this.hasAccess) {
      throw new TokenRefusal(NO_GITHUB_ACCESS);
    }
    if (repo !== undefined && !this.#deps.repos.includes(repo.toLowerCase())) {
      throw new TokenRefusal(
        `${repo.toLowerCase()} isn't configured for this bot (its extensions.github.repos${
          this.#deps.repos.length === 0 ? " lists none" : `: ${this.#deps.repos.join(", ")}`
        })`,
      );
    }
    if (sandbox && app !== undefined && !roleApps.some((bound) => bound.app === app)) {
      throw new TokenRefusal(
        roleApps.length === 0
          ? "a sandbox session names no GitHub App: it acts as its roles' App (none of its roles has one), else the bot's default App"
          : `a sandbox session acts as its roles' GitHub App (${[...new Set(roleApps.map((bound) => bound.app))].join(", ")}), never another`,
      );
    }
    // A sign-in-only App named is refused for what it is, not as unknown.
    const keyless = app === undefined ? undefined : this.#deps.apps.find((a) => a.name === app);
    if (keyless !== undefined && !canMintTokens(keyless)) {
      throw new TokenRefusal(signInOnly(keyless.name));
    }
    const apps = this.#tokenApps;
    if (apps.length === 0) {
      if (sandbox) {
        throw new TokenRefusal(
          "this bot has no GitHub App with a key, and a sandbox session gets no configured token: add an App (/github_app) and bind it to one of its roles",
        );
      }
      if (app !== undefined) {
        throw new TokenRefusal(
          `this bot has no GitHub App ${app}: sessions get ${configuredToken(this.#deps.ownSource)} (leave app out)`,
        );
      }
      const own = await this.#deps.ownToken?.();
      if (own === undefined) {
        throw new TokenRefusal("the bot's GitHub token couldn't be read (see its status)");
      }
      return {
        token: own,
        as: this.#configured(),
        why: "the bot has no GitHub App",
        ...(roleApps.length > 0 && {
          note: `your roles name a GitHub App (${roleApps.map((bound) => `${bound.role}: ${bound.app}`).join(", ")}), but the bot has none that mints tokens: this is ${configuredToken(this.#deps.ownSource)}`,
        }),
      };
    }
    if (repo === undefined) {
      throw new TokenRefusal(
        "name the repository (owner/name): the bot's GitHub Apps are installed per repository",
      );
    }
    const lower = repo.toLowerCase();
    if (app !== undefined) {
      const named = apps.find((candidate) => candidate.name === app);
      if (named === undefined) {
        throw new TokenRefusal(
          `this bot has no GitHub App ${app} (its Apps: ${apps.map((a) => a.name).join(", ")})`,
        );
      }
      const installation = await this.#installation(named, lower);
      if (installation === undefined) {
        throw new TokenRefusal(
          `the GitHub App ${app} isn't installed on ${lower}: install it there`,
        );
      }
      return { ...(await this.#mint(named, installation, lower)), why: "the App you named" };
    }
    // The caller's roles' Apps, in the order it holds the roles.
    const missed: string[] = [];
    for (const bound of roleApps) {
      const candidate = apps.find((entry) => entry.name === bound.app);
      if (candidate === undefined) {
        const known = this.#deps.apps.some((entry) => entry.name === bound.app);
        missed.push(
          known
            ? `role ${bound.role}'s App ${bound.app} is sign-in only (no key): it mints no installation tokens`
            : `role ${bound.role}'s App ${bound.app} isn't one of the bot's Apps`,
        );
        continue;
      }
      const installation = await this.#installation(candidate, lower);
      if (installation === undefined) {
        missed.push(`role ${bound.role}'s App ${bound.app} isn't installed on ${lower}`);
        continue;
      }
      return {
        ...(await this.#mint(candidate, installation, lower)),
        why: `the App of your role ${bound.role}`,
      };
    }
    if (missed.length > 0 && sandbox) {
      // A sandbox acts as its roles' App or not at all: never someone else's.
      throw new TokenRefusal(`${missed.join("; ")}: install it there`);
    }
    // The bot's default App for the repository: the first of its Apps installed there.
    for (const candidate of apps) {
      const installation = await this.#installation(candidate, lower);
      if (installation !== undefined) {
        this.#uncovered.delete(lower);
        return {
          ...(await this.#mint(candidate, installation, lower)),
          why: `the bot's default App for ${lower} (the first of its Apps installed there)${
            roleApps.length === 0 ? ": none of your roles has an App" : ""
          }`,
          ...(missed.length > 0 && {
            note: `${missed.join("; ")}, so this is the bot's default App ${candidate.name}`,
          }),
        };
      }
    }
    const names = apps.map((a) => a.name).join(", ");
    const notInstalled = `${apps.length === 1 ? `the GitHub App ${names} isn't` : `none of the bot's GitHub Apps (${names}) is`} installed on ${lower}`;
    this.#uncovered.add(lower);
    if (sandbox) {
      throw new TokenRefusal(`${notInstalled}: install it there`);
    }
    // A configured repository no App covers: the bot's own token, saying so.
    const own = await this.#deps.ownToken?.();
    if (own === undefined) {
      throw new TokenRefusal(
        `${notInstalled}, and the bot has no token of its own to fall back to: install the App on ${lower}`,
      );
    }
    this.#deps.log?.(
      "github.session_token.fallback",
      "no App installed: the bot's configured token",
      { repo: lower },
    );
    return {
      token: own,
      as: this.#configured(),
      why: `no App is installed on ${lower}`,
      note: `${notInstalled}, so this is ${configuredToken(this.#deps.ownSource)}, not an App's: you act on GitHub as whoever it belongs to there. Install the App on ${lower} to act as the App.`,
    };
  }

  /**
   * Looks up which configured repositories none of the Apps is installed on,
   * for status. Errors are logged, never thrown.
   */
  async checkCoverage(): Promise<void> {
    if (!this.usesApps) {
      return;
    }
    for (const repo of this.#deps.repos) {
      try {
        let covered = false;
        for (const app of this.#tokenApps) {
          const gaps = this.#gaps.get(app.name) ?? new Set<string>();
          this.#gaps.set(app.name, gaps);
          if ((await this.#installation(app, repo)) !== undefined) {
            covered = true;
            gaps.delete(repo);
          } else {
            gaps.add(repo);
          }
        }
        if (covered) {
          this.#uncovered.delete(repo);
        } else {
          this.#uncovered.add(repo);
        }
      } catch (error) {
        this.#deps.log?.("github.session_token.coverage.failed", "couldn't check an App", {
          repo,
          error: (error as Error).message,
        });
      }
    }
  }

  /**
   * An App was installed, or its installation changed (a webhook's `installation` or
   * `installation_repositories`): forgets where the Apps are installed and checks again, so status
   * doesn't keep a gap from before the install.
   */
  async installationsChanged(): Promise<void> {
    this.#installations.clear();
    await this.checkCoverage();
  }

  /** The configured repositories an App isn't installed on, as the last check saw. */
  gaps(app: string): string[] {
    const gaps = this.#gaps.get(app);
    return gaps === undefined ? [] : this.#deps.repos.filter((repo) => gaps.has(repo));
  }

  /** Where `app` is installed for `repo`; undefined where it isn't. */
  async #installation(app: GithubTokenApp, repo: string): Promise<Installation | undefined> {
    const key = `${app.name} ${repo}`;
    const known = this.#installations.get(key);
    if (known !== undefined && this.#now() - known.at < INSTALLATION_MS) {
      return known;
    }
    const pending = this.#looking.get(key);
    if (pending !== undefined) {
      return pending;
    }
    const looking = this.#lookUp(app, repo, key).finally(() => {
      this.#looking.delete(key);
    });
    this.#looking.set(key, looking);
    return looking;
  }

  async #lookUp(app: GithubTokenApp, repo: string, key: string): Promise<Installation | undefined> {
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

  async #mint(
    app: GithubTokenApp,
    installation: Installation,
    repo: string,
  ): Promise<SessionToken> {
    const key = `${app.name} ${installation.id} ${repo}`;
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
        undefined,
        // Narrowed to the repository asked for (its name, without the owner).
        { repositories: [repo.slice(repo.indexOf("/") + 1)] },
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
        repo,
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
    app: GithubTokenApp,
    path: string,
    method: "POST" | undefined,
    repo?: string,
    body?: unknown,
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
          ...(body !== undefined && { "content-type": "application/json" }),
        },
        ...(body !== undefined && { body: JSON.stringify(body) }),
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

  async #key(app: GithubTokenApp): Promise<KeyObject> {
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
    token.as.kind === "configured"
      ? `${configuredToken(token.as.source)}, not an App's: you act on GitHub as whoever it belongs to`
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
    ...(token.why === undefined ? [] : [`Why this one: ${token.why}.`]),
    ...(token.note === undefined ? [] : [`Note: ${token.note}`]),
    token.token.reveal(),
    "",
    "Use it as GH_TOKEN for gh, or let git get it itself with `teleclaude git-credential` (the teleclaude:extensions skill says how). Keep it out of files, commits, logs and messages.",
  ].join("\n");
}
