/**
 * The runner's answers to the spawn form (docs/design/runner-extensions.md#the-choices-exchange):
 * what it offers (`options`), a page of a folder provider's list (`list`), and
 * a pick or a typed value made into a spec (`resolve`). The query is checked
 * again here, and every answer clipped to the bounds the switchboard checks, so
 * a provider's long title does not cost the whole page.
 */
import type {
  ChoiceItem,
  ChoicePage,
  FolderOffer,
  FolderProvider,
  Resolved,
} from "../runner-sdk/index.js";
import type { ProviderModels, SpawnLifetime } from "../shared/spawn.js";
import { MAX_FOLDER_SPEC } from "../shared/spawn.js";
import type { CustodyQuery, LeftoverEntry, SpawnEntry } from "../shared/spawn-query.js";
import {
  clip,
  MAX_CHOICE_LABEL,
  MAX_CHOICE_TEXT,
  MAX_FOLDER_KINDS,
  MAX_FOLDER_OPTIONS,
  parseSpawnQuery,
  type SpawnKind,
  type SpawnOptions,
} from "../shared/spawn-query.js";
import { jsonSize } from "./extensions.js";

export interface SpawnQueryDeps {
  /** The extensions' folder providers that run, by extension. */
  providers(): [string, FolderProvider][];
  folder: string;
  root: string;
  lifetime: SpawnLifetime;
  roles: readonly string[];
  model: { name?: string; provider: string };
  models(): ProviderModels[];
  /** A folder's earlier conversations, a page of them (docs/design/spawning.md#continuing-a-session). */
  conversations?(folder: string, page: { offset: number; limit: number }): Promise<ChoicePage>;
  /** The runner's sessions, its own first (the `/sessions` dialogue; spawn-control.ts). */
  spawns?(): { sessions: SpawnEntry[] };
  /** The folders its ended spawns left, with how each stands (`/spawn clean`; leftovers.ts). */
  leftovers?(): Promise<{ folders: LeftoverEntry[] }>;
  /** Answers for the user's custodian (the `/plans` dialogue; custody.ts). */
  custody?(query: CustodyQuery): Promise<unknown>;
  log(line: string): void;
}

/** How long a provider's offer may take before the form goes on without it. */
export const OFFER_MS = 8000;

function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`${what} took longer than ${ms} ms`)), ms);
      timer.unref?.();
    }),
  ]).finally(() => clearTimeout(timer));
}

/** An offer clipped to the bounds. */
function offerOf(extension: string, kind: string, offer: FolderOffer): SpawnKind {
  return {
    extension,
    kind,
    label: clip(offer.label, MAX_CHOICE_LABEL),
    about: clip(offer.about, MAX_CHOICE_TEXT),
    ...(offer.default === true && { default: true as const }),
    ...(offer.scope !== undefined && { scope: clip(offer.scope, MAX_CHOICE_TEXT) }),
    options: offer.options.slice(0, MAX_FOLDER_OPTIONS).map((option) => ({
      id: option.id,
      label: clip(option.label, MAX_CHOICE_LABEL),
      about: clip(option.about, MAX_CHOICE_TEXT),
      takes: option.takes,
      ...(option.typed !== undefined && {
        typed: {
          ask: clip(option.typed.ask, MAX_CHOICE_TEXT),
          placeholder: clip(option.typed.placeholder, MAX_CHOICE_LABEL),
        },
      }),
      ...(option.across === true && { across: true as const }),
    })),
  };
}

/** A page clipped to the bounds and to `limit` items. */
export function pageOf(page: ChoicePage, limit: number): ChoicePage {
  const items = page.items.slice(0, limit).map(
    (item): ChoiceItem => ({
      id: item.id,
      label: clip(item.label, MAX_CHOICE_LABEL),
      ...(item.detail !== undefined && { detail: clip(item.detail, MAX_CHOICE_TEXT) }),
      ...(item.unavailable !== undefined && {
        unavailable: clip(item.unavailable, MAX_CHOICE_TEXT),
      }),
      ...(item.path !== undefined && { path: item.path }),
    }),
  );
  return {
    items,
    more: page.more || page.items.length > limit,
    ...(page.total !== undefined && { total: page.total }),
    ...(page.asOf !== undefined && { asOf: page.asOf }),
    ...(page.note !== undefined && { note: clip(page.note, MAX_CHOICE_TEXT) }),
  };
}

/** A resolved pick clipped to the bounds; a spec past 4 KB is an error. */
export function resolvedOf(resolved: Resolved | { error: string }): Resolved | { error: string } {
  if ("error" in resolved) {
    return { error: clip(resolved.error || "that can't be picked", MAX_CHOICE_TEXT) };
  }
  const size = jsonSize(resolved.spec ?? null);
  if (resolved.spec === undefined || size === undefined || size > MAX_FOLDER_SPEC) {
    return { error: "the folder's spec is not JSON of up to 4 KB" };
  }
  return {
    spec: resolved.spec,
    summary: clip(resolved.summary, MAX_CHOICE_TEXT),
    ...(resolved.suggestName !== undefined && {
      suggestName: clip(resolved.suggestName, MAX_CHOICE_LABEL),
    }),
    ...(resolved.edit !== undefined && {
      edit: {
        label: clip(resolved.edit.label, MAX_CHOICE_LABEL),
        value: clip(resolved.edit.value, MAX_CHOICE_TEXT),
        ask: clip(resolved.edit.ask, MAX_CHOICE_TEXT),
        placeholder: clip(resolved.edit.placeholder, MAX_CHOICE_LABEL),
      },
    }),
  };
}

/** Answers one query; rejects with why it can't. */
export async function answerSpawnQuery(deps: SpawnQueryDeps, value: unknown): Promise<unknown> {
  const query = parseSpawnQuery(value);
  if (query.what === "options") {
    const offers = await Promise.all(
      deps.providers().map(async ([extension, provider]) => {
        try {
          const offer = await withTimeout(provider.offer(), OFFER_MS, `${extension}'s offer`);
          return offer === undefined ? undefined : offerOf(extension, provider.kind, offer);
        } catch (error) {
          deps.log(`extension ${extension}: its folder offer failed: ${(error as Error).message}`);
          return undefined;
        }
      }),
    );
    const options: SpawnOptions = {
      folder: deps.folder,
      root: deps.root,
      lifetime: deps.lifetime,
      roles: [...deps.roles],
      model: deps.model,
      models: deps.models(),
      kinds: offers
        .filter((offer): offer is SpawnKind => offer !== undefined)
        .slice(0, MAX_FOLDER_KINDS),
    };
    return options;
  }
  if (query.what === "spawns") {
    if (deps.spawns === undefined) {
      throw new Error("this runner lists no sessions");
    }
    return deps.spawns();
  }
  if (
    query.what === "custody-plans" ||
    query.what === "custody-delete" ||
    query.what === "custody-allow"
  ) {
    if (deps.custody === undefined) {
      throw new Error("this runner can't reach its user's custodian");
    }
    return deps.custody(query);
  }
  if (query.what === "leftovers") {
    if (deps.leftovers === undefined) {
      return { folders: [] };
    }
    return deps.leftovers();
  }
  if (query.what === "sessions") {
    if (deps.conversations === undefined) {
      return { items: [], more: false, total: 0 };
    }
    return pageOf(
      await deps.conversations(query.folder, { offset: query.offset, limit: query.limit }),
      query.limit,
    );
  }
  const provider = deps
    .providers()
    .find(
      ([extension, candidate]) => extension === query.extension && candidate.kind === query.kind,
    )?.[1];
  if (provider === undefined) {
    throw new Error(`this runner has no ${query.extension} extension offering ${query.kind}`);
  }
  if (query.what === "list") {
    return pageOf(
      await provider.list(query.option, { offset: query.offset, limit: query.limit }),
      query.limit,
    );
  }
  return resolvedOf(
    await provider.resolve(query.option, {
      ...(query.id !== undefined && { id: query.id }),
      ...(query.text !== undefined && { text: query.text }),
      ...(query.edit !== undefined && { edit: query.edit }),
    }),
  );
}
