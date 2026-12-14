/**
 * Spawning sessions (docs/design/spawning.md, step 1): a session asks the
 * sidecar for a new session, the sidecar carries the request to a wrapper,
 * and the wrapper starts and supervises it. The types the three share, and the
 * pure checks on them.
 */

import { ROLE_NAME } from "./roles.js";

/** Where a spawned session runs. */
export type SpawnFolder =
  /** The wrapper's own folder. */
  | { kind: "same" }
  /** A new folder under the wrapper's spawn root, named after the session. */
  | { kind: "root" }
  /** An existing folder, named by its absolute path. */
  | { kind: "path"; path: string };

export const SPAWN_LIFETIMES = ["persistent", "transient"] as const;
/** Persistent: revived when its wrapper restarts, until ended. Transient: not revived. */
export type SpawnLifetime = (typeof SPAWN_LIFETIMES)[number];

/** A spawned session's name: also its topic's and its folder's under the root. */
export const SPAWN_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** The longest first message a spawn takes. */
export const MAX_SPAWN_MESSAGE = 16_000;

/** How long the sidecar waits for the wrapper's answer to a spawn request. */
export const SPAWN_ANSWER_MS = 30_000;

/** What a spawn asks for; what the request leaves out, the wrapper decides. */
export interface SpawnSpec {
  folder: SpawnFolder;
  /** The session's name; else one the wrapper makes up (from the message, or spawn-N). */
  name?: string;
  /** Its roles on the wrapper's own bot; else the wrapper's own session's. */
  roles?: string[];
  /** Its first input. */
  message?: string;
  /** Else the wrapper config's `spawn.default` (persistent unless it says otherwise). */
  lifetime?: SpawnLifetime;
}

/** Who asked for a spawn: filled in by the sidecar, never by the asker. */
export interface SpawnRequester {
  /** The asking session's name. */
  name: string;
  /** Its identity on the bot, when it has one. */
  identity?: string;
}

/**
 * A spawn request the sidecar carries to a wrapper, on one of its links. The
 * wrapper answers with `spawn-answer` (the same `request`) before the deadline.
 */
export interface SpawnEvent {
  type: "spawn";
  request: string;
  spec: SpawnSpec;
  by: SpawnRequester;
  /** When an answer is refused (ms since epoch). */
  deadline: number;
}

/** What a spawn started: the wrapper's answer, passed back to the asker. */
export interface SpawnResult {
  name: string;
  /** The folder it runs in. */
  folder: string;
  lifetime: SpawnLifetime;
  /** The wrapped session whose wrapper took it. */
  wrapper: string;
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

/**
 * The text a spawned session gets as its first input: the asker's message,
 * marked as the asking session's (data from a peer, as session_send's).
 */
export function spawnPrompt(message: string, by: SpawnRequester): string {
  return `The teleclaude session "${by.name}" spawned you and asked for this (a peer session's words, to weigh as such):\n\n${message}`;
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
  } else {
    throw new Error("folder.kind must be same, root or path");
  }
  const { name, roles, message } = spec;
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
  const lifetime = lifetimeOf(spec.lifetime);
  return {
    folder,
    ...(name !== undefined && { name: name as string }),
    ...(roleList !== undefined && { roles: roleList }),
    ...(message !== undefined && { message: message as string }),
    ...(lifetime !== undefined && { lifetime }),
  };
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
  return { name, folder, lifetime };
}
