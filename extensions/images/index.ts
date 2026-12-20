import { spawnCodex } from "../../src/bridge/budget.js";
import {
  defineExtension,
  type ExtensionDefinition,
  type ExtensionStatus,
} from "../../src/extension-sdk/index.js";
import { registerAppMethod } from "./app-method.js";
import { CODEX_PROVIDER, type CodexImageDeps, CodexImageProvider } from "./codex.js";
import { type ImagesConfig, parseImagesSection } from "./config.js";
import { ImageJobs } from "./jobs.js";
import type { ImageProvider, ProviderHealth } from "./provider.js";
import { registerSessionTool } from "./session-tool.js";

/**
 * The images extension (docs/images.md, docs/design/model-tools.md): image generation by a
 * configured provider, with no agent in between. Opt-in: a bot without `extensions.images` loads
 * none of it, so it has no image tools.
 *
 * It registers the session tool `images_generate` (session-tool.ts) and the app method's page
 * `<mount>_tc/images/generate` (app-method.ts); each call goes through the per-user grants, the
 * cap hook, the provider and the metering (jobs.ts).
 */

/** What a provider's adapter is made with, from the config. */
export interface ProviderOptions {
  /** The image model; undefined: the adapter's default. */
  model?: string;
  /** The most images one call may ask for; undefined: any number. */
  maxCount?: number;
}

/** Makes a provider's adapter. */
export type ProviderFactory = (options: ProviderOptions) => ImageProvider;

/** What tests replace. */
export interface ImagesExtensionOptions {
  /** The adapters by name (default: Codex's, with this OS user's Codex CLI). */
  providers?: Readonly<Record<string, ProviderFactory>>;
}

/** The running extension, for tests and the later steps. */
export interface ImagesExtensionHandle {
  provider?: ImageProvider;
  config?: ImagesConfig;
  /** The provider's health as last checked. */
  health?: ProviderHealth;
  /** The jobs in flight. */
  jobs?: ImageJobs;
}

/** The system as the Codex adapter sees it: this OS user's `codex app-server`, HTTPS. */
export function systemCodexDeps(): CodexImageDeps {
  return {
    startCodex: spawnCodex,
    env: process.env,
    fetch: (input, init) => fetch(input, init),
    now: Date.now,
  };
}

export const DEFAULT_PROVIDERS: Readonly<Record<string, ProviderFactory>> = {
  [CODEX_PROVIDER]: (options) => new CodexImageProvider(systemCodexDeps(), options),
};

export function imagesExtension(
  options: ImagesExtensionOptions = {},
  handle: ImagesExtensionHandle = {},
): ExtensionDefinition<ImagesConfig> {
  const providers = options.providers ?? DEFAULT_PROVIDERS;
  let jobs: ImageJobs | undefined;
  return defineExtension<ImagesConfig>({
    name: "images",
    description: "Image generation by a configured model, for sessions and Mini Apps.",
    parseConfig: (section, place) => parseImagesSection(section, place, Object.keys(providers)),
    activate: (sdk) => {
      let checking: Promise<void> | undefined;
      let checks = 0;
      const use = (config: ImagesConfig): void => {
        const factory = providers[config.provider];
        if (factory === undefined) {
          // parseConfig took only these names.
          throw new Error(`no image provider ${config.provider}`);
        }
        handle.config = config;
        handle.provider = factory({
          ...(config.model !== undefined && { model: config.model }),
          ...(config.maxCount !== undefined && { maxCount: config.maxCount }),
        });
        delete handle.health;
        checking = undefined;
      };
      /**
       * Checks the provider's health in the background; status shows the last answer. The check
       * is watched for hangs as an app's job is: its notice offers to stop it, nothing else does.
       */
      const check = (): void => {
        const provider = handle.provider;
        if (provider === undefined || checking !== undefined) {
          return;
        }
        const stop = new AbortController();
        const watch = sdk.jobs.watch({
          id: `health-${++checks}`,
          line: `🩺 The ${provider.name} image provider's health check`,
          cancel: {
            text: "⏹ Stop it",
            run: () => stop.abort(new Error("the bot's owner stopped the health check")),
          },
        });
        const running: Promise<void> = provider
          .health(stop.signal)
          .then((health) => {
            if (handle.provider === provider) {
              handle.health = health;
            }
          })
          .catch((error: unknown) => {
            if (handle.provider === provider) {
              handle.health = { ok: false, why: (error as Error).message };
            }
            sdk.log.warn("health-check-failed", "the image provider's health check failed", {
              provider: provider.name,
              error: (error as Error).message,
            });
          })
          .finally(() => {
            watch.end();
            if (checking === running) {
              checking = undefined;
            }
          });
        checking = running;
      };
      use(sdk.config);
      check();
      jobs = new ImageJobs({ sdk, provider: () => handle.provider });
      handle.jobs = jobs;
      registerSessionTool(sdk, jobs);
      registerAppMethod(sdk, jobs);
      sdk.onConfigChanged((next) => {
        use(next);
        check();
        return undefined;
      });
      sdk.status(() => {
        // Each ask also starts a fresh check, for the next one.
        check();
        return statusOf(handle);
      });
    },
    // Jobs live in memory: a stopping switchboard tells their callers they failed.
    deactivate: async () => {
      await jobs?.stop();
    },
  });
}

/** The status line: the provider and model, and whether it can be called. */
export function statusOf(handle: ImagesExtensionHandle): ExtensionStatus {
  const config = handle.config;
  const what = `${config?.provider ?? "?"}${config?.model === undefined ? "" : `, ${config.model}`}`;
  const health = handle.health;
  if (health === undefined) {
    return { ok: true, lines: [`provider ${what}: not checked yet`] };
  }
  if (health.ok) {
    return { ok: true, lines: [`provider ${what}: ready`] };
  }
  const fix = health.fix === undefined ? "" : ` (fix: ${health.fix})`;
  return {
    ok: false,
    problem: `provider ${what}: ${health.why}${fix}`,
  };
}

export default imagesExtension();
