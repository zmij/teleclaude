/**
 * What this session remembers across plugin reloads: the bots it is attached
 * to, and how it delegates each one's messages. Kept in the session's
 * `$.state` (declared in types/index.d.ts; keep the two in step), which
 * outlives a reload while module variables start over. Pure functions only,
 * so they can be unit-tested.
 */

/** How a session delegated a bot's messages, as it asked for it. */
export interface PersistedDelegation {
  mode: "triage" | "agent" | "agent+triage";
  model?: string;
  instructions?: string;
  replaceInstructions?: boolean;
  escalation?: "message" | "tool";
}

export interface PersistedBot {
  delegation?: PersistedDelegation;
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
    bots[bot] = delegation === undefined ? {} : { delegation };
  }
  return { version: 1, bots };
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
  return {
    version: 1,
    bots: { ...state.bots, [bot]: delegation === undefined ? {} : { delegation } },
  };
}
