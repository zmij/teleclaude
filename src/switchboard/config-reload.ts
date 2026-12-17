import { createHash } from "node:crypto";
import { type BotConfig, ConfigError, Secret } from "../shared/config.js";

/**
 * Reloading the bot's config while the switchboard runs (docs/configuration.md#reloading-the-config):
 * `config.yaml` and the bot's settings file are read again through the same
 * parser and checks as at start-up. A config that doesn't load, or that an
 * extension's own parser refuses, is refused whole: the running one stays.
 *
 * What changed is handed to the parts that can take it live (each claims some
 * of the bot's keys: the extensions their sections, the sandboxes theirs);
 * what changed in a key no part claims, or what a part can't take live, is
 * reported as needing a restart, and stays so until the switchboard restarts.
 */

/** What a reload came to. */
export interface ReloadOutcome {
  /** Nothing in the bot's config changed since the switchboard started (or the last reload). */
  unchanged: boolean;
  /** What changed and took effect now (`extensions.github`, `sandboxes`). */
  applied: string[];
  /** What changed and takes a restart: this reload's and earlier ones' still pending. */
  restart: string[];
}

/** A part of the switchboard that takes some of the bot's keys live. */
export interface ConfigPart {
  /** The bot's top-level keys it takes. */
  keys: readonly (keyof BotConfig)[];
  /**
   * Checks the new config before anything is applied; a throw refuses the
   * whole reload (an extension's parser refusing its section).
   */
  check?: (next: BotConfig, current: BotConfig) => void | Promise<void>;
  /** Applies what changed of its keys: what took effect, and what needs a restart. */
  apply: (next: BotConfig, current: BotConfig) => Promise<{ applied: string[]; restart: string[] }>;
}

export interface ConfigReloaderDeps {
  /** The config the switchboard started with. */
  current: BotConfig;
  /** Reads the bot's config again (throws a ConfigError when it doesn't load). */
  load: () => Promise<BotConfig>;
  parts: readonly ConfigPart[];
  log: (event: string, text: string, attributes: Record<string, string | number>) => void;
}

/** A refused reload: the message says why; the running config stays. */
export class ConfigReloadError extends Error {
  override name = "ConfigReloadError";
}

export class ConfigReloader {
  readonly #deps: ConfigReloaderDeps;
  #current: BotConfig;
  /** What earlier reloads found needing a restart. */
  readonly #pending = new Set<string>();
  #turn: Promise<unknown> = Promise.resolve();

  constructor(deps: ConfigReloaderDeps) {
    this.#deps = deps;
    this.#current = deps.current;
  }

  /** The config as it runs now: the start-up one, with what reloads applied. */
  get current(): BotConfig {
    return this.#current;
  }

  /** Reads the config again and applies what can change live; one reload at a time. */
  reload(): Promise<ReloadOutcome> {
    const next = this.#turn.then(() => this.#reload());
    this.#turn = next.catch(() => undefined);
    return next;
  }

  async #reload(): Promise<ReloadOutcome> {
    let next: BotConfig;
    try {
      next = await this.#deps.load();
    } catch (error) {
      const message = error instanceof ConfigError ? error.message : (error as Error).message;
      this.#deps.log("config.reload_refused", "the config doesn't load; the running one stays", {
        error: message,
      });
      throw new ConfigReloadError(`the config doesn't load: ${message}`);
    }
    const current = this.#current;
    const changed = changedKeys(current, next);
    const claimed = new Set(this.#deps.parts.flatMap((part) => part.keys));
    const parts = this.#deps.parts.filter((part) => part.keys.some((key) => changed.has(key)));
    for (const part of parts) {
      try {
        await part.check?.(next, current);
      } catch (error) {
        this.#deps.log(
          "config.reload_refused",
          "the new config was refused; the running one stays",
          {
            error: (error as Error).message,
          },
        );
        throw new ConfigReloadError((error as Error).message);
      }
    }
    const applied: string[] = [];
    const restart: string[] = [];
    let merged: BotConfig = current;
    for (const part of parts) {
      const outcome = await part.apply(next, current);
      applied.push(...outcome.applied);
      restart.push(...outcome.restart);
      merged = { ...merged, ...pick(next, part.keys) };
    }
    for (const key of changed) {
      if (!claimed.has(key)) {
        restart.push(configKeyName(key));
      }
    }
    this.#current = merged;
    for (const item of restart) {
      this.#pending.add(item);
    }
    this.#deps.log("config.reloaded", "the config was read again", {
      applied: applied.join(", ") || "nothing",
      restart: restart.join(", ") || "nothing",
    });
    return { unchanged: changed.size === 0, applied, restart: [...this.#pending] };
  }
}

function pick(config: BotConfig, keys: readonly (keyof BotConfig)[]): Partial<BotConfig> {
  const picked: Record<string, unknown> = {};
  for (const key of keys) {
    picked[key] = config[key];
  }
  return picked as Partial<BotConfig>;
}

/**
 * The bot's top-level keys whose values differ. `watch.github` and
 * `webhooks.github` belong to the GitHub extension's section, so they are
 * compared there, not as `watch` and `webhooks`.
 */
export function changedKeys(current: BotConfig, next: BotConfig): Set<keyof BotConfig> {
  const keys = new Set([...Object.keys(current), ...Object.keys(next)] as (keyof BotConfig)[]);
  const changed = new Set<keyof BotConfig>();
  for (const key of keys) {
    let before: unknown = current[key];
    let after: unknown = next[key];
    if (key === "watch" || key === "webhooks") {
      before = withoutGithub(before);
      after = withoutGithub(after);
    }
    if (!sameValue(before, after)) {
      changed.add(key);
    }
  }
  return changed;
}

function withoutGithub(value: unknown): unknown {
  if (value === undefined || value === null || typeof value !== "object") {
    return value;
  }
  const { github: _github, ...rest } = value as Record<string, unknown>;
  return rest;
}

/** Whether two parsed config values are the same (Maps, Sets and Secrets compared by content). */
export function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

function canonical(value: unknown): unknown {
  if (value instanceof Secret) {
    // Compared by a digest, so the canonical text never holds the secret itself.
    return { secret: createHash("sha256").update(value.reveal()).digest("hex") };
  }
  if (value instanceof Map) {
    return { map: [...value].map(([key, entry]) => [canonical(key), canonical(entry)]) };
  }
  if (value instanceof Set) {
    return { set: [...value].map(canonical) };
  }
  if (value instanceof RegExp) {
    return { regexp: `${value.source}/${value.flags}` };
  }
  if (Array.isArray(value)) {
    return value.map(canonical);
  }
  if (typeof value === "function") {
    return "function";
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonical((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
}

/** A key as the config writes it (`quietNotices` → `quiet-notices`). */
export function configKeyName(key: string): string {
  return key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}
