/**
 * The runner's model capabilities (docs/design/model-tools.md#capabilities-as-facts): which model
 * tools its harness hosts can serve, on which custody plans, reported as facts on every link of
 * the runner. A capability is a fact of a harness and a plan: the plan allows it (`allow:` in
 * `custody.yaml`), the harness is installed on this host, and its adapter's check says whether it
 * can be called now.
 *
 * Checked when the runner starts and when it spawns a session, and on nothing else (owner's
 * decision): no timer, no check again after a call fails. A check runs in the background and
 * nothing watches it; a newer check's facts win over an older one that ends later.
 *
 * Only a runner whose config has `custody:` asks: one without makes no model calls.
 */
import type { PlanInfo } from "../shared/custody.js";
import { type ModelCapability, type ModelFacts, sameModelFacts } from "../shared/model-calls.js";
import { Tracer } from "../shared/telemetry/traces.js";
import type { HarnessAdapter } from "./harness/events.js";

export interface ModelCapabilitiesDeps {
  /** This runner's id in its facts (random, per process). */
  runner: string;
  /** The harness adapters, by name. */
  adapters: Readonly<Record<string, Pick<HarnessAdapter, "provider" | "modelCapabilities">>>;
  /** The user's plans, as the custodian lists them (no secret). */
  plans(): Promise<PlanInfo[]>;
  /** The environment a plan's calls run in: this process's, with the plan's credentials. */
  planEnv(plan: PlanInfo): Promise<Readonly<Record<string, string | undefined>>>;
  /**
   * The runner's tracer (docs/observability.md#traces): each check in a span of its own
   * (`model capabilities`), its work with the custodian and the harnesses' checks inside it.
   */
  tracer?(): Tracer;
  log(line: string): void;
}

export class ModelCapabilities {
  readonly #deps: ModelCapabilitiesDeps;
  readonly #onChange: () => void;
  #facts: ModelFacts | undefined;
  /** The latest check started, and the latest whose facts were taken. */
  #started = 0;
  #taken = 0;

  constructor(deps: ModelCapabilitiesDeps, onChange: () => void) {
    this.#deps = deps;
    this.#onChange = onChange;
  }

  /** The facts as last checked; undefined before the first check ends. */
  get facts(): ModelFacts | undefined {
    return this.#facts;
  }

  /** Checks again in the background (`why`: start, spawn), and reports a change. */
  check(why: string): Promise<void> {
    const n = ++this.#started;
    const tracer = this.#deps.tracer?.() ?? new Tracer({ enabled: false });
    return tracer
      .withSpan(
        "model capabilities",
        { kind: "internal", parent: null, attributes: { "teleclaude.reason": why } },
        async (span) => {
          const facts = await this.#check(tracer);
          span.setAttributes({
            "teleclaude.capabilities": facts.capabilities.length,
            "teleclaude.ready": facts.capabilities.filter((entry) => entry.ready.ok).length,
          });
          return facts;
        },
      )
      .then(
        (facts) => {
          if (n < this.#taken) {
            return;
          }
          this.#taken = n;
          if (sameModelFacts(this.#facts, facts)) {
            return;
          }
          this.#facts = facts;
          const ready = facts.capabilities.filter((entry) => entry.ready.ok).length;
          this.#deps.log(
            `model tools (${why}): ${facts.capabilities.length === 0 ? "none" : `${facts.capabilities.map(describe).join(", ")}; ${ready} ready`}`,
          );
          this.#onChange();
        },
        (error: unknown) => {
          // The custodian didn't answer: the facts stay as they were.
          this.#deps.log(`checking the model tools (${why}) failed: ${(error as Error).message}`);
        },
      );
  }

  async #check(tracer: Tracer): Promise<ModelFacts> {
    const deps = this.#deps;
    const plans = (await deps.plans()).filter((plan) => (plan.allow?.length ?? 0) > 0);
    const capabilities: ModelCapability[] = [];
    const harnesses = new Set<string>();
    for (const plan of plans) {
      if (plan.problem !== undefined) {
        deps.log(
          `plan ${plan.name} allows model tools, but the custodian can't give it: ${plan.problem}`,
        );
        continue;
      }
      const serving = Object.entries(deps.adapters).filter(
        ([, adapter]) =>
          adapter.modelCapabilities !== undefined && adapter.provider === plan.provider,
      );
      if (serving.length === 0) {
        continue;
      }
      let env: Readonly<Record<string, string | undefined>>;
      try {
        env = await deps.planEnv(plan);
      } catch (error) {
        deps.log(`plan ${plan.name}'s credentials for model tools: ${(error as Error).message}`);
        continue;
      }
      for (const [name, adapter] of serving) {
        try {
          const found =
            (await adapter.modelCapabilities?.(
              { name: plan.name, provider: plan.provider, allow: plan.allow ?? [] },
              env,
              ...(tracer.enabled ? [tracer] : []),
            )) ?? [];
          if (found.length > 0) {
            harnesses.add(name);
          }
          capabilities.push(...found);
        } catch (error) {
          deps.log(
            `checking ${name}'s model tools on plan ${plan.name}: ${(error as Error).message}`,
          );
        }
      }
    }
    return { runner: deps.runner, harnesses: [...harnesses].sort(), capabilities };
  }
}

function describe(entry: ModelCapability): string {
  return `${entry.capability} through ${entry.harness} on ${entry.plan}${entry.ready.ok ? "" : ` (not ready: ${entry.ready.why})`}`;
}
