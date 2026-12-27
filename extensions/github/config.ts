import { homedir } from "node:os";
import path from "node:path";
import type { ConfigPlace } from "../../src/extension-sdk/index.js";
import type { GithubWatchConfig } from "../../src/shared/watch.js";
import { type GithubAccessConfig, type GithubAppConfig, parseGithubAccess } from "./access.js";
import type { GithubWebhookConfig } from "./webhook.js";

export type { GithubAppConfig } from "./access.js";

/**
 * The extension's config section, as the core hands it over (README.md#config):
 * the watch and webhook keys, which stay where they are in the bot's config
 * (`watch.github`, `webhooks.github`) and come parsed, and the access
 * (`extensions.github`, or the old bot-level `github:`) as written, with
 * where it was written (`accessAt`). The bot's GitHub Apps are in the access
 * (`apps`): they are bound to the bot.
 */
export interface GithubSection {
  watch?: GithubWatchConfig;
  webhook?: GithubWebhookConfig;
  access?: unknown;
  accessAt?: string;
}

/** The section, as the extension runs with it. */
export interface GithubConfig {
  watch?: GithubWatchConfig;
  webhook?: GithubWebhookConfig;
  /** Always there: with no token and no Apps, the extension has no GitHub access yet. */
  access: GithubAccessConfig;
  /** The bot's GitHub Apps (`apps`), in the order written. */
  apps: GithubAppConfig[];
}

/**
 * Parses the section; a throw names what is wrong and turns the extension off
 * (the bot carries on without it). Approve buttons under watch posts need
 * `user-auth` with `actions: [approve]` and the repository in `repos`.
 */
export function parseGithubSection(section: unknown, place: ConfigPlace): GithubConfig {
  const value = (section ?? {}) as GithubSection;
  // No access written is no access yet (no token, no Apps): either can come with a reload.
  const access = parseGithubAccess(value.access ?? {}, value.accessAt ?? place.where, absolutePath);
  // An event with its own route may carry its own button, so each is checked.
  const watches = (value.watch?.repos ?? []).flatMap((entry) => [
    entry,
    ...Object.values(entry.byEvent ?? {}),
  ]);
  for (const repoWatch of watches) {
    if (repoWatch.approveButton === undefined) {
      continue;
    }
    const at = `watch.github.repos.${repoWatch.repo}.approve-button`;
    if (access.userAuth?.actions.includes("approve") !== true) {
      throw new Error(
        `${at}: Approve buttons need extensions.github.user-auth with actions: [approve] in the bot's config`,
      );
    }
    if (!access.repos.includes(repoWatch.repo)) {
      throw new Error(`${at}: the bot's extensions.github.repos doesn't list ${repoWatch.repo}`);
    }
  }
  return {
    ...(value.watch !== undefined && { watch: value.watch }),
    ...(value.webhook !== undefined && { webhook: value.webhook }),
    access,
    apps: access.apps,
  };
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
