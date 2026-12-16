import type { AdminAction, AdminOutcome } from "../shared/admin.js";
import { type BotEnvironment, canonicalBotName, Secret, TOKEN } from "../shared/config.js";
import {
  hasManagedBot,
  holdsToken,
  namedInConfig,
  writeManagedBot,
} from "../shared/managed-config.js";
import type {
  BotsAsk,
  BotsOutcome,
  ManagedBotEntry,
  ManagedBotEvent,
  SessionEvent,
} from "../shared/protocol.js";
import type { ManagedBot, MessageStore } from "./store.js";
import type { TgManagedBotUpdate } from "./telegram.js";

/**
 * Bots this bot manages (Telegram's Bot Management Mode). The owner creates
 * one through the manager's t.me/newbot link, confirming in Telegram's own
 * dialog; the manager then gets a `managed_bot` update, fetches the new bot's
 * token and writes it to `managed-bots.yaml`, so teleclaude can run it like any
 * configured bot. Tokens stay in {@link Secret}s and that file: never in a reply,
 * notice, event, log line or error.
 */

export type ManagedAction = Extract<AdminAction, { kind: "managed-token" | "managed-access" }>;

export interface ManagedBotsDeps {
  store: Pick<MessageStore, "recordManagedBot" | "managedBots">;
  ownerId: number;
  /** The manager bot itself. */
  manager: {
    /** Its canonical name in the config. */
    name: string;
    environment: BotEnvironment;
    username?: string;
    /** Whether Bot Management Mode is on (getMe's can_manage_bots), asked when needed. */
    canManageBots: () => Promise<boolean>;
  };
  /** Calls a Bot API method as the manager. */
  callApi: (method: string, params: Record<string, unknown>) => Promise<unknown>;
  /** Calls a Bot API method as a managed bot, with its token. */
  callAs: (token: Secret, method: string, params: Record<string, unknown>) => Promise<unknown>;
  /** Asks the owner to confirm an action; resolves with the pending outcome. */
  askOwner: (action: ManagedAction) => Promise<AdminOutcome>;
  /** Sends the owner the creation link, as a URL button in their private chat with the manager. */
  sendLink: (text: string, button: string, url: string) => Promise<void>;
  /** A silent note to the owner. */
  tellOwner: (text: string) => Promise<void>;
  /** Tells the attached session. */
  notify: (event: SessionEvent) => void;
  /** The hand-written config file (managed-bots.yaml sits next to it). */
  configFile: string;
  /** The managed-bots file. */
  managedFile: string;
  /** Stops a bot's switchboard so it starts again with its new token; no-op when not running. */
  restartBot: (canonicalName: string) => Promise<void>;
  log: (line: string) => void;
}

function handle(bot: { username?: string; botId: number }): string {
  return bot.username !== undefined ? `@${bot.username}` : `bot ${bot.botId}`;
}

/** The creation link: the owner opens it and confirms in Telegram's dialog. */
export function creationLink(manager: string, username: string, name?: string): string {
  const base = `https://t.me/newbot/${encodeURIComponent(manager)}/${encodeURIComponent(username)}`;
  return name === undefined ? base : `${base}?name=${encodeURIComponent(name)}`;
}

/** The managed bot a request names, by numeric id or @username. */
function findBot(deps: ManagedBotsDeps, ref: string): ManagedBot {
  const bots = deps.store.managedBots();
  const found = /^\d+$/.test(ref)
    ? bots.find((bot) => bot.botId === Number(ref))
    : bots.find((bot) => bot.username?.toLowerCase() === ref.replace(/^@/, "").toLowerCase());
  if (found === undefined) {
    throw new Error(
      `${ref} is not a bot ${deps.manager.name} manages (the list action shows them; only bots ` +
        "the owner created through this bot count)",
    );
  }
  return found;
}

/** Where a managed bot is configured: its canonical name, or undefined. */
async function configuredAs(deps: ManagedBotsDeps, bot: ManagedBot): Promise<string | undefined> {
  if (bot.username === undefined) {
    return undefined;
  }
  const env = deps.manager.environment;
  const configured =
    (await hasManagedBot(env, bot.username, deps.managedFile)) ||
    (await namedInConfig(deps.configFile, env, bot.username));
  return configured ? canonicalBotName(env, bot.username) : undefined;
}

async function fetchToken(deps: ManagedBotsDeps, botId: number, method: string): Promise<Secret> {
  const value = await deps.callApi(method, { user_id: botId });
  if (typeof value !== "string" || !TOKEN.test(value)) {
    throw new Error(`Telegram's ${method} did not return a bot token`);
  }
  return new Secret(value);
}

async function requireManager(deps: ManagedBotsDeps): Promise<void> {
  if (!(await deps.manager.canManageBots())) {
    throw new Error(
      `${deps.manager.name} cannot manage bots: turn on Bot Management Mode for it in ` +
        "BotFather's mini app (Bot Settings), then restart its switchboard",
    );
  }
}

/** Handles a bots request from the attached session. Throws to refuse. */
export async function handleBotsRequest(deps: ManagedBotsDeps, ask: BotsAsk): Promise<BotsOutcome> {
  switch (ask.action) {
    case "list": {
      const bots: ManagedBotEntry[] = [];
      for (const bot of deps.store.managedBots()) {
        const configured = await configuredAs(deps, bot);
        bots.push({
          id: bot.botId,
          ...(bot.username !== undefined && { username: bot.username }),
          ...(bot.name !== undefined && { name: bot.name }),
          ...(bot.createdBy !== undefined && { createdBy: bot.createdBy }),
          createdAt: bot.createdAt,
          ...(configured !== undefined && { configured }),
        });
      }
      const summary =
        bots.length === 0
          ? `${deps.manager.name} manages no bots yet` +
            ((await deps.manager.canManageBots()) ? "" : " (and Bot Management Mode is off for it)")
          : `${deps.manager.name} manages ${bots.length} bot(s)`;
      return { status: "done", summary, bots };
    }
    case "create": {
      await requireManager(deps);
      const manager = deps.manager.username;
      if (manager === undefined) {
        throw new Error(`${deps.manager.name} has no username, which the creation link needs`);
      }
      const username = ask.username as string;
      const link = creationLink(manager, username, ask.name);
      await deps.sendLink(
        `🤖 A session asks to create a bot @${username}` +
          (ask.name !== undefined ? ` ("${ask.name}")` : "") +
          `, managed by @${manager}. Open the link and confirm in Telegram's dialog (you can ` +
          "change the username and name there); ignore this message to decline.",
        "Create the bot",
        link,
      );
      return {
        status: "pending",
        summary:
          `sent the owner a link to create @${username}; nothing happens unless they confirm in ` +
          "Telegram. When they do, you get a message with the new bot's config name",
        link,
      };
    }
    case "rotate": {
      await requireManager(deps);
      const bot = findBot(deps, ask.bot as string);
      if (
        bot.username !== undefined &&
        (await namedInConfig(deps.configFile, deps.manager.environment, bot.username))
      ) {
        throw new Error(
          `${handle(bot)} is configured by hand in config.yaml, which teleclaude never rewrites: ` +
            "remove it there to let teleclaude keep its token, or replace the token in BotFather",
        );
      }
      return pending(
        await deps.askOwner({
          kind: "managed-token",
          botId: bot.botId,
          ...(bot.username !== undefined && { username: bot.username }),
        }),
      );
    }
    case "access": {
      await requireManager(deps);
      const bot = findBot(deps, ask.bot as string);
      if (ask.restricted === undefined) {
        const settings = await deps.callApi("getManagedBotAccessSettings", { user_id: bot.botId });
        return { status: "done", summary: describeAccess(handle(bot), settings) };
      }
      return pending(
        await deps.askOwner({
          kind: "managed-access",
          botId: bot.botId,
          ...(bot.username !== undefined && { username: bot.username }),
          restricted: ask.restricted,
          ...(ask.users !== undefined && { users: ask.users }),
        }),
      );
    }
    case "profile": {
      await requireManager(deps);
      const bot = findBot(deps, ask.bot as string);
      const token = await fetchToken(deps, bot.botId, "getManagedBotToken");
      const changed: string[] = [];
      if (ask.name !== undefined) {
        await deps.callAs(token, "setMyName", { name: ask.name });
        changed.push("name");
      }
      if (ask.description !== undefined) {
        await deps.callAs(token, "setMyDescription", { description: ask.description });
        changed.push("description");
      }
      if (ask.shortDescription !== undefined) {
        await deps.callAs(token, "setMyShortDescription", {
          short_description: ask.shortDescription,
        });
        changed.push("short description");
      }
      if (ask.commands !== undefined) {
        await deps.callAs(token, "setMyCommands", { commands: ask.commands });
        changed.push(`${ask.commands.length} command(s)`);
      }
      if (ask.name !== undefined) {
        deps.store.recordManagedBot({ botId: bot.botId, name: ask.name });
      }
      return { status: "done", summary: `set the ${changed.join(", ")} of ${handle(bot)}` };
    }
  }
}

function pending(outcome: AdminOutcome): BotsOutcome {
  if (outcome.status === "pending") {
    return { status: "pending", actionId: outcome.actionId, summary: outcome.summary };
  }
  return { status: "done", summary: outcome.summary };
}

/** BotAccessSettings, described without assuming more than its restriction flag and users. */
function describeAccess(bot: string, settings: unknown): string {
  const record = (settings ?? {}) as Record<string, unknown>;
  if (record.is_access_restricted !== true) {
    return `${bot} is open: anyone can use it`;
  }
  const users = Object.values(record)
    .filter(Array.isArray)
    .flat()
    .map((user) => {
      if (typeof user === "number") {
        return String(user);
      }
      const u = (user ?? {}) as { id?: unknown; username?: unknown; first_name?: unknown };
      const name = typeof u.username === "string" ? `@${u.username}` : u.first_name;
      return `${typeof name === "string" ? `${name} ` : ""}(id ${String(u.id)})`;
    });
  return (
    `${bot} is restricted to its owner` +
    (users.length > 0 ? ` and ${users.join(", ")}` : " (no other users)")
  );
}

/**
 * Stores a managed bot's token in managed-bots.yaml (unless config.yaml names a
 * bot of that name) and restarts its switchboard when the token changed. Returns
 * where it is configured, or why not.
 */
async function storeToken(
  deps: ManagedBotsDeps,
  bot: { botId: number; username?: string },
  token: Secret,
  restart: boolean,
): Promise<{ configured?: string; detail?: string }> {
  const env = deps.manager.environment;
  if (bot.username === undefined) {
    return { detail: "Telegram gave the bot no username, so teleclaude did not configure it" };
  }
  if (await namedInConfig(deps.configFile, env, bot.username)) {
    return {
      detail:
        `config.yaml already names a bot "${bot.username}"; teleclaude left that entry alone ` +
        "(update its api-key there by hand)",
    };
  }
  const canonical = canonicalBotName(env, bot.username);
  if (await holdsToken(env, bot.username, token, deps.managedFile)) {
    return { configured: canonical };
  }
  await writeManagedBot(
    {
      environment: env,
      name: bot.username,
      token,
      ownerId: deps.ownerId,
      managedBy: deps.manager.name,
    },
    deps.managedFile,
  );
  if (restart) {
    try {
      await deps.restartBot(canonical);
    } catch (error) {
      deps.log(`restarting ${canonical} after a new token failed: ${(error as Error).message}`);
    }
  }
  return { configured: canonical };
}

/** A `managed_bot` update: a bot the owner created through this bot, or a new token or owner. */
export async function handleManagedBotUpdate(
  deps: ManagedBotsDeps,
  update: TgManagedBotUpdate,
): Promise<void> {
  const bot = update.bot;
  if (update.user.id !== deps.ownerId) {
    deps.log(
      `managed bot ${bot.id} reported for user ${update.user.id}, not the owner: not configured`,
    );
    return;
  }
  const known = deps.store.managedBots().some((b) => b.botId === bot.id);
  deps.store.recordManagedBot({
    botId: bot.id,
    ...(bot.username !== undefined && { username: bot.username }),
    ...(bot.first_name !== undefined && { name: bot.first_name }),
    createdBy: update.user.id,
  });
  let where: { configured?: string; detail?: string };
  try {
    const token = await fetchToken(deps, bot.id, "getManagedBotToken");
    where = await storeToken(
      deps,
      { botId: bot.id, ...(bot.username !== undefined && { username: bot.username }) },
      token,
      known,
    );
  } catch (error) {
    deps.log(`configuring managed bot ${bot.id} failed: ${(error as Error).message}`);
    where = { detail: `teleclaude could not configure it: ${(error as Error).message}` };
  }
  const event: ManagedBotEvent = {
    type: "managed-bot",
    botId: bot.id,
    ...(bot.username !== undefined && { username: bot.username }),
    ...(bot.first_name !== undefined && { name: bot.first_name }),
    change: known ? "updated" : "created",
    ...(where.configured !== undefined && { configured: where.configured }),
    ...(where.detail !== undefined && { detail: where.detail }),
  };
  deps.notify(event);
  const label = handle({
    botId: bot.id,
    ...(bot.username !== undefined && { username: bot.username }),
  });
  try {
    await deps.tellOwner(
      known
        ? `🤖 ${label} changed (a new token or owner)` +
            (where.configured !== undefined ? "; managed-bots.yaml is up to date." : ".")
        : `🤖 Created ${label}` +
            (where.configured !== undefined
              ? `; teleclaude added it as ${where.configured} (managed-bots.yaml).`
              : `. ${where.detail ?? ""}`),
    );
  } catch (error) {
    deps.log(`telling the owner about managed bot ${bot.id} failed: ${(error as Error).message}`);
  }
}

/** Carries out a confirmed managed-bot action; returns a summary (never the token). */
export async function applyManagedAction(
  deps: ManagedBotsDeps,
  action: ManagedAction,
): Promise<string> {
  const bot = {
    botId: action.botId,
    ...(action.username !== undefined && { username: action.username }),
  };
  if (action.kind === "managed-token") {
    const token = await fetchToken(deps, action.botId, "replaceManagedBotToken");
    const where = await storeToken(deps, bot, token, true);
    return where.configured !== undefined
      ? `${handle(bot)} has a new token, stored for ${where.configured}; its switchboard restarts with it`
      : `${handle(bot)} has a new token; ${where.detail ?? "not stored"}`;
  }
  await deps.callApi("setManagedBotAccessSettings", {
    user_id: action.botId,
    is_access_restricted: action.restricted,
    ...(action.restricted && action.users !== undefined && { added_user_ids: action.users }),
  });
  return action.restricted
    ? `${handle(bot)} is now restricted to its owner` +
        (action.users !== undefined && action.users.length > 0
          ? ` and ${action.users.join(", ")}`
          : "")
    : `${handle(bot)} is now open to anyone`;
}
