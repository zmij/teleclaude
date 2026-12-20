import { readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import {
  defineExtension,
  type ExtensionDefinition,
  type ExtensionStatus,
} from "../../src/extension-sdk/index.js";
import { probeProxy, proxyPaths } from "../../src/runner/proxy.js";
import { CODEX_PROVIDER, type CodexImageDeps, CodexImageProvider } from "./codex.js";
import { type ImagesConfig, parseImagesSection } from "./config.js";
import type { ImageProvider, ProviderHealth } from "./provider.js";

/**
 * The images extension (docs/images.md, docs/design/model-tools.md): image generation by a
 * configured provider, with no agent in between. Opt-in: a bot without `extensions.images` loads
 * none of it, so it has no image tools.
 *
 * This step has the provider abstraction, the Codex adapter and the config; the session tool,
 * the app method and the metering come in later steps (#500).
 */

/** Makes a provider's adapter for a model (undefined: the adapter's default). */
export type ProviderFactory = (model: string | undefined) => ImageProvider;

/** What tests replace. */
export interface ImagesExtensionOptions {
  /** The adapters by name (default: the Codex proxy's, on this OS user's system). */
  providers?: Readonly<Record<string, ProviderFactory>>;
}

/** The running extension, for tests and the later steps. */
export interface ImagesExtensionHandle {
  provider?: ImageProvider;
  config?: ImagesConfig;
  /** The provider's health as last checked. */
  health?: ProviderHealth;
}

/** The system as the Codex adapter sees it: the OS user's proxy files, loopback HTTP. */
export function systemCodexDeps(): CodexImageDeps {
  return {
    paths: proxyPaths(homedir()),
    readFile: async (file) => {
      try {
        return await readFile(file, "utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
          return undefined;
        }
        throw error;
      }
    },
    listDir: async (dir) => {
      try {
        return await readdir(dir);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
          return [];
        }
        throw error;
      }
    },
    probe: probeProxy,
    fetch: (input, init) => fetch(input, init),
    now: Date.now,
  };
}

export const DEFAULT_PROVIDERS: Readonly<Record<string, ProviderFactory>> = {
  [CODEX_PROVIDER]: (model) => new CodexImageProvider(systemCodexDeps(), model),
};

export function imagesExtension(
  options: ImagesExtensionOptions = {},
  handle: ImagesExtensionHandle = {},
): ExtensionDefinition<ImagesConfig> {
  const providers = options.providers ?? DEFAULT_PROVIDERS;
  return defineExtension<ImagesConfig>({
    name: "images",
    description: "Image generation by a configured model, for sessions and Mini Apps.",
    parseConfig: (section, place) => parseImagesSection(section, place, Object.keys(providers)),
    activate: (sdk) => {
      let checking: Promise<void> | undefined;
      const use = (config: ImagesConfig): void => {
        const factory = providers[config.provider];
        if (factory === undefined) {
          // parseConfig took only these names.
          throw new Error(`no image provider ${config.provider}`);
        }
        handle.config = config;
        handle.provider = factory(config.model);
        delete handle.health;
        checking = undefined;
      };
      /** Checks the provider's health in the background; status shows the last answer. */
      const check = (): void => {
        const provider = handle.provider;
        if (provider === undefined || checking !== undefined) {
          return;
        }
        const running: Promise<void> = provider
          .health()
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
            if (checking === running) {
              checking = undefined;
            }
          });
        checking = running;
      };
      use(sdk.config);
      check();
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
