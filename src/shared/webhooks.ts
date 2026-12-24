import type { Secret } from "./config.js";

/**
 * Webhooks (`webhooks:` in a bot's section of the private config file): an
 * HTTP listener in that bot's switchboard that takes deliveries from outside, so
 * far GitHub's, for the bot's `watch:` repositories with `source: webhook`.
 *
 * Opt-in, on one bot per machine (one process can bind an address), on the
 * loopback interface unless `public: true`: the usual setup puts a tunnel
 * (ngrok, Cloudflare Tunnel, ...) in front of it. The secret that signs
 * GitHub's deliveries lives only in the private config file, never in a
 * settings file.
 */
export interface WebhooksConfig {
  /** Where to listen. */
  host: string;
  port: number;
  /** A path prefix every route sits under ("" for none), e.g. /tlc. */
  basePath: string;
  /**
   * What a tunnel serves the base path as (https, no trailing slash), where
   * Telegram delivers the bot's updates with `telegram.updates: webhook`.
   */
  publicUrl?: string;
  /** GitHub's deliveries: the secret inline, or the file holding it (read when the listener starts). */
  github?: { secret: Secret; secretFile?: undefined } | { secretFile: string; secret?: undefined };
}

/** The addresses a listener may use without `public: true`. */
export const LOOPBACK_HOSTS = ["127.0.0.1", "::1", "localhost"];

/** The path GitHub delivers to, under the base path. */
export const GITHUB_WEBHOOK_PATH = "/webhooks/github";
/**
 * The path Telegram delivers the bot's updates to, under the base path, when
 * the bot takes them by webhook (`telegram.updates: webhook`).
 */
export const TELEGRAM_WEBHOOK_PATH = "/webhooks/telegram";
/** A plain health check, under the base path: answers ok (for checking a tunnel). */
export const HEALTH_PATH = "/health";

/** The largest delivery accepted; GitHub caps payloads at 25 MB, issue events are far smaller. */
export const MAX_WEBHOOK_BODY_BYTES = 1024 * 1024;
