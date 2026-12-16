/**
 * Spawning sessions (docs/design/spawning.md): the owner asks for a new
 * interactive session from Telegram, the sidecar carries the request to a
 * wrapper, and the wrapper starts and supervises it. Sessions take no part.
 * The types the sidecar and the wrapper share, and the pure checks on them.
 */

import { ROLE_NAME } from "./roles.js";

/** Where a spawned session runs. */
export type SpawnFolder =
  /** The wrapper's own folder. */
  | { kind: "same" }
  /** A new folder under the wrapper's spawn root, named after the session. */
  | { kind: "root" }
  /** An existing folder, named by its absolute path. */
  | { kind: "path"; path: string }
  /**
   * A folder an extension's wrapper part makes or picks (docs/design/wrapper-extensions.md):
   * `spec` is opaque to the sidecar and the wrapper's core, and checked by the provider.
   * Only to a wrapper that declared {@link SPAWN_PROTOCOL}.
   */
  | { kind: "extension"; extension: string; spec: unknown };

/** An extension's name, as EXTENSION_NAME in the extension SDK. */
export const SPAWN_EXTENSION = /^[a-z][a-z0-9-]{0,31}$/;

/** The largest folder spec (and a provider's `kept`), as JSON. */
export const MAX_FOLDER_SPEC = 4096;

/** A model name for claude's `--model`: letters, digits, `.`, `-`, `_`, `:`, `[`, `]`. */
export const SPAWN_MODEL = /^[A-Za-z0-9._:[\]-]{1,100}$/;

/**
 * The spawn protocol a wrapper declares in `wrap` when it takes the extended
 * request (an extension's folder, a model). The sidecar sends neither to a
 * wrapper without it.
 */
export const SPAWN_PROTOCOL = 2;

export const SPAWN_LIFETIMES = ["persistent", "transient"] as const;
/** Persistent: revived when its wrapper restarts, until ended. Transient: not revived. */
export type SpawnLifetime = (typeof SPAWN_LIFETIMES)[number];

/** A spawned session's name: also its topic's and its folder's under the root. */
export const SPAWN_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** The longest first message a spawn takes. */
export const MAX_SPAWN_MESSAGE = 16_000;

/** How long the sidecar waits for the wrapper's answer to a spawn request. */
export const SPAWN_ANSWER_MS = 30_000;

/** The same, for a spawn into an extension's folder: it may need a fetch. */
export const SPAWN_EXTENSION_ANSWER_MS = 120_000;

/** What a spawn asks for; what the request leaves out, the wrapper decides. */
export interface SpawnSpec {
  folder: SpawnFolder;
  /** The session's name; else one the wrapper makes up (from the message, or spawn-N). */
  name?: string;
  /** Its roles on the wrapper's own bot; else the wrapper's own session's. */
  roles?: string[];
  /** Its first input: the owner's words, passed as they are. */
  message?: string;
  /** Else the wrapper config's `spawn.default` (persistent unless it says otherwise). */
  lifetime?: SpawnLifetime;
  /** claude's `--model` for this session only; else the wrapper's. */
  model?: string;
}

/**
 * A spawn request the sidecar carries to a wrapper, on one of its links. The
 * wrapper answers with `spawn-answer` (the same `request`) before the deadline.
 */
export interface SpawnEvent {
  type: "spawn";
  request: string;
  spec: SpawnSpec;
  /** When an answer is refused (ms since epoch). */
  deadline: number;
}

/** What a spawn started: the wrapper's answer, passed back to the owner. */
export interface SpawnResult {
  name: string;
  /** The folder it runs in. */
  folder: string;
  lifetime: SpawnLifetime;
  /** The wrapped session whose wrapper took it. */
  wrapper: string;
  /** What an extension's folder is, in its provider's words ("worktree on feat/292"). */
  label?: string;
}

/**
 * A name made from a first message: its first few words, lowercase, joined by
 * dashes. Undefined when nothing usable is left.
 */
export function slugOf(text: string): string | undefined {
  const words = text
    .normalize("NFKD")
    // Accents off: é is e and a mark.
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/[\s-]+/)
    .filter((word) => word !== "");
  let slug = "";
  for (const word of words.slice(0, 5)) {
    const next = slug === "" ? word : `${slug}-${word}`;
    if (next.length > 30) {
      break;
    }
    slug = next;
  }
  slug = slug.slice(0, 30).replace(/-+$/, "");
  return SPAWN_NAME.test(slug) ? slug : undefined;
}

function record(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${what} must be an object`);
  }
  return value as Record<string, unknown>;
}

function lifetimeOf(value: unknown): SpawnLifetime | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!SPAWN_LIFETIMES.includes(value as SpawnLifetime)) {
    throw new Error(`lifetime must be one of: ${SPAWN_LIFETIMES.join(", ")}`);
  }
  return value as SpawnLifetime;
}

/** Whether a path is absolute and does not climb with `..`. */
export function plainAbsolute(path: string): boolean {
  return (
    path.startsWith("/") &&
    path.length <= 4096 &&
    !path.includes("\0") &&
    !path.split("/").includes("..")
  );
}

/** A spawn spec off the wire; throws with the reason when it is not one. */
export function parseSpawnSpec(value: unknown): SpawnSpec {
  const spec = record(value, "spec");
  const where = record(spec.folder, "folder");
  let folder: SpawnFolder;
  if (where.kind === "same" || where.kind === "root") {
    folder = { kind: where.kind };
  } else if (where.kind === "path") {
    const { path } = where;
    if (typeof path !== "string" || !plainAbsolute(path)) {
      throw new Error("folder.path must be an absolute path (no ..)");
    }
    folder = { kind: "path", path };
  } else if (where.kind === "extension") {
    const { extension } = where;
    if (typeof extension !== "string" || !SPAWN_EXTENSION.test(extension)) {
      throw new Error("folder.extension must be an extension's name");
    }
    let size: number;
    try {
      size = JSON.stringify(where.spec ?? null).length;
    } catch {
      throw new Error("folder.spec must be JSON");
    }
    if (where.spec === undefined || size > MAX_FOLDER_SPEC) {
      throw new Error(`folder.spec is required, as JSON up to ${MAX_FOLDER_SPEC} bytes`);
    }
    folder = { kind: "extension", extension, spec: where.spec };
  } else {
    throw new Error("folder.kind must be same, root, path or extension");
  }
  const { name, roles, message, model } = spec;
  if (name !== undefined && (typeof name !== "string" || !SPAWN_NAME.test(name))) {
    throw new Error("name must be lowercase letters, digits and dashes (up to 40)");
  }
  let roleList: string[] | undefined;
  if (roles !== undefined) {
    if (
      !Array.isArray(roles) ||
      roles.length > 16 ||
      !roles.every((role) => typeof role === "string" && ROLE_NAME.test(role))
    ) {
      throw new Error("roles must be a list of role names");
    }
    roleList = [...new Set(roles as string[])];
  }
  if (message !== undefined) {
    if (typeof message !== "string" || message.trim() === "") {
      throw new Error("message must be a non-empty text");
    }
    if (message.length > MAX_SPAWN_MESSAGE) {
      throw new Error(`message is too long (at most ${MAX_SPAWN_MESSAGE} characters)`);
    }
  }
  if (model !== undefined && (typeof model !== "string" || !SPAWN_MODEL.test(model))) {
    throw new Error(
      "model must be a model name (letters, digits, ., -, _, :, [ and ], up to 100 characters)",
    );
  }
  const lifetime = lifetimeOf(spec.lifetime);
  return {
    folder,
    ...(name !== undefined && { name: name as string }),
    ...(roleList !== undefined && { roles: roleList }),
    ...(message !== undefined && { message: message as string }),
    ...(lifetime !== undefined && { lifetime }),
    ...(model !== undefined && { model: model as string }),
  };
}

/** Whether a spec needs a wrapper that declared {@link SPAWN_PROTOCOL}: an extension's folder or a model. */
export function needsSpawnProtocol(spec: SpawnSpec): boolean {
  return spec.folder.kind === "extension" || spec.model !== undefined;
}

/** A wrapper's spawn answer off the wire, without the wrapper (the sidecar knows it). */
export function parseSpawnStarted(value: unknown): Omit<SpawnResult, "wrapper"> {
  const result = record(value, "started");
  const { name, folder } = result;
  if (typeof name !== "string" || !SPAWN_NAME.test(name)) {
    throw new Error("started.name must be a spawn name");
  }
  if (typeof folder !== "string" || !plainAbsolute(folder)) {
    throw new Error("started.folder must be an absolute path");
  }
  const lifetime = lifetimeOf(result.lifetime);
  if (lifetime === undefined) {
    throw new Error("started.lifetime is required");
  }
  const { label } = result;
  if (
    label !== undefined &&
    (typeof label !== "string" || label.trim() === "" || label.length > 200)
  ) {
    throw new Error("started.label must be a text of up to 200 characters");
  }
  return { name, folder, lifetime, ...(typeof label === "string" && { label }) };
}

/** A folder a session runs in, as wrappers report it (absolute, through symbolic links). */
export interface BusyFolder {
  /** The session's name. */
  name: string;
  folder: string;
}

/**
 * What one wrapper process reports of its busy folders, on each of its links
 * (docs/design/wrapper-extensions.md#busy-folders-across-wrappers): `instance`
 * tells its links apart from another wrapper's, `seq` orders its reports.
 */
export interface BusyReport {
  instance: string;
  /** Its own session's name, which the other wrappers' lists show. */
  wrapper: string;
  seq: number;
  folders: BusyFolder[];
}

/** Another wrapper's busy folder, as the sidecar passes it on. */
export interface OtherBusyFolder extends BusyFolder {
  /** The wrapper whose session it is (its own session's name). */
  wrapper: string;
}

/** The most folders one report carries. */
export const MAX_BUSY_FOLDERS = 256;

/** A busy report off the wire; throws with the reason when it is not one. */
export function parseBusyReport(value: unknown): BusyReport {
  const report = record(value, "busy");
  const { instance, wrapper, seq, folders } = report;
  if (typeof instance !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(instance)) {
    throw new Error("busy.instance must be an id");
  }
  if (typeof wrapper !== "string" || wrapper.trim() === "" || wrapper.length > 128) {
    throw new Error("busy.wrapper must be a session's name");
  }
  if (typeof seq !== "number" || !Number.isSafeInteger(seq) || seq < 0) {
    throw new Error("busy.seq must be a whole number");
  }
  if (!Array.isArray(folders) || folders.length > MAX_BUSY_FOLDERS) {
    throw new Error(`busy.folders must be a list (up to ${MAX_BUSY_FOLDERS})`);
  }
  return {
    instance,
    wrapper,
    seq,
    folders: folders.map((item) => {
      const entry = record(item, "busy.folders[]");
      if (
        typeof entry.name !== "string" ||
        entry.name.trim() === "" ||
        entry.name.length > 128 ||
        typeof entry.folder !== "string" ||
        !plainAbsolute(entry.folder)
      ) {
        throw new Error("busy.folders[] must be a session's name and an absolute folder");
      }
      return { name: entry.name, folder: entry.folder };
    }),
  };
}

/** A wrapper part a wrapper runs, as `wrap` reports it. */
export interface WrapperExtensionInfo {
  name: string;
  version: number;
}

/** The wrapper parts off the wire. */
export function parseWrapperExtensions(value: unknown): WrapperExtensionInfo[] {
  if (!Array.isArray(value) || value.length > 32) {
    throw new Error("extensions must be a list (up to 32)");
  }
  return value.map((item) => {
    const entry = record(item, "extensions[]");
    if (
      typeof entry.name !== "string" ||
      !SPAWN_EXTENSION.test(entry.name) ||
      typeof entry.version !== "number" ||
      !Number.isSafeInteger(entry.version) ||
      entry.version < 0
    ) {
      throw new Error("extensions[] must be a name and a version");
    }
    return { name: entry.name, version: entry.version };
  });
}

/**
 * A provider's models as a wrapper offers them for spawns (discovered live,
 * filtered by its `spawn.models`): what `wrap` and `spawn-models` carry, and
 * what the spawn form (step 2) shows.
 */
export interface ProviderModels {
  provider: string;
  available: boolean;
  /** Why it is unavailable. */
  reason?: string;
  models: string[];
  /** The provider's built-in list: discovery failed. */
  fallback?: true;
}

/** Bounds on a wrapper's model list. */
export const MAX_MODEL_PROVIDERS = 8;
export const MAX_PROVIDER_MODELS = 64;
export const MAX_MODELS_REASON = 200;

/** A wrapper's model list off the wire; throws with the reason when it is not one. */
export function parseProviderModels(value: unknown): ProviderModels[] {
  if (!Array.isArray(value) || value.length > MAX_MODEL_PROVIDERS) {
    throw new Error(`models must be a list (up to ${MAX_MODEL_PROVIDERS} providers)`);
  }
  return value.map((item) => {
    const entry = record(item, "models[]");
    const { provider, available, reason, models, fallback } = entry;
    if (typeof provider !== "string" || !SPAWN_EXTENSION.test(provider)) {
      throw new Error("models[].provider must be a provider's name");
    }
    if (typeof available !== "boolean") {
      throw new Error("models[].available must be a boolean");
    }
    if (reason !== undefined && (typeof reason !== "string" || reason.length > MAX_MODELS_REASON)) {
      throw new Error(`models[].reason must be a text of up to ${MAX_MODELS_REASON} characters`);
    }
    if (
      !Array.isArray(models) ||
      models.length > MAX_PROVIDER_MODELS ||
      !models.every((model) => typeof model === "string" && SPAWN_MODEL.test(model))
    ) {
      throw new Error(`models[].models must be up to ${MAX_PROVIDER_MODELS} model names`);
    }
    if (fallback !== undefined && fallback !== true) {
      throw new Error("models[].fallback must be true when given");
    }
    return {
      provider,
      available,
      ...(typeof reason === "string" && { reason }),
      models: models as string[],
      ...(fallback === true && { fallback: true as const }),
    };
  });
}
