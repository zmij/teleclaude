/**
 * The runner SDK (docs/design/runner-extensions.md#the-sdk-surface): what the
 * runner hands an extension's runner part. A runner part is the
 * module `extensions/<name>/runner.ts`, bundled into the runner; its default
 * export is a {@link RunnerExtensionDefinition}. The runner activates it only
 * when its runner config has the extension's section under `extensions:`.
 *
 * A runner part runs in the runner's process, as the runner's OS user, on
 * the runner's host, with the runner's rights and no more. The runner's core
 * knows folder providers, lists and specs; it does not know what a worktree, a
 * branch or an issue is. A part imports only this SDK and pure shared helpers,
 * never its head's modules: the two sides meet over the link.
 *
 * Everything a provider is given from outside (a spec, a typed value, a pick)
 * may come from Telegram or a session's tool: it is untrusted input the
 * provider checks where it uses it.
 */

import type { ConfigPlace, ExtensionLog } from "../extension-sdk/index.js";
import type { HeadPeer } from "../shared/extension-channel.js";

export type { ConfigPlace, ExtensionLog, LogAttributes } from "../extension-sdk/index.js";
export {
  CHANNEL_ERRORS,
  ChannelError,
  type ChannelErrorCode,
  type HeadPeer,
} from "../shared/extension-channel.js";

/** An extension's runner part: its name, how it reads its section, and what it does when on. */
export interface RunnerExtensionDefinition<C = unknown> {
  /** The extension's, as its head names it: one name on both sides. */
  name: string;
  /** Its runner protocol: its switchboard part sees it in `runners.list()`. */
  version: number;
  /**
   * Validates the extension's section of the runner config (as written, YAML
   * parsed) and returns what `activate` gets as `sdk.config`. Throws an Error
   * whose message says what is wrong; the runner logs it and leaves only this
   * extension off. Without it the section is passed as is.
   */
  parseConfig?: (section: unknown, at: ConfigPlace) => C;
  /** Registers what the part offers; a throw leaves it off (logged). */
  activate: (sdk: RunnerExtensionSdk<C>) => void | Promise<void>;
  /** Stops what it started when the runner stops. */
  deactivate?: () => void | Promise<void>;
}

/** The runner a part runs in. */
export interface RunnerFacts {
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
  /** The bot its links go to: whose switchboard parts `head` reaches. */
  bot: string;
}

/** A folder a session runs in now. */
export interface BusyEntry {
  /** The session's name. */
  name: string;
  /** Its folder: absolute, resolved through symbolic links. */
  folder: string;
  /** Another runner's (its own session's name); absent for this runner's sessions. */
  runner?: string;
}

/** What a runner part may use. */
export interface RunnerExtensionSdk<C = unknown> {
  readonly name: string;
  readonly config: C;
  /** The runner's log, prefixed with the extension's name. */
  readonly log: ExtensionLog;
  readonly runner: RunnerFacts;
  /**
   * The folders sessions run in now: this runner's own and its spawns', and
   * those of the other runners of the same OS user on the same machine
   * (`runner` names them).
   */
  busy: () => BusyEntry[];
  folders: { provide: (provider: FolderProvider) => void };
  /**
   * The extension's switchboard part on the runner's bot
   * (docs/design/runner-extensions.md#the-switchboard-part-and-its-runner-parts).
   * `call` resolves its method's result or rejects with a ChannelError:
   * `no-head` (the extension is off on the bot, the switchboard is older, or
   * the runner is not linked now), `unknown-method`, `timeout` (10 s by
   * default, at most 60 s), `busy`. `emit` is best effort. What comes back is
   * untrusted input: check it before acting on it.
   */
  head: {
    call: (method: string, input: unknown, options?: { timeoutMs?: number }) => Promise<unknown>;
    emit: (event: string, data: unknown) => void;
  };
  /** What the switchboard part may call; a handler's input is untrusted JSON. */
  methods: {
    register: (name: string, handler: (input: unknown, from: HeadPeer) => Promise<unknown>) => void;
  };
  /** Events the switchboard part sends (best effort, never answered). */
  on: (event: string, handler: (data: unknown, from: HeadPeer) => void) => void;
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
  /**
   * Its list spans the owner's runners whose offers have the same scope
   * (docs/design/runner-extensions.md#worktrees-across-runners): its items are
   * folders on the runner's host, with their `path`. Else only the targeted
   * runner's list shows.
   */
  across?: true;
}

/** What a provider offers here now. */
export interface FolderOffer {
  label: string;
  about: string;
  /** The form's default folder for this runner. */
  default?: true;
  /** Offers with the same scope list together across runners ("github:owner/name"). */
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
  /** A folder on the runner's host, to collapse duplicates across runners. */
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
  /** Absolute, on the runner's host. */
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
  /**
   * A pick or a typed value made into a spec; or why not. `edit` is the
   * owner's typed value for a `Resolved.edit` made before (a branch), as
   * untrusted as any typed value.
   */
  resolve: (
    option: string,
    input: { id?: string; text?: string; edit?: string },
  ) => Promise<Resolved | { error: string }>;
  /** Makes the folder for a spawn; the spec is checked again here. */
  prepare: (spec: unknown, spawn: { name: string; root: string }) => Promise<PreparedFolder>;
  /** For cleanup: how a folder it prepared stands. */
  state: (kept: unknown) => Promise<FolderState>;
  /** Removes a folder it prepared. */
  remove: (kept: unknown) => Promise<void>;
  /**
   * Optional: whether a root folder the runner made is one this provider can
   * judge; what `state` gets for it, or undefined.
   */
  claims?: (folder: string) => Promise<unknown | undefined>;
}

/** Declares a runner part (a typed identity: the runner checks it when it loads). */
export function defineRunnerExtension<C>(
  definition: RunnerExtensionDefinition<C>,
): RunnerExtensionDefinition<C> {
  return definition;
}
