/**
 * `status`, moved over from the plugin's mod (docs/design/harness-adapters.md#tools-tied-to-the-mods-state):
 * a bot's switchboard as it reports itself, and this session's attachment there. Nothing here
 * depends on who attached the session: in an interactive Claude Code session the plugin's mod
 * did, through its bridge, and adds what only it knows after this text (its build, a reconnect it
 * made, its permission relay option, how to connect); a headless session is attached by the
 * runner's link for its whole life.
 */

import { shortAge } from "../shared/doctor.js";
import type { HealthReport, StatusResult } from "../shared/protocol.js";
import { ALL_WATCH_UNREADABLE_NOTE, allWatchGroupText } from "./groups.js";
import type { SendContext } from "./send.js";
import type { McpTool, ToolResult } from "./server.js";
import type { CtlReply } from "./session.js";
import { describeSandboxHealth, describeSessions } from "./sessions.js";

const refused = (text: string): ToolResult => ({ text, isError: true });

function failed(reply: CtlReply): ToolResult {
  const message = reply.message ?? reply.error ?? "request failed";
  return refused(`teleclaude: ${message.replace(/^(teleclaude: )+/, "")}`);
}

/** A bot's status as `ctl status` reports it. */
export interface StatusReply {
  bot?: string;
  running?: boolean;
  status?: StatusResult;
  configWarnings?: string[];
}

/** The status as the model and the owner read it. */
export function formatStatus(
  result: StatusReply,
  health: HealthReport | undefined,
  now: number = Date.now(),
): string {
  const ignored =
    result.configWarnings !== undefined && result.configWarnings.length > 0
      ? `\nConfig: ${result.configWarnings.join("; ")}.`
      : "";
  if (!result.running) {
    return `Telegram bot ${result.bot}: switchboard not running.${ignored}`;
  }
  const status = result.status;
  const build =
    status?.version === undefined
      ? ""
      : ` teleclaude ${status.version}${status.source !== undefined ? ` (${status.source})` : ""}` +
        (status.startedAt !== undefined ? `, up ${shortAge(now - status.startedAt)}` : "") +
        ".";
  const taking =
    status?.updates === "webhook"
      ? `updates by webhook ${status.polling ? "on" : "stopped"}`
      : `polling ${status?.polling ? "on" : "stopped"}`;
  const lines = [`Telegram bot ${result.bot}: switchboard running, ${taking}.${build}`];
  if (status?.webhook !== undefined) {
    lines.push(webhookLine(status.webhook, now));
  }
  if (status?.environment === "test") {
    lines.push("This bot is on Telegram's test server.");
  }
  if (status?.tenant === true) {
    lines.push(
      `This bot is a tenant: its Bot API calls go to its router at ${status.apiRoot ?? "(unknown)"}, with the tenant's key (docs/design/tenants.md).`,
    );
  } else if (status?.apiRoot !== undefined) {
    lines.push(`Bot API calls go to ${status.apiRoot} (telegram.api-root), not Telegram's own.`);
  }
  if (status?.service === true) {
    lines.push(
      "The switchboard runs as its service (teleclaude service install --switchboard): started at boot or login and again when it exits, whether or not a session is attached.",
    );
  } else if (status?.scope !== undefined) {
    lines.push(
      `The switchboard runs in its own systemd scope (${status.scope}), so restarting a session or its service doesn't stop it.`,
    );
  }
  if (status?.sharedAs !== undefined && status.sharedVia !== undefined) {
    lines.push(
      `The switchboard runs on another host, reached over ssh; it takes this session for ${status.sharedAs}@${status.sharedVia.host}` +
        (status.sharedTrusted === true
          ? ", with the owner's rights (files travel as contents)."
          : ": only the switchboard's owner restarts it, and files travel as contents."),
    );
  } else if (status?.sharedAs !== undefined) {
    lines.push(
      status.sharedTrusted === true
        ? `This is another OS user's switchboard, shared with this session as ${status.sharedAs}, a trusted user: it has the owner's rights (it opens only files this user can read).`
        : `This is another OS user's switchboard, shared with this session as ${status.sharedAs}: only its owner restarts it.`,
    );
  } else if (status?.sharedSocketError !== undefined) {
    lines.push(
      `Shared socket not open: ${status.sharedSocketError}. Sessions of other OS users can't connect; the switchboard tries again every minute (see docs/multi-user-and-hosts.md).`,
    );
  } else if (status?.sharedSocket !== undefined) {
    lines.push(
      `Shared with sessions of other OS users on ${status.sharedSocket}${
        status.sharedTrustedUsers !== undefined && status.sharedTrustedUsers.length > 0
          ? `; trusted (the owner's rights): ${
              status.sharedTrustedUsers.includes("*")
                ? "everyone the share lets in"
                : status.sharedTrustedUsers.join(", ")
            }`
          : ""
      } (see docs/multi-user-and-hosts.md).`,
    );
  }
  if (status?.unknownTargets !== undefined && status.unknownTargets.length > 0) {
    lines.push(
      `⚠ Routes name session(s) no session goes by: ${status.unknownTargets.join(", ")}. What they route goes where it would without session: (rename a session, or fix the route).`,
    );
  }
  for (const clash of status?.commandClashes ?? []) {
    lines.push(
      `Command /${clash.command} is in several sessions' projects: ${clash.winner.name}'s answers (the front desk's, else the session attached first); ${clash.shadowed.map((s) => `${s.name}'s`).join(", ")} ${clash.shadowed.length === 1 ? "is" : "are"} shadowed.`,
    );
  }
  if (status?.setupMode === true) {
    lines.push(
      "Setup mode: no owner-id is configured, so the bot only tells people their id. Message it " +
        "privately to learn yours, set it as owner-id, then restart the switchboard.",
    );
  }
  if (health !== undefined && health.status !== "ok") {
    lines.push(`Health: ${health.status}.`);
    for (const check of health.checks.filter((c) => c.status !== "ok")) {
      lines.push(`  ${check.status === "down" ? "✗" : "!"} ${check.name}: ${check.detail}`);
    }
  }
  const activity: string[] = [];
  if (status?.lastUpdateAt !== undefined) {
    activity.push(`last update ${shortAge(now - status.lastUpdateAt)} ago`);
  }
  if (status?.lastError !== undefined) {
    activity.push(
      `last error ${shortAge(now - status.lastError.at)} ago (${status.lastError.where}: ${status.lastError.message})`,
    );
  }
  const queues = [
    status?.transcriptionQueue ? `${status.transcriptionQueue} voice note(s) queued` : "",
    status?.openPolls ? `${status.openPolls} open poll(s)` : "",
    status?.pendingConfirmations
      ? `${status.pendingConfirmations} confirmation(s) waiting for the owner`
      : "",
  ].filter(Boolean);
  if (activity.length > 0) {
    lines.push(`Telegram: ${activity.join("; ")}.`);
  }
  if (queues.length > 0) {
    lines.push(`Waiting: ${queues.join(", ")}.`);
  }
  if (status?.attached) {
    const identity = status.attachedIdentity;
    lines.push(`This session is connected${identity === undefined ? "" : ` as ${identity.name}`}.`);
  } else {
    lines.push(
      status?.attachedLabel
        ? `Connected session: ${status.attachedLabel}.`
        : "No session is connected.",
    );
  }
  if (status?.factLines !== undefined && status.factLines.length > 0) {
    lines.push("This session's facts:", ...status.factLines.map((line) => `  ${line}`));
  }
  if (status?.attachedSessions !== undefined && status.attachedSessions.length > 1) {
    lines.push(`Attached sessions (${status.attachedSessions.length}):`);
    lines.push(...describeSessions(status.attachedSessions, now));
  }
  if (status?.sandboxHealth !== undefined && status.sandboxHealth.length > 0) {
    lines.push(...describeSandboxHealth(status.sandboxHealth, now));
  }
  if (status?.tags !== undefined && status.tags.watches.length > 0) {
    lines.push(
      `Watched tags${status.tags.changed ? " (changed by the connected session)" : ""}: ${status.tags.watches.join("; ")}.`,
    );
  }
  if (status?.watches !== undefined && status.watches.length > 0) {
    lines.push(`Watches: ${status.watches.join("; ")}.`);
  }
  if (status?.topicWatches !== undefined && status.topicWatches.length > 0) {
    lines.push(`Watched topics: ${status.topicWatches.join("; ")}.`);
  }
  const allWatch = status?.allWatch;
  if (allWatch !== undefined && allWatch.watched.length + allWatch.off.length > 0) {
    const groups = [
      ...allWatch.watched.map((entry) => `${allWatchGroupText(entry)}: on`),
      ...allWatch.off.map((entry) => `${allWatchGroupText(entry)}: off`),
    ];
    lines.push(`Group watch (your @all): ${groups.join("; ")}.`);
    if (allWatch.watched.some((entry) => entry.unreadable === true)) {
      lines.push(ALL_WATCH_UNREADABLE_NOTE);
    }
  }
  if (status?.extensions !== undefined && status.extensions.length > 0) {
    lines.push(`Extensions:\n${status.extensions.map((line) => `  ${line}`).join("\n")}`);
  }
  if (status?.transcription !== undefined && status.transcription !== "not-configured") {
    lines.push(`Voice transcription: ${status.transcription}.`);
  }
  if (status?.permissionRelay === true) {
    lines.push(
      "Permission relay: on for this bot; permission prompts of the connected session go to the owner in Telegram when the session relays them.",
    );
  }
  return lines.join("\n") + ignored;
}

/** The webhook subscription as Telegram reports it, one line. */
function webhookLine(webhook: NonNullable<StatusResult["webhook"]>, now: number): string {
  if ("error" in webhook) {
    return `Webhook: Telegram's webhook info could not be read (${webhook.error}).`;
  }
  if (!webhook.subscribed) {
    return "Webhook: Telegram delivers the bot's updates elsewhere, or nowhere; restarting the switchboard subscribes again.";
  }
  const failed =
    webhook.lastError === undefined
      ? ""
      : `; the last failed delivery ${shortAge(now - webhook.lastError.at)} ago: ${webhook.lastError.message}`;
  return `Webhook: subscribed, ${webhook.pending} update(s) waiting at Telegram${failed}.`;
}

export function statusTool(context: SendContext): McpTool {
  return {
    name: "status",
    description:
      "Read-only: a teleclaude bot's status: whether its " +
      "switchboard runs and polls, which session is attached, and transcription.",
    inputSchema: {
      type: "object",
      properties: {
        bot: {
          type: "string",
          description: "The bot; defaults to the project's bot.",
        },
      },
    },
    async call(input) {
      let bot = typeof input.bot === "string" && input.bot !== "" ? input.bot : undefined;
      if (bot === undefined) {
        const bots = await context.ctl(["bots"]);
        bot = bots.ok && typeof bots.default === "string" ? bots.default : undefined;
      }
      if (bot === undefined) {
        return refused("teleclaude: no default bot for this project; name one");
      }
      const result = await context.ctl(["status"], { bot });
      if (!result.ok) {
        return failed(result);
      }
      const reply = result as StatusReply;
      if (!reply.running) {
        return { text: formatStatus(reply, undefined) };
      }
      const health = await context.ctl(["health"], { bot });
      return { text: formatStatus(reply, health.health as HealthReport | undefined) };
    },
  };
}
