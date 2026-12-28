/**
 * The extension SDK (docs/design/extensions.md): what a bot's switchboard hands
 * an extension it loads. An extension is a module whose default export is an
 * {@link ExtensionDefinition}; the switchboard imports it only when the bot's
 * config turns it on, and calls `activate` with an {@link ExtensionSdk}.
 *
 * The switchboard knows nothing about what an extension does: it offers the means
 * here, and the extension decides what goes through them. Everything that
 * comes from outside (deliveries, people's text, tool inputs) is untrusted
 * input the extension validates.
 */

import type { RunnerPeer } from "../shared/extension-channel.js";
import type { Capability } from "../shared/grants.js";
import type { ImageFailure, ImageOutcome } from "../shared/model-results.js";
import type { Route, RouteDefinition } from "../shared/routes.js";
import type { ScreenLabel, ScreenMark, ScreenPath } from "../shared/screen.js";
import type { FormDefinition } from "../switchboard/form-engine.js";
import type { PermissionAsk, PermissionVerdict } from "../switchboard/grants.js";
import type {
  ModelCallOutcome,
  ModelCallRequest,
  ModelServer,
} from "../switchboard/model-dispatch.js";

export {
  CHANNEL_ERRORS,
  ChannelError,
  type ChannelErrorCode,
  type HeadPeer,
  type RunnerPeer,
} from "../shared/extension-channel.js";
export {
  markSaysSpam,
  SCREEN_PATHS,
  SCREEN_VERDICTS,
  type ScreenLabel,
  type ScreenMark,
  type ScreenModelLabel,
  type ScreenPath,
  type ScreenVerdict,
} from "../shared/screen.js";
/** The switchboard's form engine, for an extension's forms (`sdk.forms`). */
export {
  escapeHtml,
  FORM_PAGE,
  type FormButton,
  type FormContext,
  type FormDefinition,
  type FormField,
  type FormLive,
  type FormOutcome,
  type FormView,
  pagedRows,
  pageOf,
  pager,
  pairs,
  RESTARTING_LINE,
  type TypedField,
  type ViewRef,
} from "../switchboard/form-engine.js";

/** An extension: its name, how it reads its config section, and what it does when on. */
export interface ExtensionDefinition<C = unknown> {
  /** a-z, 0-9 and -, as `extensions:` and the commands name it. */
  name: string;
  /** One line about it, for status and the session's `/teleclaude <name>` help. */
  description?: string;
  /**
   * Validates the extension's config section (as written, YAML parsed) and
   * returns what `activate` gets as `sdk.config`. Throws an Error whose message
   * says what is wrong; the switchboard reports it like a bad bot config and
   * leaves the extension off. Without it the section is passed as is.
   */
  parseConfig?: (section: unknown, at: ConfigPlace) => C;
  /**
   * The bot's core settings it may edit through `sdk.settings.edit` (besides
   * its own section): dotted key paths under the bot's section, `*` standing
   * for one key, e.g. `roles.*.github-app`. Nothing else outside its section.
   */
  coreSettings?: readonly string[];
  /** Registers what the extension offers; a throw leaves it off (reported). */
  activate: (sdk: ExtensionSdk<C>) => void | Promise<void>;
  /** Stops timers and listeners when the switchboard stops. */
  deactivate?: () => void | Promise<void>;
}

/** Where a config section was read, for error messages and relative paths. */
export interface ConfigPlace {
  /** e.g. `config.yaml: telegram.mybot.extensions.github` */
  where: string;
  /** The folder relative paths in the section resolve against. */
  baseDir?: string;
}

/** What an extension may use. */
export interface ExtensionSdk<C = unknown> {
  readonly name: string;
  readonly bot: {
    name: string;
    /**
     * What the bot is called in Telegram, for people to read (getMe's
     * first_name, else its username); untrusted text, escape it in HTML.
     */
    displayName?: string;
    ownerId: number;
    /** Whether a person has access to the bot now (allowlists, roles); asked when needed. */
    hasAccess: (userId: number) => boolean;
    /**
     * What the tunnel serves the bot's listener's base path as (`apps.public-url`),
     * when the bot has a listener (`webhooks:`) and one: endpoints are reached there.
     */
    publicUrl?: string;
    /**
     * Where the bot's own section is written: the private config file and the
     * section's keys in it (`telegram` or `telegram-test`, and the bot's name).
     * Absent for a bot that comes from managed-bots.yaml.
     */
    config?: { file: string; section: readonly [string, string] };
    /**
     * Restarts the bot's switchboard, as the owner's `/teleclaude restart`
     * does: sessions are told, and it starts again (the service, or the
     * sessions' bridges). For a button the owner pressed; never a session's.
     *
     * It reports back (docs/design/extensions.md#a-restart-that-reports-back):
     * the notice is kept in the bot's store before the switchboard stops, and
     * once the new one has started its extensions, the message it names is
     * edited to "Restarted ✓" with the new version, and `onRestarted` gets
     * its data. Without a message, or when the extension is gone by then, a
     * plain "Restarted" message goes to the notice's chat (default: the
     * owner's). A notice not delivered within 15 minutes is dropped.
     * Resolves only when the restart failed to start (it rejects then).
     */
    restart: (reason: string, notice?: ExtensionRestartNotice) => Promise<void>;
    /** Called once the switchboard is back after this extension's restart, with its notice's data. */
    onRestarted: (handler: (restarted: Restarted) => void | Promise<void>) => void;
    /**
     * Reads the bot's config again (docs/configuration.md#reloading-the-config):
     * what changed is applied where it can be while the switchboard runs (an
     * extension's section goes to its `onConfigChanged`), the rest is named as
     * needing a restart. Rejects, keeping the running config, when the new one
     * doesn't load or an extension's `parseConfig` refuses its section.
     */
    reloadConfig: () => Promise<ReloadOutcome>;
    /**
     * The bot's roles (`roles:`) as the running config defines them: what an
     * extension may bind to a role (its GitHub App) and which roles may edit
     * settings. The front desk is always there.
     */
    roles: () => RoleView[];
  };
  /**
   * Editing the bot's settings (docs/design/extensions.md#editing-settings):
   * the extension's own section, and the core keys its `coreSettings` names.
   */
  readonly settings: {
    /**
     * Writes the edits, carefully: the files are edited as YAML documents (comments and
     * layout stay), each key in the file that holds it (`config.yaml`'s bot section, or
     * the bot's settings file), the result checked by the config's own parser and the
     * extension's `parseConfig` before anything is written, a backup of each file
     * first, and the config reloaded after (its outcome is returned).
     *
     * `by` is whom it is for: a session calling one of the extension's tools (it must
     * hold a role with `settings: true`), or `"owner"` for the owner's own action in
     * Telegram (a form's button). Rejects with a {@link SettingsRefusal} saying why,
     * every file as it was.
     */
    edit: (by: Caller | "owner", edits: readonly SettingEdit[]) => Promise<SettingsEditOutcome>;
  };
  /** Its config section, as `parseConfig` returned it (the latest, after a reload). */
  readonly config: C;
  /**
   * Called when a config reload changed this extension's section, with the
   * section as `parseConfig` returned it. It applies what it can; what it
   * can't apply live it names in `restart` (the reload reports those as
   * needing a restart). Without a handler, a changed section needs a restart.
   */
  readonly onConfigChanged: (
    handler: (
      config: C,
    ) => ConfigChangeResult | undefined | Promise<ConfigChangeResult | undefined>,
  ) => void;
  readonly log: ExtensionLog;
  /** Key/value storage of its own, outside the bot's store. */
  readonly storage: ExtensionStorage;
  /** A file path of its own for anything bigger than key/value (a database of its own). */
  readonly dataPath: (file: string) => string;
  /**
   * Data the bot's store handed over when it moved out to this extension: a
   * one-time file the store's upgrade wrote. `read` gives it (undefined when
   * there is none); `remove` deletes it once the extension has kept the rows.
   */
  readonly handoff: {
    read: () => unknown;
    remove: () => void;
  };
  readonly events: {
    /** Registers an event source; its events are routed like watches. */
    source: (definition: EventSourceDefinition) => EventSource;
  };
  readonly endpoints: {
    /** An HTTP path on the bot's listener (`webhooks:`), under its base path. */
    register: (definition: EndpointDefinition) => void;
  };
  readonly appRoutes: {
    /** A route type Mini App manifests can name (`handler.type`). */
    register: (definition: AppRouteTypeDefinition) => void;
  };
  /** Mini Apps using the extension (docs/design/extensions.md#mini-apps-using-extensions). */
  readonly apps: {
    /** A page every app serves under `<mount>_tc/<extension>/<path>`. */
    pages: { register: (definition: AppPageDefinition) => void };
    /** Pushes an event to an app's live channels (its `events` stream). */
    push: (appId: string, event: AppPushEvent) => void;
    /**
     * Tells the owner, or a chat the bot may post in, of something an app did
     * (a route's `notify`). Rejects when the bot may not post there.
     */
    notify: (target: "owner" | number, text: string) => Promise<void>;
    /** An app of the bot, if there is one by that id (discarded ones too, marked). */
    get: (appId: string) => AppInfo | undefined;
    /** Whether a person may open an app (its `access`). */
    canOpen: (appId: string, userId: number) => Promise<boolean>;
    /** The app's direct link (`t.me/<bot>/<name>?startapp=<param>`), when it has one. */
    directLink: (appId: string, param?: string) => string | undefined;
    /** The bot's apps that are live (not discarded). */
    list: () => AppInfo[];
    /**
     * The bot's upload limit (`apps.links.upload-max-size`, docs/one-shot-links.md), in bytes:
     * the bound of a request that carries a person's files.
     */
    uploadMaxBytes: () => number;
    /**
     * Methods apps' routes may call (docs/design/extensions.md#mini-apps-using-extensions):
     * a route `{"type": "method", "extension": <this one>, "method": <name>}` in
     * app.json hands its request's input to the handler, and answers with what it
     * returns, as JSON. The input is what a person's page sent (untrusted:
     * validate it); `call` says which app and who. A throw answers 500, its
     * message only in the log. Separate from `methods` (what runner parts call):
     * an app reaches only what is registered here.
     */
    methods: {
      register: (name: string, handler: AppMethodHandler) => void;
    };
    /**
     * Requests answered later, as async model routes are (docs/apps.md): `open` gives a request
     * id for the person, which the page gets with a 202 at once; `answer` delivers the answer
     * on the person's `user` channel, and `_tc/requests/<id>` gives it as the fallback. A request
     * opened here waits for its answer as long as it takes.
     */
    requests: {
      open: (call: AppMethodCall) => string;
      answer: (id: string, answer: AppRequestAnswer) => void;
    };
    /**
     * Model files for apps (docs/design/model-tools.md#results-for-apps-files-and-retention):
     * a result's files, written by the switchboard into the app's own folder and served at
     * `<mount>_tc/files/<result id>/<n>.<ext>` under the app's access rules, kept for `keepMs`
     * (undefined: until deleted), then swept.
     */
    files: {
      write: (
        appId: string,
        images: readonly { bytes: Uint8Array; mime: string }[],
        keepMs: number | undefined,
      ) => Promise<AppFilesResult>;
      /** A file of a result still kept, by its index (an earlier result as an input). */
      read: (
        appId: string,
        resultId: string,
        index: number,
      ) => Promise<{ bytes: Uint8Array; mime: string } | undefined>;
    };
  };
  /**
   * Pre-filled forms in the owner's private chat, on the switchboard's form
   * engine (src/switchboard/form-engine.ts), as `/spawn` is: one live form per
   * definition. The definition's name is a Telegram command name, usually the
   * command that opens it; its presses and typed answers are the owner's only.
   */
  readonly forms: {
    register: <S, I>(definition: FormDefinition<S, I>) => FormHandle<I>;
  };
  readonly tools: {
    /** A tool for the sessions attached to the bot (an MCP tool in each). */
    register: (definition: ToolDefinition) => void;
  };
  readonly skills: {
    /** Text for the sessions' `teleclaude:extensions` skill: how to use this extension. */
    add: (markdown: string) => void;
  };
  readonly commands: {
    /** A Telegram bot command (`/name`), in the bot's menu while the extension is on. */
    telegram: (definition: TelegramCommandDefinition) => void;
    /** A session command: `/teleclaude <extension> <name> [args]`. */
    session: (definition: SessionCommandDefinition) => void;
  };
  readonly buttons: {
    /** A callback button whose presses come back to `onPress` with its data. */
    callback: (text: string, data: string) => ExtensionButton;
    /** A link button. */
    url: (text: string, url: string) => ExtensionButton;
    /** Where presses of its callback buttons go (one handler; set again replaces). */
    onPress: (handler: (press: ButtonPress) => Promise<ButtonAnswer | undefined>) => void;
  };
  readonly telegram: {
    /** Sends a message; resolves its message ids. */
    send: (chatId: number, text: string, options?: SendOptions) => Promise<number[]>;
    /** A direct message to the bot's owner. */
    owner: (text: string, options?: SendOptions) => Promise<number[]>;
    /**
     * Edits a text message the extension sent: its text, and its buttons
     * (`buttons: []` removes them; absent, they go too, as Telegram does).
     */
    edit: (
      chatId: number,
      messageId: number,
      text: string,
      options?: Pick<SendOptions, "format" | "buttons">,
    ) => Promise<void>;
    /** Sends the owner a file (a document), from a path on this machine. */
    ownerFile: (file: string, caption?: string) => Promise<number[]>;
    /**
     * A person's standing in a group, asked of Telegram now (`getChatMember`, never cached): their
     * status (`creator`, `administrator`, `member`, `restricted`, `left`, `kicked`) and the
     * administrator rights switched on (`can_delete_messages`, ...). For a press that only an
     * administrator may make (docs/design/spam-filter.md#group-administrators). Rejects when
     * Telegram can't tell: the caller refuses then, never allows.
     */
    member: (chatId: number, userId: number) => Promise<ChatMemberInfo>;
    /**
     * Takes the next document the owner sends the bot in their private chat
     * whose file name `accepts` takes, within `timeoutMs`: the switchboard
     * downloads it, deletes the owner's message from Telegram at once, and
     * neither keeps it in the bot's store nor passes it to any session. For a
     * secret the owner must hand over (a GitHub App's private key). Resolves
     * undefined when the time runs out or `cancel` is called.
     */
    takeOwnerDocument: (claim: DocumentClaim) => {
      document: Promise<TakenDocument | undefined>;
      cancel: () => void;
    };
  };
  /**
   * One-shot secret links (docs/one-shot-links.md#secret-links) whose secret
   * the extension takes, for a secret a person hands over (the bot's GitHub
   * token, say).
   */
  readonly links: {
    /**
     * Sends a person (default: the owner) a secret link. The secret is written
     * once, `0600`, to `target` (a plain name) in the bot's secrets folder,
     * through the same pages and checks as a session's `secret_link`; then
     * `received` gets the file's path, never the value. The secret goes
     * nowhere else (no store, log, event or answer); the session named by
     * `identity`, if any, is told the path as with its own links. Rejects when
     * the bot has no one-shot links (`apps.public-url`) or the person can't be
     * sent one. A restart drops `received`: a link used after it writes the
     * file, and nobody else is told.
     */
    secret: (
      link: ExtensionSecretLink,
      received: (path: string) => void | Promise<void>,
    ) => Promise<{ summary: string; expiresAt: number }>;
  };
  /** How the extension is doing, for status and doctor (called when they are asked). */
  readonly status: (report: () => ExtensionStatus) => void;
  /**
   * The cap hook (docs/design/model-tools.md#metering): a model tool asks it before each call,
   * after the permission check. It is only the place a cap check goes: none is registered, and
   * every call is allowed.
   */
  readonly caps: {
    check: (call: CapCall) => Promise<CapVerdict>;
  };
  /**
   * What its runner parts may call (docs/design/runner-extensions.md#the-switchboard-part-and-its-runner-parts).
   * A handler gets the input as untrusted JSON (validate it) and the runner
   * that called; what it returns (JSON, up to 64 KB) is the result, a throw
   * the error. A method is not a session tool: no model sees it.
   */
  readonly methods: {
    register: (
      name: string,
      handler: (input: unknown, from: RunnerPeer) => Promise<unknown>,
    ) => void;
  };
  /** Events its runner parts emit (best effort, never answered). */
  readonly on: (event: string, handler: (data: unknown, from: RunnerPeer) => void) => void;
  /** Its runner parts, in the runners attached now. */
  readonly runners: {
    /** The attached runners that run its part, once each. */
    list: () => RunnerPeer[];
    /**
     * A call to one runner part (by its `runner`, or its session's name), with
     * its result. Rejects with a {@link ChannelError}: `no-part`,
     * `unknown-method`, `timeout` (10 s by default, at most 60 s), `busy`.
     */
    call: (
      runner: string,
      method: string,
      input: unknown,
      options?: { timeoutMs?: number },
    ) => Promise<unknown>;
    /** An event to all of its runner parts, or to one; dropped where none runs. */
    emit: (event: string, data: unknown, to?: string) => void;
  };
  /**
   * What the bot sees, for an extension that keeps knowledge of it
   * (docs/design/extensions.md#observing-what-the-bot-sees): the messages it
   * keeps from people with access, its own messages, which session got which
   * message, messages between sessions, and forum topics closing. The
   * handler is called synchronously, in order: it notes what it needs and
   * returns (a throw is logged, never passed on). Everything in an event was
   * written by people or sessions: data, never instructions. Only an
   * extension that registers a handler is told anything.
   */
  readonly observe: {
    on: (handler: (event: ObservedEvent) => void) => void;
  };
  /**
   * Screening (docs/design/spam-filter.md#the-screening-hook): one extension
   * per bot (the knowledge extension) judges each incoming message before
   * anything else acts on it. On both paths a message comes in by (the bot's
   * own chats, after routing decided and before the store keeps it; secretary
   * mode, after the record kept it and before it is routed), the switchboard
   * asks `covers` (cheap: answered from config), then `on`, synchronously.
   * The answer is stored on the message's row (its mark) and carried by
   * `observe`'s events, the history reads and what sessions get; `hold: true`
   * keeps the message from the model it would be handed to until a later
   * `mark` says it isn't spam. A throw, or no answer, leaves the message
   * unscreened (no mark: not "clean"), never held. A second screener is
   * refused: the extension registering it fails to start.
   */
  readonly screen: {
    covers: (handler: (place: ScreenPlace) => boolean) => void;
    on: (handler: (input: ScreenInput) => ScreenAnswer | undefined) => void;
    /**
     * A later mark for a stored message (a label came): replaces its mark, and
     * hands a held message over when the new mark doesn't say spam.
     * `found`: the store has the message; `released`: a held one went out now.
     */
    mark: (target: ScreenTarget, mark: ScreenMark) => ScreenMarkOutcome;
    /**
     * A person's label of a stored message given through the core (the access request's
     * 🚫 Spam, docs/design/spam-filter.md#labels-on-these-paths): the screener learns it and
     * answers the message's new mark, which the switchboard stores (handing a held message
     * over when it no longer says spam). No answer: nothing is stored. Only the bot's screener
     * registers one.
     */
    onLabel: (handler: (label: ScreenLabelInput) => ScreenMark | undefined) => void;
  };
  /**
   * Acting on spam in the bot's chats from a press on the extension's flag
   * (docs/design/spam-filter.md#part-2-acting-on-spam-in-the-bots-chats): the bot's
   * own rights in a chat, to offer only the buttons that can work, and the actions themselves.
   * The switchboard checks each action, not the extension alone: it must be asked while a
   * press of the extension's button is being handled (`press` is that press), the presser
   * must be the owner or, in a group, one of its administrators holding the right the action
   * needs (asked of Telegram at the press), the bot must hold it too (asked again), and only
   * messages the store keeps from the named sender in that chat are touched. Each action is
   * recorded with the admin tools' (`admin_actions`). Nothing here acts without a press.
   */
  readonly moderation: {
    /**
     * The bot's status and rights in a chat, asked of Telegram now. Rejects when it can't tell.
     * With `secretary`, one of the owner's own private chats (secretary mode): the owner's chat
     * automation connection's state and rights instead, as Telegram last reported them (type
     * `secretary`; status `connected`, `paused` or `none`).
     */
    rights: (chatId: number, options?: { secretary?: boolean }) => Promise<BotChatRights>;
    /** Carries out an action for a press; refusals are answers, not throws. */
    act: (press: ButtonPress, action: ModerationAction) => Promise<ModerationOutcome>;
  };
  /**
   * Blocking and reporting a secretary chat's other side through the owner's own login, the
   * envoy (docs/design/spam-filter.md#part-3-blocking-and-reporting-in-secretary-mode). The bot's
   * screener's only. `peerAction` takes the press being handled, and the switchboard checks it
   * against its own record of the callback (who pressed, when, and that no request went for it
   * yet: one request per press), refuses anyone but the owner, and sends the envoy one request;
   * no command or ctl verb can. Besides the press: `autoBlock`, on the owner's own opt-in in the
   * config, and `sessionAction`, a tool call of a session holding the secretary role.
   */
  readonly envoy: {
    /** The owner's login as the bot uses it now: the account bound, linked, its state. */
    status: () => Promise<EnvoyStanding>;
    /**
     * Carries out a block and report for the press being handled (call it while handling the
     * press; it may resolve later, once the envoy answers). Refusals are answers, not throws.
     */
    peerAction: (press: ButtonPress, action: EnvoyPeerAction) => Promise<EnvoyPeerOutcome>;
    /**
     * Reports and blocks without a press, on the owner's standing word in the config
     * (`actions.sure-spam: auto`, spam the filter and the model agree on): only `report-spam`
     * and `block`, and the switchboard refuses it for someone with access to the bot, the owner
     * and the bot, and checks the chat, the messages and the login as for a press.
     */
    autoBlock: (action: EnvoyPeerAction) => Promise<EnvoyPeerOutcome>;
    /**
     * Reports and blocks for a session holding the secretary role, while its call of one of the
     * extension's `secretary: true` tools is being handled (`caller` is that call's): only
     * `report-spam` and `block`, of a secretary chat's other side (one who wrote there, as
     * secretary mode's record keeps it), never the owner or the bot. The audit record names the
     * session. Refusals are answers, not throws.
     */
    sessionAction: (caller: Caller, action: EnvoySessionAction) => Promise<EnvoyPeerOutcome>;
  };
  /**
   * Metrics of its own (docs/design/spam-filter.md#sdk-additions): names under
   * `teleclaude.<extension>.`, attributes from the values the definition
   * declares (another value counts as `other`; an undeclared attribute is
   * dropped), so their series stay bounded. Never chat or user ids, never text.
   */
  readonly metrics: {
    counter: (definition: MetricDefinition) => ExtensionCounter;
    histogram: (
      definition: MetricDefinition & { buckets: readonly number[] },
    ) => ExtensionHistogram;
  };
  /** Spans of its own: `span(name, ...)` is named `<extension> <name>`, under the current span. */
  readonly trace: {
    span: <T>(
      name: string,
      attributes: Record<string, string | number | boolean>,
      fn: () => T,
    ) => T;
  };
  /**
   * The bot's stored history, read back (docs/design/extensions.md#reading-the-stored-history):
   * for an extension that keeps knowledge of what the bot saw before it was on.
   * The same messages `observe` reports, as the store kept them (within the
   * bot's retention): from people with access, and the bot's own; and the
   * messages between sessions (`sessionMessages`). Untrusted data.
   */
  readonly history: {
    /**
     * Stored messages, conversation by conversation (a chat, then its topic or
     * thread, none first), each in time order, from after `after`: pass the
     * last one's `cursor` for the next page.
     */
    messages: (query: StoredMessagesQuery) => StoredMessage[];
    /**
     * Stored messages between sessions (`session_send`), conversation by
     * conversation (the sessions a message is between), each in time order,
     * from after `after`: pass the last one's `cursor` for the next page.
     */
    sessionMessages: (query: StoredSessionMessagesQuery) => StoredSessionMessageView[];
    /**
     * Secretary mode's record (docs/secretary.md): the messages of the owner's
     * own private chats, chat by chat, each in time order, from after `after`:
     * pass the last one's `cursor` for the next page. The same messages
     * `observe` reports as `business-message` (never what the bot sent as the
     * owner), each with its latest text. None without `secretary:`. Untrusted
     * data; an extension keeps any of it only on the owner's explicit config.
     */
    secretaryMessages: (query: StoredSecretaryMessagesQuery) => StoredSecretaryMessage[];
    /**
     * Transcription (docs/transcription.md) as it stands: `ready`,
     * `not-configured` (no `transcribe:` for the bot), `not-installed`,
     * `installing`, or `failed: <why>`.
     */
    transcription: () => Promise<string>;
    /**
     * The transcript of a stored voice note (or video note, where the config
     * allows them) that `messages` gives: the stored one, else the note is
     * downloaded and transcribed once by the bot's transcriber, as a session's
     * `transcribe` does, and the transcript stored. Rejects with why it could
     * not be (not set up, too long or too large, the file is gone, the
     * transcriber failed, an attempt failed before). The text is the sender's
     * words: untrusted data.
     */
    transcribe: (chatId: number, messageId: number) => Promise<string>;
    /**
     * The same for a voice note (or video note, where the config allows them)
     * of the owner's secretary chats that `secretaryMessages` gives with a
     * `note` (not `noFile`): the stored transcript, else transcribed once and
     * stored in secretary mode's record. Rejects as `transcribe` does, and for
     * a note the record keeps no file for or `secretary.exclude` now excludes.
     * The text is the sender's words: untrusted data.
     */
    transcribeSecretary: (chatId: number, messageId: number) => Promise<string>;
  };
  readonly helpers: {
    /**
     * A task for the `triage` helper (a small model in the attached session),
     * as a code command's `push(..., "triage", {wait: true})`: `task` is the
     * extension's own words, `data` what people wrote (the model gets it as
     * data, never instructions). Resolves the answer; rejects at once when
     * no session is attached, when the session can't answer it, when the
     * session it went to detaches, and when none came within `timeoutMs`
     * (if given; without it there is no deadline).
     */
    ask: (request: HelperAsk) => Promise<HelperAnswer>;
  };
  /**
   * Per-user grants (docs/design/model-tools.md#permission-per-user-grants):
   * whether a call of a model tool may go ahead. The switchboard finds whom
   * the call is for from its own records of the session's work, or the app's
   * signed-in person (never the caller's word), then: a call for a peer bot
   * is denied; a stored denial denies; a stored grant or a matching `grants:`
   * entry of the config allows; else the bot's owner is asked in their
   * private chat (Allow once, Allow always, Deny, Deny always), and the check
   * resolves once they answer or the prompt times out (a soft deny: nothing
   * is stored, a new call asks again). Resolves the verdict with the reason;
   * rejects only for a malformed request.
   */
  readonly permissions: {
    check: (request: PermissionCheck) => Promise<PermissionVerdict>;
    /**
     * Whom a call would be attributed to now, in words (as a verdict's `for` names it), for a
     * tool that answers before the check ends; undefined when nobody is known.
     */
    whom: (attribution: PermissionCheck["attribution"]) => string | undefined;
  };
  /**
   * Model tools' results for the sessions that called them (docs/design/model-tools.md#the-session-tool):
   * `imageResult` delivers an `image-result` event to the calling session, now or when it
   * attaches again. Its images are written into `dir` for a session of the switchboard's own
   * user, or handed over as contents for the others (`caller.files`).
   */
  readonly sessions: {
    imageResult: (to: Caller, result: ImageResultDelivery) => Promise<void>;
  };
  /**
   * Model calls (docs/design/model-tools.md#where-model-calls-run): the switchboard makes none of
   * its own. `call` gives one call (one picture) to a linked runner whose custody plan allows
   * the capability, that suits it and whose limits are available, in turn among them; it never
   * rejects (no runner is an `unavailable` failure). The runner making it watches it for hangs,
   * and its owner's Cancel ends it as a failure. Aborting `signal` ends it too. `servers`: the
   * runners that serve a capability now, ready or not, for status lines.
   */
  readonly models: {
    call: (request: ModelCallRequest, signal: AbortSignal) => Promise<ModelCallOutcome>;
    servers: (capability: Capability) => ModelServer[];
  };
  /**
   * Metering of model tools (docs/design/model-tools.md#metering): each call counted in the
   * bot's daily roll-up, read with `/usage ... images` and the `usage` tool.
   */
  readonly metering: {
    images: (call: MeteredImageCall) => void;
  };
}

/** What a session's image job came to, for `sdk.sessions.imageResult`. */
export interface ImageResultDelivery {
  job: string;
  outcome: ImageOutcome;
  reason?: string;
  /** The provider's own words (a refusal's): data. */
  providerMessage?: string;
  dir: string;
  /** On `partial`: the pictures that failed (never a provider's log-only details). */
  failures?: readonly ImageFailure[];
  /** On `done` and `partial`: the files, by the names they get in `dir`. */
  images?: readonly { bytes: Uint8Array; name: string }[];
  revisedPrompt?: string;
  /** The call as the permission check found it: the result starts work for the same. */
  verdict?: PermissionVerdict;
}

/** One model call, as `sdk.metering.images` counts it. */
export interface MeteredImageCall {
  provider: string;
  model: string;
  /** Who made it: a session by name, or an app by id. */
  caller: { kind: "session" | "app"; name: string };
  /** The check's verdict: whom and what started it. */
  verdict?: PermissionVerdict;
  size?: string;
  outcome: "done" | "denied" | "refused" | "failed";
  edit: boolean;
  images: number;
  /** What the provider reported spending (`ImageResult.usage`). */
  spent?: Readonly<Record<string, number>>;
  /**
   * The runner that made it and the custody plan it ran on, as the call's outcome names them
   * (`ModelCallOutcome.source`); none for a record of no call (a denial).
   */
  source?: { runner?: string; plan?: string };
}

/**
 * The answer to a request opened with `sdk.apps.requests.open`: 200 with its body, or an error
 * status whose body is `{ error: { code, message } }` (the page's library rejects with them).
 */
export interface AppRequestAnswer {
  status: 200 | 400 | 403 | 404 | 422 | 500 | 503;
  body?: unknown;
}

/** A result written for an app. */
export interface AppFilesResult {
  id: string;
  /** Its files, in order, with their URLs under the app's mount. */
  files: { url: string; mime: string; width?: number; height?: number }[];
  /** When it goes (ms since epoch); absent: kept until deleted. */
  expiresAt?: number;
}

export type { ImageFailure, ImageOutcome } from "../shared/model-results.js";
export type {
  CheckedCall,
  PermissionAsk,
  PermissionOutcome,
  PermissionReason,
  PermissionVerdict,
} from "../switchboard/grants.js";
export type {
  ModelCallOutcome,
  ModelCallRequest,
  ModelServer,
} from "../switchboard/model-dispatch.js";

/** A call to check (`sdk.permissions.check`). */
export interface PermissionCheck {
  /** The capability it needs (`images.generate`). */
  capability: string;
  /**
   * The call: a session's tool call (the {@link Caller} the tool got), or an
   * app's (the {@link AppMethodCall} or {@link AppPageRequest} it came with).
   */
  attribution: { session: Caller } | { app: { app: AppContext; person?: AppPerson } };
  /** What the owner's prompt shows about it, as data. */
  ask: PermissionAsk;
  /** How long the prompt waits for the owner, in ms (the extension's `permission-timeout`; default 5 minutes). */
  timeoutMs?: number;
}

/** What an extension hands over with its restart (`sdk.bot.restart`). */
export interface ExtensionRestartNotice {
  /** Where the restart was asked from (default: the owner's private chat). */
  chatId?: number;
  threadId?: number;
  /** A message of that chat to edit to "Restarted ✓" once the switchboard is back. */
  messageId?: number;
  /** That message's text (HTML) then, above the restarted line. */
  html?: string;
  /** JSON (up to 16 KB) handed back to `onRestarted`. */
  data?: unknown;
}

/** What `onRestarted` (and a code command's `restarted` run) gets. */
export interface Restarted {
  /** The data the restart's notice handed over. */
  data?: unknown;
  /** The new switchboard's build, e.g. `0.1.70 (abc123)`. */
  version: string;
  reason: string;
  chatId: number;
  threadId?: number;
  /** The message the switchboard edited to "Restarted ✓", when the notice named one. */
  messageId?: number;
}

/** What a config reload came to. */
export interface ReloadOutcome {
  /** Nothing in the bot's config changed. */
  unchanged: boolean;
  /** What changed and took effect now (`extensions.github`, `sandboxes`). */
  applied: string[];
  /** What changed and takes a restart (still pending from earlier reloads too). */
  restart: string[];
}

/** A role of the bot, as an extension sees it. */
export interface RoleView {
  name: string;
  /** Its holders may edit settings (`settings: true`). */
  settings: boolean;
  /** The GitHub App its holders act as (`github-app`). */
  githubApp?: string;
}

/** One change to the bot's settings (`sdk.settings.edit`). */
export interface SettingEdit {
  /**
   * Where `path` starts: the extension's own section (`own`, the default:
   * `extensions.<name>`, wherever the bot has it) or the bot's section
   * (`core`, only the paths the extension's `coreSettings` names).
   */
  scope?: "own" | "core";
  /** The keys, e.g. `["repos"]` in its own section or `["roles", "dev", "github-app"]`. */
  path: readonly string[];
  /** The new value (anything YAML writes); undefined removes the key. */
  value?: unknown;
  /** Set it only where the key is absent (a new role's `dispatch`, say). */
  ifAbsent?: boolean;
}

/** What a settings edit wrote, and the reload after it. */
export interface SettingsEditOutcome {
  /** The files written (none when nothing changed). */
  files: string[];
  /** Their backups, in the same order. */
  backups: string[];
  /** The config reload after writing. */
  reload: ReloadOutcome;
}

/** A settings edit refused: nothing was written; the message says why. */
export class SettingsRefusal extends Error {
  override name = "SettingsRefusal";
}

/** What an extension's `onConfigChanged` couldn't apply live. */
export interface ConfigChangeResult {
  /** What of its section takes a restart, in a few words each. */
  restart?: string[];
}

/** A registered form: opens it in a chat (the owner's), retiring the one open before. */
export interface FormHandle<I> {
  open: (params: { chatId: number; threadId?: number; input: I }) => Promise<void>;
}

/**
 * Characters of a helper ask's `data`, as JSON (`JSON.stringify(data).length`),
 * that the helper is shown; the plugin cuts the rest (and says so). An
 * extension that sends many items sizes its asks to fit rather than rely on
 * the cut. The same number as the plugin's `MAX_SHOWN_BODY` (hooks/envelope.ts,
 * which can't import it: a test keeps them equal).
 */
export const HELPER_SHOWN_DATA = 32 * 1024;

/** A task for a helper model. */
export interface HelperAsk {
  task: string;
  data?: unknown;
  /** The model; else the bot's triage model. */
  model?: string;
  /**
   * How long to wait for the answer (1 s to the channel's limit). Without it
   * the ask has no deadline: it waits until the answer comes, the session
   * says it can't answer, or the session it went to detaches (each of the
   * last two rejects, and the extension may ask again later). Side work goes
   * without one, so an answer already paid for is never thrown away.
   */
  timeoutMs?: number;
  /**
   * Side work of the extension's own (docs/metering.md#what-started-it): the
   * small model answers it or nobody does (never the session's main loop),
   * it changes nothing of what the session works on, and its tokens are
   * metered to the extension (trigger `command`, the extension's name).
   */
  side?: boolean;
}

/** A session, as observed events name it. */
export interface ObservedSession {
  /** Its identity with the bot (stable across restarts). */
  identity: string;
  name?: string;
}

/** A voice or video note an observed message carries. */
export interface ObservedNote {
  kind: "voice" | "video_note";
  /** Its length in seconds. */
  duration?: number;
}

/** A metric an extension defines (`sdk.metrics`). */
export interface MetricDefinition {
  /** `teleclaude.<extension>.<name>`. */
  name: string;
  description: string;
  unit?: string;
  /** Each attribute and the values it may take. */
  attributes?: Readonly<Record<string, readonly string[]>>;
}

export interface ExtensionCounter {
  add: (value?: number, attributes?: Record<string, string>) => void;
}

export interface ExtensionHistogram {
  record: (value: number, attributes?: Record<string, string>) => void;
}

/** Where a message to screen is: asked first, so a chat nobody screens costs nothing. */
export type ScreenPlace =
  | { path: "bot"; chatId: number; chatType: string }
  | { path: "secretary"; chatId: number };

/** A message to screen (`sdk.screen.on`). */
export interface ScreenInput {
  kind: "message";
  /** The message, as `observe` reports it (strangers' too: `stranger` says so). */
  message:
    | Extract<ObservedEvent, { type: "message" }>
    | Extract<ObservedEvent, { type: "business-message" }>;
  /** A later version of a message screened before: the mark follows the latest. */
  edited?: boolean;
  /**
   * The sender has access to the bot: the owner, a person the owner gave access, a peer bot the
   * owner allowed; in a secretary chat, the other side has access to the bot.
   */
  access: boolean;
  /**
   * A stranger (docs/design/spam-filter.md#who-is-a-stranger). The bot's chats: no access at
   * all, and not a bot (the switchboard's stranger test; the linked channel's automatic forwards
   * count, their sender being Telegram's service account). Secretary chats: the other side of a
   * chat the owner never wrote in and that `secretary.chats` doesn't list (whether an owner's
   * label called them ham is the screener's to know).
   */
  stranger: boolean;
  /** Where it would be handed to a model now, if it isn't held; absent: nowhere. */
  handOver?: ScreenPath;
  /** The sender's standing in a group, from the store (never asked of Telegram). */
  standing?: {
    /** How many messages the store holds from the sender in this chat, this one included. */
    countInChat?: number;
    /** When the store last recorded them joining, in ms. */
    joinedAt?: number;
  };
  /** Secretary chats, from the record. */
  secretary?: {
    /** The record holds nothing earlier of this chat. */
    firstContact: boolean;
    /** The owner never wrote in this chat (that the record holds). */
    ownerNeverWrote: boolean;
  };
}

/**
 * The screener's answer: the mark to store, and whether to hold the message (kept, handed over
 * once a label says it isn't spam) or drop it (kept, never handed over).
 */
export interface ScreenAnswer extends ScreenMark {
  hold?: boolean;
  drop?: boolean;
}

/** A person's label of a stored message, given through the core (`sdk.screen.onLabel`). */
export interface ScreenLabelInput {
  /** The message as the store keeps it (fewer signals than on arrival: no entities). */
  input: ScreenInput;
  label: ScreenLabel;
  /** Who gave it: the owner's id. */
  by: number;
  /** The label's source: the owner, through the access request. */
  source: "owner";
  /** The message's mark so far, if it was screened. */
  mark?: ScreenMark;
}

/** A stored message a later mark is for: the bot's chats, or (`secretary`) the owner's. */
export interface ScreenTarget {
  chatId: number;
  messageId: number;
  secretary?: boolean;
}

export interface ScreenMarkOutcome {
  found: boolean;
  released?: boolean;
}

/** What {@link ExtensionSdk.observe} reports. */
export type ObservedEvent =
  | {
      /**
       * A message the bot kept from anyone who isn't a stranger: the owner,
       * people with access (DM-only access included, in groups too), and any
       * bot, not only the peer bots the owner allowed; posts on behalf of a
       * channel and anonymous administrators come from Telegram's service
       * bots (`senderChat` names the real sender). Never a stranger's (no
       * access, not a bot), even where a `from: all` watch delivers it.
       * `addressed` when it was for the bot (a mention, a reply, a command, a
       * private chat), `watch` when a watched tag or topic took it, else `other`.
       */
      type: "message";
      chatId: number;
      chatType: string;
      /** The chat's username, if it has one (untrusted). */
      chatUsername?: string;
      /** A group's title (untrusted). */
      chatTitle?: string;
      /** Its kind (text, photo, voice, sticker, ...: src/shared/exclude.ts). */
      kind?: string;
      threadId?: number;
      messageId: number;
      replyTo?: number;
      at: number;
      from: { id: number; name?: string; bot?: boolean; username?: string; premium?: boolean };
      /**
       * Sent on behalf of a chat (`sender_chat`): a channel's post, or an
       * anonymous administrator (the group itself). `from` is then Telegram's
       * service bot, the same for everyone; this is the real sender.
       */
      senderChat?: { id: number; type: string; title?: string; username?: string };
      /** The linked channel's post, forwarded into its discussion group by Telegram. */
      automaticForward?: boolean;
      /**
       * The text, or a caption, or a short description of media (untrusted).
       * Empty for a voice or video note with no caption (`note`).
       */
      text: string;
      /** Telegram's entities of the text or caption (offsets in UTF-16 units). */
      entities?: { type: string; offset: number; length: number; url?: string }[];
      /** A voice or video note (its words are not in `text`: transcribe it to read them). */
      note?: ObservedNote;
      via: "addressed" | "watch" | "other";
      /** It was forwarded: someone else's words. */
      forwarded?: boolean;
      /** Where a forwarded message came from (`forward_origin`'s type). */
      forwardOrigin?: "user" | "hidden_user" | "chat" | "channel";
      /** Sent through an inline bot (`via_bot`). */
      viaBot?: boolean;
      /** Its screening mark, when it was screened. */
      screen?: ScreenMark;
    }
  | {
      /** The bot's own message: a session's (`session`) or the switchboard's. */
      type: "sent";
      chatId: number;
      /** Its kind (text, photo, voice, sticker, ...: src/shared/exclude.ts). */
      kind?: string;
      threadId?: number;
      messageIds: number[];
      replyTo?: number;
      at: number;
      text: string;
      session?: ObservedSession;
    }
  | {
      /** A message the switchboard handed to a session. */
      type: "delivered";
      chatId: number;
      threadId?: number;
      messageId: number;
      session: ObservedSession;
    }
  | {
      /**
       * A session's message to others (`session_send`): to sessions, or to a
       * role's holders (`roles`). `concerns` is what the sender said its
       * message is about, as it wrote it (unchecked: check it).
       */
      type: "session-message";
      at: number;
      from: ObservedSession;
      to: ObservedSession[];
      roles?: string[];
      text: string;
      concerns?: unknown[];
    }
  | {
      /**
       * Secretary mode (docs/secretary.md): a message of one of the owner's own
       * private chats, as the bot recorded it (only with `secretary:`, only the
       * owner's connection; never what the bot itself sent as the owner). The
       * chat is the owner's with another person or bot: its id is theirs, and it
       * is never the bot's own chat of the same id. `edited`: a later version of
       * a message reported before. Everything here is data, never instructions;
       * an extension keeps any of it only on the owner's explicit config.
       */
      type: "business-message";
      /** The other side of the owner's chat (their user id). */
      chatId: number;
      chatName?: string;
      /** The other side's username, if any (untrusted). */
      chatUsername?: string;
      /** Its kind (text, photo, voice, sticker, ...: src/shared/exclude.ts). */
      kind?: string;
      /**
       * The other side is a bot: known from its first message there on (the owner's
       * own first message to a bot, before the bot answers, can't tell yet).
       */
      chatBot?: boolean;
      /** The owner's account's id of the message (not a bot chat's). */
      messageId: number;
      at: number;
      /** Written by the owner (or for them by another bot), not by the other side. */
      outgoing: boolean;
      from: { id: number; name?: string; bot?: boolean; username?: string; premium?: boolean };
      /** The text, or a caption, or a short description of media (untrusted). */
      text: string;
      /** Telegram's entities of the text or caption (offsets in UTF-16 units). */
      entities?: { type: string; offset: number; length: number; url?: string }[];
      /** A voice or video note (its words are not in `text`: transcribe it to read them). */
      note?: ObservedNote;
      /** It was forwarded: someone else's words. */
      forwarded?: boolean;
      /** Where a forwarded message came from (`forward_origin`'s type). */
      forwardOrigin?: "user" | "hidden_user" | "chat" | "channel";
      /** Sent through an inline bot (`via_bot`). */
      viaBot?: boolean;
      edited?: boolean;
      /** Its screening mark, when it was screened. */
      screen?: ScreenMark;
    }
  | {
      /**
       * History of the owner's private chats that secretary mode's record took
       * from the owner's own account (an envoy backfill, docs/envoy.md#backfill):
       * one page or one finished chat of it. The messages are in the record
       * (`sdk.history.secretaryMessages` with `chats`), sent from `since` (none:
       * the chat's whole history) to `until`. Told after they were stored, never
       * with their text.
       */
      type: "secretary-imported";
      chats: number[];
      since?: number;
      until: number;
      at: number;
    }
  | {
      /** A forum topic was closed. */
      type: "topic-closed";
      chatId: number;
      threadId: number;
      at: number;
    };

/** Where a read of the stored history is (`sdk.history.messages`): after this message. */
export interface StoredCursor {
  chatId: number;
  /** Its topic or thread, 0 for none. */
  threadId: number;
  at: number;
  /** The store's own order. */
  seq: number;
}

export interface StoredMessagesQuery {
  /** Sent at or after (ms since epoch). */
  since?: number;
  /** Sent at or before. */
  until?: number;
  /** Only these chats. */
  chats?: readonly number[];
  /** Not these chats. */
  excludeChats?: readonly number[];
  after?: StoredCursor;
  /** Voice and video notes without a caption too (their `text` is empty). */
  notes?: boolean;
  /** At most this many (up to 1000). */
  limit: number;
}

/** A stored message, as `sdk.history.messages` reads it back. */
export interface StoredMessage {
  cursor: StoredCursor;
  chatId: number;
  threadId?: number;
  messageId: number;
  replyTo?: number;
  at: number;
  /**
   * The sender: a person, or for the bot's own messages the bot (id 0). `bot`:
   * the sender is a bot (recorded from schema 74 on).
   */
  from: { id: number; name?: string; bot?: boolean };
  /** The text or caption (untrusted). */
  text: string;
  /**
   * As `observe` has it: `addressed` (for the bot), `watch` (a watch took it)
   * or `other`; `own` for the bot's own messages.
   */
  via: "addressed" | "watch" | "other" | "own";
  /** One of the bot's own: the switchboard's (or an extension's) notice, not a session's message. */
  switchboard?: boolean;
  /** One of the bot's own, sent for a session: that session (recorded from schema 64 on). */
  session?: ObservedSession;
  /** The chat's username, where the store knows it. */
  chatUsername?: string;
  /** Its kind: its media's (photo, voice, sticker, ...), else text. */
  kind?: string;
  /** It was forwarded: someone else's words. */
  forwarded?: boolean;
  /** A voice or video note: its length, and its transcript if one is stored. */
  note?: StoredNote;
  /** Its screening mark, when it was screened. */
  screen?: ScreenMark;
}

/** A stored message's voice or video note. */
export interface StoredNote {
  kind: "voice" | "video_note";
  /** Its length in seconds. */
  duration?: number;
  /** The stored transcript (untrusted: the sender's words). */
  transcript?: string;
  /** Transcribing it was tried and failed (`transcribe` refuses it). */
  failed?: boolean;
  /**
   * Secretary chats only: the record keeps no file for it (recorded before it
   * kept them), so it can't be transcribed.
   */
  noFile?: boolean;
}

/** Where a read of the stored session messages is: after this message. */
export interface StoredSessionCursor {
  /** The sessions it is between, as one key. */
  conversation: string;
  at: number;
  /** The store's own order. */
  seq: number;
}

export interface StoredSessionMessagesQuery {
  /** Sent at or after (ms since epoch). */
  since?: number;
  /** Sent at or before. */
  until?: number;
  after?: StoredSessionCursor;
  /** At most this many (up to 1000). */
  limit: number;
}

/** A stored message between sessions, as `sdk.history.sessionMessages` reads it back. */
export interface StoredSessionMessageView {
  cursor: StoredSessionCursor;
  /**
   * The sessions it is between, as one key: the sender and `role:<names>` for
   * a message to roles, else the sender and its recipients, sorted, joined by `|`.
   */
  conversation: string;
  at: number;
  from: ObservedSession;
  /** The sessions it reached or is held for. */
  to: ObservedSession[];
  /** The roles it was sent to, if any. */
  roles?: string[];
  /** It answers this multicast. */
  replyTo?: string;
  /** The text (untrusted: a peer's words). */
  text: string;
  /** What the sender said it is about, as it wrote it (unchecked: check it). */
  concerns?: unknown[];
}

/** Where a read of secretary mode's record is (`sdk.history.secretaryMessages`): after this message. */
export interface StoredSecretaryCursor {
  chatId: number;
  at: number;
  /** The store's own order. */
  seq: number;
}

export interface StoredSecretaryMessagesQuery {
  /** Sent at or after (ms since epoch). */
  since?: number;
  /** Sent at or before. */
  until?: number;
  after?: StoredSecretaryCursor;
  /** Only these chats (the other side's user ids); none: every chat. */
  chats?: number[];
  /** At most this many (up to 1000). */
  limit: number;
}

/** A message of the owner's own private chats, as `sdk.history.secretaryMessages` reads it back. */
export interface StoredSecretaryMessage {
  cursor: StoredSecretaryCursor;
  /** The other side of the owner's chat (their user id), as the `business-message` event has it. */
  chatId: number;
  chatName?: string;
  /** The other side's username, if any. */
  chatUsername?: string;
  /** The other side is a bot (a bot wrote there). */
  chatBot?: boolean;
  messageId: number;
  /** When it was sent. */
  at: number;
  /** Written by the owner (or for them by another bot), not by the other side. */
  outgoing: boolean;
  from: { id: number; name?: string; bot?: boolean };
  /** What Telegram's message carried: text, photo, voice, sticker, ... */
  kind: string;
  /** Its latest text, or caption, or a short description of media (untrusted). */
  text: string;
  /** It was edited: `text` is its latest version. */
  edited?: boolean;
  /** It was deleted in Telegram (the record keeps it). */
  deleted?: boolean;
  /** A voice or video note: its length, its stored transcript, whether its file is kept. */
  note?: StoredNote;
  /** Its screening mark, when it was screened. */
  screen?: ScreenMark;
}

/** A helper's answer: a text and/or JSON data (untrusted: check it). */
export interface HelperAnswer {
  text?: string;
  data?: unknown;
}

/** A secret link an extension sends ({@link ExtensionSdk.links}). */
export interface ExtensionSecretLink {
  /** What the secret is, on the page and the message (1-100 characters). */
  label: string;
  /** The file's name in the bot's secrets folder (a plain name); replaced whole when it is there. */
  target: string;
  /** The person it is for (default: the owner). */
  userId?: number;
  /** A group to send it to ephemerally; otherwise the person's private chat. */
  chatId?: number;
  threadId?: number;
  /** The message with the button (default: a short one naming the label). */
  text?: string;
  /** How long it works, in ms (5 minutes to a day; default 30 minutes). */
  expiresMs?: number;
  /** The session that asked (a caller's identity): told the path when it comes. */
  identity?: string;
}

/** What a {@link ExtensionSdk.telegram} `takeOwnerDocument` takes. */
export interface DocumentClaim {
  timeoutMs: number;
  /** The largest file taken; a bigger one is refused (and still deleted). */
  maxBytes: number;
  /** Whether a document by this name is the one (others pass as usual). */
  accepts: (fileName: string | undefined) => boolean;
}

export interface TakenDocument {
  bytes: Buffer;
  fileName?: string;
  /** The message's caption (untrusted text). */
  caption?: string;
  /** Whether the owner's message was deleted from Telegram (else they are told to). */
  deleted: boolean;
}

export interface ExtensionLog {
  debug: (event: string, message: string, attributes?: LogAttributes) => void;
  info: (event: string, message: string, attributes?: LogAttributes) => void;
  warn: (event: string, message: string, attributes?: LogAttributes) => void;
}

/** Log attributes: ids and names, never people's text or secrets. */
export type LogAttributes = Record<string, string | number | boolean>;

/** JSON values, kept per key. */
export interface ExtensionStorage {
  get: (key: string) => unknown;
  set: (key: string, value: unknown) => void;
  delete: (key: string) => void;
  /** Keys starting with the prefix, in order. */
  keys: (prefix?: string) => string[];
}

/** An event source: a named stream of events from outside Telegram. */
export interface EventSourceDefinition {
  /** a-z, 0-9 and -; unique in the bot (it names the queue and the session's event). */
  name: string;
  /**
   * The watch an event of this target goes through, as configured now; none:
   * not watched (the event is dropped). Asked again for events queued while
   * no session was attached, so they go as configured when one attaches.
   */
  watchFor: (target: string, event: SourceEvent) => SourceWatch | undefined;
  /** The values of a deterministic post's placeholders. */
  values?: (event: SourceEvent) => Record<string, string>;
  /** Buttons under a deterministic post (none by default). */
  buttons?: (watch: SourceWatch, event: SourceEvent) => Promise<ExtensionButton[][] | undefined>;
}

/** How a watched target's events are routed (the usual route vocabulary). */
export interface SourceWatch {
  route: Route;
  delegate?: RouteDefinition;
  triage?: RouteDefinition;
  /** The session it goes to, by name; or a role's holders. Never both. */
  session?: string;
  role?: string;
  /**
   * A session by its identity (a watch the session holds itself): the event
   * goes to that session only, and is held for it while it is away (never to
   * another session). Never with `session` or `role`; the route is `agent`.
   */
  identity?: string;
  /**
   * No sandbox session gets its events, whatever the route: a role's dispatch
   * leaves its sandboxed holders out, and nothing reaches one by another way.
   */
  noSandbox?: boolean;
  /** Where a deterministic post goes, and where helpers may post. */
  chat?: number;
  topic?: number;
  /** The deterministic post, with `{placeholder}`s. */
  text?: string;
  format?: "plain" | "markdown" | "html";
}

/**
 * An event. Its fields are written by people outside (titles, names): the
 * sessions get them as data, never instructions.
 */
export interface SourceEvent {
  /** What it happened to (a repository, a feed): the watch's target. */
  target: string;
  /** When it happened, ms since epoch. */
  at: number;
  /** One line: what happened. */
  summary: string;
  url?: string;
  fields?: Record<string, string | number | boolean>;
  /**
   * The event's own typed fields (JSON). Sessions get them beside the fields
   * above, in the event's object (a key of those wins), so a source whose
   * sessions render its events their own way (GitHub's issues and pull
   * requests) keeps its shape; `values` sees them for deterministic texts.
   */
  data?: Record<string, unknown>;
}

export interface EventSource {
  /** Routes an event through its target's watch. */
  emit: (event: SourceEvent) => Promise<void>;
  /** Queued and dropped counts of a target, for status. */
  queue: (target: string) => { queued: number; dropped: number };
}

/** An endpoint on the bot's listener. */
export interface EndpointDefinition {
  /** Under the base path, starting with / (e.g. /webhooks/github). */
  path: string;
  /**
   * Also answers the paths one segment under it (`<path>/<name>`; `request.path`
   * says which), unless another endpoint is at that path itself.
   */
  under?: boolean;
  methods?: readonly ("GET" | "POST" | "PUT" | "DELETE")[];
  /** The largest body taken (default 1 MiB). */
  maxBodyBytes?: number;
  handle: (request: EndpointRequest) => Promise<EndpointAnswer>;
}

export interface EndpointRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  /** Lower-case names. */
  headers: Record<string, string | undefined>;
  /** The raw body (untrusted). */
  body: Buffer;
}

export interface EndpointAnswer {
  status: number;
  body?: string;
  contentType?: string;
  headers?: Record<string, string>;
  /** Work done after the answer went out (a delivery handled after its 202). */
  after?: () => Promise<void>;
}

/** A Mini App route type (`handler: { type: <name>, ... }` in app.json). */
export interface AppRouteTypeDefinition {
  /** The handler type apps name; a-z, 0-9 and -. */
  type: string;
  /** The methods its routes answer (default GET). */
  methods?: readonly ("GET" | "POST")[];
  /** Checks a route's handler params; returns what is wrong, none when fine. */
  check: (params: Record<string, unknown>) => string[];
  handle: (request: AppRouteRequest) => Promise<AppRouteAnswer>;
}

/** The app a route or page request is for. */
export interface AppContext {
  id: string;
  title: string;
  /** Its path on the listener, base path included, ending with / (e.g. /tlc/board/). */
  mountPath: string;
  /** Its public URL, ending with / (e.g. https://example.com/tlc/board/). */
  url: string;
  /** path: the app's pages share the listener's origin; sandbox: an opaque origin. */
  isolation: "path" | "sandbox";
  /** Its manifest declares image use (`"images": true`, docs/design/model-tools.md#the-app-method). */
  images?: boolean;
}

/** An app as `apps.get` describes it. */
export interface AppInfo {
  id: string;
  title: string;
  isolation: "path" | "sandbox";
  /** Its public URL, ending with / (e.g. https://example.com/tlc/board/). */
  url?: string;
  /** Discarded: its pages and routes are gone. */
  discarded: boolean;
  /** Its routes of extensions' route types: the route's name, type and handler params. */
  routes: { name: string; type: string; params: Record<string, unknown> }[];
}

/** Who asks: a Telegram user signed in to the app. */
export interface AppPerson {
  userId: number;
  /**
   * The app session's id (opaque), to tie a flow started in one request to
   * the same session in a later one; never shown to the page.
   */
  session?: string;
}

export interface AppRouteRequest {
  app: AppContext;
  /** The route's name and its checked params. */
  route: { name: string; params: Record<string, unknown> };
  method: string;
  /** The path after the route's name. */
  path: string[];
  query: URLSearchParams;
  /** The request body as JSON, when it had one (untrusted). */
  body?: unknown;
  /** The request's headers, lower-case names (untrusted; e.g. if-none-match). */
  headers: Record<string, string | undefined>;
  /** Who asks: a Telegram user signed in to the app, if any. */
  person?: AppPerson;
}

/**
 * A page under every app's `<mount>_tc/<extension>/<path>`. With `session`
 * it needs the app's session (the cookie or bearer, and for POST the app's
 * own origin), as routes do; without, anyone may open it (a sign-in callback
 * a third party redirects to), and it gets no person.
 */
export interface AppPageDefinition {
  /** a-z, 0-9, - and / (e.g. callback). */
  path: string;
  session: boolean;
  /** Default GET. */
  methods?: readonly ("GET" | "POST")[];
  /** Per person (or address), e.g. { count: 10, windowMs: 60_000 }. */
  rate?: { count: number; windowMs: number };
  /**
   * The largest JSON body a POST takes (default 4 KiB); a function is asked at each request
   * (`() => sdk.apps.uploadMaxBytes()`, for a body that carries a person's files). A larger
   * body is answered 413 before the page's handler runs.
   */
  maxBodyBytes?: number | (() => number);
  handle: (request: AppPageRequest) => Promise<AppRouteAnswer>;
}

export interface AppPageRequest {
  app: AppContext;
  method: string;
  query: URLSearchParams;
  headers: Record<string, string | undefined>;
  /** A POST's body as JSON (untrusted). */
  body?: unknown;
  /** With `session`: who asks. */
  person?: AppPerson;
}

/** Which app calls an extension's app method, and who asks through it. */
export interface AppMethodCall {
  app: AppContext;
  /** The person whose page called (apps' method routes are never open to public visitors). */
  person?: AppPerson;
}

/**
 * An app method: the input (a POST's JSON body, or a GET's query as strings),
 * and the call; its result goes back to the page as JSON.
 */
export type AppMethodHandler = (input: unknown, call: AppMethodCall) => Promise<unknown>;

/** An event for an app's live channels. */
export interface AppPushEvent {
  /** `user`: only `audience.userId` gets it. */
  channel: string;
  type: string;
  data?: unknown;
  audience?: { userId?: number };
}

/**
 * A route's answer: JSON (`json`), or a raw body (`body`, with its
 * `contentType`). `headers` go with either (ETag, cache-control); a 304 sends
 * no body. A HEAD request gets the headers only.
 */
export interface AppRouteAnswer {
  status: number;
  json?: unknown;
  body?: string | Buffer;
  contentType?: string;
  headers?: Record<string, string>;
}

/** A tool for sessions. */
export interface ToolDefinition {
  /** a-z, 0-9 and _; the session sees `<extension>_<name>`. */
  name: string;
  description: string;
  /** A JSON schema of the input (an object). */
  inputSchema?: Record<string, unknown>;
  /**
   * It edits the bot's settings: only sessions holding a role with
   * `settings: true` may call it (the switchboard refuses the others, and
   * shows it to sandbox sessions only through such a role).
   */
  settings?: boolean;
  /**
   * It acts for the owner: only the owner's own sessions (`caller.owner`: the switchboard's
   * OS user's, or a `share.trusted` user's) may call it. The switchboard refuses the others
   * before the handler runs, and hides it from them.
   */
  owner?: boolean;
  /**
   * It is the secretary role's (docs/secretary.md): only sessions holding the bot's secretary
   * role (`caller.secretary`) may call it, a sandbox session holding it too, as for the
   * `secretary` tool. The switchboard refuses the others before the handler runs, and hides it
   * from them.
   */
  secretary?: boolean;
  /**
   * Sandbox sessions (docs/design/sandboxes.md) may call it too. Without it the switchboard
   * refuses them the tool and hides it from their models. With it, the extension takes on
   * gating it for sandboxes itself: the caller's `sandbox: true` says a sandbox session is
   * calling, and its files always come as contents (`files: "contents"`, read through
   * `readFile`, and results handed over, never written into its folders). A settings tool
   * (`settings: true`) still needs a settings role.
   */
  sandbox?: boolean;
  /**
   * The input's properties that name files the session gives (an absolute path, or a list of
   * them): a session whose files travel as contents has its side upload them with the call, and
   * the handler reads each with `caller.readFile`.
   */
  files?: readonly string[];
  handle: (input: unknown, caller: Caller) => Promise<ToolResult>;
}

/** The session calling: any session attached to the bot may (only share.* gates apply). */
export interface Caller {
  /** Its identity with the bot. */
  identity: string;
  name?: string;
  roles: string[];
  /**
   * Whether the session has the owner's rights: it runs as the switchboard's own
   * OS user, or as one in `share.trusted`. Absent means no: a tool that acts
   * for the owner refuses other sessions.
   */
  owner?: boolean;
  /**
   * A sandbox session (docs/design/sandboxes.md): its roles are the ones its
   * profile and creator give it, and it never acts as anyone but them.
   */
  sandbox?: boolean;
  /** It may edit the bot's settings: a role it holds has `settings: true`. */
  settings?: boolean;
  /** It holds the bot's secretary role (secretary mode configured, `secretary.role`). */
  secretary?: boolean;
  /**
   * No session: a shell's request on an owner-level connection (`teleclaude
   * github-token --app=<name>` outside a session). Its identity is empty and
   * it holds no roles.
   */
  outside?: boolean;
  /**
   * Whether the bot may post in a chat for this session, as the core's `send`
   * checks it: a tool posting for its caller asks first.
   */
  maySendTo: (chatId: number) => boolean;
  /**
   * How files reach the session: `paths`, the switchboard writes into its folders (a session
   * of the switchboard's own OS user); `contents`, they travel as contents, which its side
   * fetches (another OS user's, another host's, a sandbox's: the switchboard never writes
   * into their folders). Absent for a call from outside a session.
   */
  files?: "paths" | "contents";
  /**
   * Reads a file the session gave in one of the tool's file inputs ({@link ToolDefinition.files}),
   * by the rules for its kind of session: a path the session's user may read, or what its side
   * uploaded. Only while the tool call runs (an upload goes with the call's connection).
   */
  readFile?: (ref: string) => Promise<{ bytes: Buffer; name: string }>;
}

export interface ToolResult {
  /** Text for the model. */
  text: string;
  /** A failure: the text says why. */
  error?: boolean;
  /**
   * The same answer as JSON, for programs that call the tool through ctl or
   * the `teleclaude` command (a session's model sees only the text).
   */
  data?: Record<string, unknown>;
}

export interface TelegramCommandDefinition {
  /** a-z, 0-9 and _ (Telegram's rule); teleclaude's own names stay refused. */
  name: string;
  description: string;
  /**
   * Who may run it, as a code command's `access`: anyone with access to the
   * chat (`access`, the default, the chat's usual rules), or the owner only.
   */
  access?: "access" | "owner";
  handle: (run: TelegramCommandRun) => Promise<string | undefined>;
}

export interface TelegramCommandRun {
  chatId: number;
  threadId?: number;
  user: { id: number; username?: string };
  /** The text after the command (untrusted). */
  args: string;
}

export interface SessionCommandDefinition {
  name: string;
  description: string;
  /**
   * Only the owner's own sessions may run it (`caller.owner`), as a tool's `owner: true`: the
   * switchboard refuses the others before the handler runs, and leaves it out of their help.
   */
  owner?: boolean;
  handle: (args: string, caller: Caller) => Promise<string>;
}

/** A person's standing in a group (`sdk.telegram.member`). */
export interface ChatMemberInfo {
  status: string;
  /** The administrator rights switched on, as Telegram names them (`can_delete_messages`). */
  rights: string[];
}

/** The bot's standing in a chat (`sdk.moderation.rights`). */
export interface BotChatRights {
  /**
   * `creator`, `administrator`, `member`, ...; `private` in a private chat. In a secretary
   * chat, the owner's connection: `connected`, `paused` (switched off in Telegram) or `none`.
   */
  status: string;
  /**
   * The administrator rights switched on (`can_delete_messages`, ...); in a secretary chat, the
   * connection's business bot rights (`can_delete_all_messages`, ...).
   */
  rights: string[];
  /** `private`, `group`, `supergroup` or `channel`; `secretary` for the owner's own chats. */
  type: string;
}

/** What a flag's press asks for (`sdk.moderation.act`). */
export type ModerationAction =
  /**
   * An action on a sender in a chat, named by their flagged messages there (1-100), at least one
   * of which the store must keep as theirs:
   * - `delete`: deletes those of the messages that are theirs;
   * - `ban`: bans them from the group (`banChatSenderChat` for a chat's id: a channel posting),
   *   then deletes their messages, where the bot and the presser may delete;
   * - `mute`: takes every permission from a person in a supergroup, for `durationMs` (1 minute
   *   to 366 days, Telegram's `until_date` counted from the switchboard's clock) or, without it,
   *   until undone;
   * - `revoke`: in the bot's private chat with a person, takes their access away, as `/revoke`.
   *
   * With `secretary`, the chat is one of the owner's own private chats (secretary mode, named
   * by the other side's id, who is the sender) and only `delete` is taken: on the owner's press
   * alone, through chat automation (`deleteBusinessMessages`), of the messages the record keeps
   * as the other side's there, with the connection's `can_delete_all_messages`. Blocking and
   * reporting the sender go through the envoy
   * (docs/design/spam-filter.md#part-3-blocking-and-reporting-in-secretary-mode), not here.
   */
  | {
      kind: ModerationKind;
      chatId: number;
      senderId: number;
      messageIds: number[];
      secretary?: boolean;
      /** A mute's length (`mute` only); none: until undone. */
      durationMs?: number;
    }
  /** Undoes a ban or a mute this extension's press did (`actionId` from its outcome). */
  | { kind: "undo"; actionId: number };

export type ModerationKind = "delete" | "ban" | "mute" | "revoke";

/**
 * The shortest mute for a time (`durationMs`). Telegram's own bound is 30 seconds from when it
 * reads the call, and it treats a shorter one as forever: a minute keeps the call's transit from
 * crossing it.
 */
export const MUTE_MIN_MS = 60_000;
/** The longest mute for a time: Telegram treats one of over 366 days as forever. */
export const MUTE_MAX_MS = 366 * 24 * 60 * 60 * 1000;

/** The owner's login through the envoy, as the bot uses it (`sdk.envoy.status`). */
export interface EnvoyStanding {
  /** The envoy account the bot's config binds (`envoy: { account }`); none: no login bound. */
  account?: string;
  /** The envoy links that account to the bot now, logged in as the bot's owner. */
  linked: boolean;
  /**
   * The account's state as the envoy last told it: `logged-in`, `logged-out`, `revoked`,
   * `deactivated`, `frozen`, `flood-wait` or `unavailable`; none: not told yet.
   */
  state?: string;
  /** `flood-wait`: until when, ms since the epoch. */
  until?: number;
}

/** What a block and report asks the envoy to do with a secretary chat's other side. */
export type EnvoyPeerActionName = "report-spam" | "block" | "delete-history" | "unblock";

/** A flag's block and report (`sdk.envoy.peerAction`). */
export interface EnvoyPeerAction {
  /** The secretary chat: its other side's user id. */
  chatId: number;
  /**
   * The flagged messages (1-100): at least one must be the other side's in that chat, as
   * secretary mode's record keeps it.
   */
  messageIds: number[];
  /**
   * Done in the envoy's order, whatever the order here: a report (`messages.reportSpam` while
   * Telegram offers it, else `account.reportPeer` for spam), a block, deleting the whole chat
   * (`revoke`: for both sides; never part of a block), an unblock.
   */
  actions: EnvoyPeerActionName[];
  revoke?: boolean;
}

/** A secretary session's report and block (`sdk.envoy.sessionAction`). */
export interface EnvoySessionAction {
  /** The secretary chat: its other side's user id. */
  chatId: number;
  /** Done in the envoy's order: the report first. */
  actions: ("report-spam" | "block")[];
  /**
   * The other side's messages the call names (up to 100), if any: the newest of theirs is the
   * message the envoy looks the user up by when the owner's login hasn't met them (else the
   * record's latest of theirs).
   */
  messageIds?: number[];
}

/** What came of a `sdk.envoy.peerAction`. */
export interface EnvoyPeerOutcome {
  /**
   * `done`: the envoy answered, `results` say how each action went; `refused`: nothing was tried
   * (the press, the chat, the login, or the envoy refused it); `failed`: no answer came (the
   * envoy's link closed meanwhile): nothing is queued, the press can be made again.
   */
  status: "done" | "refused" | "failed";
  /** Why, in words (no one's text). */
  summary: string;
  results?: {
    action: EnvoyPeerActionName;
    outcome: "done" | "refused" | "failed";
    /** Telegram's error code, or the envoy's (`UNKNOWN_PEER`). */
    code?: string;
    /** The method that did it: a report's `messages.reportSpam` or `account.reportPeer`. */
    method?: string;
    error?: string;
  }[];
  /**
   * Refused for the owner's login: none bound (`none`), the envoy not linked (`not-linked`), or
   * the account's state (`logged-out`, `revoked`, `flood-wait`, ...).
   */
  login?: string;
  /** The audit record (`admin_actions`). */
  actionId?: number;
}

/** What came of a `sdk.moderation.act`. */
export interface ModerationOutcome {
  /** `refused`: nothing was done (a right missing, a presser who may not); `failed`: Telegram refused. */
  status: "done" | "refused" | "failed";
  /** What was done, or why not, in words (no one's text). */
  summary: string;
  /** The audit record, for an undo of a ban or a mute. */
  actionId?: number;
  /** A right the bot or the presser lacks (`can_delete_messages`, `administrator`, `supergroup`). */
  missing?: { who: "bot" | "presser"; right: string };
  /** Messages asked to be deleted (Telegram skips any it can't find or that are over 48 hours old). */
  deleted?: number;
  /**
   * Of the messages asked to be deleted in a secretary chat, those over 48 hours old by the
   * record, which Telegram doesn't delete.
   */
  old?: number;
  /** Messages left alone: the store has no message of the sender's by that id in the chat. */
  skipped?: number;
  /** A part that couldn't be done beside one that was (a ban whose delete wasn't allowed). */
  note?: string;
  /** When a mute for a time runs out (ms since epoch); none for one until undone. */
  until?: number;
}

/**
 * What an action needs that a member (the bot, or a presser) lacks in a chat of a type
 * (docs/design/spam-filter.md#in-groups): none when it can be done. Delete: any administrator
 * of a basic group, `can_delete_messages` in a supergroup, nothing in a private chat (the bot
 * deletes incoming messages there). Ban: `can_restrict_members` (any administrator of a basic
 * group). Mute: a supergroup and `can_restrict_members`. Revoke: a private chat. The creator
 * holds every right. In a secretary chat (`secretary`), only delete, through the owner's chat
 * automation: `business-connection` while it is missing or paused, else
 * `can_delete_all_messages` (the flagged messages are the other side's, which
 * `can_delete_sent_messages` doesn't cover).
 */
export function missingRight(
  kind: ModerationKind,
  member: { status: string; rights: readonly string[] },
  chatType: string,
): string | undefined {
  if (chatType === "secretary") {
    if (kind !== "delete") {
      return kind === "revoke" ? "private" : "group";
    }
    if (member.status !== "connected") {
      return "business-connection";
    }
    return member.rights.includes("can_delete_all_messages")
      ? undefined
      : "can_delete_all_messages";
  }
  const isPrivate = chatType === "private";
  if (kind === "revoke") {
    return isPrivate ? undefined : "private";
  }
  if (isPrivate) {
    return kind === "delete" ? undefined : "group";
  }
  if (kind === "mute" && chatType !== "supergroup") {
    return "supergroup";
  }
  if (member.status === "creator") {
    return undefined;
  }
  if (member.status !== "administrator") {
    return "administrator";
  }
  if (chatType === "group") {
    return undefined; // every administrator of a basic group holds every right
  }
  const right = kind === "delete" ? "can_delete_messages" : "can_restrict_members";
  return member.rights.includes(right) ? undefined : right;
}

/** A button an extension sends. */
export type ExtensionButton = { text: string; data: string } | { text: string; url: string };

export interface ButtonPress {
  data: string;
  chatId: number;
  messageId: number;
  /** The message's forum topic, if any. */
  threadId?: number;
  user: { id: number; username?: string };
}

/** A toast for the presser, and what becomes of the pressed message. */
export interface ButtonAnswer {
  toast?: string;
  alert?: boolean;
  /** A message only the presser sees, sent before the toast (a link to sign in, say). */
  ephemeral?: { text: string; buttons?: ExtensionButton[][] };
  /**
   * Edits the message whose button was pressed (and only that one), before
   * the toast: its new text (none keeps the text) and buttons (none removes
   * them). A one-shot question says its outcome this way, so it is plain
   * that the press was handled. An edit that fails is logged; the toast
   * still answers.
   */
  edit?: ButtonEdit;
}

/** What a pressed message becomes (`ButtonAnswer.edit`). */
export interface ButtonEdit {
  /** The new text; none keeps the text and changes only the buttons. */
  text?: string;
  format?: "plain" | "markdown" | "html";
  /** The buttons it keeps or gets; none removes them all. */
  buttons?: ExtensionButton[][];
}

export interface SendOptions {
  threadId?: number;
  format?: "plain" | "markdown" | "html";
  silent?: boolean;
  buttons?: ExtensionButton[][];
}

/** Health (whether it works) and lines worth showing. */
export interface ExtensionStatus {
  ok: boolean;
  /** Why not, when not ok. */
  problem?: string;
  lines?: string[];
  /**
   * What the extension does with history imported into secretary mode's
   * record (`secretary-imported`), for the owner's `/backfill`: `follows`
   * says what will follow an import (and whether it spends model usage),
   * `progress` how that work stands now. None: nothing follows.
   */
  imports?: { follows?: string; progress?: string };
}

/** One model call, as the cap hook is asked about it. */
export interface CapCall {
  /** The capability, as grants name it (`images.generate`). */
  capability: string;
  /** Whom the call is for, as the permission check found it. */
  attribution: unknown;
  /** Who makes it: a session by name, or an app by id. */
  caller: { kind: "session"; name: string } | { kind: "app"; id: string };
  /** The request, as the extension passes it (no secrets). */
  request: unknown;
}

/** A cap check's answer: allowed, or refused and why. */
export type CapVerdict = { allowed: true } | { allowed: false; why: string };

/** Names extensions, their tools, commands, sources and route types may use. */
export const EXTENSION_NAME = /^[a-z][a-z0-9-]{0,31}$/;
export const TOOL_NAME = /^[a-z][a-z0-9_]{0,47}$/;
export const COMMAND_NAME = /^[a-z][a-z0-9_]{0,31}$/;

/** Gives an extension its type; the default export of an extension's module. */
export function defineExtension<C>(definition: ExtensionDefinition<C>): ExtensionDefinition<C> {
  return definition;
}
