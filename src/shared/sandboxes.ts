import { createHash } from "node:crypto";
import path from "node:path";
import { PLAN_NAME } from "./custody.js";
import { MAX_SOCKET_PATH, runtimeDir } from "./paths.js";
import type { InstructionsSource } from "./roles.js";

/**
 * Creators and sandboxes (docs/design/sandboxes.md, step 1): the bot config's
 * `creators:` and `sandboxes:`. A creator is a person whose messages are
 * instructions in their own sandbox and data anywhere else; a sandbox profile
 * says what its sessions may reach. The switchboard enforces the profile on
 * every request of a sandbox link (src/switchboard/sandbox-policy.ts).
 *
 * Every key the design names is parsed here. The switchboard enforces the ones
 * about the link (chats, talks-to, repos, roles, owner-terminal, front-desk),
 * and tells the profile's runner the ones about its sessions (per, repos,
 * roles, plan, model, models, container, brief, the digest's caps); the switchboard
 * schedules the digest; apps are for a later step. A sandbox session holds the roles its profile and its creator give
 * it (`roles:`), and acts on GitHub as those roles' App (a role's
 * `github-app`): profiles and creators name no App of their own.
 */

/** One session per creator, or one shared by everyone the profile serves. */
export type SandboxPer = "creator" | "profile";

/** A profile's model allowlist (`models:`): globs, deny winning, as `spawn.models`. */
export interface SandboxModels {
  allow?: string[];
  deny?: string[];
}

/**
 * `digest:` (#409): the owner's digest of each of the profile's sessions, posted in the owner's
 * topic of that session. On demand (`/digest`) always; daily at `at` when given. It covers what
 * happened since the previous digest, up to `max-age` back and the last `max-turns` turns.
 */
export interface SandboxDigest {
  /** `HH:MM`, the switchboard's time zone: a digest of each session every day then. */
  at?: string;
  maxAgeMs: number;
  maxTurns: number;
}

/** A digest's default caps: the last seven days, the last 50 turns. */
export const DIGEST_MAX_AGE_MS = 7 * 24 * 60 * 60_000;
export const DIGEST_MAX_TURNS = 50;

/** A profile's digest caps: its `digest:`, else the defaults. */
export function digestCaps(profile: Pick<SandboxProfile, "digest">): {
  maxAgeMs: number;
  maxTurns: number;
} {
  return {
    maxAgeMs: profile.digest?.maxAgeMs ?? DIGEST_MAX_AGE_MS,
    maxTurns: profile.digest?.maxTurns ?? DIGEST_MAX_TURNS,
  };
}

/** `apps:` (step 4): how many apps the profile's sessions may publish, and how big. */
export interface SandboxApps {
  max?: number;
  maxSize?: number;
}

/** A sandbox profile (`sandboxes.<name>`). */
export interface SandboxProfile {
  name: string;
  /** `creator` (default): a session per creator; `profile`: one for everyone it serves. */
  per: SandboxPer;
  /** Where its sessions may read, post and be reached (with each creator's DM). */
  chats: number[];
  instructions?: InstructionsSource;
  /** Shared repositories (`owner/name`); per-creator ones are on the creator. */
  repos: string[];
  /** The roles (the bot's `roles:`) every session of the profile holds; none when absent. */
  roles?: string[];
  /** The profiles its sessions may `session_send` to (its own by default); the front desk always. */
  talksTo: string[];
  /** A topic per session in the owner's DM, where the owner's messages are instructions. */
  ownerTerminal: boolean;
  /** Hosts the bot's front desk (and has no creators). */
  frontDesk: boolean;
  /**
   * Its runner runs in a container (`container: true`), which is the boundary: its
   * sessions run without permission prompts. Otherwise the harness's own sandbox is on,
   * and prompts go to the owner.
   */
  container: boolean;
  /** The owner's custody plan its sessions use. */
  plan?: string;
  /** The model its sessions start on. */
  model?: string;
  /** The models its sessions may be spawned on or switched to. */
  models?: SandboxModels;
  /**
   * Briefs (#409): when one of its sessions goes idle after work, its `/recap` goes to the
   * owner, in the session's topic of the owner's DM. Off by default; the owner's `/brief`
   * there wins for that session.
   */
  brief?: true;
  digest?: SandboxDigest;
  apps?: SandboxApps;
  /** Its socket; default under the switchboard's runtime folder ({@link sandboxSocketPath}). */
  socket?: string;
}

/** A creator (`creators.<user id>`). */
export interface CreatorConfig {
  id: number;
  name: string;
  /** Their sandbox profile. */
  sandbox: string;
  instructions?: InstructionsSource;
  /** Their own repositories, beside the profile's. */
  repos: string[];
  /** The roles their sandbox session holds besides the profile's (first, before the profile's). */
  roles?: string[];
}

export interface SandboxesConfig {
  creators: ReadonlyMap<number, CreatorConfig>;
  profiles: ReadonlyMap<string, SandboxProfile>;
}

/** What the bot config's parser lends this one (no import cycle with config.ts). */
export interface SandboxParseHelpers {
  fail: (message: string) => never;
  /** `instructions` / `instructions-file` of a map. */
  instructions: (map: Record<string, unknown>, where: string) => InstructionsSource | undefined;
  size: (value: unknown, where: string) => number;
  /** A duration such as `12h`, `7d` or `2w`, in milliseconds. */
  duration: (value: unknown, where: string) => number;
  socket: (value: unknown, where: string) => string;
  /** Why a role can't be given here (not defined in `roles:`), or undefined when it can. */
  roleProblem: (role: string) => string | undefined;
}

const PROFILE_NAME = /^[a-z][a-z0-9-]{0,31}$/;
const REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const ROLE_NAME_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
/** As `spawn.models` patterns: a model name's characters, with * and ?. */
const MODEL_PATTERN = /^[A-Za-z0-9._:[\]*?-]{1,100}$/;
const PROFILE_KEYS = [
  "per",
  "chats",
  "instructions",
  "instructions-file",
  "repos",
  "roles",
  "talks-to",
  "owner-terminal",
  "front-desk",
  "container",
  "plan",
  "model",
  "models",
  "brief",
  "digest",
  "apps",
  "socket",
];
const CREATOR_KEYS = ["name", "sandbox", "instructions", "instructions-file", "repos", "roles"];

/** Why `github-app` is refused on a profile or a creator: Apps are bound to roles now. */
export const SANDBOX_GITHUB_APP_MOVED =
  "github-app is no longer set on sandbox profiles or creators: bind the App to a role (roles.<role>.github-app) and give the role here with roles: [<role>]";

function isMap(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function map(value: unknown, where: string, help: SandboxParseHelpers): Record<string, unknown> {
  if (!isMap(value)) {
    help.fail(`${where} must be a mapping`);
  }
  return value;
}

function known(
  value: Record<string, unknown>,
  keys: readonly string[],
  where: string,
  help: SandboxParseHelpers,
): void {
  if (Object.hasOwn(value, "github-app") && !keys.includes("github-app")) {
    help.fail(`${where}: ${SANDBOX_GITHUB_APP_MOVED}`);
  }
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) {
      help.fail(`${where}: unknown key ${key} (known: ${keys.join(", ")})`);
    }
  }
}

function list(value: unknown, where: string, help: SandboxParseHelpers): unknown[] {
  if (value === undefined || value === null) {
    return [];
  }
  if (!Array.isArray(value)) {
    help.fail(`${where} must be a list`);
  }
  return value;
}

function text(
  value: unknown,
  where: string,
  help: SandboxParseHelpers,
  pattern?: RegExp,
): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "string" || value.trim() === "") {
    help.fail(`${where} must be text`);
  }
  const trimmed = value.trim();
  if (pattern !== undefined && !pattern.test(trimmed)) {
    help.fail(`${where}: "${trimmed}" is not valid`);
  }
  return trimmed;
}

function flag(value: unknown, where: string, help: SandboxParseHelpers): boolean {
  if (value === undefined || value === null) {
    return false;
  }
  if (typeof value !== "boolean") {
    help.fail(`${where} must be true or false`);
  }
  return value;
}

function repos(value: unknown, where: string, help: SandboxParseHelpers): string[] {
  return list(value, where, help).map((item, index) => {
    const repo = text(item, `${where}[${index}]`, help, REPO);
    if (repo === undefined) {
      help.fail(`${where}[${index}] must be a repository, owner/name`);
    }
    return repo;
  });
}

/** A profile's or creator's `roles:`: roles the bot defines, never generic or the front desk. */
function roles(value: unknown, where: string, help: SandboxParseHelpers): string[] {
  const given = list(value, where, help).map((item, index) => {
    const role = text(item, `${where}[${index}]`, help, ROLE_NAME_PATTERN);
    if (role === undefined) {
      help.fail(`${where}[${index}] must name a role`);
    }
    if (role === "generic") {
      help.fail(`${where}[${index}]: generic means no role; leave it out`);
    }
    if (role === "front-desk") {
      help.fail(
        `${where}[${index}]: a sandbox holds the front desk only on a profile with front-desk: true`,
      );
    }
    const problem = help.roleProblem(role);
    if (problem !== undefined) {
      help.fail(`${where}[${index}]: ${problem}`);
    }
    return role;
  });
  return [...new Set(given)];
}

function chatId(value: unknown, where: string, help: SandboxParseHelpers): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value === 0) {
    help.fail(`${where} must be a chat id (a group's is negative)`);
  }
  return value;
}

function parseModels(value: unknown, where: string, help: SandboxParseHelpers): SandboxModels {
  const filter = map(value, where, help);
  known(filter, ["allow", "deny"], where, help);
  const patterns = (key: "allow" | "deny"): string[] | undefined =>
    filter[key] === undefined || filter[key] === null
      ? undefined
      : list(filter[key], `${where}.${key}`, help).map((item, index) => {
          const pattern = text(item, `${where}.${key}[${index}]`, help, MODEL_PATTERN);
          if (pattern === undefined) {
            help.fail(`${where}.${key}[${index}] must be a model pattern`);
          }
          return pattern;
        });
  const allow = patterns("allow");
  const deny = patterns("deny");
  return { ...(allow !== undefined && { allow }), ...(deny !== undefined && { deny }) };
}

function parseDigest(value: unknown, where: string, help: SandboxParseHelpers): SandboxDigest {
  const digest = map(value, where, help);
  known(digest, ["at", "to", "max-age", "max-turns"], where, help);
  const at = text(digest.at, `${where}.at`, help, /^([01]\d|2[0-3]):[0-5]\d$/);
  if (digest.to !== undefined && digest.to !== null && digest.to !== "dm") {
    // Digests hold creators' conversations: they go to the owner alone.
    help.fail(`${where}.to: a digest goes only to your topic of each session (dm)`);
  }
  const maxTurns = digest["max-turns"];
  if (
    maxTurns !== undefined &&
    maxTurns !== null &&
    (typeof maxTurns !== "number" || !Number.isSafeInteger(maxTurns) || maxTurns < 1)
  ) {
    help.fail(`${where}.max-turns must be a whole number from 1`);
  }
  return {
    ...(at !== undefined && { at }),
    maxAgeMs:
      digest["max-age"] === undefined || digest["max-age"] === null
        ? DIGEST_MAX_AGE_MS
        : help.duration(digest["max-age"], `${where}.max-age`),
    maxTurns: typeof maxTurns === "number" ? maxTurns : DIGEST_MAX_TURNS,
  };
}

function parseApps(value: unknown, where: string, help: SandboxParseHelpers): SandboxApps {
  const apps = map(value, where, help);
  known(apps, ["max", "max-size"], where, help);
  const max = apps.max;
  if (max !== undefined && (typeof max !== "number" || !Number.isSafeInteger(max) || max < 0)) {
    help.fail(`${where}.max must be a whole number from 0`);
  }
  return {
    ...(typeof max === "number" && { max }),
    ...(apps["max-size"] !== undefined && {
      maxSize: help.size(apps["max-size"], `${where}.max-size`),
    }),
  };
}

function parseProfile(
  name: string,
  value: unknown,
  where: string,
  help: SandboxParseHelpers,
): SandboxProfile {
  if (!PROFILE_NAME.test(name)) {
    help.fail(`${where}: profile names are lower-case letters, digits and -, from a letter`);
  }
  const profile = value === null ? {} : map(value, where, help);
  known(profile, PROFILE_KEYS, where, help);
  const per = profile.per ?? "creator";
  if (per !== "creator" && per !== "profile") {
    help.fail(`${where}.per must be creator or profile`);
  }
  const chats = list(profile.chats, `${where}.chats`, help).map((item, index) =>
    chatId(item, `${where}.chats[${index}]`, help),
  );
  const talksTo = list(profile["talks-to"], `${where}.talks-to`, help).map((item, index) => {
    const target = text(item, `${where}.talks-to[${index}]`, help, PROFILE_NAME);
    if (target === undefined) {
      help.fail(`${where}.talks-to[${index}] must name a profile`);
    }
    return target;
  });
  const instructions = help.instructions(profile, where);
  const plan = text(profile.plan, `${where}.plan`, help, PLAN_NAME);
  const model = text(profile.model, `${where}.model`, help, MODEL_PATTERN);
  const frontDesk = flag(profile["front-desk"], `${where}.front-desk`, help);
  const models =
    profile.models === undefined || profile.models === null
      ? undefined
      : parseModels(profile.models, `${where}.models`, help);
  if (models !== undefined && model === undefined) {
    // Its runner never picks a model for it: the harness's default may be outside the list.
    help.fail(`${where}: models needs model, the one its sessions start on`);
  }
  return {
    name,
    // The front desk is one session, whoever it serves.
    per: frontDesk ? "profile" : per,
    chats: [...new Set(chats)],
    ...(instructions !== undefined && { instructions }),
    repos: repos(profile.repos, `${where}.repos`, help),
    ...(profile.roles !== undefined &&
      profile.roles !== null && { roles: roles(profile.roles, `${where}.roles`, help) }),
    talksTo: profile["talks-to"] === undefined ? [name] : [...new Set(talksTo)],
    ownerTerminal: flag(profile["owner-terminal"], `${where}.owner-terminal`, help),
    frontDesk,
    container: flag(profile.container, `${where}.container`, help),
    ...(plan !== undefined && { plan }),
    ...(model !== undefined && { model }),
    ...(models !== undefined && { models }),
    ...(flag(profile.brief, `${where}.brief`, help) && { brief: true as const }),
    ...(profile.digest !== undefined &&
      profile.digest !== null && { digest: parseDigest(profile.digest, `${where}.digest`, help) }),
    ...(profile.apps !== undefined &&
      profile.apps !== null && { apps: parseApps(profile.apps, `${where}.apps`, help) }),
    ...(profile.socket !== undefined &&
      profile.socket !== null && { socket: help.socket(profile.socket, `${where}.socket`) }),
  };
}

function parseCreator(
  key: string,
  value: unknown,
  where: string,
  help: SandboxParseHelpers,
): CreatorConfig {
  const id = Number(key);
  if (!/^\d{1,15}$/.test(key) || !Number.isSafeInteger(id) || id <= 0) {
    help.fail(`${where}: creators are keyed by their Telegram user id`);
  }
  const creator = map(value, where, help);
  known(creator, CREATOR_KEYS, where, help);
  const name = text(creator.name, `${where}.name`, help);
  if (name === undefined || name.length > 64) {
    help.fail(`${where}.name is required: how sessions call them (at most 64 characters)`);
  }
  const sandbox = text(creator.sandbox, `${where}.sandbox`, help);
  if (sandbox === undefined) {
    help.fail(`${where}.sandbox is required: the profile of their sandbox`);
  }
  const instructions = help.instructions(creator, where);
  return {
    id,
    name,
    sandbox,
    ...(instructions !== undefined && { instructions }),
    repos: repos(creator.repos, `${where}.repos`, help),
    ...(creator.roles !== undefined &&
      creator.roles !== null && { roles: roles(creator.roles, `${where}.roles`, help) }),
  };
}

/**
 * Parses `creators:` and `sandboxes:` and checks them against each other:
 * a creator names a profile that exists and is not the front desk's, a
 * profile's `talks-to` names profiles that exist, and the owner is no
 * creator (their messages are instructions everywhere already). Undefined
 * when neither is configured. Whether each creator has access is the
 * switchboard's check, since access lives in the bot's store.
 */
export function parseSandboxes(
  creatorsValue: unknown,
  sandboxesValue: unknown,
  where: string,
  ownerId: number,
  help: SandboxParseHelpers,
): SandboxesConfig | undefined {
  const noCreators = creatorsValue === undefined || creatorsValue === null;
  const noProfiles = sandboxesValue === undefined || sandboxesValue === null;
  if (noCreators && noProfiles) {
    return undefined;
  }
  const profiles = new Map<string, SandboxProfile>();
  if (!noProfiles) {
    for (const [name, value] of Object.entries(map(sandboxesValue, `${where}.sandboxes`, help))) {
      profiles.set(name, parseProfile(name, value, `${where}.sandboxes.${name}`, help));
    }
  }
  const creators = new Map<number, CreatorConfig>();
  if (!noCreators) {
    for (const [key, value] of Object.entries(map(creatorsValue, `${where}.creators`, help))) {
      const at = `${where}.creators.${key}`;
      const creator = parseCreator(key, value, at, help);
      const profile = profiles.get(creator.sandbox);
      if (profile === undefined) {
        help.fail(
          `${at}.sandbox: there is no sandbox profile ${creator.sandbox}` +
            (profiles.size === 0
              ? " (sandboxes: names none)"
              : ` (${[...profiles.keys()].join(", ")})`),
        );
      }
      if (profile.frontDesk) {
        help.fail(`${at}.sandbox: ${profile.name} hosts the front desk, which serves no creators`);
      }
      if (creator.id === ownerId) {
        help.fail(
          `${at}: the owner needs no creator entry: their messages are instructions everywhere`,
        );
      }
      creators.set(creator.id, creator);
    }
  }
  for (const profile of profiles.values()) {
    for (const target of profile.talksTo) {
      if (!profiles.has(target)) {
        help.fail(
          `${where}.sandboxes.${profile.name}.talks-to: there is no sandbox profile ${target}`,
        );
      }
    }
  }
  const sockets = new Map<string, string>();
  for (const profile of profiles.values()) {
    if (profile.socket === undefined) {
      continue;
    }
    const other = sockets.get(profile.socket);
    if (other !== undefined) {
      help.fail(`${where}.sandboxes.${profile.name}.socket: ${other} uses that socket already`);
    }
    sockets.set(profile.socket, profile.name);
  }
  return { creators, profiles };
}

/** The creators a profile serves. */
export function creatorsOf(config: SandboxesConfig, profile: string): CreatorConfig[] {
  return [...config.creators.values()].filter((creator) => creator.sandbox === profile);
}

/**
 * The chats a sandbox session may read, post in and be reached from: its
 * profile's, and the DMs of the creators it serves (its own creator's, or
 * every creator of a `per: profile` profile).
 */
export function sandboxChats(
  config: SandboxesConfig,
  profile: SandboxProfile,
  creator: number | undefined,
): Set<number> {
  const chats = new Set(profile.chats);
  if (creator !== undefined) {
    chats.add(creator);
  } else {
    for (const served of creatorsOf(config, profile.name)) {
      chats.add(served.id);
    }
  }
  return chats;
}

/** The repositories a sandbox session gets tokens for: its profile's and its creator's. */
export function sandboxRepos(
  config: SandboxesConfig,
  profile: SandboxProfile,
  creator: number | undefined,
): string[] {
  const own = creator === undefined ? [] : (config.creators.get(creator)?.repos ?? []);
  return [...new Set([...profile.repos, ...own])];
}

/**
 * The roles a sandbox session holds (docs/design/sandboxes.md#roles-in-sandboxes):
 * its creator's first, then its profile's, and the front desk on a profile
 * that hosts it. Only these: never the bot's default role, never one the
 * session asks for itself.
 */
export function sandboxRoles(
  config: SandboxesConfig,
  profile: SandboxProfile,
  creator: number | undefined,
): string[] {
  const own = creator === undefined ? [] : (config.creators.get(creator)?.roles ?? []);
  return [
    ...new Set([...(profile.frontDesk ? ["front-desk"] : []), ...own, ...(profile.roles ?? [])]),
  ];
}

/**
 * A profile's socket: its `socket:`, else `<bot>.sandbox-<profile>.sock` in
 * the switchboard's runtime folder (a digest when that is too long).
 */
export function sandboxSocketPath(
  fileKey: string,
  profile: SandboxProfile,
  dir = runtimeDir(),
): string {
  if (profile.socket !== undefined) {
    return profile.socket;
  }
  const socket = path.join(dir, `${fileKey}.sandbox-${profile.name}.sock`);
  if (Buffer.byteLength(socket) <= MAX_SOCKET_PATH) {
    return socket;
  }
  const digest = createHash("sha256")
    .update(`${fileKey}:${profile.name}`)
    .digest("hex")
    .slice(0, 16);
  return path.join(dir, `${digest}.sandbox.sock`);
}

/**
 * A sandbox session's name with the bot, as its runner gives it: the profile's, and the
 * creator's in a lower-case slug (their id when the name gives none).
 */
export function sandboxSessionName(
  profile: string,
  creator: { id: number; name: string } | undefined,
): string {
  if (creator === undefined) {
    return profile;
  }
  const slug = creator.name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return `${profile}-${slug === "" ? String(creator.id) : slug}`;
}
