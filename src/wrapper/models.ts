/**
 * The models a wrapper offers for spawned sessions (docs/design/wrapper-extensions.md#step-1-as-built):
 * discovered live from the providers it supports, never stored, filtered by
 * the wrapper config's `spawn.models`, and enforced when a spawn names one.
 *
 * Each provider is a {@link ModelSource}: whether it can be used here now (and
 * why not), and its models. The catalog asks each on start and about daily;
 * a source whose list can't be had falls back to its built-in defaults,
 * marked as such. Adding a provider is adding a source.
 */
import {
  MAX_MODEL_PROVIDERS,
  MAX_MODELS_REASON,
  MAX_PROVIDER_MODELS,
  type ProviderModels,
  SPAWN_MODEL,
} from "../shared/spawn.js";
import type { ProxyHealth, ProxySettings } from "./proxy.js";

export type { ProviderModels } from "../shared/spawn.js";

/** A provider of models: its name, whether it can be used here, and its models. */
export interface ModelSource {
  /** As the wrapper config's `spawn.models` keys it: anthropic, codex. */
  name: string;
  /** Whether it can run a session here now; the reason when it can't. */
  available(): Promise<{ ok: true } | { ok: false; reason: string }>;
  /** Its models, live; throws when they can't be had. */
  models(): Promise<string[]>;
  /** The built-in list used when `models()` fails or gives none. */
  fallback: readonly string[];
}

/** A provider's filter: `allow` keeps only the matches, `deny` takes matches out; deny wins. */
export interface ModelFilter {
  allow?: string[];
  deny?: string[];
}

/** The most providers a catalog asks. */
const MAX_PROVIDERS = MAX_MODEL_PROVIDERS;

/** About daily: how often the catalog asks its sources again. */
export const MODELS_REFRESH_MS = 24 * 60 * 60 * 1000;

/** A filter pattern: a model name's characters, with `*` (any run) and `?` (one). */
export const MODEL_PATTERN = /^[A-Za-z0-9._:[\]*?-]{1,100}$/;

/** Whether a glob pattern (`*` and `?` only; case matters) matches a whole model name. */
export function globMatch(pattern: string, name: string): boolean {
  const source = pattern
    .split("")
    .map((char) =>
      char === "*" ? ".*" : char === "?" ? "." : char.replace(/[.[\]\\^$+(){}|-]/g, "\\$&"),
    )
    .join("");
  return new RegExp(`^${source}$`).test(name);
}

/** Whether a filter lets a model through. */
export function allowed(filter: ModelFilter | undefined, model: string): boolean {
  if (filter === undefined) {
    return true;
  }
  if (filter.deny?.some((pattern) => globMatch(pattern, model)) === true) {
    return false;
  }
  return filter.allow === undefined || filter.allow.some((pattern) => globMatch(pattern, model));
}

/** Model names off a source: only valid names, each once, bounded. */
export function cleanModels(names: readonly unknown[]): string[] {
  const seen = new Set<string>();
  for (const name of names) {
    if (typeof name === "string" && SPAWN_MODEL.test(name)) {
      seen.add(name);
    }
    if (seen.size >= MAX_PROVIDER_MODELS) {
      break;
    }
  }
  return [...seen];
}

/**
 * The models an `initialize` answer of claude lists (`models`: `value`, and
 * `resolvedModel` when it differs), without `default` (no `--model` at all);
 * undefined when the answer has none.
 */
export function claudeModelsOf(record: Record<string, unknown>): string[] | undefined {
  const response = record.response as Record<string, unknown> | null | undefined;
  if (response === null || typeof response !== "object" || response.subtype !== "success") {
    return undefined;
  }
  const body = response.response as Record<string, unknown> | null | undefined;
  if (body === null || typeof body !== "object" || !Array.isArray(body.models)) {
    return undefined;
  }
  const names: unknown[] = [];
  for (const entry of body.models) {
    const model = entry as Record<string, unknown> | null;
    if (model === null || typeof model !== "object" || model.value === "default") {
      continue;
    }
    names.push(model.value, model.resolvedModel);
  }
  return cleanModels(names);
}

/** The model ids of an OpenAI-compatible `/v1/models` answer (`{data: [{id}]}`). */
export function openAiModelsOf(body: unknown): string[] {
  const data = (body as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) {
    throw new Error("the model list is not {data: [...]}");
  }
  return cleanModels(data.map((item) => (item as { id?: unknown } | null)?.id));
}

/**
 * Anthropic's models, from Claude Code itself: the `models` of the
 * `initialize` answer the wrapper already asks its sessions for (the menu's
 * commands come in the same answer; no model call). Claude Code is the
 * harness, so the provider is always there; until a session on Anthropic has
 * answered, its list is the fallback.
 */
export class ClaudeModelSource implements ModelSource {
  readonly name = "anthropic";
  readonly fallback = ["opus", "sonnet", "haiku"] as const;
  #latest: string[] | undefined;

  /** A session on Anthropic listed its models. */
  report(models: readonly string[]): boolean {
    const next = cleanModels(models);
    const changed = JSON.stringify(next) !== JSON.stringify(this.#latest);
    this.#latest = next;
    return changed;
  }

  async available(): Promise<{ ok: true }> {
    return { ok: true };
  }

  async models(): Promise<string[]> {
    if (this.#latest === undefined) {
      throw new Error("no session here has listed Claude's models yet");
    }
    return this.#latest;
  }
}

/** What the Codex source needs: the proxy's state, and its model list. */
export interface CodexModelDeps {
  /** Whether the proxy can serve sessions now: installed, answering, signed in; why not. */
  ready(): Promise<{ ok: true } | { ok: false; reason: string }>;
  /** The proxy's `/v1/models`, parsed. */
  list(): Promise<string[]>;
  fallback: readonly string[];
}

/** Codex's models, from the Codex proxy (CLIProxyAPI's `/v1/models`), where it is set up. */
export class CodexModelSource implements ModelSource {
  readonly name = "codex";
  readonly fallback: readonly string[];
  readonly #deps: CodexModelDeps;

  constructor(deps: CodexModelDeps) {
    this.#deps = deps;
    this.fallback = deps.fallback;
  }

  available(): Promise<{ ok: true } | { ok: false; reason: string }> {
    return this.#deps.ready();
  }

  models(): Promise<string[]> {
    return this.#deps.list();
  }
}

export interface ModelCatalogDeps {
  sources: readonly ModelSource[];
  /** `spawn.models`: a provider's filter by its name. */
  filters: ReadonlyMap<string, ModelFilter>;
  log(line: string): void;
  /** The list changed: told to the sidecar. */
  onChange?(list: ProviderModels[]): void;
}

/** The wrapper's models, per provider, filtered: what spawns may name. */
export class ModelCatalog {
  readonly #deps: ModelCatalogDeps;
  #list: ProviderModels[];
  /** Each available provider's models before the filters, to say why one is refused. */
  #unfiltered = new Map<string, string[]>();
  #refreshing: Promise<void> | undefined;
  #again = false;
  #checked = false;

  constructor(deps: ModelCatalogDeps) {
    this.#deps = deps;
    // Before the first refresh: every provider unknown.
    this.#list = deps.sources.slice(0, MAX_PROVIDERS).map((source) => ({
      provider: source.name,
      available: false,
      reason: "not checked yet",
      models: [],
    }));
  }

  /** Whether the sources have been asked at least once. */
  get checked(): boolean {
    return this.#checked;
  }

  /** The list now, grouped by provider. */
  list(): ProviderModels[] {
    return this.#list;
  }

  /** Asks every source again; one refresh at a time, a request during one runs once after it. */
  refresh(): Promise<void> {
    if (this.#refreshing !== undefined) {
      this.#again = true;
      return this.#refreshing;
    }
    this.#refreshing = (async () => {
      do {
        this.#again = false;
        await this.#refreshOnce();
      } while (this.#again);
    })().finally(() => {
      this.#refreshing = undefined;
    });
    return this.#refreshing;
  }

  async #refreshOnce(): Promise<void> {
    const next: ProviderModels[] = [];
    const unfiltered = new Map<string, string[]>();
    for (const source of this.#deps.sources.slice(0, MAX_PROVIDERS)) {
      const asked = await this.#ask(source);
      next.push(asked.entry);
      unfiltered.set(source.name, asked.all);
    }
    this.#unfiltered = unfiltered;
    this.#checked = true;
    const changed = JSON.stringify(next) !== JSON.stringify(this.#list);
    this.#list = next;
    if (changed) {
      this.#deps.onChange?.(next);
    }
  }

  async #ask(source: ModelSource): Promise<{ entry: ProviderModels; all: string[] }> {
    const filter = this.#deps.filters.get(source.name);
    let available: { ok: true } | { ok: false; reason: string };
    try {
      available = await source.available();
    } catch (error) {
      available = { ok: false, reason: (error as Error).message };
    }
    if (!available.ok) {
      return {
        entry: {
          provider: source.name,
          available: false,
          reason: available.reason.slice(0, MAX_MODELS_REASON),
          models: [],
        },
        all: [],
      };
    }
    let models: string[] = [];
    let fallback = false;
    try {
      models = cleanModels(await source.models());
    } catch (error) {
      this.#deps.log(
        `${source.name}'s models: ${(error as Error).message}; offering its built-in list`,
      );
    }
    if (models.length === 0) {
      models = cleanModels(source.fallback);
      fallback = true;
    }
    return {
      entry: {
        provider: source.name,
        available: true,
        models: models.filter((model) => allowed(filter, model)),
        ...(fallback && { fallback: true as const }),
      },
      all: models,
    };
  }

  /**
   * The provider a spawn's model runs on: one that is available and offers
   * it after the filters, `preferred` first. Else why the spawn is refused.
   */
  choose(model: string, preferred: string): { provider: string } | { error: string } {
    const offering = this.#list
      .filter((entry) => entry.available && entry.models.includes(model))
      .sort((a, b) => Number(b.provider === preferred) - Number(a.provider === preferred));
    const first = offering[0];
    if (first !== undefined) {
      return { provider: first.provider };
    }
    const filteredBy = [...this.#unfiltered]
      .filter(([, all]) => all.includes(model))
      .map(([provider]) => provider);
    if (filteredBy.length > 0) {
      return {
        error: `the model ${model} is filtered out here (spawn.models.${filteredBy.join(", spawn.models.")} in the wrapper config)`,
      };
    }
    const offered = this.#list
      .map((entry) =>
        entry.available
          ? `${entry.provider}: ${entry.models.length === 0 ? "none" : entry.models.slice(0, 12).join(", ")}${entry.models.length > 12 ? ", …" : ""}${entry.fallback === true ? " (built-in list)" : ""}`
          : `${entry.provider}: unavailable, ${entry.reason ?? "unknown"}`,
      )
      .join("; ");
    return { error: `no available provider here offers the model ${model} (${offered})` };
  }
}

/** What the Codex source reads off the proxy (docs/codex.md): its health, settings and HTTP. */
export interface ProxyModelDeps {
  health(): Promise<ProxyHealth>;
  settings(): Promise<Pick<ProxySettings, "port" | "key"> | undefined>;
  /** A GET on the proxy, its status and JSON body (thrown on a network failure). */
  get(url: string, headers: Record<string, string>): Promise<{ status: number; body: unknown }>;
}

/** Why the proxy can't serve sessions now, for each state but ready. */
export function proxyReason(health: ProxyHealth): string | undefined {
  switch (health.state) {
    case "not-installed":
      return "the Codex proxy isn't installed (teleclaude proxy install)";
    case "down":
      return `the Codex proxy isn't answering (${health.why})`;
    case "signed-out":
      return "the Codex proxy isn't signed in to ChatGPT (teleclaude proxy login)";
    case "ready":
      return undefined;
  }
}

/** The Codex source over the proxy: ready when installed, answering and signed in; `/v1/models`. */
export function proxyModelSource(
  deps: ProxyModelDeps,
  fallback: readonly string[],
): CodexModelSource {
  return new CodexModelSource({
    ready: async () => {
      const reason = proxyReason(await deps.health());
      return reason === undefined ? { ok: true } : { ok: false, reason };
    },
    list: async () => {
      const settings = await deps.settings();
      if (settings === undefined) {
        throw new Error("the Codex proxy isn't installed");
      }
      const answer = await deps.get(`http://127.0.0.1:${settings.port}/v1/models`, {
        "x-api-key": settings.key,
      });
      if (answer.status < 200 || answer.status > 299) {
        throw new Error(`the Codex proxy's model list: HTTP ${answer.status}`);
      }
      return openAiModelsOf(answer.body);
    },
    fallback,
  });
}
