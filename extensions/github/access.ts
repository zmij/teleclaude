/**
 * A bot's optional GitHub access (`github:`, private config file only):
 * where its token comes from and which repositories apps may read through the
 * sidecar's read-only proxy (`github` routes, #186). The config names the
 * token's source, never the token; the token is read when needed and held in
 * a Secret.
 */

/** Where the token comes from: exactly one of these. */
export type GithubTokenSource =
  | { kind: "env"; name: string }
  | { kind: "file"; path: string }
  /** A program (no shell) whose stdout is the token, run again after `ttlMs`. */
  | { kind: "command"; argv: string[]; ttlMs: number };

export interface GithubAccessConfig {
  token: GithubTokenSource;
  /** Repositories apps may read, as lower-case owner/name (deny by default). */
  repos: string[];
  /** People signing in to GitHub as themselves inside Mini Apps (`user-auth:`), when set. */
  userAuth?: GithubUserAuthConfig;
}

/** Write actions apps may offer signed-in people; only these exist. */
export const GITHUB_USER_ACTIONS = ["approve"] as const;
export type GithubUserAction = (typeof GITHUB_USER_ACTIONS)[number];

/**
 * `github.user-auth:` (docs/design/github-user-sign-in.md): the bot's GitHub
 * App, whose web sign-in people use inside the bot's Mini Apps. The config
 * names files, never their contents.
 */
export interface GithubUserAuthConfig {
  /** The GitHub App's client id (public; it is in every sign-in URL). */
  clientId: string;
  /** A file holding the GitHub App's client secret (mode 600). */
  clientSecretFile: string;
  /** A file holding the 32-byte key the people's tokens are encrypted with; created on first use. */
  keyFile: string;
  /** The write actions apps may offer. */
  actions: GithubUserAction[];
}

/** owner/name, as GitHub allows them. */
export const GITHUB_REPO = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9_.-]{1,100}$/;

/** Default lifetime of a token-command's token (GitHub App installation tokens last 60 minutes). */
export const DEFAULT_TOKEN_TTL_MINUTES = 50;

const KEYS = [
  "token-env",
  "token-file",
  "token-command",
  "token-ttl-minutes",
  "repos",
  "user-auth",
];
const USER_AUTH_KEYS = ["client-id", "client-secret-file", "key-file", "actions"];
/** GitHub client ids: an App's (Iv1./Iv23…) or an OAuth app's (hex). */
const CLIENT_ID = /^[A-Za-z0-9.]{8,64}$/;

/**
 * Parses `github:`. `resolvePath` makes token-file absolute (as the config's
 * other paths); errors are plain strings, so the caller raises its own kind.
 */
export function parseGithubAccess(
  value: unknown,
  where: string,
  resolvePath: (file: string, where: string) => string,
): GithubAccessConfig {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${where} must be a map`);
  }
  const map = value as Record<string, unknown>;
  for (const key of Object.keys(map)) {
    if (!KEYS.includes(key)) {
      throw new Error(`${where}: unknown ${key} (${KEYS.join(", ")})`);
    }
  }
  const given = ["token-env", "token-file", "token-command"].filter(
    (key) => map[key] !== undefined && map[key] !== null,
  );
  if (given.length !== 1) {
    throw new Error(`${where} needs one of token-env, token-file or token-command`);
  }
  if (map["token-ttl-minutes"] !== undefined && given[0] !== "token-command") {
    throw new Error(`${where}.token-ttl-minutes is for token-command`);
  }
  let token: GithubTokenSource;
  if (given[0] === "token-env") {
    const name = map["token-env"];
    if (typeof name !== "string" || !/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(name)) {
      throw new Error(`${where}.token-env must be the name of an environment variable`);
    }
    token = { kind: "env", name };
  } else if (given[0] === "token-file") {
    const file = map["token-file"];
    if (typeof file !== "string" || file.trim() === "") {
      throw new Error(`${where}.token-file must be the path of the token's file`);
    }
    token = { kind: "file", path: resolvePath(file.trim(), `${where}.token-file`) };
  } else {
    const command = map["token-command"];
    const argv = typeof command === "string" ? [command] : command;
    if (
      !Array.isArray(argv) ||
      argv.length === 0 ||
      argv.length > 20 ||
      argv.some((part) => typeof part !== "string" || part === "")
    ) {
      throw new Error(
        `${where}.token-command must be a program, or a list of the program and its arguments`,
      );
    }
    const [program, ...args] = argv as string[];
    const ttl = map["token-ttl-minutes"] ?? DEFAULT_TOKEN_TTL_MINUTES;
    if (typeof ttl !== "number" || !Number.isInteger(ttl) || ttl < 1 || ttl > 1440) {
      throw new Error(`${where}.token-ttl-minutes must be a whole number from 1 to 1440`);
    }
    token = {
      kind: "command",
      argv: [resolvePath(program as string, `${where}.token-command`), ...args],
      ttlMs: ttl * 60_000,
    };
  }
  const repos = map.repos;
  if (!Array.isArray(repos) || repos.length === 0) {
    throw new Error(`${where}.repos must list the owner/name repositories apps may read`);
  }
  const list: string[] = [];
  for (const repo of repos) {
    if (typeof repo !== "string" || !GITHUB_REPO.test(repo)) {
      throw new Error(`${where}.repos: ${JSON.stringify(repo)} is not owner/name`);
    }
    const lower = repo.toLowerCase();
    if (!list.includes(lower)) {
      list.push(lower);
    }
  }
  const userAuth =
    map["user-auth"] === undefined || map["user-auth"] === null
      ? undefined
      : parseUserAuth(map["user-auth"], `${where}.user-auth`, resolvePath);
  return { token, repos: list, ...(userAuth !== undefined && { userAuth }) };
}

function parseUserAuth(
  value: unknown,
  where: string,
  resolvePath: (file: string, where: string) => string,
): GithubUserAuthConfig {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${where} must be a map`);
  }
  const map = value as Record<string, unknown>;
  for (const key of Object.keys(map)) {
    if (!USER_AUTH_KEYS.includes(key)) {
      throw new Error(`${where}: unknown ${key} (${USER_AUTH_KEYS.join(", ")})`);
    }
  }
  const clientId = map["client-id"];
  if (typeof clientId !== "string" || !CLIENT_ID.test(clientId)) {
    throw new Error(`${where}.client-id must be the GitHub App's client id`);
  }
  const file = (key: string): string => {
    const raw = map[key];
    if (typeof raw !== "string" || raw.trim() === "") {
      throw new Error(`${where}.${key} must be the path of a file`);
    }
    return resolvePath(raw.trim(), `${where}.${key}`);
  };
  const clientSecretFile = file("client-secret-file");
  const keyFile = file("key-file");
  if (clientSecretFile === keyFile) {
    throw new Error(`${where}: client-secret-file and key-file must be different files`);
  }
  const rawActions = map.actions ?? [];
  if (!Array.isArray(rawActions)) {
    throw new Error(`${where}.actions must be a list of ${GITHUB_USER_ACTIONS.join(", ")}`);
  }
  const actions: GithubUserAction[] = [];
  for (const action of rawActions) {
    if (!(GITHUB_USER_ACTIONS as readonly unknown[]).includes(action)) {
      throw new Error(
        `${where}.actions: ${JSON.stringify(action)} is not one of ${GITHUB_USER_ACTIONS.join(", ")}`,
      );
    }
    if (!actions.includes(action as GithubUserAction)) {
      actions.push(action as GithubUserAction);
    }
  }
  return { clientId, clientSecretFile, keyFile, actions };
}
