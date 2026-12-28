import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import {
  type AppFilesResult,
  type AppInfo,
  type AppMethodCall,
  type AppMethodHandler,
  type AppPageDefinition,
  type AppPushEvent,
  type AppRequestAnswer,
  type AppRouteAnswer,
  type AppRouteTypeDefinition,
  type BotChatRights,
  type ButtonAnswer,
  type ButtonEdit,
  type ButtonPress,
  type Caller,
  type ChatMemberInfo,
  COMMAND_NAME,
  type ConfigChangeResult,
  type DocumentClaim,
  type EndpointDefinition,
  type EnvoyPeerOutcome,
  type EnvoyStanding,
  type EventSourceDefinition,
  EXTENSION_NAME,
  type ExtensionButton,
  type ExtensionCounter,
  type ExtensionDefinition,
  type ExtensionHistogram,
  type ExtensionRestartNotice,
  type ExtensionSdk,
  type ExtensionStatus,
  type ExtensionStorage,
  type FormDefinition,
  type FormHandle,
  type HelperAnswer,
  type HelperAsk,
  type MetricDefinition,
  type ModerationAction,
  type ModerationOutcome,
  type ObservedEvent,
  type PermissionCheck,
  type PermissionVerdict,
  type ReloadOutcome,
  type Restarted,
  type RoleView,
  type ScreenAnswer,
  type ScreenInput,
  type ScreenLabelInput,
  type ScreenMarkOutcome,
  type ScreenPlace,
  type ScreenTarget,
  type SendOptions,
  type SessionCommandDefinition,
  type SettingEdit,
  type SettingsEditOutcome,
  SettingsRefusal,
  type SourceEvent,
  type SourceWatch,
  type StoredMessage,
  type StoredMessagesQuery,
  type StoredSecretaryMessage,
  type StoredSecretaryMessagesQuery,
  type StoredSessionMessagesQuery,
  type StoredSessionMessageView,
  type TakenDocument,
  type TelegramCommandDefinition,
  type TelegramCommandRun,
  TOOL_NAME,
  type ToolDefinition,
  type ToolResult,
} from "../extension-sdk/index.js";
import { type BotConfig, type ExtensionSection, isReservedCommand } from "../shared/config.js";
import {
  CHANNEL_NAME,
  ChannelError,
  MAX_CHANNEL_TIMEOUT_MS,
  type RunnerPeer,
} from "../shared/extension-channel.js";
import type { Capability } from "../shared/grants.js";
import { cleanFailure, type ImageResultEvent, madeImages } from "../shared/model-results.js";
import {
  DEFAULT_UPLOAD_MAX_BYTES,
  type OneShotLinkOutcome,
  type OneShotLinkSpec,
  SECRET_NAME,
} from "../shared/one-shot-links.js";
import { parseScreenMark, type ScreenMark } from "../shared/screen.js";
import type { Logger } from "../shared/telemetry/logger.js";
import type { Counter, Histogram, MetricsRegistry } from "../shared/telemetry/metrics.js";
import type { Tracer } from "../shared/telemetry/traces.js";
import type { SourceItemEvent } from "../shared/watch.js";
import type { StoredBusinessQuery, StoredBusinessRow } from "./business-store.js";
import { type CapCheck, checkCaps } from "./caps.js";
import { sameValue } from "./config-reload.js";
import type { PressRecord, SessionCaller } from "./envoy-peer-actions.js";
import type { EventRouter, RoutedWatch } from "./event-router.js";
import { readHandoff, removeHandoff } from "./handoff.js";
import { routeProblem } from "./http-routes.js";
import type { ImageCall } from "./image-usage-store.js";
import type { ModelCallOutcome, ModelCallRequest, ModelServer } from "./model-dispatch.js";
import type { HeadSide } from "./runner-channel.js";
import type { SessionMessageCursor, StoredSessionMessage } from "./session-message-store.js";
import {
  type BotSettingEdit,
  type SettingsWritten,
  settingPatternCovers,
} from "./settings-edit.js";
import type { StoredRow, StoredMessagesQuery as StoreQuery } from "./store.js";
import type { InlineKeyboard } from "./telegram.js";

/**
 * The extension host (docs/design/extensions.md): loads the extensions a
 * bot's config turns on into this switchboard, hands each the SDK, and keeps what
 * they register (event sources, endpoints, app route types, tools, skills,
 * commands, buttons, status). The switchboard asks it, and never knows what an
 * extension does.
 *
 * One extension failing (unknown, a bad section, a throw in `activate`) is
 * reported in status and doctor; the bot and the other extensions carry on.
 */

/** The core's app route type that calls an extension's app method. */
export const APP_METHOD_ROUTE_TYPE = "method";
/** Names of the methods extensions offer apps. */
const APP_METHOD_NAME = /^[a-z][a-z0-9-]{0,47}$/;

/** The prefix of an extension button's callback data: `x:<extension>:<data>`. */
export const EXTENSION_BUTTON_PREFIX = "x:";
/** Telegram allows 64 bytes of callback data. */
const MAX_CALLBACK_DATA = 64;

/** Why an owner-only tool or session command refuses a session (`owner: true`). */
const OWNER_ONLY =
  "only for the owner's own sessions (the switchboard's OS user's, or a share.trusted user's)";

/** Loads an extension's module by name; undefined when there is none by that name. */
export type ExtensionLoader = (name: string) => Promise<ExtensionDefinition | undefined>;

/**
 * An extension's module, its default export checked to be an extension;
 * undefined when the file is not there.
 */
async function importExtension(file: string): Promise<ExtensionDefinition | undefined> {
  let module: { default?: unknown };
  try {
    module = (await import(pathToFileURL(file).href)) as { default?: unknown };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ERR_MODULE_NOT_FOUND") {
      return undefined;
    }
    throw error;
  }
  const definition = module.default;
  if (
    definition === null ||
    typeof definition !== "object" ||
    typeof (definition as ExtensionDefinition).activate !== "function"
  ) {
    throw new Error(`${file} exports no extension`);
  }
  return definition as ExtensionDefinition;
}

/** The bundled extensions: dist/extensions/<name>.mjs next to the switchboard's bundle. */
export function bundledLoader(distDir: string): ExtensionLoader {
  return async (name) => {
    if (!EXTENSION_NAME.test(name)) {
      return undefined;
    }
    return importExtension(path.join(distDir, "extensions", `${name}.mjs`));
  };
}

/**
 * The module of an extension loaded from a folder the owner names
 * (`extension-paths:`): `<folder>/index.mjs`, built, as the bundled ones are.
 */
export const PATH_EXTENSION_MODULE = "index.mjs";
/** What such a folder declares beside its module, as a bundled extension's `extension.json`. */
export const PATH_EXTENSION_MANIFEST = "extension.json";

/**
 * Loads the extensions the owner's `extension-paths:` names from their
 * folders, and every other one as `fallback` does (the bundled ones). A
 * named folder wins over a bundled extension of the same name; one whose
 * module is missing is an error, never a quiet fall back to the bundled one.
 */
export function withExtensionPaths(
  paths: ReadonlyMap<string, string> | undefined,
  fallback: ExtensionLoader,
): ExtensionLoader {
  if (paths === undefined || paths.size === 0) {
    return fallback;
  }
  return async (name) => {
    const dir = paths.get(name);
    if (dir === undefined) {
      return fallback(name);
    }
    const file = path.join(dir, PATH_EXTENSION_MODULE);
    const definition = await importExtension(file);
    if (definition === undefined) {
      throw new Error(`${file} is not there (extension-paths.${name})`);
    }
    return definition;
  };
}

/**
 * The bundled manifests, with those of the folders `extension-paths:` names
 * (`<folder>/extension.json`, when there is one) over them: a named folder's
 * route types are its own, even where a bundled extension has the name.
 */
export function withPathManifests(
  paths: ReadonlyMap<string, string> | undefined,
  bundled: ReadonlyMap<string, BundledManifest>,
): ReadonlyMap<string, BundledManifest> {
  if (paths === undefined || paths.size === 0) {
    return bundled;
  }
  const manifests = new Map(bundled);
  for (const [name, dir] of paths) {
    manifests.delete(name);
    let text: string;
    try {
      text = readFileSync(path.join(dir, PATH_EXTENSION_MANIFEST), "utf8");
    } catch {
      continue; // none: it declares no route types
    }
    manifests.set(name, JSON.parse(text) as BundledManifest);
  }
  return manifests;
}

/**
 * What a bundled extension declares beside its module (extensions/<name>/
 * extension.json, built to dist/extensions/<name>.json), read without loading
 * it: the app route types it owns, so an app naming one still loads on a bot
 * where the extension is off (its routes answer 503 there).
 */
export interface BundledManifest {
  routeTypes?: Record<string, { methods?: ("GET" | "POST")[] }>;
}

/** The bundled extensions' manifests (dist/extensions/*.json); none when unreadable. */
export function bundledManifests(distDir: string): ReadonlyMap<string, BundledManifest> {
  const dir = path.join(distDir, "extensions");
  const manifests = new Map<string, BundledManifest>();
  let files: string[];
  try {
    files = readdirSync(dir);
  } catch {
    return manifests; // no bundled extensions
  }
  for (const file of files) {
    const name = file.endsWith(".json") ? file.slice(0, -".json".length) : "";
    if (!EXTENSION_NAME.test(name)) {
      continue;
    }
    const parsed = JSON.parse(readFileSync(path.join(dir, file), "utf8")) as BundledManifest;
    manifests.set(name, parsed);
  }
  return manifests;
}

/** What the host needs of the bot's Mini Apps, when it has them. */
export interface HostApps {
  push: (appId: string, event: AppPushEvent) => void;
  notify: (target: "owner" | number, text: string) => Promise<void>;
  get: (appId: string) => AppInfo | undefined;
  canOpen: (appId: string, userId: number) => Promise<boolean>;
  directLink: (appId: string, param?: string) => string | undefined;
  list?: () => AppInfo[];
  /**
   * An event source's event, for the live apps that follow the source and its
   * target (their manifest's `follow`): pushed on each one's `app` channel.
   */
  follow?: (source: string, target: string, event: { type: string; data: unknown }) => void;
  /** Requests answered later, as async model routes are (`sdk.apps.requests`). */
  requests?: {
    open: (call: AppMethodCall) => string;
    answer: (id: string, answer: AppRequestAnswer) => void;
  };
  /** Model files for apps (`sdk.apps.files`). */
  files?: {
    write: (
      appId: string,
      images: readonly { bytes: Uint8Array; mime: string }[],
      keepMs: number | undefined,
    ) => Promise<AppFilesResult>;
    read: (
      appId: string,
      resultId: string,
      index: number,
    ) => Promise<{ bytes: Uint8Array; mime: string } | undefined>;
  };
}

export interface ExtensionHostDeps {
  bot: {
    name: string;
    ownerId: number;
    fileKey: string;
    /** Its Telegram name (getMe's first_name, else its username). */
    displayName?: string;
    /** The listener's public URL (`apps.public-url`), when the bot has one. */
    publicUrl?: string;
    /** Where the bot's section is written, when it is in the private config file. */
    config?: { file: string; section: readonly [string, string] };
  };
  /** The switchboard's metrics and tracer, for the extensions' own (none: they are not kept). */
  telemetry?: { registry: MetricsRegistry; tracer: Tracer };
  /**
   * A later screening mark for a stored message (`sdk.screen.mark`): stored, and a held message
   * handed over when the mark no longer says spam. None: nothing is found.
   */
  screenMark?: (target: ScreenTarget, mark: ScreenMark) => ScreenMarkOutcome;
  /** Whether a person has access to the bot now (default: only the owner). */
  hasAccess?: (userId: number) => boolean;
  /**
   * Acting on spam from a press on the screener's flag (`sdk.moderation`): the switchboard checks
   * the presser, the bot's rights and the messages, and records the action. None: refused.
   */
  moderation?: {
    rights: (chatId: number, options?: { secretary?: boolean }) => Promise<BotChatRights>;
    act: (
      extension: string,
      press: ButtonPress,
      action: ModerationAction,
    ) => Promise<ModerationOutcome>;
  };
  /**
   * Blocking and reporting through the owner's own login, for the owner's press on the
   * screener's flag (`sdk.envoy`): the press as the host recorded it, checked by the switchboard
   * (docs/design/spam-filter.md#authorisation). None: refused.
   */
  envoy?: {
    status: () => Promise<EnvoyStanding>;
    peerAction: (
      extension: string,
      press: PressRecord,
      action: unknown,
    ) => Promise<EnvoyPeerOutcome>;
    /** A report and block on the owner's standing setting (`actions.sure-spam: auto`); none: refused. */
    auto?: (extension: string, action: unknown) => Promise<EnvoyPeerOutcome>;
    /** A report and block for a secretary session's tool call; none: refused. */
    session?: (
      extension: string,
      session: SessionCaller,
      action: unknown,
    ) => Promise<EnvoyPeerOutcome>;
  };
  /** Now, ms (default: the clock); the time a press is recorded at. */
  now?: () => number;
  /**
   * The bot's store file: handoff files of data the store's upgrades moved
   * out for an extension sit beside it (src/switchboard/handoff.ts). Without it,
   * extensions find none.
   */
  storeFile?: string;
  sections: readonly ExtensionSection[];
  load: ExtensionLoader;
  events: Logger;
  /** Where each extension's storage and files live (the bot's data folder). */
  dataDir: string;
  router: EventRouter;
  telegram: {
    send: (chatId: number, text: string, options: SendOptions) => Promise<number[]>;
    /** Sends a document from a path (default: refused). */
    sendFile?: (chatId: number, file: string, caption?: string) => Promise<number[]>;
    /** Downloads a file by its Telegram id into memory (claimed documents only). */
    download?: (fileId: string) => Promise<Buffer>;
    /** Deletes a message (a claimed document's). */
    deleteMessage?: (chatId: number, messageId: number) => Promise<void>;
    /** A person's status and rights in a group, asked of Telegram now (default: refused). */
    member?: (chatId: number, userId: number) => Promise<ChatMemberInfo>;
    /** Edits a text message the bot sent (default: refused). */
    edit?: (
      chatId: number,
      messageId: number,
      text: string,
      options: Pick<SendOptions, "format" | "buttons">,
    ) => Promise<void>;
  };
  /** Reads the bot's stored messages (`sdk.history`; default: none). */
  history?: (query: StoreQuery) => StoredRow[];
  /** Reads the stored messages between sessions (`sdk.history.sessionMessages`; default: none). */
  sessionHistory?: (query: {
    since?: number | undefined;
    until?: number | undefined;
    after?: SessionMessageCursor | undefined;
    limit: number;
  }) => StoredSessionMessage[];
  /** Reads secretary mode's record (`sdk.history.secretaryMessages`; default: none). */
  secretaryHistory?: (query: StoredBusinessQuery) => StoredBusinessRow[];
  /** The transcription state (`sdk.history.transcription`; default: not-configured). */
  transcription?: () => Promise<string>;
  /**
   * A stored voice note's transcript, transcribed once (`sdk.history.transcribe`;
   * default: refused). Only a message `sdk.history.messages` gives: the caller checks.
   */
  transcribe?: (chatId: number, messageId: number) => Promise<string>;
  /**
   * A secretary chat's voice note's transcript, transcribed once
   * (`sdk.history.transcribeSecretary`; default: refused). The caller checks
   * it is a note of the owner's record that keeps its file.
   */
  transcribeSecretary?: (chatId: number, messageId: number) => Promise<string>;
  /** The bot's Mini Apps, once they are there (none without `apps:`). */
  apps?: () => HostApps | undefined;
  /** The bundled extensions' manifests (default: none). */
  bundled?: ReadonlyMap<string, BundledManifest>;
  /** The cap checks model calls pass (`sdk.caps`; default: none, every call allowed). */
  capChecks?: readonly CapCheck[];
  /** The channel to the runner parts, once the switchboard serves (none: no runner parts). */
  runners?: () => PartChannel | undefined;
  /**
   * Checks a model tool's call against the per-user grants, asking the owner
   * when nothing decides it (`sdk.permissions.check`; none: refused).
   */
  permissions?: (extension: string, request: PermissionCheck) => Promise<PermissionVerdict>;
  /** Whom a call would be attributed to now, in words (`sdk.permissions.whom`; none: unknown). */
  whom?: (attribution: PermissionCheck["attribution"]) => string | undefined;
  /**
   * Delivers a model tool's result to the session that called it, writing or handing over its
   * images (`sdk.sessions.imageResult`; none: refused).
   */
  imageResult?: (
    to: { identity: string; files: "paths" | "contents" },
    event: ImageResultEvent,
    images: readonly { bytes: Uint8Array; name: string }[],
  ) => Promise<void>;
  /** Gives a model call to a capable runner (`sdk.models.call`; none: no runner makes any). */
  callModel?: (request: ModelCallRequest, signal: AbortSignal) => Promise<ModelCallOutcome>;
  /** The runners that serve a capability now (`sdk.models.servers`). */
  modelServers?: (capability: Capability) => ModelServer[];
  /** The bot's upload limit (`sdk.apps.uploadMaxBytes`; default: the one-shot links' default). */
  uploadMaxBytes?: () => number;
  /** Counts an image call in the bot's roll-up (`sdk.metering.images`; none: not counted). */
  meterImages?: (call: ImageCall) => void;
  /** Hands a task to the triage helper and waits for its answer (none: always refused). */
  ask?: (extension: string, request: HelperAsk) => Promise<HelperAnswer>;
  /** Registers an extension's form with the switchboard's forms (none: refused). */
  forms?: <S, I>(extension: string, definition: FormDefinition<S, I>) => FormHandle<I>;
  /**
   * Restarts the switchboard for the owner, keeping the notice for the next
   * one to deliver (none: refused).
   */
  restart?: (extension: string, reason: string, notice: ExtensionRestartNotice) => Promise<void>;
  /** Reads the bot's config again and applies what can change live (none: refused). */
  reloadConfig?: () => Promise<ReloadOutcome>;
  /**
   * Mints a one-shot secret link whose secret goes to `received` (by path),
   * through the bot's own links (docs/one-shot-links.md); none: refused.
   */
  secretLink?: (
    spec: OneShotLinkSpec,
    identity: string | undefined,
    received: (path: string) => void | Promise<void>,
  ) => Promise<OneShotLinkOutcome>;
  /** The bot's roles as the running config defines them (default: the front desk alone). */
  roles?: () => RoleView[];
  /**
   * Writes edits under the bot's section, checked by the config's parser and
   * `check` first (none: refused). Rejects with a ConfigEditError.
   */
  editSettings?: (
    edits: readonly BotSettingEdit[],
    check: (bot: BotConfig) => void,
  ) => Promise<SettingsWritten>;
}

/** The channel to runner parts, as the host uses it (RunnerChannel). */
export interface PartChannel {
  peers(extension: string): RunnerPeer[];
  call(
    extension: string,
    runner: string,
    method: string,
    input: unknown,
    options?: { timeoutMs?: number },
  ): Promise<unknown>;
  emit(extension: string, event: string, data: unknown, to?: string): void;
}

/** A tool as the sessions see it. */
export interface HostedTool {
  /** `<extension>_<name>` */
  name: string;
  extension: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** Its input properties that name files the session gives (ToolDefinition.files). */
  files?: string[];
}

/** A Telegram command an extension added. */
export interface HostedCommand {
  name: string;
  extension: string;
  description: string;
  access: "access" | "owner";
}

/** A document an extension waits for from the owner. */
interface PendingClaim {
  extension: string;
  claim: DocumentClaim;
  settle: (taken: TakenDocument | undefined, error?: Error) => void;
  timer: NodeJS.Timeout;
}

interface Loaded {
  name: string;
  definition?: ExtensionDefinition;
  /** Why it is off, when it is. */
  error?: string;
  status?: () => ExtensionStatus;
  storage?: KvStorage;
  tools: Map<string, ToolDefinition>;
  skills: string[];
  telegramCommands: Map<string, TelegramCommandDefinition>;
  sessionCommands: Map<string, SessionCommandDefinition>;
  onPress?: (press: ButtonPress) => Promise<ButtonAnswer | undefined>;
  /** What its runner parts may call, and the events it listens to from them. */
  methods: Map<string, (input: unknown, from: RunnerPeer) => Promise<unknown>>;
  /** What apps' `method` routes may call (`sdk.apps.methods`). */
  appMethods: Map<string, AppMethodHandler>;
  listeners: Map<string, ((data: unknown, from: RunnerPeer) => void)[]>;
  /** What it is told of what the bot sees (`sdk.observe`). */
  observers: ((event: ObservedEvent) => void)[];
  /** The screener, when this extension is the bot's (`sdk.screen`). */
  screener?: (input: ScreenInput) => ScreenAnswer | undefined;
  screenCovers?: (place: ScreenPlace) => boolean;
  screenLabel?: (label: ScreenLabelInput) => ScreenMark | undefined;
  /** Its section as written, and as its parser returned it (both the latest after a reload). */
  section?: ExtensionSection;
  config?: unknown;
  onRestarted?: (restarted: Restarted) => void | Promise<void>;
  onConfigChanged?: (
    config: unknown,
  ) => ConfigChangeResult | undefined | Promise<ConfigChangeResult | undefined>;
}

/** A changed section, parsed, waiting for its extension's `onConfigChanged`. */
interface SectionChange {
  loaded: Loaded;
  section: ExtensionSection;
  config: unknown;
}

export class ExtensionHost {
  readonly #deps: ExtensionHostDeps;
  readonly #loaded = new Map<string, Loaded>();
  /** Presses being handled, and whose: `sdk.moderation.act` takes only one of these. */
  readonly #presses = new WeakMap<ButtonPress, string>();
  /**
   * The core's own record of each press being handled (its callback query's id, its presser and
   * when it came), taken before the extension sees the press object, which it could change:
   * `sdk.envoy.peerAction` goes by this, once per press (`used`).
   */
  readonly #pressRecords = new WeakMap<ButtonPress, PressRecord & { used: boolean }>();
  /**
   * The tool calls being handled, by their caller object, as the core recorded them before the
   * extension saw it (which it could change): `sdk.envoy.sessionAction` goes by this.
   */
  readonly #calls = new WeakMap<
    Caller,
    { extension: string; identity: string; name?: string; secretary: boolean }
  >();
  readonly #endpoints = new Map<string, { extension: string; definition: EndpointDefinition }>();
  readonly #routeTypes = new Map<
    string,
    { extension: string; definition: AppRouteTypeDefinition }
  >();
  readonly #sources = new Set<string>();
  readonly #pages = new Map<string, { extension: string; definition: AppPageDefinition }>();
  /** Documents extensions wait for from the owner (takeOwnerDocument). */
  readonly #claims = new Set<PendingClaim>();
  /** Extensions' metrics by name: an extension that defines one again gets the same. */
  readonly #metrics = new Map<string, Counter | Histogram>();

  constructor(deps: ExtensionHostDeps) {
    this.#deps = deps;
  }

  /** Loads and activates every extension the config turns on; never rejects. */
  async start(): Promise<void> {
    for (const section of this.#deps.sections) {
      await this.#start(section);
    }
  }

  async #start(section: ExtensionSection): Promise<void> {
    const log = this.#deps.events;
    const loaded: Loaded = {
      name: section.name,
      tools: new Map(),
      skills: [],
      telegramCommands: new Map(),
      sessionCommands: new Map(),
      methods: new Map(),
      appMethods: new Map(),
      listeners: new Map(),
      observers: [],
    };
    this.#loaded.set(section.name, loaded);
    try {
      const definition = await this.#deps.load(section.name);
      if (definition === undefined) {
        throw new Error(`there is no extension named ${section.name}`);
      }
      if (definition.name !== section.name) {
        throw new Error(`the module for ${section.name} is named ${definition.name}`);
      }
      loaded.definition = definition;
      loaded.section = section;
      loaded.config = parseSection(definition, section);
      await definition.activate(this.#sdk(loaded));
      log.info("extension.started", "an extension is on", { extension: section.name });
    } catch (error) {
      loaded.error = (error as Error).message;
      // Whatever it registered before failing goes: an extension is on whole or not at all.
      this.#forget(section.name);
      log.warn("extension.failed", "an extension could not start; the bot carries on without it", {
        extension: section.name,
        error: loaded.error,
      });
    }
  }

  #forget(name: string): void {
    const loaded = this.#loaded.get(name);
    if (loaded !== undefined) {
      loaded.tools.clear();
      loaded.skills.length = 0;
      loaded.telegramCommands.clear();
      loaded.sessionCommands.clear();
      loaded.methods.clear();
      loaded.appMethods.clear();
      loaded.listeners.clear();
      loaded.observers.length = 0;
      delete loaded.screener;
      delete loaded.screenCovers;
      delete loaded.screenLabel;
      delete loaded.onPress;
      delete loaded.status;
      delete loaded.onRestarted;
      delete loaded.onConfigChanged;
    }
    for (const [key, endpoint] of this.#endpoints) {
      if (endpoint.extension === name) {
        this.#endpoints.delete(key);
      }
    }
    for (const [key, type] of this.#routeTypes) {
      if (type.extension === name) {
        this.#routeTypes.delete(key);
      }
    }
    for (const [key, page] of this.#pages) {
      if (page.extension === name) {
        this.#pages.delete(key);
      }
    }
  }

  /** Stops every extension (its timers), and closes their storage. */
  async stop(): Promise<void> {
    for (const loaded of this.#loaded.values()) {
      try {
        if (loaded.error === undefined) {
          await loaded.definition?.deactivate?.();
        }
      } catch (error) {
        this.#deps.events.warn("extension.stop_failed", "an extension failed to stop", {
          extension: loaded.name,
          error: (error as Error).message,
        });
      }
      loaded.storage?.close();
    }
  }

  /**
   * The requester of a restart is back: its `onRestarted` runs with the
   * notice's data. False when the extension is off now, or has no handler.
   */
  async restarted(name: string, restarted: Restarted): Promise<boolean> {
    const loaded = this.#loaded.get(name);
    const handler = loaded?.error === undefined ? loaded?.onRestarted : undefined;
    if (handler === undefined) {
      return false;
    }
    await handler(restarted);
    return true;
  }

  /**
   * Checks the sections of a reloaded config: each changed one goes through
   * its extension's parser. Throws (naming the section) when one refuses it;
   * nothing is applied then.
   */
  checkSections(sections: readonly ExtensionSection[]): void {
    this.#changes(sections);
  }

  /**
   * Hands the changed sections of a reloaded config to their extensions'
   * `onConfigChanged`: what took effect, and what needs a restart (an
   * extension turned on or off, one without a handler, or what its handler
   * names).
   */
  async applySections(
    sections: readonly ExtensionSection[],
  ): Promise<{ applied: string[]; restart: string[] }> {
    const applied: string[] = [];
    const restart: string[] = [];
    const names = new Set([...this.#loaded.keys(), ...sections.map((section) => section.name)]);
    for (const name of names) {
      const before = this.#loaded.get(name);
      const after = sections.find((section) => section.name === name);
      if (before === undefined) {
        restart.push(`extensions.${name} (turned on)`);
      } else if (after === undefined) {
        restart.push(`extensions.${name} (turned off)`);
      } else if (before.error !== undefined && !sameSection(before.section, after)) {
        restart.push(`extensions.${name} (it is off: ${before.error})`);
      }
    }
    for (const change of this.#changes(sections)) {
      const { loaded, section, config } = change;
      const handler = loaded.onConfigChanged;
      if (handler === undefined) {
        restart.push(`extensions.${loaded.name}`);
        continue;
      }
      loaded.section = section;
      loaded.config = config;
      try {
        const outcome = await handler(config);
        applied.push(`extensions.${loaded.name}`);
        for (const part of outcome?.restart ?? []) {
          restart.push(`extensions.${loaded.name}: ${part}`);
        }
      } catch (error) {
        this.#deps.events.warn(
          "extension.reconfigure_failed",
          "an extension failed to take its new section",
          {
            extension: loaded.name,
            error: (error as Error).message,
          },
        );
        restart.push(`extensions.${loaded.name} (${(error as Error).message})`);
      }
    }
    return { applied, restart };
  }

  /** The running extensions whose section changed, parsed; throws when a parser refuses one. */
  #changes(sections: readonly ExtensionSection[]): SectionChange[] {
    const changes: SectionChange[] = [];
    for (const section of sections) {
      const loaded = this.#loaded.get(section.name);
      if (
        loaded?.definition === undefined ||
        loaded.error !== undefined ||
        sameSection(loaded.section, section)
      ) {
        continue;
      }
      let config: unknown;
      try {
        config = parseSection(loaded.definition, section);
      } catch (error) {
        throw new Error(`${section.where}: ${(error as Error).message}`);
      }
      changes.push({ loaded, section, config });
    }
    return changes;
  }

  #sdk(loaded: Loaded): ExtensionSdk {
    const name = loaded.name;
    const log = this.#deps.events.child("extension", { extension: name });
    const host = this;
    const deps = this.#deps;
    const unique = <T>(map: Map<string, T>, key: string, what: string): void => {
      if (map.has(key)) {
        throw new Error(`${name} registered the ${what} ${key} twice`);
      }
    };
    return {
      name,
      bot: {
        name: deps.bot.name,
        ...(deps.bot.displayName !== undefined && { displayName: deps.bot.displayName }),
        ownerId: deps.bot.ownerId,
        hasAccess: (userId) => deps.hasAccess?.(userId) ?? userId === deps.bot.ownerId,
        ...(deps.bot.publicUrl !== undefined && { publicUrl: deps.bot.publicUrl }),
        ...(deps.bot.config !== undefined && { config: deps.bot.config }),
        restart: async (reason, notice = {}) => {
          if (deps.restart === undefined) {
            throw new Error("this switchboard can't be restarted by an extension");
          }
          await deps.restart(name, reason, notice);
        },
        onRestarted: (handler) => {
          loaded.onRestarted = handler;
        },
        reloadConfig: async () => {
          if (deps.reloadConfig === undefined) {
            throw new Error("this switchboard can't reload its config");
          }
          return deps.reloadConfig();
        },
        roles: () => deps.roles?.() ?? [{ name: "front-desk", settings: false }],
      },
      settings: {
        edit: (by, edits) => host.#editSettings(loaded, by, edits),
      },
      get config() {
        return loaded.config;
      },
      onConfigChanged: (handler) => {
        loaded.onConfigChanged = handler;
      },
      log: {
        debug: (event, message, attributes) => log.debug(event, message, attributes),
        info: (event, message, attributes) => log.info(event, message, attributes),
        warn: (event, message, attributes) => log.warn(event, message, attributes),
      },
      get storage(): ExtensionStorage {
        loaded.storage ??= new KvStorage(host.dataPath(name, "storage.sqlite"));
        return loaded.storage;
      },
      dataPath: (file) => host.dataPath(name, file),
      handoff: {
        read: () => (deps.storeFile === undefined ? undefined : readHandoff(deps.storeFile, name)),
        remove: () => {
          if (deps.storeFile !== undefined) {
            removeHandoff(deps.storeFile, name);
          }
        },
      },
      events: { source: (definition) => host.#source(name, definition) },
      endpoints: {
        register: (definition) => {
          if (!definition.path.startsWith("/") || definition.path.includes("..")) {
            throw new Error(`${name}: an endpoint's path starts with / (${definition.path})`);
          }
          // teleclaude's own paths (/_tc/, /health) are refused (http-routes.ts).
          const reserved = routeProblem(definition.path, { extension: name });
          if (reserved !== undefined) {
            throw new Error(`${name}: ${reserved}`);
          }
          unique(this.#endpoints, definition.path, "endpoint");
          this.#endpoints.set(definition.path, { extension: name, definition });
        },
      },
      appRoutes: {
        register: (definition) => {
          if (!EXTENSION_NAME.test(definition.type)) {
            throw new Error(`${name}: ${definition.type} is not a route type name`);
          }
          if (definition.type === APP_METHOD_ROUTE_TYPE) {
            throw new Error(`${name}: the app route type ${APP_METHOD_ROUTE_TYPE} is the core's`);
          }
          unique(this.#routeTypes, definition.type, "app route type");
          this.#routeTypes.set(definition.type, { extension: name, definition });
        },
      },
      apps: {
        pages: {
          register: (definition) => {
            if (!/^[a-z0-9-]+(?:\/[a-z0-9-]+)*$/.test(definition.path)) {
              throw new Error(`${name}: ${definition.path} is not an app page's path`);
            }
            const key = `${name}/${definition.path}`;
            unique(this.#pages, key, "app page");
            this.#pages.set(key, { extension: name, definition });
          },
        },
        push: (appId, event) => {
          deps.apps?.()?.push(appId, event);
        },
        notify: async (target, text) => {
          const apps = deps.apps?.();
          if (apps === undefined) {
            throw new Error("the bot has no Mini Apps");
          }
          await apps.notify(target, text);
        },
        get: (appId) => deps.apps?.()?.get(appId),
        canOpen: async (appId, userId) => (await deps.apps?.()?.canOpen(appId, userId)) ?? false,
        directLink: (appId, param) => deps.apps?.()?.directLink(appId, param),
        list: () => deps.apps?.()?.list?.() ?? [],
        uploadMaxBytes: () => deps.uploadMaxBytes?.() ?? DEFAULT_UPLOAD_MAX_BYTES,
        methods: {
          register: (method, handler) => {
            if (!APP_METHOD_NAME.test(method)) {
              throw new Error(`${name}: ${method} is not an app method's name (a-z, 0-9 and -)`);
            }
            unique(loaded.appMethods, method, "app method");
            loaded.appMethods.set(method, handler);
          },
        },
        requests: {
          open: (call) => {
            const requests = deps.apps?.()?.requests;
            if (requests === undefined) {
              throw new Error("the bot has no Mini Apps");
            }
            return requests.open(call);
          },
          answer: (id, answer) => {
            deps.apps?.()?.requests?.answer(id, answer);
          },
        },
        files: {
          write: async (appId, images, keepMs) => {
            const files = deps.apps?.()?.files;
            if (files === undefined) {
              throw new Error("the bot has no Mini Apps");
            }
            return files.write(appId, images, keepMs);
          },
          read: async (appId, resultId, index) =>
            deps.apps?.()?.files?.read(appId, resultId, index),
        },
      },
      sessions: {
        imageResult: async (to, result) => {
          if (deps.imageResult === undefined) {
            throw new Error("this switchboard delivers no model results");
          }
          const call = result.verdict?.call;
          await deps.imageResult(
            { identity: to.identity, files: to.files ?? "contents" },
            {
              type: "image-result",
              job: result.job,
              outcome: result.outcome,
              ...(result.reason !== undefined && { reason: result.reason }),
              ...(result.providerMessage !== undefined && {
                providerMessage: result.providerMessage,
              }),
              ...(result.verdict !== undefined && { for: result.verdict.for }),
              dir: result.dir,
              ...(result.revisedPrompt !== undefined && { revisedPrompt: result.revisedPrompt }),
              ...(result.failures !== undefined &&
                result.failures.length > 0 && { failures: result.failures.map(cleanFailure) }),
              ...(call !== undefined && {
                attribution: call.attribution,
                trigger: call.trigger,
                ...(call.role !== undefined && { asRole: call.role }),
              }),
              at: Date.now(),
            },
            madeImages(result.outcome) ? (result.images ?? []) : [],
          );
        },
      },
      models: {
        call: (request, signal) =>
          deps.callModel?.(request, signal) ??
          Promise.resolve({
            ok: false,
            failure: { kind: "unavailable", message: "no runner makes model calls here" },
          }),
        servers: (capability) => deps.modelServers?.(capability) ?? [],
      },
      metering: {
        images: (call) => {
          try {
            deps.meterImages?.({
              provider: call.provider,
              model: call.model,
              caller: call.caller,
              trigger: call.verdict?.call?.trigger ?? { kind: "unknown" },
              ...(call.size !== undefined && { size: call.size }),
              outcome: call.outcome,
              edit: call.edit,
              images: call.images,
              ...(call.spent !== undefined && { spent: call.spent }),
              ...(call.source !== undefined && {
                source: {
                  ...(typeof call.source.runner === "string" && { runner: call.source.runner }),
                  ...(typeof call.source.plan === "string" && { plan: call.source.plan }),
                },
              }),
            });
          } catch (error) {
            log.warn("metering-failed", "an image call was not counted", {
              error: (error as Error).message,
            });
          }
        },
      },
      forms: {
        register: (definition) => {
          if (!COMMAND_NAME.test(definition.name) || isReservedCommand(definition.name)) {
            throw new Error(`${name}: ${definition.name} can't be a form's name`);
          }
          if (deps.forms === undefined) {
            // A host without forms (tests): opening one says so.
            return {
              open: async () => {
                throw new Error("this switchboard has no forms for extensions");
              },
            };
          }
          return deps.forms(name, definition);
        },
      },
      tools: {
        register: (definition) => {
          if (!TOOL_NAME.test(definition.name)) {
            throw new Error(`${name}: ${definition.name} is not a tool name (a-z, 0-9 and _)`);
          }
          unique(loaded.tools, definition.name, "tool");
          loaded.tools.set(definition.name, definition);
        },
      },
      skills: { add: (markdown) => void loaded.skills.push(markdown) },
      commands: {
        telegram: (definition) => {
          if (!COMMAND_NAME.test(definition.name) || isReservedCommand(definition.name)) {
            throw new Error(`${name}: /${definition.name} can't be an extension's command`);
          }
          const taken = this.telegramCommands().find((c) => c.name === definition.name);
          if (taken !== undefined) {
            throw new Error(`${name}: /${definition.name} is ${taken.extension}'s already`);
          }
          loaded.telegramCommands.set(definition.name, definition);
        },
        session: (definition) => {
          if (!COMMAND_NAME.test(definition.name)) {
            throw new Error(`${name}: ${definition.name} is not a command name`);
          }
          unique(loaded.sessionCommands, definition.name, "session command");
          loaded.sessionCommands.set(definition.name, definition);
        },
      },
      buttons: {
        callback: (text, data) => {
          const full = `${EXTENSION_BUTTON_PREFIX}${name}:${data}`;
          if (Buffer.byteLength(full) > MAX_CALLBACK_DATA) {
            throw new Error(`${name}: a button's data is too long (${full.length} > 64 bytes)`);
          }
          return { text, data };
        },
        url: (text, url) => ({ text, url }),
        onPress: (handler) => {
          loaded.onPress = handler;
        },
      },
      telegram: {
        send: (chatId, text, options = {}) =>
          deps.telegram.send(chatId, text, { ...options, ...withButtons(name, options) }),
        owner: (text, options = {}) =>
          deps.telegram.send(deps.bot.ownerId, text, { ...options, ...withButtons(name, options) }),
        ownerFile: async (file, caption) => {
          if (deps.telegram.sendFile === undefined) {
            throw new Error("this bot can't send files to extensions' owners");
          }
          return deps.telegram.sendFile(deps.bot.ownerId, file, caption);
        },
        takeOwnerDocument: (claim) => host.#claim(name, claim),
        member: async (chatId, userId) => {
          if (deps.telegram.member === undefined) {
            throw new Error("this bot can't look up group members for extensions");
          }
          return deps.telegram.member(chatId, userId);
        },
        edit: async (chatId, messageId, text, options = {}) => {
          if (deps.telegram.edit === undefined) {
            throw new Error("this bot can't edit extensions' messages");
          }
          await deps.telegram.edit(chatId, messageId, text, {
            ...(options.format !== undefined && { format: options.format }),
            buttons: prefixed(name, options.buttons ?? []),
          });
        },
      },
      links: {
        secret: async (link, received) => {
          if (deps.secretLink === undefined) {
            throw new Error(
              "this bot has no one-shot links (they need apps.public-url: docs/one-shot-links.md)",
            );
          }
          // Only a file in the bot's own secrets folder: never a path of the extension's choosing.
          if (!SECRET_NAME.test(link.target)) {
            throw new Error("a secret link's target is a plain file name");
          }
          const outcome = await deps.secretLink(
            {
              kind: "secret",
              label: link.label,
              target: link.target,
              ...(link.userId !== undefined && { userId: link.userId }),
              ...(link.chatId !== undefined && { chatId: link.chatId }),
              ...(link.threadId !== undefined && { threadId: link.threadId }),
              ...(link.text !== undefined && { text: link.text }),
              ...(link.expiresMs !== undefined && { expiresMs: link.expiresMs }),
            },
            link.identity,
            received,
          );
          return { summary: outcome.summary, expiresAt: outcome.expiresAt };
        },
      },
      status: (report) => {
        loaded.status = report;
      },
      caps: {
        check: (call) => checkCaps(deps.capChecks ?? [], call),
      },
      methods: {
        register: (method, handler) => {
          if (!CHANNEL_NAME.test(method)) {
            throw new Error(`${name}: ${method} is not a method name (a-z, 0-9 and -)`);
          }
          unique(loaded.methods, method, "method");
          loaded.methods.set(method, handler);
        },
      },
      on: (event, handler) => {
        if (!CHANNEL_NAME.test(event)) {
          throw new Error(`${name}: ${event} is not an event name (a-z, 0-9 and -)`);
        }
        loaded.listeners.set(event, [...(loaded.listeners.get(event) ?? []), handler]);
      },
      runners: {
        list: () => deps.runners?.()?.peers(name) ?? [],
        call: async (runner, method, input, options) => {
          const channel = deps.runners?.();
          if (channel === undefined) {
            throw new ChannelError("no-part", "no runner is attached");
          }
          if (!CHANNEL_NAME.test(method)) {
            throw new ChannelError("unknown-method", `${method} is not a method name`);
          }
          return channel.call(name, runner, method, input, options);
        },
        emit: (event, data, to) => {
          if (!CHANNEL_NAME.test(event)) {
            throw new Error(`${name}: ${event} is not an event name (a-z, 0-9 and -)`);
          }
          deps.runners?.()?.emit(name, event, data, to);
        },
      },
      observe: {
        on: (handler) => {
          loaded.observers.push(handler);
        },
      },
      screen: {
        covers: (handler) => {
          host.#claimScreener(loaded);
          loaded.screenCovers = handler;
        },
        on: (handler) => {
          host.#claimScreener(loaded);
          loaded.screener = handler;
        },
        onLabel: (handler) => {
          host.#claimScreener(loaded);
          loaded.screenLabel = handler;
        },
        mark: (target, mark) => {
          if (host.#screener() !== loaded) {
            throw new Error(`${name} is not the bot's screener`);
          }
          const parsed = parseScreenMark(mark);
          if (
            parsed === undefined ||
            !Number.isSafeInteger(target.chatId) ||
            !Number.isSafeInteger(target.messageId)
          ) {
            throw new Error("a screening mark needs a chat, a message and a valid mark");
          }
          return deps.screenMark?.(target, parsed) ?? { found: false };
        },
      },
      moderation: {
        rights: async (chatId, options) => {
          if (host.#screener() !== loaded) {
            throw new Error(`${name} is not the bot's screener`);
          }
          if (deps.moderation === undefined) {
            throw new Error("this bot can't tell extensions its rights");
          }
          return deps.moderation.rights(chatId, options);
        },
        act: async (press, action) => {
          if (host.#screener() !== loaded) {
            throw new Error(`${name} is not the bot's screener`);
          }
          if (host.#presses.get(press) !== name) {
            throw new Error("an action needs the press being handled");
          }
          if (deps.moderation === undefined) {
            throw new Error("this bot can't act on spam for extensions");
          }
          return deps.moderation.act(name, press, action);
        },
      },
      envoy: {
        status: async () => {
          if (host.#screener() !== loaded) {
            throw new Error(`${name} is not the bot's screener`);
          }
          return deps.envoy === undefined ? { linked: false } : deps.envoy.status();
        },
        // Not async: the press is checked and taken now, while it is being handled; the answer
        // may come later.
        peerAction: (press, action) => {
          if (host.#screener() !== loaded) {
            return Promise.reject(new Error(`${name} is not the bot's screener`));
          }
          const record = host.#pressRecords.get(press);
          if (host.#presses.get(press) !== name || record === undefined) {
            return Promise.reject(new Error("a block and report needs the press being handled"));
          }
          if (record.used) {
            return Promise.resolve({
              status: "refused",
              summary: "this press was answered already",
            } satisfies EnvoyPeerOutcome);
          }
          record.used = true;
          if (deps.envoy === undefined) {
            return Promise.reject(new Error("this bot can't block or report for extensions"));
          }
          const { used: _used, ...taken } = record;
          return deps.envoy.peerAction(name, taken, action);
        },
        autoBlock: (action) => {
          if (host.#screener() !== loaded) {
            return Promise.reject(new Error(`${name} is not the bot's screener`));
          }
          if (deps.envoy?.auto === undefined) {
            return Promise.reject(new Error("this bot can't block or report for extensions"));
          }
          return deps.envoy.auto(name, action);
        },
        // The call being handled, as the core recorded it: one of this extension's tools, called
        // by a session holding the secretary role.
        sessionAction: (caller, action) => {
          const call = host.#calls.get(caller);
          if (call === undefined || call.extension !== name) {
            return Promise.reject(
              new Error("a report and block needs the tool call being handled"),
            );
          }
          if (!call.secretary) {
            return Promise.reject(
              new Error("only a session holding the secretary role reports and blocks"),
            );
          }
          if (deps.envoy?.session === undefined) {
            return Promise.reject(new Error("this bot can't block or report for extensions"));
          }
          return deps.envoy.session(
            name,
            { identity: call.identity, ...(call.name !== undefined && { name: call.name }) },
            action,
          );
        },
      },
      metrics: {
        counter: (definition) => {
          const counter = host.#metric(name, definition, "counter");
          return {
            add: (value = 1, attributes = {}) =>
              (counter as Counter | undefined)?.add(
                value,
                boundedAttributes(definition, attributes),
              ),
          } satisfies ExtensionCounter;
        },
        histogram: (definition) => {
          const histogram = host.#metric(name, definition, "histogram");
          return {
            record: (value, attributes = {}) =>
              (histogram as Histogram | undefined)?.record(
                value,
                boundedAttributes(definition, attributes),
              ),
          } satisfies ExtensionHistogram;
        },
      },
      trace: {
        span: (spanName, attributes, fn) => {
          const tracer = deps.telemetry?.tracer;
          if (tracer === undefined) {
            return fn();
          }
          const span = tracer.start(`${name} ${spanName}`, {
            attributes: { ...attributes, "teleclaude.extension": name },
          });
          try {
            return tracer.run(span, fn);
          } catch (error) {
            span.fail((error as Error).message);
            throw error;
          } finally {
            span.end();
          }
        },
      },
      history: {
        messages: (query) => readHistory(deps, query),
        sessionMessages: (query) => readSessionHistory(deps, query),
        secretaryMessages: (query) => readSecretaryHistory(deps, query),
        transcription: async () => (await deps.transcription?.()) ?? "not-configured",
        transcribe: async (chatId, messageId) => {
          if (deps.transcribe === undefined) {
            throw new Error("this switchboard does not transcribe");
          }
          return deps.transcribe(chatId, messageId);
        },
        transcribeSecretary: async (chatId, messageId) => {
          if (deps.transcribeSecretary === undefined) {
            throw new Error("this switchboard does not transcribe secretary chats' notes");
          }
          return deps.transcribeSecretary(chatId, messageId);
        },
      },
      permissions: {
        check: async (request) => {
          if (deps.permissions === undefined) {
            throw new Error("this switchboard checks no permissions");
          }
          return deps.permissions(name, checkPermissionRequest(request));
        },
        whom: (attribution) => deps.whom?.(attribution),
      },
      helpers: {
        ask: async (request) => {
          if (deps.ask === undefined) {
            throw new Error("this switchboard has no helpers to ask");
          }
          if (
            request.timeoutMs !== undefined &&
            (!Number.isFinite(request.timeoutMs) ||
              request.timeoutMs < 1000 ||
              request.timeoutMs > MAX_CHANNEL_TIMEOUT_MS)
          ) {
            throw new Error(`timeoutMs must be 1000 to ${MAX_CHANNEL_TIMEOUT_MS}`);
          }
          return deps.ask(name, request);
        },
      },
    };
  }

  /** One screener per bot: a second extension registering one is refused (it fails to start). */
  #claimScreener(loaded: Loaded): void {
    for (const other of this.#loaded.values()) {
      if (
        other !== loaded &&
        other.error === undefined &&
        (other.screener !== undefined ||
          other.screenCovers !== undefined ||
          other.screenLabel !== undefined)
      ) {
        throw new Error(
          `${loaded.name} registers a screener, but ${other.name} screens this bot's messages already (one screener per bot)`,
        );
      }
    }
  }

  /** The extension that screens, when one does and is on. */
  #screener(): Loaded | undefined {
    for (const loaded of this.#loaded.values()) {
      if (loaded.error === undefined && loaded.screener !== undefined) {
        return loaded;
      }
    }
    return undefined;
  }

  /** An extension's metric: named under `teleclaude.<extension>.`, defined once. */
  #metric(
    extension: string,
    definition: MetricDefinition & { buckets?: readonly number[] },
    kind: "counter" | "histogram",
  ): Counter | Histogram | undefined {
    const prefix = `teleclaude.${extension}.`;
    if (!definition.name.startsWith(prefix) || !/^[a-z0-9_.]+$/.test(definition.name)) {
      throw new Error(`${extension}: a metric's name is ${prefix}<a-z, 0-9, _ and .>`);
    }
    const registry = this.#deps.telemetry?.registry;
    if (registry === undefined) {
      return undefined;
    }
    const known = this.#metrics.get(definition.name);
    if (known !== undefined) {
      if (known.kind !== kind) {
        throw new Error(`${extension}: ${definition.name} is a ${known.kind} already`);
      }
      return known;
    }
    const spec = {
      name: definition.name,
      description: definition.description,
      ...(definition.unit !== undefined && { unit: definition.unit }),
    };
    const made =
      kind === "counter"
        ? registry.counter(spec)
        : registry.histogram(spec, definition.buckets ?? []);
    this.#metrics.set(definition.name, made);
    return made;
  }

  /** Whether an extension screens messages (`sdk.screen`), else nothing is built for it. */
  get screening(): boolean {
    return this.#screener() !== undefined;
  }

  /**
   * Whether the screener covers a place (a chat, or a secretary chat); a throw is logged and
   * counts as not covered.
   */
  screenCovers(place: ScreenPlace): boolean {
    const loaded = this.#screener();
    if (loaded === undefined) {
      return false;
    }
    if (loaded.screenCovers === undefined) {
      return true;
    }
    try {
      return loaded.screenCovers(place) === true;
    } catch (error) {
      this.#deps.events.warn(
        "extension.screen_failed",
        "an extension failed to say what it screens",
        {
          extension: loaded.name,
          error: (error as Error).message,
        },
      );
      return false;
    }
  }

  /**
   * The screener's answer for a message, checked: undefined when it gave none, gave one that
   * isn't a mark, or threw (logged). The message is then unscreened, and never held.
   */
  screen(input: ScreenInput): ScreenAnswer | undefined {
    const loaded = this.#screener();
    if (loaded?.screener === undefined) {
      return undefined;
    }
    let answer: ScreenAnswer | undefined;
    try {
      answer = loaded.screener(input);
    } catch (error) {
      this.#deps.events.warn("extension.screen_failed", "an extension failed to screen a message", {
        extension: loaded.name,
        chat_id: input.message.chatId,
        message_id: input.message.messageId,
        error: (error as Error).message,
      });
      return undefined;
    }
    if (answer === undefined) {
      return undefined;
    }
    const mark = parseScreenMark(answer);
    if (mark === undefined) {
      this.#deps.events.warn(
        "extension.screen_failed",
        "an extension's screening answer is not a mark",
        {
          extension: loaded.name,
          chat_id: input.message.chatId,
          message_id: input.message.messageId,
        },
      );
      return undefined;
    }
    return {
      ...mark,
      ...(answer.hold === true && { hold: true }),
      ...(answer.hold !== true && answer.drop === true && { drop: true }),
    };
  }

  /** Whether the screener takes people's labels through the core (`sdk.screen.onLabel`). */
  get screenTakesLabels(): boolean {
    return this.#screener()?.screenLabel !== undefined;
  }

  /**
   * A person's label of a stored message, for the screener: the mark it answers, checked;
   * undefined when it gave none or threw (logged).
   */
  screenLabel(label: ScreenLabelInput): ScreenMark | undefined {
    const loaded = this.#screener();
    if (loaded?.screenLabel === undefined) {
      return undefined;
    }
    try {
      const answer = loaded.screenLabel(label);
      return answer === undefined ? undefined : parseScreenMark(answer);
    } catch (error) {
      this.#deps.events.warn("extension.screen_failed", "an extension failed to take a label", {
        extension: loaded.name,
        chat_id: label.input.message.chatId,
        message_id: label.input.message.messageId,
        error: (error as Error).message,
      });
      return undefined;
    }
  }

  /** Whether any extension observes what the bot sees (else nothing is built for it). */
  get observed(): boolean {
    for (const loaded of this.#loaded.values()) {
      if (loaded.error === undefined && loaded.observers.length > 0) {
        return true;
      }
    }
    return false;
  }

  /**
   * Tells the extensions that observe what the bot sees (`sdk.observe`) of an
   * event; a handler's throw is logged and goes no further.
   */
  observe(event: ObservedEvent): void {
    for (const loaded of this.#loaded.values()) {
      if (loaded.error !== undefined) {
        continue;
      }
      for (const handler of loaded.observers) {
        try {
          handler(event);
        } catch (error) {
          this.#deps.events.warn(
            "extension.observe_failed",
            "an extension failed to note an event",
            {
              extension: loaded.name,
              event: event.type,
              error: (error as Error).message,
            },
          );
        }
      }
    }
  }

  /**
   * The switchboard parts as the channel reaches them: an extension that is
   * on answers its runner parts' calls and hears their events.
   */
  partsHead(): HeadSide {
    const on = (extension: string): Loaded | undefined => {
      const loaded = this.#loaded.get(extension);
      return loaded?.error === undefined && loaded?.definition !== undefined ? loaded : undefined;
    };
    return {
      has: (extension) => on(extension) !== undefined,
      call: async (extension, method, input, from) => {
        const handler = on(extension)?.methods.get(method);
        if (handler === undefined) {
          throw new ChannelError("unknown-method", `${extension} has no method ${method}`);
        }
        return handler(input, from);
      },
      event: (extension, event, data, from) => {
        for (const handler of on(extension)?.listeners.get(event) ?? []) {
          try {
            handler(data, from);
          } catch (error) {
            this.#deps.events.warn("extension.event_failed", "an extension's event handler threw", {
              extension,
              event,
              error: (error as Error).message,
            });
          }
        }
      },
    };
  }

  /** An extension's file of its own, in the bot's data folder. */
  dataPath(extension: string, file: string): string {
    const dir = path.join(this.#deps.dataDir, `${this.#deps.bot.fileKey}.ext`, extension);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    return path.join(dir, path.basename(file));
  }

  #source(
    extension: string,
    definition: EventSourceDefinition,
  ): {
    emit: (event: SourceEvent) => Promise<void>;
    queue: (target: string) => { queued: number; dropped: number };
  } {
    if (!EXTENSION_NAME.test(definition.name)) {
      throw new Error(`${extension}: ${definition.name} is not an event source name`);
    }
    const sourceName = definition.name;
    if (this.#sources.has(sourceName)) {
      throw new Error(`${extension}: the event source ${sourceName} is taken`);
    }
    this.#sources.add(sourceName);
    // The source's typed data goes flat beside the common fields (which win),
    // so its sessions see the event in its own shape.
    const toItem = (event: SourceEvent): SourceItemEvent => ({
      ...event.data,
      source: sourceName,
      target: event.target,
      at: event.at,
      summary: event.summary,
      ...(event.url !== undefined && { url: event.url }),
      ...(event.fields !== undefined && { fields: event.fields }),
    });
    const fromItem = (item: SourceItemEvent): SourceEvent => {
      const { source: _source, target, at, summary, url, fields, ...data } = item;
      return {
        target,
        at,
        summary,
        ...(typeof url === "string" && { url }),
        ...(fields !== undefined && { fields }),
        ...(Object.keys(data).length > 0 && { data }),
      };
    };
    const routed = (watch: SourceWatch, target: string): RoutedWatch => ({
      ...watch,
      target,
      text: watch.text ?? "{summary}\n{url}",
    });
    const pending = new Map<string, ExtensionButton[][]>();
    this.#deps.router.register<RoutedWatch, SourceItemEvent>({
      name: sourceName,
      watchFor: (target, item) => {
        const watch = definition.watchFor(target, fromItem(item));
        const named = [watch?.session, watch?.role, watch?.identity].filter(
          (name) => name !== undefined,
        ).length;
        if (named > 1 || (watch?.identity !== undefined && watch.route !== "agent")) {
          // A route names a session, a role or an identity, one at most: refused, never guessed.
          this.#deps.events.warn(
            "extension.bad_watch",
            "a watch names more than one of session, role and identity, or an identity off the agent route",
            { extension, source: sourceName },
          );
          return undefined;
        }
        return watch === undefined ? undefined : routed(watch, target);
      },
      values: (item) => ({
        summary: item.summary,
        url: item.url ?? "",
        target: item.target,
        ...Object.fromEntries(
          Object.entries(item.fields ?? {}).map(([key, value]) => [key, String(value)]),
        ),
        ...definition.values?.(fromItem(item)),
      }),
      attributes: (watch, item) => ({
        extension,
        source: sourceName,
        target: item.target,
        route: watch.route,
      }),
      extra: (_watch, item) => pending.get(`${item.target}\u0000${item.at}`),
      parse: (value) => {
        const item = value as Partial<SourceItemEvent> | null;
        return item !== null &&
          typeof item === "object" &&
          item.source === sourceName &&
          typeof item.target === "string" &&
          typeof item.at === "number" &&
          typeof item.summary === "string"
          ? (item as SourceItemEvent)
          : undefined;
      },
    });
    return {
      emit: async (event) => {
        const item = toItem(event);
        const watch = definition.watchFor(event.target, event);
        const key = `${item.target}\u0000${item.at}`;
        if (watch?.route === "deterministic" && definition.buttons !== undefined) {
          const buttons = await definition.buttons(watch, event);
          if (buttons !== undefined) {
            pending.set(key, prefixed(extension, buttons));
          }
        }
        try {
          await this.#deps.router.route(sourceName, event.target, item);
        } finally {
          pending.delete(key);
        }
        this.#followers(sourceName, event);
      },
      queue: (target) =>
        this.#deps.router.queueCounts(sourceName).get(target) ?? { queued: 0, dropped: 0 },
    };
  }

  /**
   * Hands an event source's event to the apps that follow it
   * (docs/design/extensions.md#mini-apps-using-extensions): on their `app`
   * channel, as `source.<name>` with the event's own fields. People outside
   * wrote them: pages show them as text.
   */
  #followers(sourceName: string, event: SourceEvent): void {
    try {
      this.#deps.apps?.()?.follow?.(sourceName, event.target, {
        type: `source.${sourceName}`,
        data: {
          source: sourceName,
          target: event.target,
          at: event.at,
          summary: event.summary,
          ...(event.url !== undefined && { url: event.url }),
          ...(event.fields !== undefined && { fields: event.fields }),
          ...(event.data !== undefined && { data: event.data }),
        },
      });
    } catch (error) {
      this.#deps.events.warn("extension.follow_failed", "an event did not reach its apps", {
        source: sourceName,
        error: (error as Error).message,
      });
    }
  }

  #claim(
    extension: string,
    claim: DocumentClaim,
  ): { document: Promise<TakenDocument | undefined>; cancel: () => void } {
    let settle!: (taken: TakenDocument | undefined, error?: Error) => void;
    const document = new Promise<TakenDocument | undefined>((resolve, reject) => {
      settle = (taken, error) => {
        clearTimeout(pending.timer);
        this.#claims.delete(pending);
        if (error !== undefined) {
          reject(error);
        } else {
          resolve(taken);
        }
      };
    });
    const pending: PendingClaim = {
      extension,
      claim,
      settle: (taken, error) => settle(taken, error),
      timer: setTimeout(() => settle(undefined), claim.timeoutMs),
    };
    pending.timer.unref?.();
    this.#claims.add(pending);
    return { document, cancel: () => settle(undefined) };
  }

  // What the switchboard asks.

  /**
   * Takes a message that an extension is waiting for (takeOwnerDocument): a
   * document from the owner in their private chat. True when taken: the
   * switchboard then neither stores nor routes it. The message is deleted from
   * Telegram first, then its file is read into memory for the extension.
   */
  async takeDocument(message: {
    message_id: number;
    chat: { id: number; type: string };
    from?: { id: number } | undefined;
    caption?: string | undefined;
    document?:
      | { file_id: string; file_name?: string | undefined; file_size?: number | undefined }
      | undefined;
  }): Promise<boolean> {
    if (
      this.#claims.size === 0 ||
      message.document === undefined ||
      message.chat.type !== "private" ||
      message.from?.id !== this.#deps.bot.ownerId
    ) {
      return false;
    }
    const document = message.document;
    const pending = [...this.#claims].find((claim) => claim.claim.accepts(document.file_name));
    if (pending === undefined) {
      return false;
    }
    let deleted = false;
    try {
      if (this.#deps.telegram.deleteMessage === undefined) {
        throw new Error("no way to delete messages");
      }
      await this.#deps.telegram.deleteMessage(message.chat.id, message.message_id);
      deleted = true;
    } catch (error) {
      this.#deps.events.warn(
        "extension.document_not_deleted",
        "couldn't delete a claimed document",
        {
          extension: pending.extension,
          error: (error as Error).message,
        },
      );
    }
    if (document.file_size !== undefined && document.file_size > pending.claim.maxBytes) {
      pending.settle(
        undefined,
        new Error(`the file is larger than ${pending.claim.maxBytes} bytes`),
      );
      return true;
    }
    try {
      if (this.#deps.telegram.download === undefined) {
        throw new Error("no way to download files");
      }
      const bytes = await this.#deps.telegram.download(document.file_id);
      if (bytes.length > pending.claim.maxBytes) {
        throw new Error(`the file is larger than ${pending.claim.maxBytes} bytes`);
      }
      pending.settle({
        bytes,
        ...(document.file_name !== undefined && { fileName: document.file_name }),
        ...(message.caption !== undefined && { caption: message.caption }),
        deleted,
      });
    } catch (error) {
      pending.settle(undefined, error as Error);
    }
    return true;
  }

  /** The endpoint at a path under the base path, if an extension declared one. */
  endpoint(subPath: string): EndpointDefinition | undefined {
    const exact = this.#endpoints.get(subPath)?.definition;
    if (exact !== undefined) {
      return exact;
    }
    // One plain segment under an endpoint that takes them (`under`): no dots, slashes or escapes.
    const match = /^(\/.+)\/([A-Za-z0-9_-]{1,100})$/.exec(subPath);
    const parent = match?.[1] === undefined ? undefined : this.#endpoints.get(match[1])?.definition;
    return parent?.under === true ? parent : undefined;
  }

  /** An app route type, if an extension registered it (or the core's `method`). */
  appRouteType(type: string): AppRouteTypeDefinition | undefined {
    return type === APP_METHOD_ROUTE_TYPE
      ? this.#methodRouteType
      : this.#routeTypes.get(type)?.definition;
  }

  /** The route types extensions registered, and the core's `method`, for checking app manifests. */
  appRouteTypes(): ReadonlyMap<string, AppRouteTypeDefinition> {
    return new Map([
      [APP_METHOD_ROUTE_TYPE, this.#methodRouteType],
      ...[...this.#routeTypes].map(
        ([type, { definition }]) => [type, definition] as [string, AppRouteTypeDefinition],
      ),
    ]);
  }

  /**
   * The core's `method` route type (docs/design/extensions.md#mini-apps-using-extensions):
   * an app's route that calls a method an extension registered for apps
   * (`sdk.apps.methods`). Its input is the POST's JSON body, or the GET's query
   * (each name once, as a string); its answer is what the method returns.
   */
  readonly #methodRouteType: AppRouteTypeDefinition = {
    type: APP_METHOD_ROUTE_TYPE,
    methods: ["POST", "GET"],
    check: (params) => {
      const problems: string[] = [];
      for (const key of Object.keys(params)) {
        if (key !== "extension" && key !== "method") {
          problems.push(`unknown ${key} (type, extension, method)`);
        }
      }
      if (typeof params.extension !== "string" || !EXTENSION_NAME.test(params.extension)) {
        problems.push("extension must name an extension");
      }
      if (typeof params.method !== "string" || !APP_METHOD_NAME.test(params.method)) {
        problems.push("method must name one of its app methods (a-z, 0-9 and -)");
      }
      return problems;
    },
    handle: async (request) => {
      const extension = String(request.route.params.extension);
      const method = String(request.route.params.method);
      const loaded = this.#loaded.get(extension);
      const unavailable = (message: string): AppRouteAnswer => ({
        status: 503,
        json: { error: { code: "unavailable", message } },
      });
      if (loaded === undefined || loaded.error !== undefined || loaded.definition === undefined) {
        return unavailable(`the ${extension} extension is off on this bot`);
      }
      const handler = loaded.appMethods.get(method);
      if (handler === undefined) {
        return {
          status: 404,
          json: {
            error: { code: "not_found", message: `${extension} has no app method ${method}` },
          },
        };
      }
      if (request.path.length > 0) {
        return {
          status: 404,
          json: { error: { code: "not_found", message: `${request.route.name} takes no path` } },
        };
      }
      const input =
        request.method === "GET" ? Object.fromEntries(request.query.entries()) : request.body;
      const result = await handler(input, {
        app: request.app,
        ...(request.person !== undefined && { person: request.person }),
      });
      return { status: 200, json: result ?? null };
    },
  };

  /**
   * The route types app manifests may name: those registered, and those of
   * bundled extensions that are off on this bot (their params unchecked;
   * their routes answer 503), so an app keeps loading on any bot.
   */
  knownRouteTypes(): ReadonlyMap<
    string,
    Pick<AppRouteTypeDefinition, "methods" | "check"> & { off?: string }
  > {
    const known = new Map<
      string,
      Pick<AppRouteTypeDefinition, "methods" | "check"> & { off?: string }
    >();
    for (const [extension, manifest] of this.#deps.bundled ?? []) {
      for (const [type, declared] of Object.entries(manifest.routeTypes ?? {})) {
        known.set(type, {
          ...(declared.methods !== undefined && { methods: declared.methods }),
          check: () => [],
          off: extension,
        });
      }
    }
    for (const [type, definition] of this.appRouteTypes()) {
      known.set(type, definition);
    }
    return known;
  }

  /** An extension's app page (`_tc/<extension>/<path>`), if it registered one. */
  appPage(extension: string, pagePath: string): AppPageDefinition | undefined {
    return this.#pages.get(`${extension}/${pagePath}`)?.definition;
  }

  /**
   * An extension's settings edit (`sdk.settings.edit`): who asks may (a
   * session holding a settings role, or the owner's own action), each path is
   * its own section's or a core key its `coreSettings` names, and the result
   * must load (the config's parser, and the extension's parser for its new
   * section) before anything is written; then the config is reloaded.
   */
  async #editSettings(
    loaded: Loaded,
    by: Caller | "owner",
    edits: readonly SettingEdit[],
  ): Promise<SettingsEditOutcome> {
    const name = loaded.name;
    if (by !== "owner" && by.settings !== true) {
      throw new SettingsRefusal(
        `${by.name ?? "this session"} may not edit the bot's settings: none of its roles has settings: true`,
      );
    }
    const editor = this.#deps.editSettings;
    if (editor === undefined) {
      throw new SettingsRefusal(
        "this bot's settings can't be edited here (a bot from managed-bots.yaml has no section to edit)",
      );
    }
    if (edits.length === 0) {
      throw new SettingsRefusal("no edits");
    }
    // The extension's own section is where the bot has it (`extensions.<name>`, or an older key).
    const where = loaded.section?.where ?? "";
    const own =
      where !== "" && !where.endsWith(`.extensions.${name}`) && where.endsWith(`.${name}`)
        ? [name]
        : ["extensions", name];
    const patterns = loaded.definition?.coreSettings ?? [];
    const resolved: BotSettingEdit[] = edits.map((edit) => {
      const keys = [...edit.path];
      if (keys.length === 0 || keys.some((key) => typeof key !== "string" || key === "")) {
        throw new SettingsRefusal("an edit's path is a list of keys");
      }
      if ((edit.scope ?? "own") === "core") {
        // Where extensions load from names code the switchboard runs: the owner's word alone.
        if (keys[0] === "extension-paths") {
          throw new SettingsRefusal(
            "extension-paths is the owner's alone: it is edited in the config file, never through an extension",
          );
        }
        if (!patterns.some((pattern) => settingPatternCovers(pattern, keys))) {
          throw new SettingsRefusal(
            `${name} may not edit ${keys.join(".")} (its core settings: ${patterns.join(", ") || "none"})`,
          );
        }
        return { ...edit, path: keys };
      }
      return { ...edit, path: [...own, ...keys] };
    });
    const definition = loaded.definition;
    let written: SettingsWritten;
    try {
      written = await editor(resolved, (bot) => {
        // The extension's own parser has the last word on its section.
        const section = bot.extensions?.find((entry) => entry.name === name);
        if (section !== undefined && definition !== undefined) {
          try {
            parseSection(definition, section);
          } catch (error) {
            throw new Error(`${section.where}: ${(error as Error).message}`);
          }
        }
      });
    } catch (error) {
      throw new SettingsRefusal((error as Error).message);
    }
    this.#deps.events.info("extension.settings_edited", "an extension edited the bot's settings", {
      extension: name,
      by: by === "owner" ? "the owner" : (by.name ?? by.identity),
      keys: resolved.map((edit) => edit.path.join(".")).join(", "),
      files: written.files.length,
    });
    const reload: ReloadOutcome =
      this.#deps.reloadConfig === undefined
        ? {
            unchanged: false,
            applied: [],
            restart: ["the config (this switchboard can't reload it)"],
          }
        : await this.#deps.reloadConfig();
    return { files: written.files, backups: written.backups, reload };
  }

  /** Whether a tool (by its full name) edits settings: only for a settings role. */
  settingsTool(fullName: string): boolean {
    return this.#toolNamed(fullName)?.tool.settings === true;
  }

  /** Whether a tool (by its full name) acts for the owner: only for the owner's own sessions. */
  ownerTool(fullName: string): boolean {
    return this.#toolNamed(fullName)?.tool.owner === true;
  }

  /** Whether a tool (by its full name) is the secretary role's: only for sessions holding it. */
  secretaryTool(fullName: string): boolean {
    return this.#toolNamed(fullName)?.tool.secretary === true;
  }

  /** Whether a tool (by its full name) is for sandbox sessions too (`sandbox: true`). */
  sandboxTool(fullName: string): boolean {
    return this.#toolNamed(fullName)?.tool.sandbox === true;
  }

  #toolNamed(fullName: string): { loaded: Loaded; tool: ToolDefinition } | undefined {
    for (const loaded of this.#loaded.values()) {
      const prefix = `${loaded.name.replaceAll("-", "_")}_`;
      const tool = fullName.startsWith(prefix)
        ? loaded.tools.get(fullName.slice(prefix.length))
        : undefined;
      if (tool !== undefined) {
        return { loaded, tool };
      }
    }
    return undefined;
  }

  /** The tools for the sessions, by their full names. */
  tools(): HostedTool[] {
    return [...this.#loaded.values()].flatMap((loaded) =>
      [...loaded.tools.values()].map((tool) => ({
        name: `${loaded.name.replaceAll("-", "_")}_${tool.name}`,
        extension: loaded.name,
        description: tool.description,
        inputSchema: tool.inputSchema ?? { type: "object" },
        ...(tool.files !== undefined && tool.files.length > 0 && { files: [...tool.files] }),
      })),
    );
  }

  /** Runs a tool by its full name for a session; a throw becomes an error result. */
  async callTool(fullName: string, input: unknown, caller: Caller): Promise<ToolResult> {
    const found = this.#toolNamed(fullName);
    if (found !== undefined) {
      const { loaded, tool } = found;
      if (tool.owner === true && caller.owner !== true) {
        return { text: `${fullName} acts for the owner: ${OWNER_ONLY}`, error: true };
      }
      if (tool.settings === true && caller.settings !== true) {
        return {
          text: `${fullName} edits the bot's settings: only for sessions holding a role with settings: true`,
          error: true,
        };
      }
      if (tool.secretary === true && caller.secretary !== true) {
        return {
          text: `${fullName} is the secretary role's: only for a session holding it`,
          error: true,
        };
      }
      this.#calls.set(caller, {
        extension: loaded.name,
        identity: caller.identity,
        ...(caller.name !== undefined && { name: caller.name }),
        secretary: caller.secretary === true,
      });
      try {
        return await tool.handle(input, caller);
      } catch (error) {
        this.#deps.events.warn("extension.tool_failed", "an extension's tool failed", {
          extension: loaded.name,
          tool: tool.name,
          error: (error as Error).message,
        });
        return { text: `${fullName} failed: ${(error as Error).message}`, error: true };
      } finally {
        this.#calls.delete(caller);
      }
    }
    return { text: `no extension tool ${fullName} on this bot`, error: true };
  }

  /** The text of the sessions' `teleclaude:extensions` skill: each extension's part. */
  skill(): string {
    const parts = [...this.#loaded.values()]
      .filter((loaded) => loaded.skills.length > 0)
      .map((loaded) => `## ${loaded.name}\n\n${loaded.skills.join("\n\n")}`);
    return parts.join("\n\n");
  }

  /** The Telegram commands extensions added. */
  telegramCommands(): HostedCommand[] {
    return [...this.#loaded.values()].flatMap((loaded) =>
      [...loaded.telegramCommands.values()].map((command) => ({
        name: command.name,
        extension: loaded.name,
        description: command.description,
        access: command.access ?? "access",
      })),
    );
  }

  /** Runs an extension's Telegram command; undefined when none has that name. */
  async runTelegramCommand(
    name: string,
    run: TelegramCommandRun,
  ): Promise<{ answer: string | undefined } | undefined> {
    for (const loaded of this.#loaded.values()) {
      const command = loaded.telegramCommands.get(name);
      if (command === undefined) {
        continue;
      }
      try {
        return { answer: await command.handle(run) };
      } catch (error) {
        this.#deps.events.warn("extension.command_failed", "an extension's command failed", {
          extension: loaded.name,
          command: name,
          error: (error as Error).message,
        });
        return { answer: `/${name} failed.` };
      }
    }
    return undefined;
  }

  /** `/teleclaude <extension> [<command> [args]]` from a session: its answer, or help. */
  async runSessionCommand(extension: string, line: string, caller: Caller): Promise<string> {
    const loaded = this.#loaded.get(extension);
    if (loaded === undefined) {
      return `No extension ${extension} on this bot.`;
    }
    if (loaded.error !== undefined) {
      return `${extension} is off: ${loaded.error}`;
    }
    const [command = "", ...rest] = line.trim().split(/\s+/);
    const definition = loaded.sessionCommands.get(command);
    if (definition?.owner === true && caller.owner !== true) {
      return `${extension} ${command} acts for the owner: ${OWNER_ONLY}.`;
    }
    if (definition === undefined) {
      const known = [...loaded.sessionCommands.values()]
        .filter((c) => c.owner !== true || caller.owner === true)
        .map((c) => `/teleclaude ${extension} ${c.name}: ${c.description}`);
      return known.length === 0
        ? `${extension} has no session commands.`
        : [`${extension}${command === "" ? "" : ` has no command ${command}`}:`, ...known].join(
            "\n",
          );
    }
    try {
      return await definition.handle(rest.join(" "), caller);
    } catch (error) {
      return `${extension} ${command} failed: ${(error as Error).message}`;
    }
  }

  /** A press of an extension's button: handled (true), or not one of theirs. */
  async onPress(
    data: string,
    press: Omit<ButtonPress, "data">,
    answer: (text?: string, alert?: boolean) => Promise<void>,
    /** Sends a message only the presser sees (before the press is answered). */
    ephemeral?: (text: string, keyboard: InlineKeyboard | undefined) => Promise<void>,
    /**
     * Edits the message whose button was pressed (`ButtonAnswer.edit`): its
     * text (none keeps it) and its buttons (an empty keyboard removes them).
     */
    edit?: (change: PressedMessageEdit) => Promise<void>,
    /** The press's callback query id: the core's record of it (`sdk.envoy.peerAction`). */
    callbackId?: string,
  ): Promise<boolean> {
    if (!data.startsWith(EXTENSION_BUTTON_PREFIX)) {
      return false;
    }
    const rest = data.slice(EXTENSION_BUTTON_PREFIX.length);
    const colon = rest.indexOf(":");
    const loaded = colon < 0 ? undefined : this.#loaded.get(rest.slice(0, colon));
    if (loaded?.onPress === undefined) {
      await answer();
      return true;
    }
    const pressed: ButtonPress = { ...press, user: { ...press.user }, data: rest.slice(colon + 1) };
    this.#presses.set(pressed, loaded.name);
    if (callbackId !== undefined) {
      this.#pressRecords.set(pressed, {
        id: callbackId,
        userId: press.user.id,
        at: (this.#deps.now ?? Date.now)(),
        used: false,
      });
    }
    try {
      let result: ButtonAnswer | undefined;
      try {
        result = await loaded.onPress(pressed);
      } finally {
        // An action is asked while the press is handled, not later.
        this.#presses.delete(pressed);
        this.#pressRecords.delete(pressed);
      }
      if (result?.ephemeral !== undefined && ephemeral !== undefined) {
        const { text, buttons } = result.ephemeral;
        await ephemeral(
          text,
          buttons === undefined ? undefined : extensionKeyboard(prefixed(loaded.name, buttons)),
        );
      }
      if (result?.edit !== undefined) {
        await this.#editPressed(loaded.name, result.edit, edit);
      }
      await answer(result?.toast, result?.alert);
    } catch (error) {
      this.#deps.events.warn("extension.press_failed", "an extension's button press failed", {
        extension: loaded.name,
        error: (error as Error).message,
      });
      await answer();
    }
    return true;
  }

  /** A press's `edit` of its own message: done, or logged when it can't be (the toast still goes). */
  async #editPressed(
    extension: string,
    change: ButtonEdit,
    edit: ((change: PressedMessageEdit) => Promise<void>) | undefined,
  ): Promise<void> {
    if (edit === undefined) {
      this.#deps.events.warn(
        "extension.press_edit_failed",
        "an extension's pressed message could not be edited",
        { extension, error: "this bot can't edit pressed messages" },
      );
      return;
    }
    try {
      await edit({
        ...(change.text !== undefined && { text: change.text }),
        ...(change.format !== undefined && { format: change.format }),
        keyboard: extensionKeyboard(prefixed(extension, change.buttons ?? [])),
      });
    } catch (error) {
      this.#deps.events.warn(
        "extension.press_edit_failed",
        "an extension's pressed message could not be edited",
        { extension, error: (error as Error).message },
      );
    }
  }

  /** Status lines: each extension, on or why off, with its own lines. */
  describe(): string[] {
    return [...this.#loaded.values()].flatMap((loaded) => {
      if (loaded.error !== undefined) {
        return [`extension ${loaded.name}: off (${loaded.error})`];
      }
      const status = this.#statusOf(loaded);
      const head = `extension ${loaded.name}: ${status.ok ? "on" : `on, failing: ${status.problem ?? "unknown"}`}`;
      return [head, ...(status.lines ?? []).map((line) => `  ${line}`)];
    });
  }

  /**
   * What the extensions do with history imported into secretary mode's record
   * (their status's `imports`), for `/backfill`: what follows an import, and
   * how that work stands now.
   */
  importFollowUps(): { follows: string[]; progress: string[] } {
    const follows: string[] = [];
    const progress: string[] = [];
    for (const loaded of this.#loaded.values()) {
      if (loaded.error !== undefined || loaded.status === undefined) {
        continue;
      }
      const imports = this.#statusOf(loaded).imports;
      if (typeof imports?.follows === "string") {
        follows.push(imports.follows);
      }
      if (typeof imports?.progress === "string") {
        progress.push(imports.progress);
      }
    }
    return { follows, progress };
  }

  /** Each extension's health, for doctor. */
  health(): { extension: string; ok: boolean; message: string }[] {
    return [...this.#loaded.values()].map((loaded) => {
      if (loaded.error !== undefined) {
        return { extension: loaded.name, ok: false, message: `off: ${loaded.error}` };
      }
      const status = this.#statusOf(loaded);
      return {
        extension: loaded.name,
        ok: status.ok,
        message: status.ok ? "on" : (status.problem ?? "failing"),
      };
    });
  }

  #statusOf(loaded: Loaded): ExtensionStatus {
    try {
      return loaded.status?.() ?? { ok: true };
    } catch (error) {
      return { ok: false, problem: `its status failed: ${(error as Error).message}` };
    }
  }
}

/** An extension's buttons with its callback data prefixed, so presses come back to it. */
function prefixed(extension: string, rows: ExtensionButton[][]): ExtensionButton[][] {
  return rows.map((row) =>
    row.map((button) =>
      "data" in button
        ? { text: button.text, data: `${EXTENSION_BUTTON_PREFIX}${extension}:${button.data}` }
        : button,
    ),
  );
}

/**
 * `sdk.history.messages`: the store's rows as extensions see them, without
 * strangers' messages (as `observe` never reports them).
 */
/**
 * An extension metric's attributes, bounded by its definition: an undeclared attribute is
 * dropped, a value the definition doesn't list counts as `other`.
 */
export function boundedAttributes(
  definition: MetricDefinition,
  attributes: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(attributes)) {
    const allowed = definition.attributes?.[key];
    if (allowed === undefined) {
      continue;
    }
    out[key] = allowed.includes(value) ? value : "other";
  }
  return out;
}

export function readHistory(
  deps: Pick<ExtensionHostDeps, "history" | "hasAccess" | "bot">,
  query: StoredMessagesQuery,
): StoredMessage[] {
  if (deps.history === undefined) {
    return [];
  }
  const rows = deps.history({
    since: query.since,
    until: query.until,
    chats: query.chats,
    excludeChats: query.excludeChats,
    after: query.after,
    notes: query.notes,
    limit: query.limit,
  });
  const access = new Map<number, boolean>();
  const hasAccess = (id: number): boolean => {
    let known = access.get(id);
    if (known === undefined) {
      known = id === deps.bot.ownerId || (deps.hasAccess?.(id) ?? false);
      access.set(id, known);
    }
    return known;
  };
  const messages: StoredMessage[] = [];
  for (const row of rows) {
    const own = row.action === "sent";
    if (!own && (row.senderId === undefined || !hasAccess(row.senderId))) {
      continue; // a stranger's (or a peer bot's: the store can't tell them apart)
    }
    messages.push({
      cursor: { chatId: row.chatId, threadId: row.threadId ?? 0, at: row.at, seq: row.seq },
      chatId: row.chatId,
      ...(row.threadId !== undefined && { threadId: row.threadId }),
      messageId: row.messageId,
      ...(row.replyTo !== undefined && { replyTo: row.replyTo }),
      at: row.at,
      from: own
        ? { id: 0, name: "the bot", bot: true }
        : {
            id: row.senderId as number,
            ...(row.senderName !== undefined && { name: row.senderName }),
            ...(row.senderBot === true && { bot: true }),
          },
      text: row.text,
      via: own
        ? "own"
        : row.action === "tagged"
          ? "watch"
          : row.action === "forward" || row.action === "collect" || row.action === "stale"
            ? "addressed"
            : "other",
      ...(own &&
        (row.sentBy === undefined || row.sentBy === "switchboard") && {
          switchboard: true,
        }),
      ...(row.forwarded === true && { forwarded: true }),
      ...(own && row.session !== undefined && { session: row.session }),
      ...(row.chatUsername !== undefined && { chatUsername: row.chatUsername }),
      ...(row.kind !== undefined && { kind: row.kind }),
      ...(row.note !== undefined && {
        note: {
          kind: row.note.kind,
          ...(row.note.duration !== undefined && { duration: row.note.duration }),
          ...(row.note.transcript?.ok === true && { transcript: row.note.transcript.text }),
          ...(row.note.transcript?.ok === false && { failed: true }),
        },
      }),
      ...(row.screen !== undefined && { screen: row.screen }),
    });
  }
  return messages;
}

/** `sdk.history.sessionMessages`: the stored messages between sessions, as extensions see them. */
export function readSessionHistory(
  deps: Pick<ExtensionHostDeps, "sessionHistory">,
  query: StoredSessionMessagesQuery,
): StoredSessionMessageView[] {
  if (deps.sessionHistory === undefined) {
    return [];
  }
  return deps
    .sessionHistory({
      since: query.since,
      until: query.until,
      after: query.after,
      limit: query.limit,
    })
    .map((message) => ({
      cursor: { conversation: message.conversation, at: message.at, seq: message.id },
      conversation: message.conversation,
      at: message.at,
      from: message.from,
      to: message.to.map((to) => ({ identity: to.identity, name: to.name })),
      ...(message.target.kind === "roles" && { roles: [...message.target.roles] }),
      ...(message.replyTo !== undefined && { replyTo: message.replyTo }),
      text: message.text,
      ...(message.concerns !== undefined && { concerns: message.concerns }),
    }));
}

/** `sdk.history.secretaryMessages`: secretary mode's record, as extensions see it. */
export function readSecretaryHistory(
  deps: Pick<ExtensionHostDeps, "secretaryHistory">,
  query: StoredSecretaryMessagesQuery,
): StoredSecretaryMessage[] {
  if (deps.secretaryHistory === undefined) {
    return [];
  }
  return deps
    .secretaryHistory({
      since: query.since,
      until: query.until,
      after: query.after,
      ...(Array.isArray(query.chats) && {
        chats: query.chats.filter((chat) => Number.isSafeInteger(chat)),
      }),
      limit: query.limit,
    })
    .map((row) => ({
      cursor: { chatId: row.chatId, at: row.at, seq: row.seq },
      chatId: row.chatId,
      ...(row.chatName !== undefined && { chatName: row.chatName }),
      ...(row.chatUsername !== undefined && { chatUsername: row.chatUsername }),
      ...(row.chatBot === true && { chatBot: true }),
      messageId: row.messageId,
      at: row.at,
      outgoing: row.outgoing,
      from: row.from,
      kind: row.kind,
      // As `observe` has it: media without a caption is named by its kind.
      text: row.text ?? `(${row.kind})`,
      ...(row.edited === true && { edited: true }),
      ...(row.deleted === true && { deleted: true }),
      ...(row.note !== undefined && {
        note: {
          kind: row.note.kind,
          ...(row.note.duration !== undefined && { duration: row.note.duration }),
          ...(row.note.transcript?.ok === true && { transcript: row.note.transcript.text }),
          ...(row.note.transcript?.ok === false && { failed: true }),
          ...(!row.note.file && { noFile: true }),
        },
      }),
      ...(row.screen !== undefined && { screen: row.screen }),
    }));
}

/** Telegram's keyboard for an extension's buttons (their data already prefixed). */
/** What a pressed message becomes (an extension's `ButtonAnswer.edit`, its buttons prefixed). */
export interface PressedMessageEdit {
  /** The new text; none keeps the text. */
  text?: string;
  format?: "plain" | "markdown" | "html";
  /** Its buttons; an empty keyboard removes them. */
  keyboard: InlineKeyboard;
}

export function extensionKeyboard(rows: ExtensionButton[][]): InlineKeyboard {
  return {
    inline_keyboard: rows.map((row) =>
      row.map((button) =>
        "data" in button
          ? { text: button.text, callback_data: button.data }
          : { text: button.text, url: button.url },
      ),
    ),
  };
}

function withButtons(extension: string, options: SendOptions): Pick<SendOptions, "buttons"> {
  return options.buttons === undefined ? {} : { buttons: prefixed(extension, options.buttons) };
}

/** Key/value storage in a database of the extension's own, never the bot's store. */
class KvStorage implements ExtensionStorage {
  readonly #db: DatabaseSync;

  constructor(file: string) {
    this.#db = new DatabaseSync(file);
    this.#db.exec("CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  }

  get(key: string): unknown {
    const row = this.#db.prepare("SELECT value FROM kv WHERE key = ?").get(key) as
      | { value: string }
      | undefined;
    return row === undefined ? undefined : (JSON.parse(row.value) as unknown);
  }

  set(key: string, value: unknown): void {
    if (value === undefined) {
      this.delete(key);
      return;
    }
    this.#db
      .prepare(
        "INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = ?",
      )
      .run(key, JSON.stringify(value), JSON.stringify(value));
  }

  delete(key: string): void {
    this.#db.prepare("DELETE FROM kv WHERE key = ?").run(key);
  }

  keys(prefix = ""): string[] {
    const rows = this.#db
      .prepare("SELECT key FROM kv WHERE substr(key, 1, ?) = ? ORDER BY key")
      .all(prefix.length, prefix) as { key: string }[];
    return rows.map((row) => row.key);
  }

  close(): void {
    this.#db.close();
  }
}

/** A section through its extension's parser (as written, without one). */
function parseSection(definition: ExtensionDefinition, section: ExtensionSection): unknown {
  return definition.parseConfig === undefined
    ? section.value
    : definition.parseConfig(section.value, {
        where: section.where,
        ...(section.baseDir !== undefined && { baseDir: section.baseDir }),
      });
}

/** Whether a section is written the same (its value and where relative paths resolve). */
function sameSection(a: ExtensionSection | undefined, b: ExtensionSection): boolean {
  return a !== undefined && a.baseDir === b.baseDir && sameValue(a.value, b.value);
}

/**
 * A permission check as an extension asked it, checked before the switchboard
 * acts on it: its capability, whom it names (a session's caller or an app's
 * call, as the switchboard handed them), what the prompt shows, and its wait.
 * Throws for anything else.
 */
function checkPermissionRequest(request: PermissionCheck): PermissionCheck {
  if (typeof request !== "object" || request === null) {
    throw new Error("a permission check is an object");
  }
  if (typeof request.capability !== "string" || request.capability === "") {
    throw new Error("a permission check names its capability");
  }
  const attribution = request.attribution as Record<string, unknown> | undefined;
  const session = attribution?.session as { identity?: unknown } | undefined;
  const app = attribution?.app as { app?: { id?: unknown } } | undefined;
  if (
    !(
      (session !== undefined && typeof session.identity === "string") ||
      (app !== undefined && typeof app.app?.id === "string")
    )
  ) {
    throw new Error("a permission check names the session's caller or the app's call");
  }
  const ask = request.ask as Partial<PermissionCheck["ask"]> | undefined;
  if (
    typeof ask !== "object" ||
    ask === null ||
    typeof ask.what !== "string" ||
    ask.what.trim() === "" ||
    (ask.details !== undefined &&
      (!Array.isArray(ask.details) || ask.details.some((detail) => typeof detail !== "string"))) ||
    (ask.preview !== undefined && typeof ask.preview !== "string")
  ) {
    throw new Error("a permission check's ask has what (text), and optional details and preview");
  }
  if (
    request.timeoutMs !== undefined &&
    (typeof request.timeoutMs !== "number" ||
      !Number.isFinite(request.timeoutMs) ||
      request.timeoutMs <= 0)
  ) {
    throw new Error("a permission check's timeoutMs is a positive number of ms");
  }
  return request;
}
