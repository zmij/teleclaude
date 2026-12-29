/**
 * A bot's optional GitHub access (`extensions.github`, private config file
 * only): the GitHub Apps bound to the bot (`apps`, the one place an App is
 * described), a personal token's source, both, or neither (the extension
 * then runs with no access until one is added and the config reloaded), and which repositories apps may
 * read through the switchboard's read-only proxy (`github` routes, #186). The
 * extension's operations use the Apps: sessions' tokens (`github_token`,
 * `teleclaude git-credential`), the proxy's reads, and people's sign-in
 * (`user-auth`). The config names files and sources, never a token or key;
 * they are read when needed and held in a Secret.
 */

/** Where a personal token comes from: exactly one of these. */
export type GithubTokenSource =
  | { kind: "env"; name: string }
  | { kind: "file"; path: string }
  /** A program (no shell) whose stdout is the token, run again after `ttlMs`. */
  | { kind: "command"; argv: string[]; ttlMs: number };

/**
 * One GitHub App bound to the bot (an entry of `apps`). The extension mints
 * its installation tokens itself from the key; people sign in through it when
 * it has a client id and secret. One without a key is sign-in only
 * ({@link canMintTokens}): people sign in through it, and it mints no
 * installation token.
 */
export interface GithubAppConfig {
  /** The name a caller picks it by: lower-case, unique within the bot. */
  name: string;
  /** The App's numeric id; optional on a sign-in-only App, which never signs a JWT. */
  appId?: string;
  /** Its private key's file (a PEM only its owner may read); none on a sign-in-only App. */
  keyFile?: string;
  /** Its client id, for people's sign-in (public; it is in every sign-in URL). */
  clientId?: string;
  /** A file holding its client secret (mode 600), for people's sign-in. */
  clientSecretFile?: string;
  /**
   * A file holding its webhook secret (mode 600), which its deliveries are
   * verified with (`webhook-secret-file`). Without it, `<key>.webhook-secret`
   * next to its key (`.pem`) is used when there is one, as the creation flow writes it.
   */
  webhookSecretFile?: string;
}

/** An App with a private key: the extension mints its installation tokens. */
export type GithubTokenApp = GithubAppConfig & { appId: string; keyFile: string };

/** Whether an App can mint installation tokens: it has a key (and an id). Else it is sign-in only. */
export function canMintTokens(app: GithubAppConfig): app is GithubTokenApp {
  return app.keyFile !== undefined && app.appId !== undefined;
}

/** Why a sign-in-only App gives no token, for refusals naming it. */
export function signInOnly(name: string): string {
  return `the GitHub App ${name} is sign-in only (its entry in extensions.github.apps has no key): people sign in through it, and it mints no installation tokens`;
}

export interface GithubAccessConfig {
  /**
   * A personal token's source; there is this, `apps`, both, or neither (no
   * access yet: {@link hasGithubAccess}).
   */
  token?: GithubTokenSource;
  /**
   * The GitHub Apps bound to the bot (`apps`), in the order written. A caller
   * names the one it wants; one that names none gets the first installed on
   * the repository.
   */
  apps: GithubAppConfig[];
  /** Repositories apps may read, as lower-case owner/name (deny by default). */
  repos: string[];
  /** People signing in to GitHub as themselves inside Mini Apps (`user-auth:`), when set. */
  userAuth?: GithubUserAuthConfig;
  /**
   * An issue branch's slug for the spawn form (`slug:`): suggested by the
   * triage helper (with `model`, else the bot's), or off (`slug: false`).
   */
  slug?: { off: true } | { model?: string };
}

/** Write actions apps may offer signed-in people; only these exist. */
export const GITHUB_USER_ACTIONS = ["approve", "comment"] as const;
export type GithubUserAction = (typeof GITHUB_USER_ACTIONS)[number];

/** An App people can sign in through: one of `apps` with a client id and secret. */
export interface GithubSignInApp {
  name: string;
  /** The App's client id (public; it is in every sign-in URL). */
  clientId: string;
  /** A file holding the App's client secret (mode 600). */
  clientSecretFile: string;
}

/**
 * `user-auth:` (docs/design/github-user-sign-in.md): people sign in to
 * GitHub as themselves inside the bot's Mini Apps. Its own settings are
 * `key-file` and `actions`; the Apps people sign in through are the bot's
 * `apps` with a client id. The config names files, never their contents.
 */
export interface GithubUserAuthConfig {
  /**
   * The Apps people may sign in through, in the order of `apps`. The page
   * names one; with only one, it is the default.
   */
  apps: GithubSignInApp[];
  /** A file holding the 32-byte key the people's tokens are encrypted with; created on first use. */
  keyFile: string;
  /** The write actions apps may offer. */
  actions: GithubUserAction[];
  /**
   * The comments `comment` may post (`comments:`): a body must equal one of
   * them exactly, so a page can't post text of its own in the person's name.
   * Empty: `comment` is off.
   */
  comments: string[];
}

/** The longest comment `user-auth.comments` may list. */
export const GITHUB_USER_COMMENT_MAX = 1000;

/**
 * Why something that needs GitHub access has none: the extension runs without
 * a token and without Apps, and either can be added later (a config reload).
 */
export const NO_GITHUB_ACCESS =
  "no GitHub access yet: give the bot a token (/github_token sends the owner a private link to enter it) or a GitHub App (/github_app creates one), or set token-env, token-file or token-command in extensions.github and reload the config";

/** Whether the access gives the extension a way to GitHub: a token source or an App. */
export function hasGithubAccess(access: GithubAccessConfig | undefined): boolean {
  return access !== undefined && (access.token !== undefined || access.apps.some(canMintTokens));
}

/** owner/name, as GitHub allows them. */
export const GITHUB_REPO = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9_.-]{1,100}$/;

/** Default lifetime of a token-command's token (GitHub App installation tokens last 60 minutes). */
export const DEFAULT_TOKEN_TTL_MINUTES = 50;

const KEYS = [
  "apps",
  "token-env",
  "token-file",
  "token-command",
  "token-ttl-minutes",
  "repos",
  "user-auth",
  "slug",
];
/** user-auth's own keys, and the older client-id and client-secret-file (read with a warning). */
const USER_AUTH_KEYS = ["key-file", "actions", "comments", "client-id", "client-secret-file"];
const APP_KEYS = [
  "name",
  "app-id",
  "key",
  "client-id",
  "client-secret-file",
  "webhook-secret-file",
];
/** An App's name in `apps`: lower-case letters, digits and -. */
export const APP_NAME = /^[a-z0-9][a-z0-9-]{0,38}$/;
/** GitHub client ids: an App's (Iv1./Iv23…) or an OAuth app's (hex). */
const CLIENT_ID = /^[A-Za-z0-9.]{8,64}$/;
/** The name an older `user-auth` (client id written there) signs in through. */
export const LEGACY_SIGN_IN_APP = "user-auth";

/**
 * Parses `extensions.github`. `resolvePath` makes paths absolute (as the
 * config's other paths); errors are plain strings, so the caller raises its
 * own kind. The core warns about the older user-auth keys (config.ts).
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
    if (key === "app") {
      throw new Error(
        `${where}.app: the bot's GitHub Apps are listed in ${where}.apps ({name, app-id, key} each, or {name, client-id, client-secret-file} for a sign-in-only App)`,
      );
    }
    if (!KEYS.includes(key)) {
      throw new Error(`${where}: unknown ${key} (${KEYS.join(", ")})`);
    }
  }
  const given = ["token-env", "token-file", "token-command"].filter(
    (key) => map[key] !== undefined && map[key] !== null,
  );
  const apps = parseApps(map.apps, `${where}.apps`, resolvePath);
  // Neither is fine: the extension runs with no access until one is added (NO_GITHUB_ACCESS).
  if (given.length > 1) {
    throw new Error(`${where} takes one of token-env, token-file or token-command, not several`);
  }
  if (map["token-ttl-minutes"] !== undefined && given[0] !== "token-command") {
    throw new Error(`${where}.token-ttl-minutes is for token-command`);
  }
  let token: GithubTokenSource | undefined;
  if (given.length === 0) {
    token = undefined;
  } else if (given[0] === "token-env") {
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
  const repos = map.repos ?? [];
  if (!Array.isArray(repos)) {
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
      : parseUserAuth(map["user-auth"], `${where}.user-auth`, resolvePath, apps);
  return {
    ...(token !== undefined && { token }),
    apps,
    repos: list,
    ...(userAuth !== undefined && { userAuth }),
    ...(map.slug !== undefined &&
      map.slug !== null && { slug: parseSlug(map.slug, `${where}.slug`) }),
  };
}

/**
 * `apps`: the GitHub Apps bound to the bot, a list of `{name, app-id, key}`,
 * each with `client-id` and `client-secret-file` when people sign in through it.
 * An entry without `key` is a sign-in-only App: it needs `client-id` and
 * `client-secret-file`, and `app-id` is optional.
 */
function parseApps(
  value: unknown,
  where: string,
  resolvePath: (file: string, where: string) => string,
): GithubAppConfig[] {
  if (value === undefined || value === null) {
    return [];
  }
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`${where} must list the bot's GitHub Apps ({name, app-id, key} each)`);
  }
  const apps: GithubAppConfig[] = [];
  value.forEach((entry, index) => {
    const app = parseApp(entry, `${where}[${index}]`, resolvePath);
    if (apps.some((other) => other.name === app.name)) {
      throw new Error(`${where}: two Apps are named ${app.name}; names must differ`);
    }
    apps.push(app);
  });
  return apps;
}

function parseApp(
  value: unknown,
  where: string,
  resolvePath: (file: string, where: string) => string,
): GithubAppConfig {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(
      `${where} must be a map with name, app-id and key (or name, client-id and client-secret-file for a sign-in-only App)`,
    );
  }
  const map = value as Record<string, unknown>;
  for (const key of Object.keys(map)) {
    if (!APP_KEYS.includes(key)) {
      throw new Error(`${where}: unknown ${key} (${APP_KEYS.join(", ")})`);
    }
  }
  const name = map.name;
  if (typeof name !== "string" || !APP_NAME.test(name)) {
    throw new Error(`${where}.name must name the App (lower-case letters, digits and -)`);
  }
  const at = `${where} (${name})`;
  const signIn = parseClient(map, at, resolvePath);
  const key = map.key;
  const hasKey = key !== undefined && key !== null;
  // No key: a sign-in-only App (people sign in through it; it mints no installation token).
  if (!hasKey && signIn.clientId === undefined) {
    throw new Error(
      `${at}: give key (the App's private key, .pem) for installation tokens, or client-id and client-secret-file for a sign-in-only App`,
    );
  }
  const id = map["app-id"];
  const appId = typeof id === "number" ? String(id) : id;
  if (
    (hasKey || (id !== undefined && id !== null)) &&
    (typeof appId !== "string" || !/^[1-9][0-9]{0,15}$/.test(appId))
  ) {
    throw new Error(`${at}.app-id must be the App's numeric id (on its settings page)`);
  }
  if (hasKey && (typeof key !== "string" || key.trim() === "")) {
    throw new Error(`${at}.key must be the path of the App's private key (.pem)`);
  }
  const keyFile = typeof key === "string" ? resolvePath(key.trim(), `${at}.key`) : undefined;
  const hook = map["webhook-secret-file"];
  if (hook !== undefined && hook !== null && (typeof hook !== "string" || hook.trim() === "")) {
    throw new Error(`${at}.webhook-secret-file must be the path of a file`);
  }
  return {
    name,
    ...(typeof appId === "string" && { appId }),
    ...(keyFile !== undefined && { keyFile }),
    ...signIn,
    ...(typeof hook === "string" && {
      webhookSecretFile: resolvePath(hook.trim(), `${at}.webhook-secret-file`),
    }),
  };
}

/** An App's client id and secret's file (both or neither), for people's sign-in. */
function parseClient(
  map: Record<string, unknown>,
  where: string,
  resolvePath: (file: string, where: string) => string,
): { clientId?: string; clientSecretFile?: string } {
  const hasClientId = map["client-id"] !== undefined && map["client-id"] !== null;
  const hasSecret = map["client-secret-file"] !== undefined && map["client-secret-file"] !== null;
  if (!hasClientId && !hasSecret) {
    return {};
  }
  if (hasClientId !== hasSecret) {
    throw new Error(
      `${where}: client-id and client-secret-file go together (for people's sign-in)`,
    );
  }
  const clientId = map["client-id"];
  if (typeof clientId !== "string" || !CLIENT_ID.test(clientId)) {
    throw new Error(`${where}.client-id must be the GitHub App's client id`);
  }
  const secret = map["client-secret-file"];
  if (typeof secret !== "string" || secret.trim() === "") {
    throw new Error(`${where}.client-secret-file must be the path of a file`);
  }
  return {
    clientId,
    clientSecretFile: resolvePath(secret.trim(), `${where}.client-secret-file`),
  };
}

function parseUserAuth(
  value: unknown,
  where: string,
  resolvePath: (file: string, where: string) => string,
  apps: GithubAppConfig[],
): GithubUserAuthConfig {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${where} must be a map`);
  }
  const map = value as Record<string, unknown>;
  for (const key of Object.keys(map)) {
    if (!USER_AUTH_KEYS.includes(key)) {
      throw new Error(`${where}: unknown ${key} (key-file, actions, comments)`);
    }
  }
  const signIn: GithubSignInApp[] = apps.flatMap((app) =>
    app.clientId !== undefined && app.clientSecretFile !== undefined
      ? [{ name: app.name, clientId: app.clientId, clientSecretFile: app.clientSecretFile }]
      : [],
  );
  // The older form: the sign-in App's client id and secret written in user-auth
  // (still read; the core warns that they belong on the App's entry in apps).
  const legacy = parseClient(map, where, resolvePath);
  if (legacy.clientId !== undefined && legacy.clientSecretFile !== undefined) {
    if (!signIn.some((app) => app.clientId === legacy.clientId)) {
      signIn.push({
        name: LEGACY_SIGN_IN_APP,
        clientId: legacy.clientId,
        clientSecretFile: legacy.clientSecretFile,
      });
    }
  }
  if (signIn.length === 0) {
    throw new Error(
      `${where}: people sign in through one of the bot's apps with client-id and client-secret-file; none has them`,
    );
  }
  const raw = map["key-file"];
  if (typeof raw !== "string" || raw.trim() === "") {
    throw new Error(`${where}.key-file must be the path of a file`);
  }
  const keyFile = resolvePath(raw.trim(), `${where}.key-file`);
  if (signIn.some((app) => app.clientSecretFile === keyFile)) {
    throw new Error(`${where}: key-file must differ from the Apps' client-secret-file`);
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
  const rawComments = map.comments ?? [];
  if (!Array.isArray(rawComments)) {
    throw new Error(`${where}.comments must be a list of the comments apps may post`);
  }
  const comments: string[] = [];
  for (const comment of rawComments) {
    if (
      typeof comment !== "string" ||
      comment.trim() === "" ||
      comment.length > GITHUB_USER_COMMENT_MAX
    ) {
      throw new Error(
        `${where}.comments: ${JSON.stringify(comment)} must be a text of 1 to ${GITHUB_USER_COMMENT_MAX} characters`,
      );
    }
    if (!comments.includes(comment)) {
      comments.push(comment);
    }
  }
  return { apps: signIn, keyFile, actions, comments };
}

/** `slug`: false (off), or a map with the helper's `model`; on with the bot's model by default. */
function parseSlug(value: unknown, where: string): { off: true } | { model?: string } {
  if (value === undefined || value === null || value === true) {
    return {};
  }
  if (value === false) {
    return { off: true };
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${where} must be false, or a map with model`);
  }
  const map = value as Record<string, unknown>;
  for (const key of Object.keys(map)) {
    if (key !== "model") {
      throw new Error(`${where}: unknown ${key} (model)`);
    }
  }
  if (map.model === undefined || map.model === null) {
    return {};
  }
  if (typeof map.model !== "string" || !/^[\w.:-]{1,64}$/.test(map.model)) {
    throw new Error(`${where}.model must be a model's name, such as haiku`);
  }
  return { model: map.model };
}
