import type { Request, SandboxRunnerProfile, SessionSendTarget } from "../shared/protocol.js";
import {
  creatorsOf,
  type SandboxesConfig,
  type SandboxProfile,
  sandboxChats,
  sandboxGithubApp,
  sandboxRepos,
} from "../shared/sandboxes.js";

/**
 * What a sandbox link may ask (docs/design/sandboxes.md, "What a sandbox
 * session may do"). Pure: the switchboard gives it the link's profile, the
 * session's creator and what it knows of other sessions, and serves only what
 * comes back. A request is refused, served as it is, or served changed (a
 * chat filled in, an app's isolation forced, a GitHub App named).
 *
 * Every request type has a rule here, so a new one fails the type check until
 * it is given one: default deny.
 */

/** What the policy is decided by. */
export interface SandboxContext {
  config: SandboxesConfig;
  profile: SandboxProfile;
  /** The session's creator, once named; none in a `per: profile` session. */
  creator: number | undefined;
  /**
   * The creator opened their private chat with the bot, so it can message
   * them; until then the session's terminal is the owner's DM.
   */
  creatorConnected: boolean;
  /** The session has a terminal in the owner's DM (`owner-terminal`, or its creator not connected yet). */
  ownerTerminal: boolean;
  /** The owner's Telegram id (their DM's chat id). */
  ownerId: number;
  /**
   * Why a `session_send` may not go to this target, or undefined when it may:
   * the front desk, and sessions of the profiles it `talks-to`.
   */
  sendTarget: (to: SessionSendTarget) => string | undefined;
  /** Whether this session made the poll. */
  madePoll: (pollId: string) => boolean;
}

export type SandboxVerdict = { ok: true; request: Request } | { ok: false; reason: string };

/** The GitHub extension's token tool: the one extension call a sandbox makes. */
export const GITHUB_TOKEN_TOOL = "github_token";

const OWNER_ONLY = "is owner-level: never from a sandbox";

type Rule = (request: never, context: SandboxContext) => SandboxVerdict;

const allow: Rule = (request: Request) => ({ ok: true, request });
const refuse =
  (why: string): Rule =>
  () => ({ ok: false, reason: why });

function no(reason: string): SandboxVerdict {
  return { ok: false, reason };
}

/** The chats a sandbox session may read and post in (its profile's, its creators' DMs). */
function chatsOf(context: SandboxContext): Set<number> {
  return sandboxChats(context.config, context.profile, context.creator);
}

/**
 * Where a chat-scoped request goes when it names no chat: its creator's DM, or
 * the owner's (its topic there) while the creator has not connected yet.
 */
function defaultChat(context: SandboxContext): number | undefined {
  return context.creator !== undefined && !context.creatorConnected
    ? context.ownerId
    : context.creator;
}

/**
 * A chat the sandbox posts in: its chats, and the owner's DM when the owner
 * opted in (`owner-terminal`); reading the owner's DM is never allowed.
 */
function postable(chatId: number, context: SandboxContext): boolean {
  return chatsOf(context).has(chatId) || (context.ownerTerminal && chatId === context.ownerId);
}

function readable(chatId: number, context: SandboxContext): boolean {
  return chatsOf(context).has(chatId);
}

function outside(chatId: number, context: SandboxContext): string {
  return `chat ${chatId} is outside sandbox ${context.profile.name}: only its chats (${[
    ...chatsOf(context),
  ].join(", ")})`;
}

const NAME_A_CHAT = "name the chat (chat_id): a sandbox session has no default chat";

/** A request with an optional top-level `chatId`: filled in with the creator's DM, then checked. */
function inChat(kind: "post" | "read"): Rule {
  return (request: Request & { chatId?: number }, context: SandboxContext) => {
    const chatId = request.chatId ?? defaultChat(context);
    if (chatId === undefined) {
      return no(NAME_A_CHAT);
    }
    const fits = kind === "post" ? postable(chatId, context) : readable(chatId, context);
    if (!fits) {
      return no(outside(chatId, context));
    }
    return { ok: true, request: { ...request, chatId } as Request };
  };
}

const RULES: { [K in Request["type"]]: Rule } = {
  // The link's own plumbing.
  register: allow,
  attach: allow,
  detach: allow,
  upload: allow,
  fetch: allow,
  meter: allow,
  limits: allow,
  status: allow,
  health: allow,
  "bot-settings": allow,
  "session-model": allow,
  "session-facts": allow,
  rename: allow,
  settings: allow,
  delegation: allow,
  extensions: allow,
  "hand-off": allow,
  "hand-off-fetch": allow,
  // Its permission prompts go to the owner (and its creator's terminal shows them waiting).
  permission: allow,
  "owner-request": allow,
  // Known by its socket: a sandbox link proves and names nothing.
  "auth-challenge": refuse("a sandbox link is known by its socket; it proves no OS user"),
  "auth-prove": refuse("a sandbox link is known by its socket; it proves no OS user"),
  "auth-remote": refuse("a sandbox link is known by its socket; it names no user or host"),
  // Owner-level and admin, whatever share.trusted says.
  shutdown: refuse(`shutdown ${OWNER_ONLY}`),
  "resume-polling": refuse(`resume-polling ${OWNER_ONLY}`),
  "reload-config": refuse(`reload-config ${OWNER_ONLY}`),
  admin: refuse(`admin ${OWNER_ONLY}`),
  access: refuse(`access ${OWNER_ONLY}`),
  bots: refuse(`bots ${OWNER_ONLY}`),
  logs: refuse(`logs ${OWNER_ONLY}`),
  "guard-decide": refuse(`guard-decide ${OWNER_ONLY}`),
  "welcome-post": refuse(`welcome-post ${OWNER_ONLY}`),
  inline: refuse(`inline ${OWNER_ONLY}`),
  handoff: refuse(`handoff ${OWNER_ONLY}`),
  "all-watch": refuse(`all-watch ${OWNER_ONLY}`),
  "runtime-settings": refuse(`runtime-settings ${OWNER_ONLY}`),
  usage: refuse(`usage ${OWNER_ONLY}`),
  metrics: refuse(`metrics ${OWNER_ONLY}`),
  info: refuse(`info ${OWNER_ONLY}`),
  stickers: refuse(`stickers ${OWNER_ONLY}: the bot's sticker packs are the owner's`),
  commands: refuse("commands add to the bot's menu: the owner's"),
  "extension-command": refuse("extension commands are the owner's"),
  widget: refuse("widgets are not for sandbox sessions yet"),
  // No spawns. The profile's runner (teleclaude run --sandbox) runs its sessions through
  // sandbox-runner alone, which the switchboard checks against the profile; it takes no
  // terminal in the owner's chat, so none of the runner's owner-chat requests.
  spawn: refuse("a sandbox session spawns nothing"),
  "spawn-answer": refuse("a sandbox link hosts no spawns"),
  "spawn-models": refuse("a sandbox link hosts no spawns"),
  "busy-folders": refuse("a sandbox link hosts no spawns"),
  "sandbox-runner": allow,
  runner: refuse("a sandbox's runner takes no terminal in the owner's chat"),
  "runner-status": refuse("a sandbox link takes no runner topic"),
  "runner-check": refuse("a sandbox link takes no runner topic"),
  "runner-redact": refuse("a sandbox link takes no runner topic"),
  "runner-commands": refuse("a sandbox link takes no runner topic"),
  // The channel between extension parts and the spawn form's queries are runners' (#364).
  "part-call": refuse("a sandbox link carries no extension channel"),
  "part-call-answer": refuse("a sandbox link carries no extension channel"),
  "part-event": refuse("a sandbox link carries no extension channel"),
  "spawn-query-answer": refuse("a sandbox session answers no spawn queries"),
  // Roles: none, but the front desk on a profile that hosts it.
  roles: (request: Request & { type: "roles" }, context) =>
    request.roles.every((role) => role === "front-desk") &&
    (request.roles.length === 0 || context.profile.frontDesk)
      ? { ok: true, request }
      : no(
          context.profile.frontDesk
            ? "a sandbox session may hold only the front desk"
            : "a sandbox session holds no roles",
        ),
  lead: refuse("a sandbox session leads no roles"),
  "role-pick-answer": (request: Request, context) =>
    context.profile.frontDesk ? { ok: true, request } : no("a sandbox session picks no roles"),
  "command-answer": (request: Request, context) =>
    context.profile.frontDesk
      ? { ok: true, request }
      : no("bot commands are answered by the front desk"),
  // Its own identity only.
  forget: (request: Request & { type: "forget" }) =>
    request.identity === undefined
      ? { ok: true, request }
      : no("a sandbox session forgets only its own identity"),
  // The sessions list is filtered by the switchboard to those it may talk to.
  sessions: allow,
  "session-send": (request: Request & { type: "session-send" }, context) => {
    if (request.to === undefined) {
      // An answer to a multicast it got: back to that multicast's sender only.
      return { ok: true, request };
    }
    const why = context.sendTarget(request.to);
    return why === undefined ? { ok: true, request } : no(why);
  },
  // Chats: posting.
  send: (request: Request & { type: "send" }, context) =>
    request.fanOut !== undefined && !context.ownerTerminal
      ? no("the owner's @all is not for sandbox sessions")
      : inChat("post")(request as never, context),
  "send-media": (request: Request & { type: "send-media" }, context) =>
    request.fanOut !== undefined && !context.ownerTerminal
      ? no("the owner's @all is not for sandbox sessions")
      : inChat("post")(request as never, context),
  edit: inChat("post"),
  "delete-own": inChat("post"),
  draft: inChat("post"),
  react: inChat("post"),
  "chat-action": inChat("post"),
  "button-presses": inChat("post"),
  // The user picker: in its creator's DM, at most (never the owner's, even as its terminal).
  "request-users": (request: Request & { type: "request-users" }, context) => {
    if (context.creator === undefined) {
      return no("a sandbox session with no creator asks no one to share users");
    }
    const chatId = request.chatId ?? context.creator;
    if (chatId !== context.creator) {
      return no("a sandbox session asks for users only in its creator's DM");
    }
    if (!context.creatorConnected) {
      return no("its creator has not opened their private chat with the bot yet");
    }
    return { ok: true, request: { ...request, chatId } };
  },
  "poll-create": (request: Request & { type: "poll-create" }, context) => {
    const chatId = request.poll.chatId ?? defaultChat(context);
    if (chatId === undefined) {
      return no(NAME_A_CHAT);
    }
    if (!readable(chatId, context)) {
      return no(outside(chatId, context));
    }
    return { ok: true, request: { ...request, poll: { ...request.poll, chatId } } };
  },
  "poll-close": (request: Request & { type: "poll-close" }, context) =>
    context.madePoll(request.pollId)
      ? { ok: true, request }
      : no("a sandbox session closes only its own polls"),
  "poll-results": (request: Request & { type: "poll-results" }, context) =>
    context.madePoll(request.pollId)
      ? { ok: true, request }
      : no("a sandbox session reads only its own polls"),
  // Filtered by the switchboard to its chats.
  polls: allow,
  contacts: allow,
  forward: (request: Request & { type: "forward" }, context) => {
    const to = request.chatId ?? defaultChat(context);
    const from = request.fromChatId ?? defaultChat(context);
    if (to === undefined || from === undefined) {
      return no(NAME_A_CHAT);
    }
    for (const chatId of [to, from]) {
      if (!readable(chatId, context)) {
        return no(outside(chatId, context));
      }
    }
    return { ok: true, request: { ...request, chatId: to, fromChatId: from } };
  },
  // Chats: reading.
  history: inChat("read"),
  "history-count": inChat("read"),
  keep: inChat("read"),
  pins: inChat("read"),
  topics: inChat("read"),
  download: inChat("read"),
  transcribe: inChat("read"),
  "reactions-subscribe": inChat("read"),
  "reactions-unsubscribe": inChat("read"),
  // Watches: topic watches in its chats; hashtags reach every chat, so none.
  "topic-watches": (request: Request & { type: "topic-watches" }, context) => {
    for (const watch of request.watches ?? []) {
      if (!readable(watch.chatId, context)) {
        return no(outside(watch.chatId, context));
      }
    }
    return { ok: true, request };
  },
  tags: (request: Request & { type: "tags" }) =>
    (request.overrides ?? []).length === 0
      ? { ok: true, request }
      : no("hashtag watches reach every chat: not for sandbox sessions"),
  // GitHub: tokens for its repositories, from its App.
  "extension-call": (request: Request & { type: "extension-call" }, context) =>
    githubToken(request, context),
  apps: (request: Request & { type: "apps" }, context) => apps(request, context),
};

function githubToken(
  request: Request & { type: "extension-call" },
  context: SandboxContext,
): SandboxVerdict {
  if (request.tool !== GITHUB_TOKEN_TOOL) {
    return no(
      `extension tool ${request.tool} is not for sandbox sessions; only ${GITHUB_TOKEN_TOOL}`,
    );
  }
  const input =
    typeof request.input === "object" && request.input !== null && !Array.isArray(request.input)
      ? (request.input as Record<string, unknown>)
      : {};
  const repos = sandboxRepos(context.config, context.profile, context.creator);
  const repo = input.repo;
  if (typeof repo !== "string" || !repos.some((own) => own.toLowerCase() === repo.toLowerCase())) {
    return no(
      repos.length === 0
        ? `sandbox ${context.profile.name} has no repositories`
        : `a token only for the sandbox's repositories (${repos.join(", ")}): name one`,
    );
  }
  const app = sandboxGithubApp(context.config, context.profile, context.creator);
  if (app === undefined) {
    return no(`sandbox ${context.profile.name} names no GitHub App (github-app)`);
  }
  if (input.app !== undefined && input.app !== app) {
    return no(`a sandbox session acts as its own GitHub App, ${app}`);
  }
  // Its App, always: never the bot's configured token.
  return { ok: true, request: { ...request, input: { ...input, repo, app } } };
}

function apps(request: Request & { type: "apps" }, context: SandboxContext): SandboxVerdict {
  const action = request.action;
  switch (action.kind) {
    case "answer":
      return { ok: true, request };
    case "publish": {
      if (action.isolation !== undefined && action.isolation !== "sandbox") {
        return no("a sandbox's apps run with sandbox isolation");
      }
      const allowed = sandboxAppAccess(context);
      const asked = action.access;
      if (asked !== undefined && !accessWithin(asked, allowed)) {
        return no(
          `an app's access is no wider than the sandbox's chats and creators (${JSON.stringify(allowed)})`,
        );
      }
      return {
        ok: true,
        request: {
          ...request,
          action: { ...action, isolation: "sandbox", access: asked ?? allowed },
        },
      };
    }
    default:
      return no(`apps ${action.kind} is not for sandbox sessions yet; publish and answer are`);
  }
}

/** The widest access a sandbox's app may have: its chats and its creators. */
export function sandboxAppAccess(context: SandboxContext): {
  users: number[];
  dm: false;
  group: false;
  chats: number[];
} {
  const chats = [...chatsOf(context)];
  return {
    users: chats.filter((chatId) => chatId > 0),
    dm: false,
    group: false,
    chats: chats.filter((chatId) => chatId < 0),
  };
}

/** Whether an app's asked access (as written, before the apps module parses it) fits. */
function accessWithin(asked: unknown, allowed: { users: number[]; chats: number[] }): boolean {
  if (asked === "owner") {
    return true;
  }
  if (typeof asked !== "object" || asked === null || Array.isArray(asked)) {
    return false;
  }
  const record = asked as Record<string, unknown>;
  if (record.dm === true || record.group === true) {
    return false;
  }
  const ids = (key: string): number[] | undefined => {
    const value = record[key];
    if (value === undefined) {
      return [];
    }
    return Array.isArray(value) && value.every((item) => typeof item === "number")
      ? (value as number[])
      : undefined;
  };
  const users = ids("users");
  const chats = ids("chats");
  const known = Object.keys(record).every((key) => ["users", "chats", "dm", "group"].includes(key));
  return (
    known &&
    users !== undefined &&
    chats !== undefined &&
    users.every((user) => allowed.users.includes(user)) &&
    chats.every((chat) => allowed.chats.includes(chat))
  );
}

/** What a profile's runner is told when it claims the profile: nothing secret, no chats. */
export function sandboxRunnerProfile(
  bot: string,
  config: SandboxesConfig,
  profile: SandboxProfile,
  /** A runner that claimed one creator: it is told of that creator alone. */
  only?: number,
): SandboxRunnerProfile {
  return {
    bot,
    profile: profile.name,
    per: profile.per,
    frontDesk: profile.frontDesk,
    container: profile.container,
    repos: [...profile.repos],
    creators: creatorsOf(config, profile.name)
      .filter((creator) => only === undefined || creator.id === only)
      .map((creator) => ({
        id: creator.id,
        name: creator.name,
        repos: [...creator.repos],
      })),
    ...(only !== undefined && { creator: only }),
    ...(profile.model !== undefined && { model: profile.model }),
    ...(profile.models !== undefined && { models: profile.models }),
    ...(profile.plan !== undefined && { plan: profile.plan }),
  };
}

/** Decides a sandbox link's request. */
export function sandboxVerdict(request: Request, context: SandboxContext): SandboxVerdict {
  const rule = RULES[request.type] as (request: Request, context: SandboxContext) => SandboxVerdict;
  return rule(request, context);
}
