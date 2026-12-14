import { homedir } from "node:os";
import path from "node:path";
import type { ConfigPlace } from "../../src/extension-sdk/index.js";
import type { GithubWatchConfig } from "../../src/shared/watch.js";
import { type GithubAccessConfig, parseGithubAccess } from "./access.js";
import type { GithubWebhookConfig } from "./webhook.js";

/**
 * The extension's config section, as the core hands it over (README.md#config):
 * the watch and webhook keys, which stay where they are in the bot's config
 * (`watch.github`, `webhooks.github`) and come parsed, and the access
 * (`extensions.github`, or the old bot-level `github:`) as written, with
 * where it was written (`accessAt`).
 */
export interface GithubSection {
  watch?: GithubWatchConfig;
  webhook?: GithubWebhookConfig;
  access?: unknown;
  accessAt?: string;
  /** The config's `github.apps`, as written (every bot's); the bot's `app` names some. */
  apps?: Record<string, unknown>;
  appsAt?: string;
}

/** A GitHub App of `github.apps`, as the bot uses it. */
export interface GithubAppConfig {
  name: string;
  /** The App's numeric id. */
  appId: string;
  /** Its private key's file (a PEM only its owner may read). */
  keyFile: string;
}

/** The section, as the extension runs with it. */
export interface GithubConfig {
  watch?: GithubWatchConfig;
  webhook?: GithubWebhookConfig;
  access?: GithubAccessConfig;
  /** The Apps the bot's `app` names, in its order. */
  apps: GithubAppConfig[];
}

/**
 * Parses the section; a throw names what is wrong and turns the extension off
 * (the bot carries on without it). Approve buttons under watch posts need
 * `user-auth` with `actions: [approve]` and the repository in `repos`.
 */
export function parseGithubSection(section: unknown, place: ConfigPlace): GithubConfig {
  const value = (section ?? {}) as GithubSection;
  const access =
    value.access === undefined
      ? undefined
      : parseGithubAccess(value.access, value.accessAt ?? place.where, absolutePath);
  for (const repoWatch of value.watch?.repos ?? []) {
    if (repoWatch.approveButton === undefined) {
      continue;
    }
    const at = `watch.github.repos.${repoWatch.repo}.approve-button`;
    if (access?.userAuth?.actions.includes("approve") !== true) {
      throw new Error(
        `${at}: Approve buttons need extensions.github.user-auth with actions: [approve] in the bot's config`,
      );
    }
    if (!access.repos.includes(repoWatch.repo)) {
      throw new Error(`${at}: the bot's extensions.github.repos doesn't list ${repoWatch.repo}`);
    }
  }
  const apps = (access?.apps ?? []).map((name) =>
    parseApp(name, value.apps?.[name], `${value.appsAt ?? "github.apps"}.${name}`),
  );
  return {
    ...(value.watch !== undefined && { watch: value.watch }),
    ...(value.webhook !== undefined && { webhook: value.webhook }),
    ...(access !== undefined && { access }),
    apps,
  };
}

const APP_KEYS = ["app-id", "key"];

/** One App of `github.apps` the bot names: its id and its key's file. */
function parseApp(name: string, value: unknown, where: string): GithubAppConfig {
  if (value === undefined || value === null) {
    throw new Error(`${where}: the bot's extensions.github.app names ${name}, which isn't there`);
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${where} must be a map with app-id and key`);
  }
  const map = value as Record<string, unknown>;
  for (const key of Object.keys(map)) {
    if (!APP_KEYS.includes(key)) {
      throw new Error(`${where}: unknown ${key} (${APP_KEYS.join(", ")})`);
    }
  }
  const id = map["app-id"];
  const appId = typeof id === "number" ? String(id) : id;
  if (typeof appId !== "string" || !/^[1-9][0-9]{0,15}$/.test(appId)) {
    throw new Error(`${where}.app-id must be the App's numeric id (on its settings page)`);
  }
  const key = map.key;
  if (typeof key !== "string" || key.trim() === "") {
    throw new Error(`${where}.key must be the path of the App's private key (.pem)`);
  }
  return { name, appId, keyFile: absolutePath(key.trim(), `${where}.key`) };
}

/** Paths in the access are absolute or start with ~/, as the config's other paths. */
function absolutePath(file: string, where: string): string {
  const expanded =
    file === "~" || file.startsWith("~/") ? path.join(homedir(), file.slice(1)) : file;
  if (!path.isAbsolute(expanded)) {
    throw new Error(`${where}: paths must be absolute or start with ~/`);
  }
  return path.resolve(expanded);
}
