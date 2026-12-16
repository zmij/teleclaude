/**
 * The wrapper SDK (docs/design/wrapper-extensions.md#the-sdk-surface): what the
 * headless wrapper hands an extension's wrapper part. A wrapper part is the
 * module `extensions/<name>/wrapper.ts`, bundled into the wrapper; its default
 * export is a {@link WrapperExtensionDefinition}. The wrapper activates it only
 * when its wrapper config has the extension's section under `extensions:`.
 *
 * A wrapper part runs in the wrapper's process, as the wrapper's OS user, on
 * the wrapper's host, with the wrapper's rights and no more. The wrapper's core
 * knows folder providers, lists and specs; it does not know what a worktree, a
 * branch or an issue is. A part imports only this SDK and pure shared helpers,
 * never its head's modules: the two sides meet over the link.
 *
 * Everything a provider is given from outside (a spec, a typed value, a pick)
 * may come from Telegram or a session's tool: it is untrusted input the
 * provider checks where it uses it.
 */

import type { ConfigPlace, ExtensionLog } from "../extension-sdk/index.js";

export type { ConfigPlace, ExtensionLog, LogAttributes } from "../extension-sdk/index.js";

/** An extension's wrapper part: its name, how it reads its section, and what it does when on. */
export interface WrapperExtensionDefinition<C = unknown> {
  /** The extension's, as its head names it: one name on both sides. */
  name: string;
  /** Its wrapper protocol, for the head (step 2 of the design checks it). */
  version: number;
  /**
   * Validates the extension's section of the wrapper config (as written, YAML
   * parsed) and returns what `activate` gets as `sdk.config`. Throws an Error
   * whose message says what is wrong; the wrapper logs it and leaves only this
   * extension off. Without it the section is passed as is.
   */
  parseConfig?: (section: unknown, at: ConfigPlace) => C;
  /** Registers what the part offers; a throw leaves it off (logged). */
  activate: (sdk: WrapperExtensionSdk<C>) => void | Promise<void>;
  /** Stops what it started when the wrapper stops. */
  deactivate?: () => void | Promise<void>;
}

/** The wrapper a part runs in. */
export interface WrapperFacts {
  /** Its own session's name. */
  name: string;
  /** Its own session's folder (absolute). */
  folder: string;
  /** `spawn.root`: where spawned sessions get their new folders (absolute). */
  root: string;
  /** The host it runs on. */
  host: string;
  /** The OS user it runs as. */
  user: string;
}

/** A folder a session runs in now. */
export interface BusyEntry {
  /** The session's name. */
  name: string;
  /** Its folder: absolute, resolved through symbolic links. */
  folder: string;
  /** Another wrapper's (its own session's name); absent for this wrapper's sessions. */
  wrapper?: string;
}

/** What a wrapper part may use. */
export interface WrapperExtensionSdk<C = unknown> {
  readonly name: string;
  readonly config: C;
  /** The wrapper's log, prefixed with the extension's name. */
  readonly log: ExtensionLog;
  readonly wrapper: WrapperFacts;
  /**
   * The folders sessions run in now: this wrapper's own and its spawns', and
   * those of the other wrappers of the same OS user on the same machine
   * (`wrapper` names them).
   */
  busy: () => BusyEntry[];
  folders: { provide: (provider: FolderProvider) => void };
  // Step 2 of the design adds the channel to the extension's head here: `head` (call, emit),
  // `methods.register` and `on`. Nothing in step 1 talks to the head.
}

/** How a folder stands, for cleanup. */
export type FolderState =
  /** Nothing in it. */
  | "empty"
  /** Under version control, with nothing uncommitted, unpushed or stashed. */
  | "clean"
  /** Under version control, with work that would be lost. */
  | "dirty"
  /** Files, but nothing tells what is safe to lose. */
  | "bare"
  /** It is gone already. */
  | "missing";

/** One way a provider offers to make or pick a folder. */
export interface FolderOption {
  /** e.g. "ongoing", "issue", "pr", "branch", "existing". */
  id: string;
  label: string;
  about: string;
  /** What the option takes: nothing, a pick from a list (which may also be typed), or a text. */
  takes: "none" | "list" | "text";
  typed?: { ask: string; placeholder: string };
}

/** What a provider offers here now. */
export interface FolderOffer {
  label: string;
  about: string;
  /** The form's default folder for this wrapper. */
  default?: true;
  /** Offers with the same scope list together across wrappers ("github:owner/name"). */
  scope?: string;
  options: FolderOption[];
}

/** An item of an option's list. */
export interface ChoiceItem {
  id: string;
  label: string;
  detail?: string;
  /** Why it can't be picked ("in use by tcld-dev-mac"); shown locked. */
  unavailable?: string;
  /** A folder on the wrapper's host, to collapse duplicates across wrappers. */
  path?: string;
}

/** A page of an option's list. */
export interface ChoicePage {
  items: ChoiceItem[];
  more: boolean;
  total?: number;
  /** When the data is a cache, and how old (ISO time). */
  asOf?: string;
  /** "GitHub is not answering: type the number". */
  note?: string;
}

/** A pick or a typed value made into a spec, with what the form shows. */
export interface Resolved {
  /** Opaque to the core, up to 4 KB as JSON. */
  spec: unknown;
  summary: string;
  suggestName?: string;
  /** A value the owner may change before spawning ("Branch"). */
  edit?: { label: string; value: string; ask: string; placeholder: string };
}

/** A folder made (or picked) for a spawn. */
export interface PreparedFolder {
  /** Absolute, on the wrapper's host. */
  path: string;
  /** Whether the provider made it: only those are ever removed. */
  created: boolean;
  /** For the answer and /spawns: "worktree on feat/292". */
  label: string;
  /** What state() and remove() get back later, up to 4 KB as JSON. */
  kept: unknown;
}

/**
 * A folder kind beside the core's own (same, root, path): it answers the form
 * (`offer`, `list`, `resolve`), makes the folder for a spawn (`prepare`), and
 * checks and removes it at cleanup (`state`, `remove`). Everything it takes and
 * gives is plain JSON.
 */
export interface FolderProvider {
  kind: string;
  /** What it offers here now, or undefined (the kind is not shown). */
  offer: () => Promise<FolderOffer | undefined>;
  /** A page of one option's list. */
  list: (option: string, page: { offset: number; limit: number }) => Promise<ChoicePage>;
  /** A pick or a typed value made into a spec; or why not. */
  resolve: (
    option: string,
    input: { id?: string; text?: string },
  ) => Promise<Resolved | { error: string }>;
  /** Makes the folder for a spawn; the spec is checked again here. */
  prepare: (spec: unknown, spawn: { name: string; root: string }) => Promise<PreparedFolder>;
  /** For cleanup: how a folder it prepared stands. */
  state: (kept: unknown) => Promise<FolderState>;
  /** Removes a folder it prepared. */
  remove: (kept: unknown) => Promise<void>;
  /**
   * Optional: whether a root folder the wrapper made is one this provider can
   * judge; what `state` gets for it, or undefined.
   */
  claims?: (folder: string) => Promise<unknown | undefined>;
}

/** Declares a wrapper part (a typed identity: the wrapper checks it when it loads). */
export function defineWrapperExtension<C>(
  definition: WrapperExtensionDefinition<C>,
): WrapperExtensionDefinition<C> {
  return definition;
}
