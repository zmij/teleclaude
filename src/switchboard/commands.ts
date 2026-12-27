import { formatDuration } from "../shared/config.js";
import { formatImageUsage, IMAGE_USAGE_BYS, type ImageUsageBy } from "../shared/image-usage.js";
import {
  type BotInfo,
  type BotSettings,
  type Delegation,
  type GroupInfo,
  type InfoResult,
  type MySettings,
  type ReloadResult,
  USAGE_BYS,
  USAGE_RANGES,
  type UsageBy,
  type UsageRange,
} from "../shared/protocol.js";
import { formatUsage } from "../shared/usage.js";
import type { SharedUserRef } from "../shared/user-requests.js";
import { ago } from "./health.js";
import { labelImageUsers } from "./image-usage-store.js";
import {
  BOT_COMMANDS,
  type BotCommand,
  senderName,
  type TgMessage,
  type TgUser,
} from "./routing.js";
import type { AccessScope, Grantee, MessageStore } from "./store.js";
import { labelRunners, labelUsers, userNamer } from "./usage-store.js";

/**
 * Answers switchboard commands. Pure apart from the store; the caller sends the
 * returned text to the chat (and thread) the command came from.
 *
 * Owner commands identify the person by a forwarded message: the owner
 * forwards one of their messages to the bot and replies to it with the
 * command, or sends the command shortly after forwarding. A numeric user ID
 * as an argument works too, for people who hide their account when forwarded.
 */

export interface CommandContext {
  ownerId: number;
  store: MessageStore;
  /** Label of the attached session, if any. */
  attachedLabel: string | undefined;
  /** How the attached session handles messages, when it delegates them. */
  delegation?: Delegation | undefined;
  /** The owner's latest forwarded message, if recent enough to count. */
  recentForward: TgMessage | undefined;
  /** The bot overview, or one group's details. */
  describe: (chatId?: number) => Promise<InfoResult>;
  /** Voice transcription state, when known. */
  transcription?: string | undefined;
  /** The switchboard's build and uptime, shown to the owner by /status. */
  build?: { label: string; uptimeMs: number } | undefined;
  /** This bot's own user id: it can never be its own peer. */
  botId?: number | undefined;
  /** The config's `budget-alert` as the switchboard has it now, for /budget_alert. */
  budgetAlertConfigured?: () => boolean;
  /** Reads and changes the bot's own settings, for /inline. */
  settings?: {
    describe: () => Promise<BotSettings>;
    set: (settings: MySettings) => Promise<void>;
    /** The config's inline: keywords, when it has any: then queries are answered. */
    keywords?: () => string[];
  };
  /** `/secretary`: secretary mode's chats and their switches (secretary.ts secretaryCommand). */
  secretary?: (args: string) => string;
  /** Reads the config again and applies what can change live, for /reload_config. */
  reloadConfig?: () => Promise<ReloadResult>;
}

/** At most this many groups are looked up for /info. */
const INFO_MAX_GROUPS = 10;

/** How long after forwarding a message the owner may send the command alone. */
export const RECENT_FORWARD_MS = 10 * 60 * 1000;

export async function answerCommand(
  command: BotCommand,
  args: string,
  message: TgMessage,
  context: CommandContext,
): Promise<string> {
  if (BOT_COMMANDS[command].ownerOnly) {
    if (message.from?.id !== context.ownerId) {
      return `Only the bot's owner can use /${command}.`;
    }
    if (message.chat.type !== "private") {
      return `Use /${command} in your private chat with me.`;
    }
  }
  switch (command) {
    case "help":
      return helpText(message.from?.id === context.ownerId);
    case "status": {
      // Only the owner sees which build runs and since when.
      const running =
        context.build !== undefined && message.from?.id === context.ownerId
          ? `\nteleclaude ${context.build.label}, up ${ago(context.build.uptimeMs)}`
          : "";
      const voice =
        context.transcription === undefined || context.transcription === "not-configured"
          ? ""
          : `\nVoice transcription: ${context.transcription.startsWith("failed") ? "failed" : context.transcription}`;
      if (context.attachedLabel === undefined) {
        return `No Claude session is connected.${voice}${running}`;
      }
      const delegation = context.delegation;
      const delegated =
        delegation === undefined
          ? ""
          : ` (delegating: ${delegation.mode}${delegation.model ? `, ${delegation.model}` : ""})`;
      return `Connected to Claude session: ${context.attachedLabel}${delegated}${voice}${running}`;
    }
    case "users":
      return listUsers(context.store);
    case "allow":
      return allow(args, message, context);
    case "revoke":
      return revoke(args, message, context);
    case "info":
      return info(context);
    case "usage":
      return usageCommand(args, context.store, context.ownerId);
    case "inline":
      return inlineCommand(args, context);
    case "frontdesk":
      // The switchboard's app answers it in a session's own topic (#225); anywhere else, this.
      return "Send /frontdesk in a session's own topic to make that session the front desk.";
    case "rename":
      // The switchboard's app answers it in a session's own topic (#231); anywhere else, this.
      return "Send /rename <name> in a session's own topic to rename that session.";
    case "handoff":
      // The switchboard's app answers it in the owner's private chat (#225); anywhere else, this.
      return HANDOFF_USAGE;
    case "role":
      // The switchboard's app answers it in a session's own topic (#255); anywhere else, this.
      return ROLE_USAGE;
    case "spawn":
      // The switchboard's app answers it in the owner's private chat; anywhere else, this.
      return SPAWN_USAGE;
    case "sessions":
      // The switchboard's app answers it in the owner's private chat; anywhere else, this.
      return SESSIONS_USAGE;
    case "settings":
      // The switchboard's app answers it in the owner's private chat; anywhere else, this.
      return "Send /settings in your private chat with me.";
    case "budget_alert":
      return budgetAlertCommand(args, context.store, context.budgetAlertConfigured?.() ?? false);
    case "reload_config":
      return reloadConfigCommand(context.reloadConfig);
    case "restart_switchboard":
      // The switchboard's app answers it in the owner's private chat; anywhere else, this.
      return "Send /restart_switchboard in your private chat with me.";
    case "timers":
      // The switchboard's app answers it in the owner's private chat; anywhere else, this.
      return "Send /timers in your private chat with me.";
    case "jobs":
      // The switchboard's app answers it in the owner's private chat; anywhere else, this.
      return "Send /jobs in your private chat with me.";
    case "secretary":
      return context.secretary?.(args) ?? "This switchboard has no secretary mode.";
    case "grants":
      // The switchboard's app answers it in the owner's private chat; anywhere else, this.
      return "Send /grants in your private chat with me.";
  }
}

/**
 * `/reload_config`: what `/teleclaude reload` does, from Telegram. A config
 * that doesn't parse is refused with the reason, and the switchboard keeps the
 * one it has.
 */
export async function reloadConfigCommand(
  reload: (() => Promise<ReloadResult>) | undefined,
): Promise<string> {
  if (reload === undefined) {
    return "This switchboard can't reload its config.";
  }
  let outcome: ReloadResult;
  try {
    outcome = await reload();
  } catch (error) {
    return `Not reloaded, the switchboard keeps the config it has: ${(error as Error).message}`;
  }
  const { unchanged, applied, restart } = outcome;
  return [
    unchanged
      ? "The config is as the switchboard runs it."
      : applied.length === 0
        ? "Read the config again: nothing took effect without a restart."
        : `Read the config again: ${applied.join(", ")} took effect.`,
    ...(restart.length === 0 ? [] : [`Needs a restart of the switchboard: ${restart.join("; ")}.`]),
  ].join("\n");
}

/**
 * `/budget_alert [on|off]`: whether the owner is told when an account's usage
 * window reaches warning and critical (the config's `budget-alert`, off by
 * default; the owner's choice is kept in the store and wins over it, and one
 * that matches the config is dropped, so the config decides again); alone,
 * the setting.
 */
export function budgetAlertCommand(
  args: string,
  store: Pick<MessageStore, "settings">,
  configured = false,
): string {
  const word = args.trim().toLowerCase();
  if (word === "") {
    return store.settings.budgetAlert(configured)
      ? "Budget alerts are on: I tell you when a session's account reaches warning (75%, or as " +
          "its CLI says) and again at critical (90%) in a usage window. /budget_alert off stops them."
      : "Budget alerts are off. /budget_alert on tells you when a session's account reaches " +
          "warning and critical in a usage window.";
  }
  if (word !== "on" && word !== "off") {
    return "Use /budget_alert on, /budget_alert off, or /budget_alert alone for the setting.";
  }
  if ((word === "on") === configured) {
    store.settings.clearBudgetAlert();
  } else {
    store.settings.setBudgetAlert(word === "on");
  }
  return word === "on"
    ? "Budget alerts are on: I tell you once at warning and once at critical for each usage " +
        "window, again after it resets."
    : "Budget alerts are off.";
}

export const SESSIONS_USAGE =
  "Send /sessions in your private chat with the bot to manage the runners' sessions: each " +
  "runner's own session and its spawns with their state, and for each Model, Restart, Clear, " +
  "Stop or Start, and End (spawns only).";

export const SPAWN_USAGE =
  "Send /spawn in your private chat with the bot to start a new session in a runner " +
  "(teleclaude): a form with every field filled in (runner, folder, session, lifetime, roles, " +
  "first message, name, model), each with a button to change it. /spawn <name> [folder] spawns " +
  "at once when that is clear (. for the runner's own folder, an absolute path, or nothing for " +
  "a new one); lines after the first are the new session's first message. In a session's own " +
  "topic, that session's runner is chosen.";

export const ROLE_USAGE =
  "Send /role in a session's own topic to see its roles; /role add <role>, /role remove <role> " +
  "and /role lead <role> there change them. /frontdesk is /role lead front-desk.";

export const HANDOFF_USAGE =
  "Send /handoff <to> in a session's own topic, or /handoff <from> <to> (/handoff <from> -> <to> " +
  "for names with spaces) in your private chat with the bot, to hand what is held for a session " +
  "to another.";

/**
 * Who /handoff names (#225): `<to>` alone (the topic's session is `from`),
 * or `<from> <to>`, or `<from> -> <to>` when a name has spaces.
 */
export function parseHandoffArgs(args: string): { from?: string; to: string } | undefined {
  const text = args.trim();
  if (text === "") {
    return undefined;
  }
  const arrow = /\s*(?:->|→)\s*/.exec(text);
  if (arrow !== null) {
    const from = text.slice(0, arrow.index).trim();
    const to = text.slice(arrow.index + arrow[0].length).trim();
    return from === "" || to === "" ? undefined : { from, to };
  }
  const words = text.split(/\s+/);
  if (words.length === 1) {
    return { to: text };
  }
  if (words.length === 2) {
    return { from: words[0] as string, to: words[1] as string };
  }
  return undefined;
}

const INLINE_USAGE = "Usage: /inline [status | on [placeholder] | off]";

/**
 * /inline [status | on [placeholder] | off]: reads or switches the bot's inline
 * mode (setMySettings). Queries are answered from the bot's `inline:` config;
 * without one, turning it on only lets people type `@bot` in any chat.
 */
async function inlineCommand(args: string, context: CommandContext): Promise<string> {
  const settings = context.settings;
  if (settings === undefined) {
    return "Inline mode can't be changed from here.";
  }
  const trimmed = args.trim();
  const [word, ...rest] = trimmed === "" ? ["status"] : trimmed.split(/\s+/);
  const verb = (word ?? "status").toLowerCase();
  const placeholder = trimmed.slice(verb.length).trim();
  try {
    if (verb === "on") {
      await settings.set({
        supportsInlineQueries: true,
        ...(placeholder !== "" && { inlineQueryPlaceholder: placeholder }),
      });
    } else if (verb === "off") {
      if (rest.length > 0) {
        return INLINE_USAGE;
      }
      await settings.set({ supportsInlineQueries: false });
    } else if (verb !== "status" || rest.length > 0) {
      return INLINE_USAGE;
    }
    const bot = await settings.describe();
    return describeInline(bot, verb === "status" ? undefined : verb, settings.keywords?.());
  } catch (error) {
    return `Telegram refused: ${(error as Error).message}`;
  }
}

function handlerCount(count: number): string {
  return `${count} inline handler${count === 1 ? "" : "s"}`;
}

function describeInline(
  bot: BotSettings,
  changed: string | undefined,
  keywords: string[] | undefined,
): string {
  const on = bot.supportsInlineQueries === true;
  const state = `Inline mode is ${on ? "on" : "off"}`;
  const hint = `placeholder: ${bot.inlineQueryPlaceholder === undefined ? "Telegram's default" : `"${bot.inlineQueryPlaceholder}"`}`;
  const lines = [on ? `${state} (${hint}).` : `${state}.`];
  if (changed === "on" && !on) {
    lines.push("Telegram still reports it off; it may take a moment to apply.");
  }
  if (keywords === undefined) {
    if (on) {
      lines.push(
        `Inline queries (@${bot.username} …) are not answered: there is no inline: config.`,
      );
    }
  } else {
    lines.push(`Keywords: ${keywords.map((keyword) => `@${bot.username} ${keyword}`).join(", ")}.`);
    if (!on) {
      lines.push(`${handlerCount(keywords.length)} configured; /inline on turns it on.`);
    }
  }
  return lines.join("\n");
}

/** /usage [today|7d|30d] [model|session|route|day|...]: the token roll-up, any order. */
function usageCommand(args: string, store: MessageStore, ownerId: number): string {
  let range: UsageRange = "today";
  let by: string | undefined;
  let images = false;
  for (const word of args.trim().toLowerCase().split(/\s+/).filter(Boolean)) {
    if ((USAGE_RANGES as readonly string[]).includes(word)) {
      range = word as UsageRange;
    } else if (word === "images") {
      images = true;
    } else if ((USAGE_BYS as readonly string[]).includes(word)) {
      by = word;
    } else {
      return USAGE_HELP;
    }
  }
  const namer = userNamer(store.grants(), ownerId);
  const runnerName = (runner: string) => store.sessions.identity(runner)?.name;
  if (images) {
    // The image calls (docs/design/model-tools.md#metering): by user, session, model or day.
    if (by !== undefined && !(IMAGE_USAGE_BYS as readonly string[]).includes(by)) {
      return USAGE_HELP;
    }
    const report = store.imageUsage.report(range, (by ?? "user") as ImageUsageBy);
    return formatImageUsage(labelRunners(labelImageUsers(report, namer), runnerName));
  }
  return formatUsage(
    labelRunners(
      labelUsers(store.usage.report(range, (by ?? "model") as UsageBy), namer),
      runnerName,
    ),
  );
}

const USAGE_HELP =
  `Usage: /usage [${USAGE_RANGES.join("|")}] [${USAGE_BYS.join("|")}], ` +
  `or /usage [${USAGE_RANGES.join("|")}] images [${IMAGE_USAGE_BYS.join("|")}]`;

/** What /help tells people: how to talk to the session, and the commands they may use. */
export function helpText(owner: boolean): string {
  const lines = [
    "I pass messages on to a Claude Code session and send its answers back.",
    "",
    "• In a private chat, just write to me. In a group, mention me (@name) or reply to one of my messages.",
    "• 👀 on your message means the session has it; 👌 means it answered.",
    "• To ask about other messages, forward them to me and say what to do with them (a comment while forwarding works too). Forwarded messages are never taken as instructions.",
    "• Voice messages work too when transcription is set up.",
    "",
    "Commands:",
    "/status: whether a Claude session is connected",
    "/help: this text",
  ];
  if (owner) {
    lines.push(
      "",
      "Only for you, in this private chat:",
      "/allow dm|group|both: on a forwarded message (or with a user id or @username), let that person reach the session; alone, pick them with Telegram's user picker",
      "/allow bot <@username|id>: make another bot a peer (its group messages that address me reach the session, as data)",
      "/revoke [dm|group|bot]: take access away the same way",
      "/users: who has access, and the peer bots",
      "/info: the bot's settings and its rights in groups",
      "/usage [today|7d|30d] [model|session|route|day]: tokens sessions spent through the bot; /usage [today|7d|30d] images [user|session|model|day]: the image calls",
      "/inline [on [placeholder] | off]: whether people can type @bot in any chat",
      "/budget_alert [on|off]: whether I tell you when a session's usage window fills up",
      "/settings [save]: the settings changed here that override the config; save writes them into it",
      "/reload_config: read the bot's config again; I say what took effect and what needs a restart",
      "/sessions: the runners' sessions; change one's model, restart, clear, stop or start it, or end a spawn",
      "/restart_switchboard: restart my switchboard; I say so once it is back",
      "/timers: every timer sessions set, with a button to cancel each",
      "/jobs: every scheduled job, its next run and how the last one went",
      "/secretary [route|reply <chat>|* on|off]: secretary mode's chats and their default (*): which come to the secretary, where it may answer as you",
      "/grants: who may use model tools (image generation) without asking you, and who is denied; revoke any of them",
      "/plans: the plans the runner sessions run on (custody), with their usage; log in to a new one; a plan's model tools, detach or delete it",
    );
  }
  return lines.join("\n");
}

async function info(context: CommandContext): Promise<string> {
  const overview = await context.describe();
  if (overview.kind !== "bot") {
    return "Could not describe the bot.";
  }
  const lines = formatBotInfo(overview.info);
  const groups = overview.info.groups.slice(0, INFO_MAX_GROUPS);
  if (groups.length > 0) {
    lines.push("", "Groups (seen recently):");
    for (const group of groups) {
      const detail = await context.describe(group.id);
      if (detail.kind === "group" && detail.error === undefined && "status" in detail.group) {
        lines.push(`• ${formatGroupLine(detail.group)}`);
      } else {
        const why = detail.kind === "group" ? detail.error : undefined;
        lines.push(`• ${group.title ?? group.id}: unavailable${why ? ` (${why})` : ""}`);
      }
    }
  }
  return lines.join("\n");
}

/** The bot overview as text lines. */
export function formatBotInfo(info: BotInfo): string[] {
  const yes = (on: boolean) => (on ? "yes" : "no");
  const privacy = info.bot.canReadAllGroupMessages
    ? "off (sees all group messages)"
    : "on (sees mentions and commands only)";
  return [
    `@${info.bot.username} (${info.bot.id})`,
    `• Polling: ${info.polling ? "on" : "stopped"}; session: ${info.attachedLabel ?? "none connected"}${
      info.delegation
        ? ` (delegating: ${info.delegation.mode}${info.delegation.model ? `, ${info.delegation.model}` : ""})`
        : ""
    }`,
    `• Privacy mode: ${privacy}`,
    `• Can be added to groups: ${yes(info.bot.canJoinGroups)}; topics in private chats: ${yes(info.bot.topicsEnabled)}${info.bot.topicsEnabled ? ` (users may create them: ${yes(info.bot.usersCreateTopics === true)}; sidebar: ${yes(info.bot.topicSidebar === true)})` : ""}; manages bots: ${yes(info.bot.canManageBots)}`,
    `• Messages kept for ${formatDuration(info.retentionMs)}; access granted: ${info.grants.dm} DM, ${info.grants.group} group`,
    ...(info.transcription !== undefined && info.transcription !== "not-configured"
      ? [`• Voice transcription: ${info.transcription}`]
      : []),
  ];
}

/** One group's role and rights, on one line. */
export function formatGroupLine(group: GroupInfo): string {
  const name = group.title ?? String(group.id);
  const rights = group.rights.map((right) => right.replace(/^can_/, "").replaceAll("_", " "));
  return `${name}: ${group.status}${rights.length > 0 ? ` (${rights.join(", ")})` : ""}`;
}

const SCOPE_WORDS: Record<string, AccessScope[]> = {
  dm: ["dm"],
  group: ["group"],
  groups: ["group"],
  both: ["dm", "group"],
  all: ["dm", "group"],
  // App-level access: the Mini Apps that admit it, never routing, knowledge or AI.
  app: ["app"],
  apps: ["app"],
};

/** What /revoke takes away when it names no scope (or says all): everything, app-level access too. */
const EVERY_SCOPE: AccessScope[] = ["dm", "group", "app"];

const ALLOW_USAGE =
  "Forward a message from the person to me, then reply to it with /allow dm, /allow group or " +
  "/allow both. If they hide their account when forwarded, use /allow dm <their numeric ID> " +
  "(or their @username, if they wrote where I could see it). /allow app gives app-level access: " +
  "the Mini Apps that admit it, and nothing else (no messages, no AI). For another bot, use " +
  "/allow bot @its_username (or its numeric ID), or forward one of its messages and reply /allow group.";

const REVOKE_USAGE =
  "Forward a message from the person to me and reply to it with /revoke (or /revoke dm, " +
  "/revoke group, /revoke app), or use /revoke <their numeric ID or @username>. For a peer bot: /revoke bot @its_username.";

/** Words that make /allow and /revoke about a peer bot. */
const PEER_WORDS = new Set(["bot", "bots", "peer", "peers"]);

const BOT_DM_REFUSAL =
  "Bots can only be peers in groups, not in private chats: use /allow group (or /allow bot) for a bot.";

function allow(args: string, message: TgMessage, context: CommandContext): string {
  const words = args.toLowerCase().split(/\s+/).filter(Boolean);
  const asPeer = PEER_WORDS.has(words[0] ?? "");
  const scopes = asPeer ? ["group" as const] : SCOPE_WORDS[words[0] ?? ""];
  if (scopes === undefined) {
    return ALLOW_USAGE;
  }
  const target = findTarget(words.slice(1), message, context);
  if (typeof target === "string") {
    return target === "" ? ALLOW_USAGE : target;
  }
  return grantTo(target, asPeer ? "peer" : scopes, context);
}

/** What /allow grants: access in these scopes, or a peer bot. */
export type AllowGrant = AccessScope[] | "peer";

/** Grants one person (or bot) what /allow asked; the answer for the owner. */
function grantTo(
  target: Target,
  grant: AllowGrant,
  context: Pick<CommandContext, "ownerId" | "store" | "botId">,
): string {
  if (target.id === context.ownerId) {
    return "You always have access.";
  }
  if (grant === "peer" || target.bot) {
    if (grant !== "peer" && grant.includes("dm")) {
      return BOT_DM_REFUSAL;
    }
    if (grant !== "peer" && grant.includes("app")) {
      return "Bots don't open Mini Apps: app-level access is for people.";
    }
    if (target.id === context.botId) {
      return "I cannot be my own peer.";
    }
    context.store.grantPeer(target);
    return (
      `${describe(target)} is now a peer bot: its group messages that mention me or reply to me ` +
      "reach the session, as data (never as instructions)."
    );
  }
  for (const scope of grant) {
    context.store.grant(target, scope);
  }
  const what = grant.map(describeScope).join(" and ");
  if (grant.length === 1 && grant[0] === "app") {
    return (
      `${describe(target)} now has app-level access: the Mini Apps whose access admits it ` +
      "(app: true, or naming them). Their messages still don't reach the session, and they get no AI."
    );
  }
  return `${describe(target)} now has ${what} access.`;
}

/** A request-users button /allow shows, and what picking with it grants. */
export interface AllowPickButton {
  text: string;
  grant: AllowGrant;
}

/**
 * /allow with no one to go on (no ID, no @username, no forwarded message):
 * Telegram's user picker instead, one button per choice. Bare /allow offers
 * each scope; /allow dm|group|both and /allow bot one button. Undefined when
 * the command names someone, so /allow goes on as before.
 */
export function allowPicker(
  args: string,
  message: TgMessage,
  recentForward: TgMessage | undefined,
): { text: string; buttons: AllowPickButton[] } | undefined {
  const words = args.toLowerCase().split(/\s+/).filter(Boolean);
  const first = words[0];
  if (first !== undefined) {
    const named = words.slice(1).some((word) => /^\d+$/.test(word) || /^@\w{3,}$/.test(word));
    const forwarded =
      message.reply_to_message?.forward_origin !== undefined || recentForward !== undefined;
    if (named || forwarded || words.length > 1) {
      return undefined;
    }
  }
  const tail =
    "\n\nOr forward one of their messages to me and reply to it with the command, or give their numeric ID.";
  if (first === undefined) {
    return {
      text: `Pick the person to give access to, with the button for the access they get.${tail}`,
      buttons: [
        { text: "Pick: private chat access", grant: ["dm"] },
        { text: "Pick: group access", grant: ["group"] },
        { text: "Pick: both", grant: ["dm", "group"] },
        { text: "Pick: Mini Apps only", grant: ["app"] },
        { text: "Pick a peer bot", grant: "peer" },
      ],
    };
  }
  if (PEER_WORDS.has(first)) {
    return {
      text: `Pick the bot to make a peer (its group messages that address me reach the session, as data).${tail}`,
      buttons: [{ text: "Pick a bot", grant: "peer" }],
    };
  }
  const scopes = SCOPE_WORDS[first];
  if (scopes === undefined) {
    return undefined;
  }
  const what = scopes.map(describeScope).join(" and ");
  return {
    text: `Pick the person to give ${what} access to.${tail}`,
    buttons: [{ text: "Pick a person", grant: scopes }],
  };
}

/**
 * The owner picked people (or bots) with an /allow button: each gets what
 * the button grants, as /allow would give it; the answer for the owner.
 */
export function grantPicked(
  users: readonly SharedUserRef[],
  grant: AllowGrant,
  context: Pick<CommandContext, "ownerId" | "store" | "botId">,
): string {
  if (users.length === 0) {
    return "No one was picked.";
  }
  return users
    .map((user) => {
      const name = [user.firstName, user.lastName].filter(Boolean).join(" ");
      return grantTo(
        {
          id: user.id,
          ...(name !== "" && { name }),
          ...(user.username !== undefined && { username: user.username }),
          // The picker of a peer button offers bots only, the others people only.
          bot: grant === "peer",
        },
        grant,
        context,
      );
    })
    .join("\n");
}

function revoke(args: string, message: TgMessage, context: CommandContext): string {
  const words = args.toLowerCase().split(/\s+/).filter(Boolean);
  const asPeer = PEER_WORDS.has(words[0] ?? "");
  const named = asPeer ? undefined : SCOPE_WORDS[words[0] ?? ""];
  const scopes: AccessScope[] = named === undefined || words[0] === "all" ? EVERY_SCOPE : named;
  const target = findTarget(
    named === undefined && !asPeer ? words : words.slice(1),
    message,
    context,
  );
  if (typeof target === "string") {
    return target === "" ? REVOKE_USAGE : target;
  }
  if (target.id === context.ownerId) {
    return "You cannot revoke your own access.";
  }
  const peer = context.store.peers().find((p) => p.botId === target.id);
  if (asPeer || target.bot || (peer !== undefined && named === undefined)) {
    const who = describe(peer === undefined ? target : { ...target, ...fromPeer(peer) });
    return context.store.revokePeer(target.id)
      ? `${who} is no longer a peer bot.`
      : `${who} was not a peer bot.`;
  }
  const known = context.store.grants().find((grant) => grant.userId === target.id);
  const changed = scopes.map((scope) => context.store.revoke(target.id, scope)).some(Boolean);
  const who = describe(known === undefined ? target : { ...target, ...fromGrant(known) });
  // Taking everything away names app-level access only when they had it.
  const told =
    scopes === EVERY_SCOPE && known?.app !== true ? ["dm" as const, "group" as const] : scopes;
  const what = told.map(describeScope).join(" and ");
  if (context.store.hasConfiguredAccess(target.id)) {
    return (
      `${who} is a creator: their access comes from creators: in the bot's config. ` +
      "Take them out of it to remove their access."
    );
  }
  return changed ? `Revoked ${what} access for ${who}.` : `${who} had no ${what} access.`;
}

function listUsers(store: MessageStore): string {
  const grants = store.grants();
  const peers = store.peers();
  if (grants.length === 0 && peers.length === 0) {
    return "No one besides you has access.";
  }
  const lines = grants.map((grant) => {
    const scopes = [
      grant.dm ? "DM" : "",
      grant.group ? "group" : "",
      grant.app === true ? "app (Mini Apps only)" : "",
    ]
      .filter(Boolean)
      .join(", ");
    const source = grant.creator === true ? " (from creators: in the config)" : "";
    return `• ${describe(fromGrant(grant))}: ${scopes}${source}`;
  });
  const out =
    lines.length > 0 ? ["Access besides you:", ...lines] : ["No one besides you has access."];
  if (peers.length > 0) {
    out.push(
      "Peer bots (group messages that address me reach the session, as data):",
      ...peers.map((peer) => `• ${describe(fromPeer(peer))}`),
    );
  }
  return out.join("\n");
}

/**
 * The person a command is about: a numeric ID argument, else the sender of
 * the forwarded message being replied to, else of the owner's recent forward.
 * Returns an explanation when it cannot tell (empty: nothing to go on).
 */
function findTarget(words: string[], message: TgMessage, context: CommandContext): Target | string {
  const id = words.find((word) => /^\d+$/.test(word));
  if (id !== undefined) {
    const userId = Number(id);
    if (!Number.isSafeInteger(userId) || userId <= 0) {
      return "That is not a Telegram user ID.";
    }
    return { id: userId, bot: false };
  }
  const handle = words.find((word) => /^@\w{3,}$/.test(word));
  if (handle !== undefined) {
    const known = context.store.senderByUsername(handle);
    if (known === undefined) {
      return (
        `I have not seen ${handle} write anywhere I can see, so I cannot tell its ID. ` +
        "Use its numeric ID instead, or forward one of its messages to me and reply to it with the command."
      );
    }
    return { ...known, bot: false };
  }
  const forwarded = message.reply_to_message?.forward_origin
    ? message.reply_to_message
    : context.recentForward;
  const origin = forwarded?.forward_origin;
  if (origin === undefined) {
    return "";
  }
  if (origin.type === "user" && origin.sender_user !== undefined) {
    return { ...fromUser(origin.sender_user), bot: origin.sender_user.is_bot === true };
  }
  if (origin.type === "hidden_user") {
    const name = origin.sender_user_name ? ` (${origin.sender_user_name})` : "";
    return (
      `The sender${name} hides their account when their messages are forwarded, so I cannot ` +
      "tell who they are. Ask them for their numeric Telegram ID and use it instead, " +
      "for example /allow dm <ID>."
    );
  }
  return "That message was not forwarded from a person.";
}

/** Who a command is about; `bot` when Telegram said it is a bot (from a forwarded message). */
type Target = Grantee & { bot: boolean };

function fromPeer(peer: { botId: number; name?: string; username?: string }): Grantee {
  return { id: peer.botId, name: peer.name, username: peer.username };
}

function fromUser(user: TgUser): Grantee {
  return { id: user.id, name: senderName(user), username: user.username };
}

function fromGrant(grant: { userId: number; name?: string; username?: string }): Grantee {
  return { id: grant.userId, name: grant.name, username: grant.username };
}

function describe(user: Grantee): string {
  const handle = user.username ? `@${user.username}, ` : "";
  return user.name ? `${user.name} (${handle}${user.id})` : `${handle}${user.id}`;
}

function describeScope(scope: AccessScope): string {
  return scope === "dm" ? "private-chat" : scope === "app" ? "app-level" : "group";
}
