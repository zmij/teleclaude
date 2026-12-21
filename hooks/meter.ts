/**
 * Metering: what the session spends on its Telegram messages, measured by the
 * plugin from the engine's usage reports (never written by the model). Pure
 * state; the plugin stamps the result on its requests to the switchboard.
 *
 * Usage collects in pools: the main loop's (its own steps and its subagents'),
 * each helper agent's, and triage's per bot. A metered request drains its
 * pool, so several messages of one turn sum to the turn's usage and nothing
 * counts twice; a turn's end drains what is left.
 */

/** Where tokens were spent (the protocol's MeterRoute). */
export type MeterRoute = "agent" | "triage" | "delegate";

/** A usage report as the engine gives it (TurnUsage, ModelCompleteResult.usage). */
export interface EngineUsage {
  model: string;
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: number;
  cache_creation_input_tokens: number;
}

/** One model's tokens, as the switchboard takes them. */
export interface MeterModel {
  model: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/**
 * Side work metered on its own (the protocol's MeterWork): the runner's recap
 * turn, an inline keyword pick, a role pick, an edit judged, an extension's
 * side task. The switchboard says what started it.
 */
export type MeterWork = "recap" | "inline-discover" | "role-pick" | "message-edit" | "extension";

export interface Meter {
  route: MeterRoute;
  models: MeterModel[];
  work?: MeterWork;
  /** The custody plan the session runs on (its runner's `TELECLAUDE_PLAN`); none: its own login. */
  plan?: string;
}

/** At most this many models in one meter (the switchboard's limit). */
const MAX_MODELS = 16;
/** Model ids the switchboard accepts. */
const MODEL_ID = /^[\w.:@/[\]-]{1,128}$/;

/** Tokens per model, collecting until drained. */
export class MeterPool {
  readonly route: MeterRoute;
  readonly #models = new Map<string, MeterModel>();

  constructor(route: MeterRoute) {
    this.route = route;
  }

  /** Adds one usage report; a report without a usable model or count is skipped. */
  add(usage: EngineUsage | null | undefined): void {
    if (usage === null || usage === undefined) {
      return;
    }
    const model =
      typeof usage.model === "string" && MODEL_ID.test(usage.model) ? usage.model : "unknown";
    const entry = this.#models.get(model) ?? {
      model,
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
    };
    entry.input += count(usage.input_tokens);
    entry.output += count(usage.output_tokens);
    entry.cacheRead += count(usage.cache_read_input_tokens);
    entry.cacheWrite += count(usage.cache_creation_input_tokens);
    this.#models.set(model, entry);
  }

  get empty(): boolean {
    for (const model of this.#models.values()) {
      if (model.input + model.output + model.cacheRead + model.cacheWrite > 0) {
        return false;
      }
    }
    return true;
  }

  /** Everything collected so far, emptying the pool; undefined when nothing was spent. */
  drain(): Meter | undefined {
    if (this.empty) {
      this.#models.clear();
      return undefined;
    }
    const models = [...this.#models.values()]
      .filter((model) => model.input + model.output + model.cacheRead + model.cacheWrite > 0)
      .sort((a, b) => b.output - a.output);
    this.#models.clear();
    if (models.length > MAX_MODELS) {
      // More models than that in one window is a runaway session: keep the
      // ones that wrote the most.
      models.length = MAX_MODELS;
    }
    return { route: this.route, models };
  }

  /** Puts a drained meter back (its request never reached the switchboard). */
  restore(meter: Meter | undefined): void {
    if (meter === undefined) {
      return;
    }
    for (const model of meter.models) {
      this.add({
        model: model.model,
        input_tokens: model.input,
        output_tokens: model.output,
        cache_read_input_tokens: model.cacheRead,
        cache_creation_input_tokens: model.cacheWrite,
      });
    }
  }
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : 0;
}

/** A custody plan's name, as the switchboard takes it (src/shared/custody.ts PLAN_NAME). */
const PLAN_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/**
 * The plan a meter names: the one the session's runner launched it on (`TELECLAUDE_PLAN`), when
 * it is a plan's name; none (the harness's own login) otherwise.
 */
export function meterPlan(env: string | undefined): string | undefined {
  return env !== undefined && PLAN_NAME.test(env) ? env : undefined;
}

/** The ctl option carrying a meter, with the plan it was spent on, or none. */
export function meterArgs(meter: Meter | undefined, plan?: string): string[] {
  if (meter === undefined) {
    return [];
  }
  return [`--meter=${JSON.stringify(plan === undefined ? meter : { ...meter, plan })}`];
}
