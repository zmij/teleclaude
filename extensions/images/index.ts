import {
  defineExtension,
  type ExtensionDefinition,
  type ExtensionStatus,
  type ModelServer,
} from "../../src/extension-sdk/index.js";
import { IMAGE_PROVIDERS } from "../../src/shared/images.js";
import { registerAppMethod } from "./app-method.js";
import { type ImagesConfig, parseImagesSection } from "./config.js";
import { IMAGES_CAPABILITY, ImageJobs } from "./jobs.js";
import { registerSessionTool } from "./session-tool.js";

/**
 * The images extension (docs/images.md, docs/design/model-tools.md): image generation by a
 * configured provider, with no agent in between. Opt-in: a bot without `extensions.images` loads
 * none of it, so it has no image tools.
 *
 * It registers the session tool `images_generate` (session-tool.ts) and the app method's page
 * `<mount>_tc/images/generate` (app-method.ts); each job goes through the per-user grants, the
 * cap hook, the calls and the metering (jobs.ts). The switchboard makes no model call of its own:
 * the calls are given to the linked runners whose custody plans allow them
 * (docs/design/model-tools.md#where-model-calls-run).
 */

/** The running extension, for tests. */
export interface ImagesExtensionHandle {
  config?: ImagesConfig;
  /** The jobs in flight. */
  jobs?: ImageJobs;
}

export function imagesExtension(
  handle: ImagesExtensionHandle = {},
): ExtensionDefinition<ImagesConfig> {
  let jobs: ImageJobs | undefined;
  return defineExtension<ImagesConfig>({
    name: "images",
    description: "Image generation by a configured model, for sessions and Mini Apps.",
    parseConfig: (section, place) => parseImagesSection(section, place, IMAGE_PROVIDERS),
    activate: (sdk) => {
      handle.config = sdk.config;
      jobs = new ImageJobs({ sdk });
      handle.jobs = jobs;
      registerSessionTool(sdk, jobs);
      registerAppMethod(sdk, jobs);
      sdk.onConfigChanged((next) => {
        handle.config = next;
        return undefined;
      });
      sdk.status(() =>
        statusOf(handle.config ?? sdk.config, sdk.models.servers(IMAGES_CAPABILITY)),
      );
    },
    // Jobs live in memory: a stopping switchboard tells their callers they failed.
    deactivate: async () => {
      await jobs?.stop();
    },
  });
}

/**
 * The status line: the provider and model, and the runners that make the calls now (by their
 * last check: when they started or spawned).
 */
export function statusOf(config: ImagesConfig, servers: readonly ModelServer[]): ExtensionStatus {
  const what = `${config.provider}${config.model === undefined ? "" : `, ${config.model}`}`;
  const suits = servers.filter(
    (server) =>
      server.provider === config.provider &&
      (config.model === undefined || server.models.includes(config.model)),
  );
  const ready = suits.filter((server) => server.ready.ok);
  if (ready.length > 0) {
    const where = ready.map((server) => `${server.runner} (plan ${server.plan})`).join(", ");
    return { ok: true, lines: [`provider ${what}: made by ${where}`] };
  }
  const why = suits.flatMap((server) =>
    server.ready.ok
      ? []
      : [
          `${server.runner} (plan ${server.plan}): ${server.ready.why}${server.ready.fix === undefined ? "" : ` (fix: ${server.ready.fix})`}`,
        ],
  );
  return {
    ok: false,
    problem: `provider ${what}: no runner makes images now${why.length === 0 ? " (none linked whose custody plan allows images.generate)" : `; ${why.join("; ")}`}`,
  };
}

export default imagesExtension();
