import type { Request, SandboxRunnerProfile, SessionSendTarget } from "../shared/protocol.js";
import {
  creatorsOf,
  digestCaps,
  type SandboxesConfig,
  type SandboxProfile,
  sandboxChats,
  sandboxRepos,
  sandboxRoles,
} from "../shared/sandboxes.js";
import { routeAsSendTarget, type TimerDo } from "../shared/timers.js";

/**
 * What a sandbox link may ask (docs/design/sandboxes.md, "What a sandbox
 * session may do"). Pure: the switchboard gives it the link's profile, the
 * session's creator and what it knows of other sessions, and serves only what
 * comes back. A request is refused, served as it is, or served changed (a
 * chat filled in, an app's isolation forced).
 *
 * A sandbox session holds the roles its profile and creator give it
 * (`sandboxRoles`): it answers its roles' work (picks, commands routed to
 * them), acts on GitHub as its roles' App, and edits settings only through a
 * role with `settings: true`. It still has no owner powers.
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
  /**
   * The GitHub Apps the session's roles are bound to (`roles.<role>.github-app`),
   * in the order it holds them: the only Apps it may name.
   */
  roleApps?: readonly string[];
  /** A role it holds (by the config) has `settings: true`. */
  settings?: boolean;
  /** Whether an extension tool edits the bot's settings (only for a settings role). */
  settingsTool?: (tool: string) => boolean;
  /** It holds the bot's secretary role (by the config). */
  secretary?: boolean;
  /** Whether an extension tool is the secretary role's (only for a session holding it). */
  secretaryTool?: (tool: string) => boolean;
  /**
   * Whether an extension tool is for sandbox sessions too (its `sandbox: true`): the extension
   * gates it for them itself.
   */
  sandboxTool?: (tool: string) => boolean;
}

/** The roles a sandbox session holds: its creator's and its profile's, by the config alone. */
function heldOf(context: SandboxContext): string[] {
  return sandboxRoles(context.config, context.profile, context.creator);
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
  // Only messages handed to the session itself (the switchboard checks): its own queue.
  queue: allow,
  "session-facts": allow,
  rename: allow,
  settings: allow,
  "session-setting": allow,
  delegation: allow,
  extensions: allow,
  "hand-off": allow,
  "hand-off-fetch": allow,
  // Its permission prompts go to the owner (and its creator's terminal shows them waiting):
  // its runner relays them (sandbox-runner); the plugin's own relay stands aside for it.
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
  "bot-plans": refuse(`bot-plans ${OWNER_ONLY}`),
  // The owner's personal chats (secretary mode): the switchboard checks the role.
  secretary: allow,
  "guard-decide": refuse(`guard-decide ${OWNER_ONLY}`),
  "welcome-post": refuse(`welcome-post ${OWNER_ONLY}`),
  inline: refuse(`inline ${OWNER_ONLY}`),
  "bot-profile": refuse(`bot-profile ${OWNER_ONLY}`),
  handoff: refuse(`handoff ${OWNER_ONLY}`),
  "runner-restart": refuse(`runner restarts ${OWNER_ONLY}`),
  "all-watch": refuse(`all-watch ${OWNER_ONLY}`),
  "runtime-settings": refuse(`runtime-settings ${OWNER_ONLY}`),
  // Its own jobs only, owned by the sandbox (its creator): the switchboard scopes them, and the
  // jail and the program rule decide what runs (docs/jobs.md#owners-and-the-jail).
  jobs: allow,
  usage: refuse(`usage ${OWNER_ONLY}`),
  // The file lands in the owner's folders, which a sandbox can't read.
  "one-shot-link": refuse("one-shot links are for the owner's own sessions, not sandboxes"),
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
  "model-capabilities": refuse("a sandbox link makes no model calls"),
  "busy-folders": refuse("a sandbox link hosts no spawns"),
  "sandbox-runner": allow,
  runner: refuse("a sandbox's runner takes no terminal in the owner's chat"),
  "runner-link": refuse("a sandbox link hosts no spawns"),
  // The envoy links the owner's own account, on the owner's private socket only.
  envoy: refuse("a sandbox link is no envoy"),
  // Another bot's switchboard, on the owner's private socket only.
  "bot-alert": refuse("a sandbox link is no switchboard"),
  "account-state": refuse("a sandbox link is no envoy"),
  "account-login": refuse("a sandbox link is no envoy"),
  "account-history": refuse("a sandbox link is no envoy"),
  "account-media": refuse("a sandbox link is no envoy"),
  "account-peer-action": refuse("a sandbox link is no envoy"),
  "account-renamed": refuse("a sandbox link is no envoy"),
  "account-removed": refuse("a sandbox link is no envoy"),
  "runner-status": refuse("a sandbox link takes no runner topic"),
  "runner-check": refuse("a sandbox link takes no runner topic"),
  "runner-redact": refuse("a sandbox link takes no runner topic"),
  "runner-commands": refuse("a sandbox link takes no runner topic"),
  "model-call-result": refuse("a sandbox link makes no model calls"),
  // The channel between extension parts and the spawn form's queries are runners' (#364).
  "part-call": refuse("a sandbox link carries no extension channel"),
  "part-call-answer": refuse("a sandbox link carries no extension channel"),
  "part-event": refuse("a sandbox link carries no extension channel"),
  "spawn-query-answer": refuse("a sandbox session answers no spawn queries"),
  // Roles: the ones its profile and creator give it, set by the config alone.
  roles: (request: Request & { type: "roles" }, context) => {
    const held = heldOf(context);
    return request.roles.every((role) => held.includes(role))
      ? { ok: true, request }
      : no(
          held.length === 0
            ? "a sandbox session holds the roles its profile and creator give it (roles: in the config): none here"
            : `a sandbox session holds the roles its profile and creator give it (roles: in the config): ${held.join(", ")}`,
        );
  },
  lead: refuse("a sandbox session leads no roles: /role lead is the owner's"),
  // A message routed to it, which its triage hands to a role (the switchboard checks it).
  "handoff-message": allow,
  "handoff-refusal": allow,
  // Its roles' work: a pick or a bot command routed to a role it holds.
  "role-pick-answer": (request: Request, context) =>
    heldOf(context).length > 0
      ? { ok: true, request }
      : no("a sandbox session picks only for roles it holds"),
  // Inline queries come from chats no session sees; a sandbox session is never asked.
  "inline-discover-answer": refuse("inline queries are never handed to a sandbox session"),
  "command-answer": (request: Request, context) =>
    heldOf(context).length > 0
      ? { ok: true, request }
      : no("bot commands are answered by the front desk, or the sessions holding their role"),
  // Its own identity only.
  forget: (request: Request & { type: "forget" }) =>
    request.identity === undefined
      ? { ok: true, request }
      : no("a sandbox session forgets only its own identity"),
  // The sessions list is filtered by the switchboard to those it may talk to.
  sessions: allow,
  // The switchboard reads a sandbox session only what it sent or received.
  "session-history": allow,
  "session-send": (request: Request & { type: "session-send" }, context) => {
    if (request.to === undefined) {
      // An answer to a multicast it got: back to that multicast's sender only.
      return { ok: true, request };
    }
    const why = context.sendTarget(request.to);
    return why === undefined ? { ok: true, request } : no(why);
  },
  // A claim on what was sent to it (the switchboard checks it was).
  claim: allow,
  // Timers: its own only; routed only to whom it may send (checked again when one fires).
  timer: (request: Request & { type: "timer" }, context) => {
    const action = request.action;
    if (action.kind === "list" && action.all === true) {
      return no("a sandbox session lists only its own timers");
    }
    if (action.kind !== "set") {
      return { ok: true, request };
    }
    if (action.spec.do !== undefined) {
      const done = sandboxTimerDo(action.spec.do, context);
      return done.ok
        ? {
            ok: true,
            request: { ...request, action: { ...action, spec: { ...action.spec, do: done.do } } },
          }
        : done;
    }
    if (action.spec.route === undefined || action.spec.route.kind === "self") {
      return { ok: true, request };
    }
    const why = context.sendTarget(routeAsSendTarget(action.spec.route));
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
  // GitHub: tokens for its repositories, as its roles' App; settings tools through a settings
  // role; the secretary role's tools through that role (the role decides, as for `secretary`);
  // the tools their extensions open to sandboxes (`sandbox: true`), which gate them.
  "extension-call": (request: Request & { type: "extension-call" }, context) =>
    request.tool === GITHUB_TOKEN_TOOL
      ? githubToken(request, context)
      : context.settingsTool?.(request.tool) === true
        ? context.settings === true
          ? { ok: true, request }
          : no(
              `${request.tool} edits the bot's settings: only for a session holding a role with settings: true (given by its profile or creator in the config)`,
            )
        : context.secretaryTool?.(request.tool) === true
          ? context.secretary === true
            ? { ok: true, request }
            : no(`${request.tool} is the secretary role's: only for a session holding it`)
          : context.sandboxTool?.(request.tool) === true
            ? { ok: true, request }
            : no(
                `extension tool ${request.tool} is not for sandbox sessions; only ${GITHUB_TOKEN_TOOL}, the tools their extensions open to sandboxes, the settings tools for a settings role, and the secretary role's tools for that role`,
              ),
  apps: (request: Request & { type: "apps" }, context) => apps(request, context),
};

/**
 * What an action timer of a sandbox session's may do, when it is set and
 * again when it fires (docs/timers.md#action-timers): post or unpin only in
 * the chats it posts in (its creator's DM by default), close only its own
 * polls. Returns the action with its chat filled in.
 */
export function sandboxTimerDo(
  action: TimerDo,
  context: SandboxContext,
): { ok: true; do: TimerDo } | { ok: false; reason: string } {
  if (action.kind === "close-poll") {
    return context.madePoll(action.pollId)
      ? { ok: true, do: action }
      : { ok: false, reason: "a sandbox session closes only its own polls" };
  }
  const chatId = action.chatId ?? defaultChat(context);
  if (chatId === undefined) {
    return { ok: false, reason: NAME_A_CHAT };
  }
  if (!postable(chatId, context)) {
    return { ok: false, reason: outside(chatId, context) };
  }
  return { ok: true, do: { ...action, chatId } };
}

function githubToken(
  request: Request & { type: "extension-call" },
  context: SandboxContext,
): SandboxVerdict {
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
  // Its roles' App, chosen by the extension (it knows the caller is a sandbox): never another.
  const apps = context.roleApps ?? [];
  if (input.app !== undefined && !apps.includes(input.app as string)) {
    return no(
      apps.length === 0
        ? "a sandbox session names no GitHub App: it acts as its roles' App (none of its roles has one), else the bot's default App"
        : `a sandbox session acts as its roles' GitHub App (${apps.join(", ")}), never another`,
    );
  }
  return { ok: true, request: { ...request, input: { ...input, repo } } };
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
  /** Whether a session's briefs are on (#409): the owner's `/brief`, else the profile's. */
  briefOn: (creator: number | undefined) => boolean = () => profile.brief === true,
): SandboxRunnerProfile {
  return {
    bot,
    profile: profile.name,
    per: profile.per,
    frontDesk: profile.frontDesk,
    container: profile.container,
    repos: [...profile.repos],
    roles: sandboxRoles(config, profile, undefined),
    creators: creatorsOf(config, profile.name)
      .filter((creator) => only === undefined || creator.id === only)
      .map((creator) => ({
        id: creator.id,
        name: creator.name,
        repos: [...creator.repos],
        roles: sandboxRoles(config, profile, creator.id),
        ...(profile.per === "creator" && briefOn(creator.id) && { brief: true as const }),
      })),
    ...(profile.per === "profile" && briefOn(undefined) && { brief: true as const }),
    digest: digestCaps(profile),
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
