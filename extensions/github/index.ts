import {
  defineExtension,
  type EventSource,
  type ExtensionDefinition,
} from "../../src/extension-sdk/index.js";
import type { GithubAccessConfig } from "../../src/shared/github-access.js";
import { type GithubWatchConfig, watchValues } from "../../src/shared/watch.js";
import { fetchGet, type HttpGet } from "./poll.js";
import { GithubWatch, itemOf, sourceWatchOf } from "./watch.js";
import { GithubWebhook, type GithubWebhookConfig } from "./webhook.js";

/**
 * The GitHub extension (README.md): repository watches, polled or by
 * webhook, on its `github` event source.
 */

/**
 * Its config section: the access (`extensions.github`, or the old bot-level
 * `github:`), and the watch and webhook keys, which stay where they are in the
 * bot's config (`watch.github`, `webhooks.github`). The core hands them over
 * as parsed; `error` when the access was wrong, which turns the extension off.
 */
export interface GithubSection {
  watch?: GithubWatchConfig;
  webhook?: GithubWebhookConfig;
  access?: GithubAccessConfig;
  error?: string;
}

/** What tests replace: nothing reaches GitHub there. */
export interface GithubExtensionOptions {
  http?: HttpGet;
  api?: string;
  /** The first watch poll this long after start (default 10 s). */
  startDelayMs?: number;
  now?: () => number;
}

/** The running extension, for tests. */
export interface GithubExtensionHandle {
  watch?: GithubWatch;
  webhook?: GithubWebhook;
}

export function githubExtension(
  options: GithubExtensionOptions = {},
  handle: GithubExtensionHandle = {},
): ExtensionDefinition<GithubSection> {
  let watch: GithubWatch | undefined;
  return defineExtension<GithubSection>({
    name: "github",
    description: "GitHub repository watches and webhooks.",
    parseConfig: (section) => {
      const value = (section ?? {}) as GithubSection;
      if (value.error !== undefined) {
        throw new Error(value.error);
      }
      return {
        ...(value.access !== undefined && { access: value.access }),
        ...(value.watch !== undefined && { watch: value.watch }),
        ...(value.webhook !== undefined && { webhook: value.webhook }),
      };
    },
    activate: async (sdk) => {
      const config = sdk.config;
      let source: EventSource | undefined;
      watch = new GithubWatch({
        config: () => config.watch,
        storage: sdk.storage,
        source: () => source,
        http: options.http ?? fetchGet(),
        log: sdk.log,
        ...(options.now !== undefined && { now: options.now }),
        ...(options.api !== undefined && { api: options.api }),
        ...(options.startDelayMs !== undefined && { startDelayMs: options.startDelayMs }),
      });
      handle.watch = watch;
      const github = watch;
      source = sdk.events.source({
        name: "github",
        watchFor: (repo, event) => {
          const found = github.watchFor(repo, event);
          return found === undefined ? undefined : sourceWatchOf(found);
        },
        values: (event) => {
          const item = itemOf(event);
          return item === undefined ? {} : watchValues(item);
        },
      });
      // The endpoint is there whenever the extension is on: without a secret it refuses (403).
      const webhook = new GithubWebhook({
        config: config.webhook,
        log: sdk.log,
        onDelivery: (event, payload) => github.handleWebhook(event, payload),
        ...(options.now !== undefined && { now: options.now }),
      });
      handle.webhook = webhook;
      await webhook.loadSecret();
      sdk.endpoints.register(webhook.endpoint());
      sdk.status(() => ({
        ok: true,
        lines: [
          ...(config.webhook !== undefined ? [webhook.describe()] : []),
          ...github.describe(),
        ],
      }));
      watch.start();
    },
    deactivate: () => {
      watch?.stop();
    },
  });
}

export default githubExtension();
