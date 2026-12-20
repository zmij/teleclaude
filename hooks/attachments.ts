/**
 * What this session remembers across plugin reloads: the bots it is attached
 * to, and how it delegates each one's messages. Kept in the session's
 * `$.state` (declared in types/index.d.ts; keep the two in step), which
 * outlives a reload while module variables start over. A restart of the
 * session loses `$.state`: each bot's entry is also recorded in the bot's
 * store (`ctl settings`) and comes back when the session resumes its
 * attachment. Pure functions only, so they can be unit-tested.
 */

/** How a session delegated a bot's messages, as it asked for it. */
export interface PersistedDelegation {
  mode: "triage" | "delegate" | "delegate+triage";
  model?: string;
  instructions?: string;
  replaceInstructions?: boolean;
  escalation?: "message" | "tool";
}

/** Who answers one widget type's requests, as the session chose it (widget_handler). */
export interface PersistedWidgetHandler {
  route: "agent" | "triage" | "delegate";
  model?: string;
  instructions?: string;
  /** The session the requests go to, by name (#225); absent: the widget's maker. */
  session?: string;
}

/**
 * A session's change to one watched hashtag (tag_watch), as the switchboard takes
 * it: the watch in config form (`retention: "3d"`), or none to stop watching.
 */
export interface PersistedTagOverride {
  tag: string;
  watch?: {
    route?: "agent" | "delegate" | "triage";
    instructions?: string;
    model?: string;
    from?: "allowed" | "all";
    chats?: number[];
    retention?: string;
    priority?: number;
    /** The session its messages go to, by name (#225); absent: this session. */
    session?: string;
  };
}

/** The key of the default handler among a bot's widget handlers (not a valid widget type). */
export const DEFAULT_WIDGET_TYPE = "*";

/** A forum topic the session watches (topic_watch), as the switchboard takes it. */
export interface PersistedTopicWatch {
  chat: number;
  topic: number;
  route?: "agent" | "delegate" | "triage";
  instructions?: string;
  model?: string;
  from?: "allowed" | "all";
  events?: string[];
  /** The session its messages go to, by name (#225); absent: this session. */
  session?: string;
}

export interface PersistedBot {
  /**
   * How the session delegates the bot's messages, as older plugins kept it; the switchboard
   * keeps it now (the delegate tool), and the plugin reads it from there.
   */
  delegation?: PersistedDelegation;
  /**
   * Widget handlers chosen in this session, by widget type ({@link DEFAULT_WIDGET_TYPE}: default),
   * as older plugins kept them; the switchboard keeps them now (widget_handler), and the plugin
   * reads them from there.
   */
  widgetHandlers?: Record<string, PersistedWidgetHandler>;
  /**
   * Changes to the bot's watched hashtags made in this session, as older
   * plugins kept them; the switchboard keeps them now, and the plugin hands
   * these over once (handOverWatches) and drops them.
   */
  tagOverrides?: PersistedTagOverride[];
  /** Forum topics this session watches, as older plugins kept them (as tagOverrides). */
  topicWatches?: PersistedTopicWatch[];
  /**
   * What the bot does with this session's messages while it is away (#225):
   * hold them, or give them to the front desk; absent: the bot's rule.
   */
  offline?: "hold" | "front-desk";
  /**
   * This session's roles on the bot as a person's command last set them
   * (docs/design/roles.md: `/teleclaude role`, or the owner's `/role` in
   * Telegram); an empty list: cleared (the bot's default role). Absent: none set (the
   * runner's `--role`, else the bot's default). Sent on every attach: this
   * copy wins over the switchboard's.
   */
  roles?: string[];
}

/** A role's name, as src/shared/roles.ts has it. */
export const ROLE_NAME = /^[a-z][a-z0-9-]{0,31}$/;

function readRoles(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.length > 32) {
    return undefined;
  }
  const roles = value.filter(
    (role): role is string => typeof role === "string" && ROLE_NAME.test(role),
  );
  return roles.length === value.length ? [...new Set(roles)] : undefined;
}

export interface PersistedAttachments {
  version: 1;
  bots: Record<string, PersistedBot>;
}

export const NO_ATTACHMENTS: PersistedAttachments = { version: 1, bots: {} };

const MODES = ["triage", "delegate", "delegate+triage"];

/**
 * Names from before the shared route vocabulary (teleclaude 0.1.76 and
 * earlier), as a session may still hold them: read as their new names.
 */
const OLD_DELEGATE_MODES: Record<string, string> = {
  agent: "delegate",
  "agent+triage": "delegate+triage",
};
const OLD_WIDGET_MODES: Record<string, string> = {
  session: "agent",
  off: "agent",
  agent: "delegate",
};
const OLD_TAG_TARGETS: Record<string, string | undefined> = {
  session: "agent",
  agent: "delegate",
  triage: "triage",
};

/**
 * Reads a stored value of any age or shape: anything that is not this
 * version's shape counts as no attachments, and unknown parts are dropped.
 */
export function readAttachments(value: unknown): PersistedAttachments {
  if (value === null || typeof value !== "object") {
    return NO_ATTACHMENTS;
  }
  const record = value as { version?: unknown; bots?: unknown };
  if (record.version !== 1 || record.bots === null || typeof record.bots !== "object") {
    return NO_ATTACHMENTS;
  }
  const bots: Record<string, PersistedBot> = {};
  for (const [bot, entry] of Object.entries(record.bots as Record<string, unknown>)) {
    if (bot === "" || entry === null || typeof entry !== "object") {
      continue;
    }
    const delegation = readDelegation((entry as { delegation?: unknown }).delegation);
    const handlers = readWidgetHandlers((entry as { widgetHandlers?: unknown }).widgetHandlers);
    const tags = readTagOverrides((entry as { tagOverrides?: unknown }).tagOverrides);
    const topics = readTopicWatches((entry as { topicWatches?: unknown }).topicWatches);
    const offline = (entry as { offline?: unknown }).offline;
    const roles = readRoles((entry as { roles?: unknown }).roles);
    bots[bot] = {
      ...(delegation !== undefined && { delegation }),
      ...(handlers !== undefined && { widgetHandlers: handlers }),
      ...(tags !== undefined && { tagOverrides: tags }),
      ...(topics !== undefined && { topicWatches: topics }),
      ...((offline === "hold" || offline === "front-desk") && { offline }),
      ...(roles !== undefined && { roles }),
    };
  }
  return { version: 1, bots };
}

const WIDGET_TYPE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const WIDGET_ROUTES = ["agent", "triage", "delegate"];

function readWidgetHandlers(value: unknown): Record<string, PersistedWidgetHandler> | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const handlers: Record<string, PersistedWidgetHandler> = {};
  for (const [type, entry] of Object.entries(value as Record<string, unknown>)) {
    if (type !== DEFAULT_WIDGET_TYPE && !WIDGET_TYPE.test(type)) {
      continue;
    }
    if (entry === null || typeof entry !== "object") {
      continue;
    }
    const h = entry as Record<string, unknown>;
    const route =
      h.route ?? (typeof h.mode === "string" ? (OLD_WIDGET_MODES[h.mode] ?? h.mode) : undefined);
    if (typeof route !== "string" || !WIDGET_ROUTES.includes(route)) {
      continue;
    }
    handlers[type] = {
      route: route as PersistedWidgetHandler["route"],
      ...(typeof h.model === "string" && h.model !== "" && { model: h.model }),
      ...(typeof h.instructions === "string" &&
        h.instructions !== "" && { instructions: h.instructions }),
      ...(typeof h.session === "string" && h.session !== "" && { session: h.session }),
    };
  }
  return Object.keys(handlers).length === 0 ? undefined : handlers;
}

const TAG = /^[\p{L}\p{N}_]{1,64}$/u;

/** Stored tag changes; the switchboard validates their settings again when they are sent. */
function readTagOverrides(value: unknown): PersistedTagOverride[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const overrides: PersistedTagOverride[] = [];
  for (const entry of value) {
    if (entry === null || typeof entry !== "object") {
      continue;
    }
    const { tag, watch } = entry as { tag?: unknown; watch?: unknown };
    if (typeof tag !== "string" || !TAG.test(tag)) {
      continue;
    }
    overrides.push(
      watch !== null && typeof watch === "object" && !Array.isArray(watch)
        ? { tag, watch: renamedWatch(watch as Record<string, unknown>) }
        : { tag },
    );
  }
  return overrides.length === 0 ? undefined : overrides;
}

/** Stored topic watches; the switchboard validates their settings again when they are sent. */
function readTopicWatches(value: unknown): PersistedTopicWatch[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const watches: PersistedTopicWatch[] = [];
  for (const entry of value) {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      continue;
    }
    const watch = entry as Record<string, unknown>;
    if (
      typeof watch.chat !== "number" ||
      !Number.isSafeInteger(watch.chat) ||
      typeof watch.topic !== "number" ||
      !Number.isSafeInteger(watch.topic)
    ) {
      continue;
    }
    watches.push(watch as unknown as PersistedTopicWatch);
  }
  return watches.length === 0 ? undefined : watches;
}

type PersistedWatch = NonNullable<PersistedTagOverride["watch"]>;

/** A stored tag change in config form, with an old `to:` read as its `route:`. */
function renamedWatch(watch: Record<string, unknown>): PersistedWatch {
  const { to, ...rest } = watch;
  const route = typeof to === "string" ? OLD_TAG_TARGETS[to] : undefined;
  if (rest.route === undefined && route !== undefined) {
    rest.route = route;
  }
  return rest as PersistedWatch;
}

function readDelegation(value: unknown): PersistedDelegation | undefined {
  if (value === null || typeof value !== "object") {
    return undefined;
  }
  const d = value as Record<string, unknown>;
  const mode = typeof d.mode === "string" ? (OLD_DELEGATE_MODES[d.mode] ?? d.mode) : undefined;
  if (mode === undefined || !MODES.includes(mode)) {
    return undefined;
  }
  return {
    mode: mode as PersistedDelegation["mode"],
    ...(typeof d.model === "string" && d.model !== "" && { model: d.model }),
    ...(typeof d.instructions === "string" &&
      d.instructions !== "" && {
        instructions: d.instructions,
      }),
    ...(d.replaceInstructions === true && { replaceInstructions: true }),
    ...((d.escalation === "message" || d.escalation === "tool") && { escalation: d.escalation }),
  };
}

/** Attached to `bot` (keeping its delegation, if any). */
export function withBot(state: PersistedAttachments, bot: string): PersistedAttachments {
  return { version: 1, bots: { ...state.bots, [bot]: state.bots[bot] ?? {} } };
}

/** No longer attached to `bot`. */
export function withoutBot(state: PersistedAttachments, bot: string): PersistedAttachments {
  const { [bot]: _gone, ...bots } = state.bots;
  return { version: 1, bots };
}

/**
 * Records (or, with `undefined`, clears) a bot's delegation. Only for a bot
 * the session is attached to: delegating needs an attached session.
 */
export function withDelegation(
  state: PersistedAttachments,
  bot: string,
  delegation: PersistedDelegation | undefined,
): PersistedAttachments {
  const entry = state.bots[bot];
  if (entry === undefined) {
    return state;
  }
  const { delegation: _old, ...rest } = entry;
  return {
    version: 1,
    bots: { ...state.bots, [bot]: delegation === undefined ? rest : { ...rest, delegation } },
  };
}

/**
 * Records (or, with `undefined`, clears) what the bot does with this
 * session's messages while it is away. Only for a bot the session is attached to.
 */
export function withOffline(
  state: PersistedAttachments,
  bot: string,
  offline: "hold" | "front-desk" | undefined,
): PersistedAttachments {
  const entry = state.bots[bot];
  if (entry === undefined) {
    return state;
  }
  const { offline: _old, ...rest } = entry;
  return {
    version: 1,
    bots: { ...state.bots, [bot]: offline === undefined ? rest : { ...rest, offline } },
  };
}

/**
 * Records this session's roles on a bot as a person's command set them
 * (docs/design/roles.md); `undefined` clears them (none set). Only for a bot
 * the session is attached to.
 */
export function withRoles(
  state: PersistedAttachments,
  bot: string,
  roles: readonly string[] | undefined,
): PersistedAttachments {
  const entry = state.bots[bot];
  if (entry === undefined) {
    return state;
  }
  const { roles: _old, ...rest } = entry;
  return {
    version: 1,
    bots: { ...state.bots, [bot]: roles === undefined ? rest : { ...rest, roles: [...roles] } },
  };
}

/**
 * Records (or, with `undefined`, clears) the session's handler for one widget
 * type of a bot ({@link DEFAULT_WIDGET_TYPE} for its default). Only for a bot
 * the session is attached to: widget requests go to the attached session.
 */
export function withWidgetHandler(
  state: PersistedAttachments,
  bot: string,
  type: string,
  handler: PersistedWidgetHandler | undefined,
): PersistedAttachments {
  const entry = state.bots[bot];
  if (entry === undefined) {
    return state;
  }
  const { [type]: _old, ...others } = entry.widgetHandlers ?? {};
  const handlers = handler === undefined ? others : { ...others, [type]: handler };
  const { widgetHandlers: _gone, ...rest } = entry;
  return {
    version: 1,
    bots: {
      ...state.bots,
      [bot]: Object.keys(handlers).length === 0 ? rest : { ...rest, widgetHandlers: handlers },
    },
  };
}

/**
 * Records (or, with an empty list, clears) the session's changes to a bot's
 * watched hashtags. Only for a bot the session is attached to.
 */
export function withTagOverrides(
  state: PersistedAttachments,
  bot: string,
  overrides: PersistedTagOverride[],
): PersistedAttachments {
  const entry = state.bots[bot];
  if (entry === undefined) {
    return state;
  }
  const { tagOverrides: _old, ...rest } = entry;
  return {
    version: 1,
    bots: {
      ...state.bots,
      [bot]: overrides.length === 0 ? rest : { ...rest, tagOverrides: overrides },
    },
  };
}

/**
 * Records (or, with an empty list, clears) the forum topics the session
 * watches on a bot. Only for a bot the session is attached to.
 */
export function withTopicWatches(
  state: PersistedAttachments,
  bot: string,
  watches: PersistedTopicWatch[],
): PersistedAttachments {
  const entry = state.bots[bot];
  if (entry === undefined) {
    return state;
  }
  const { topicWatches: _old, ...rest } = entry;
  return {
    version: 1,
    bots: {
      ...state.bots,
      [bot]: watches.length === 0 ? rest : { ...rest, topicWatches: watches },
    },
  };
}

/** A bot's identity for this session, as the switchboard gave it on attach (#225). */
export interface SessionIdentityNote {
  id: string;
  name: string;
}

/**
 * What a session holds with each bot, for the model: its identity with the bot
 * and the subscriptions it set (watched tags and topics, delegation, widget
 * handlers). It comes back after `/clear` or a compaction, when the model no
 * longer remembers setting them. Undefined when no bot is attached.
 */
export function describeHoldings(
  attached: readonly { bot: string; identity?: SessionIdentityNote; entry: PersistedBot }[],
): string | undefined {
  if (attached.length === 0) {
    return undefined;
  }
  const lines = [
    "This session is attached to these teleclaude Telegram bots, and still holds what it set with them earlier (it outlives /clear and compaction):",
  ];
  for (const { bot, identity, entry } of attached) {
    const named = identity === undefined ? "" : ` as "${identity.name}" (identity ${identity.id})`;
    lines.push(`- ${bot}${named}:`);
    const held: string[] = [];
    for (const change of entry.tagOverrides ?? []) {
      held.push(
        change.watch === undefined
          ? `stopped watching #${change.tag}`
          : `watches #${change.tag}${routeNote(change.watch.route)}`,
      );
    }
    for (const watch of entry.topicWatches ?? []) {
      held.push(`watches topic ${watch.topic} in chat ${watch.chat}${routeNote(watch.route)}`);
    }
    if (entry.delegation !== undefined) {
      held.push(`delegates routine messages (${entry.delegation.mode})`);
    }
    for (const [type, handler] of Object.entries(entry.widgetHandlers ?? {})) {
      held.push(
        `${type === DEFAULT_WIDGET_TYPE ? "widget requests" : `${type} widget requests`} go to ${handler.route}`,
      );
    }
    lines.push(
      ...(held.length === 0
        ? ["  nothing beyond the attachment"]
        : held.map((item) => `  ${item}`)),
    );
  }
  lines.push(
    "Change them with tag_watch, topic_watch, delegate and widget_handler; /teleclaude forget drops the identity and all of it.",
  );
  return lines.join("\n");
}

function routeNote(route: string | undefined): string {
  return route === undefined ? "" : ` (to ${route})`;
}
