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
  mode: "triage" | "agent" | "agent+triage";
  model?: string;
  instructions?: string;
  replaceInstructions?: boolean;
  escalation?: "message" | "tool";
}

/** Who answers one widget type's requests, as the session chose it (widget_handler). */
export interface PersistedWidgetHandler {
  mode: "session" | "triage" | "agent";
  model?: string;
  instructions?: string;
}

/**
 * A session's change to one watched hashtag (tag_watch), as the sidecar takes
 * it: the watch in config form (`retention: "3d"`), or none to stop watching.
 */
export interface PersistedTagOverride {
  tag: string;
  watch?: {
    to?: "session" | "triage" | "agent";
    instructions?: string;
    model?: string;
    from?: "allowed" | "all";
    chats?: number[];
    retention?: string;
    priority?: number;
  };
}

/** The key of the default handler among a bot's widget handlers (not a valid widget type). */
export const DEFAULT_WIDGET_TYPE = "*";

export interface PersistedBot {
  delegation?: PersistedDelegation;
  /** Widget handlers chosen in this session, by widget type ({@link DEFAULT_WIDGET_TYPE}: default). */
  widgetHandlers?: Record<string, PersistedWidgetHandler>;
  /** Changes to the bot's watched hashtags made in this session, in order. */
  tagOverrides?: PersistedTagOverride[];
}

export interface PersistedAttachments {
  version: 1;
  bots: Record<string, PersistedBot>;
}

export const NO_ATTACHMENTS: PersistedAttachments = { version: 1, bots: {} };

const MODES = ["triage", "agent", "agent+triage"];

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
    bots[bot] = {
      ...(delegation !== undefined && { delegation }),
      ...(handlers !== undefined && { widgetHandlers: handlers }),
      ...(tags !== undefined && { tagOverrides: tags }),
    };
  }
  return { version: 1, bots };
}

const WIDGET_TYPE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const WIDGET_MODES = ["session", "triage", "agent"];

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
    if (typeof h.mode !== "string" || !WIDGET_MODES.includes(h.mode)) {
      continue;
    }
    handlers[type] = {
      mode: h.mode as PersistedWidgetHandler["mode"],
      ...(typeof h.model === "string" && h.model !== "" && { model: h.model }),
      ...(typeof h.instructions === "string" &&
        h.instructions !== "" && { instructions: h.instructions }),
    };
  }
  return Object.keys(handlers).length === 0 ? undefined : handlers;
}

const TAG = /^[\p{L}\p{N}_]{1,64}$/u;

/** Stored tag changes; the sidecar validates their settings again when they are sent. */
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
        ? { tag, watch: watch as NonNullable<PersistedTagOverride["watch"]> }
        : { tag },
    );
  }
  return overrides.length === 0 ? undefined : overrides;
}

function readDelegation(value: unknown): PersistedDelegation | undefined {
  if (value === null || typeof value !== "object") {
    return undefined;
  }
  const d = value as Record<string, unknown>;
  if (typeof d.mode !== "string" || !MODES.includes(d.mode)) {
    return undefined;
  }
  return {
    mode: d.mode as PersistedDelegation["mode"],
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
