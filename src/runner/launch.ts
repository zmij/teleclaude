/**
 * What each launch of a runner session's claude runs with (docs/design/headless-runner.md#launches):
 * the model and its provider, the provider's environment, a custody plan's credentials, and
 * whether it goes on with the stored conversation. The session keeps what its next launch takes
 * ({@link LaunchPlan}); the supervisor asks for it at each start (SupervisorOptions.launch).
 */
import { withoutFlags } from "./harness-args.js";
import type { ModelProvider } from "./runner-config.js";
import type { LaunchCredentials, LaunchSettings } from "./supervisor.js";

/** claude's model flag, which a session's own model replaces. */
export const MODEL_FLAG: ReadonlySet<string> = new Set(["--model"]);

/** What a session's next launch takes: changed between launches, read at each start. */
export interface LaunchPlan {
  /** claude's `--model`, over the config's and the command line's; absent: theirs. */
  model?: string;
  /** Who answers it: Anthropic, or Codex through the proxy. */
  provider: ModelProvider;
  /** The next launch starts a new conversation (no `--resume`); cleared once it does. */
  fresh?: boolean;
}

/**
 * The arguments of a launch on `model`: the config's and the command line's, with their
 * `--model` replaced by it; theirs as they are with none.
 */
export function launchArgs(
  configArgs: readonly string[],
  extraArgs: readonly string[],
  model: string | undefined,
): { configArgs: string[]; extraArgs: string[] } {
  if (model === undefined) {
    return { configArgs: [...configArgs], extraArgs: [...extraArgs] };
  }
  return {
    configArgs: [...withoutFlags(configArgs, MODEL_FLAG), "--model", model],
    extraArgs: withoutFlags(extraArgs, MODEL_FLAG),
  };
}

/** The model claude's arguments give it (`--model x`, `--model=x`; the last one wins), if any. */
export function modelOf(args: readonly string[]): string | undefined {
  let model: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string;
    if (arg === "--model") {
      model = args[i + 1] ?? model;
    } else if (arg.startsWith("--model=")) {
      model = arg.slice("--model=".length);
    }
  }
  return model;
}

export interface LaunchInput {
  plan: LaunchPlan;
  configArgs: readonly string[];
  extraArgs: readonly string[];
  /** claude's environment for a provider and model: Codex's (the proxy), or none of it. */
  providerEnv(
    provider: ModelProvider,
    model: string | undefined,
  ): Promise<Record<string, string | undefined> | undefined>;
  /** Variables of the session's own, over the provider's (a spawn's id). */
  own?: Readonly<Record<string, string | undefined>>;
  /** The custody plan's credentials, when the launch runs on one (Anthropic only). */
  credentials?: () => Promise<LaunchCredentials>;
}

/**
 * One launch's settings, from what the session's next launch takes. A rejection (no proxy for
 * a Codex model, no credentials) leaves claude unstarted: the supervisor tries again later.
 */
export async function launchSettings(input: LaunchInput): Promise<LaunchSettings> {
  const { plan } = input;
  const provided = await input.providerEnv(plan.provider, plan.model);
  // Always set, so a launch on Anthropic after one on Codex carries none of the proxy's.
  const env = { ...provided, ...input.own };
  // Custody plans are Claude plans: a launch on Codex models runs without them.
  const credentials =
    plan.provider === "codex" || input.credentials === undefined
      ? undefined
      : await input.credentials().catch((error: unknown) => {
          throw new Error(`no credentials: ${(error as Error).message}`);
        });
  return {
    ...launchArgs(input.configArgs, input.extraArgs, plan.model),
    env,
    ...(credentials !== undefined && { credentials }),
    ...(plan.fresh === true && { fresh: true }),
    provider: plan.provider,
  };
}
