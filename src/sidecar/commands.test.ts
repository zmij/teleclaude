import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  answerCommand,
  type CommandContext,
  parseHandoffArgs,
  parseSpawnArgs,
  SPAWN_USAGE,
} from "./commands.js";
import type { TgMessage, TgUser } from "./routing.js";
import { MessageStore } from "./store.js";

const OWNER = 1;
const BEA: TgUser = { id: 5, first_name: "Bea", username: "bea" };

function ownerDm(extra: Partial<TgMessage> = {}): TgMessage {
  return {
    message_id: 1,
    date: 1,
    chat: { id: OWNER, type: "private" },
    from: { id: OWNER },
    ...extra,
  };
}

function forwardedFrom(user: TgUser): TgMessage {
  return ownerDm({ forward_origin: { type: "user", sender_user: user }, text: "hi" });
}

describe("answerCommand", () => {
  let dir: string;
  let store: MessageStore;
  let context: CommandContext;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-commands-"));
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    context = {
      ownerId: OWNER,
      store,
      attachedLabel: undefined,
      recentForward: undefined,
      describe: async (chatId) =>
        chatId === undefined
          ? {
              kind: "bot",
              info: {
                bot: {
                  id: 900,
                  username: "test_bot",
                  canJoinGroups: true,
                  canReadAllGroupMessages: false,
                  topicsEnabled: true,
                  canManageBots: false,
                },
                polling: true,
                retentionMs: 7 * 24 * 60 * 60 * 1000,
                grants: { dm: 1, group: 0 },
                groups: [
                  { id: -100, type: "supergroup", title: "Team" },
                  { id: -200, type: "group", title: "Gone" },
                ],
              },
            }
          : chatId === -100
            ? {
                kind: "group",
                group: {
                  id: -100,
                  type: "supergroup",
                  title: "Team",
                  status: "administrator",
                  rights: ["can_delete_messages", "can_pin_messages"],
                  isForum: false,
                  joinToSend: true,
                  memberPermissions: ["can_send_messages"],
                },
              }
            : {
                kind: "group",
                group: { id: chatId, type: "group", title: "Gone" },
                error: "Forbidden: bot was kicked",
              },
    };
  });

  afterEach(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  const run = (command: Parameters<typeof answerCommand>[0], args = "", message = ownerDm()) =>
    answerCommand(command, args, message, context);

  it("shows the owner the bot's settings and its rights in known groups", async () => {
    expect(await run("info")).toBe(
      [
        "@test_bot (900)",
        "• Polling: on; session: none connected",
        "• Privacy mode: on (sees mentions and commands only)",
        "• Can be added to groups: yes; topics in private chats: yes (users may create them: no; sidebar: no); manages bots: no",
        "• Messages kept for 1w; access granted: 1 DM, 0 group",
        "",
        "Groups (seen recently):",
        "• Team: administrator (delete messages, pin messages)",
        "• Gone: unavailable (Forbidden: bot was kicked)",
      ].join("\n"),
    );
  });

  it("reports the connected session", async () => {
    expect(await run("status")).toBe("No Claude session is connected.");
    context.attachedLabel = "project (abc)";
    expect(await run("status")).toBe("Connected to Claude session: project (abc)");
    context.delegation = { mode: "delegate+triage", model: "haiku" };
    expect(await run("status")).toBe(
      "Connected to Claude session: project (abc) (delegating: delegate+triage, haiku)",
    );
  });

  it("shows the owner, and only the owner, which build runs and since when", async () => {
    context.build = { label: "0.1.42 (253031570ea1)", uptimeMs: 3 * 3_600_000 };
    expect(await run("status")).toBe(
      "No Claude session is connected.\nteleclaude 0.1.42 (253031570ea1), up 3h",
    );
    const stranger = { ...ownerDm(), from: { id: 77, is_bot: false, first_name: "X" } };
    expect(await run("status", "", stranger)).toBe("No Claude session is connected.");
    context.build = undefined;
  });

  it("grants access to the sender of a forwarded message the owner replies to", async () => {
    const reply = ownerDm({ reply_to_message: forwardedFrom(BEA) });
    expect(await run("allow", "dm", reply)).toBe("Bea (@bea, 5) now has private-chat access.");
    expect(store.access(OWNER).dmUsers).toEqual(new Set([5]));
    expect(store.access(OWNER).groupUsers).toEqual(new Set());
  });

  it("uses the owner's recent forward when the command is sent on its own", async () => {
    context.recentForward = forwardedFrom(BEA);
    expect(await run("allow", "both")).toBe("Bea (@bea, 5) now has private-chat and group access.");
    expect(store.access(OWNER)).toMatchObject({
      dmUsers: new Set([5]),
      groupUsers: new Set([5]),
    });
  });

  it("accepts a numeric user ID", async () => {
    expect(await run("allow", "group 777")).toBe("777 now has group access.");
    expect(store.access(OWNER).groupUsers).toEqual(new Set([777]));
  });

  it("explains how to use /allow when the scope or the person is missing", async () => {
    expect(await run("allow")).toMatch(/^Forward a message from the person/);
    expect(await run("allow", "everything")).toMatch(/^Forward a message from the person/);
    expect(await run("allow", "dm")).toMatch(/^Forward a message from the person/);
  });

  it("explains when the forwarded sender hides their account", async () => {
    context.recentForward = ownerDm({
      forward_origin: { type: "hidden_user", sender_user_name: "Mystery" },
    });
    expect(await run("allow", "dm")).toMatch(/Mystery.*hides their account.*numeric Telegram ID/s);
    expect(store.grants()).toEqual([]);
  });

  it("refuses bots in private chats, channels and the owner", async () => {
    context.recentForward = forwardedFrom({ id: 9, is_bot: true });
    expect(await run("allow", "dm")).toMatch(/^Bots can only be peers in groups/);
    expect(await run("allow", "both")).toMatch(/^Bots can only be peers in groups/);
    expect(store.peers()).toEqual([]);
    expect(store.grants()).toEqual([]);
    context.recentForward = ownerDm({ forward_origin: { type: "channel" } });
    expect(await run("allow", "dm")).toBe("That message was not forwarded from a person.");
    expect(await run("allow", `dm ${OWNER}`)).toBe("You always have access.");
  });

  it("revokes one scope or all", async () => {
    store.grant({ id: 5, name: "Bea", username: "bea" }, "dm");
    store.grant({ id: 5 }, "group");

    expect(await run("revoke", "dm 5")).toBe("Revoked private-chat access for Bea (@bea, 5).");
    expect(store.access(OWNER).dmUsers).toEqual(new Set());

    context.recentForward = forwardedFrom(BEA);
    expect(await run("revoke")).toBe("Revoked private-chat and group access for Bea (@bea, 5).");
    expect(await run("revoke")).toBe("Bea (@bea, 5) had no private-chat and group access.");
  });

  it("makes a bot a peer by a forwarded message, its ID or its @username", async () => {
    context.botId = 900;
    context.recentForward = forwardedFrom({
      id: 70,
      is_bot: true,
      first_name: "Other",
      username: "other_bot",
    });
    expect(await run("allow", "group")).toMatch(/^Other \(@other_bot, 70\) is now a peer bot/);
    expect(store.access(OWNER).peerBots).toEqual(new Set([70]));
    // A peer gets no access grant.
    expect(store.grants()).toEqual([]);
    context.recentForward = undefined;

    expect(await run("allow", "bot 71")).toMatch(/^71 is now a peer bot/);
    expect(await run("allow", "bot @nobody_here")).toMatch(/not seen @nobody_here/);
    store.record(
      {
        message_id: 3,
        date: 1,
        chat: { id: -100, type: "supergroup", title: "Team" },
        from: { id: 72, is_bot: true, first_name: "Third", username: "third_bot" },
        text: "hello",
      },
      { action: "ignore", reason: "from-bot" },
    );
    expect(await run("allow", "bot @Third_Bot")).toMatch(/^Third \(@third_bot, 72\) is now a peer/);
    expect(await run("allow", "bot 900")).toBe("I cannot be my own peer.");
    expect(await run("allow", `bot ${OWNER}`)).toBe("You always have access.");
    expect(store.peers().map((peer) => peer.botId)).toEqual([70, 71, 72]);

    expect(await run("users")).toBe(
      "No one besides you has access.\n" +
        "Peer bots (group messages that address me reach the session, as data):\n" +
        "• Other (@other_bot, 70)\n• 71\n• Third (@third_bot, 72)",
    );

    expect(await run("revoke", "bot 71")).toBe("71 is no longer a peer bot.");
    expect(await run("revoke", "bot 71")).toBe("71 was not a peer bot.");
    // Revoking by ID alone also drops a peer.
    expect(await run("revoke", "72")).toBe("Third (@third_bot, 72) is no longer a peer bot.");
    context.recentForward = forwardedFrom({ id: 70, is_bot: true, first_name: "Other" });
    expect(await run("revoke")).toMatch(/^Other .*is no longer a peer bot\.$/);
    expect(store.peers()).toEqual([]);
  });

  it("lists who has access", async () => {
    expect(await run("users")).toBe("No one besides you has access.");
    store.grant({ id: 5, name: "Bea", username: "bea" }, "dm");
    store.grant({ id: 7 }, "group");
    expect(await run("users")).toBe("Access besides you:\n• Bea (@bea, 5): DM\n• 7: group");
  });

  it("keeps owner commands to the owner, in their private chat", async () => {
    const fromBea: TgMessage = { ...ownerDm(), chat: { id: 5, type: "private" }, from: BEA };
    expect(await run("users", "", fromBea)).toBe("Only the bot's owner can use /users.");
    const inGroup: TgMessage = { ...ownerDm(), chat: { id: -100, type: "supergroup" } };
    expect(await run("allow", "dm 5", inGroup)).toBe("Use /allow in your private chat with me.");
    expect(store.grants()).toEqual([]);
    expect(await run("status", "", fromBea)).toBe("No Claude session is connected.");
  });

  it("reads and switches inline mode with /inline", async () => {
    expect(await run("inline")).toBe("Inline mode can't be changed from here.");
    const changes: unknown[] = [];
    let on = false;
    context.settings = {
      describe: async () => ({
        id: 900,
        username: "test_bot",
        canJoinGroups: true,
        canReadAllGroupMessages: false,
        topicsEnabled: false,
        canManageBots: false,
        supportsInlineQueries: on,
      }),
      set: async (settings) => {
        changes.push(settings);
      },
    };
    expect(await run("inline", "status")).toBe("Inline mode is off.");
    expect(await run("inline", "off now")).toMatch(/^Usage: \/inline/);
    expect(await run("inline", "ON")).toBe(
      "Inline mode is off.\nTelegram still reports it off; it may take a moment to apply.",
    );
    on = true;
    expect(await run("inline", "on  Search  things ")).toBe(
      "Inline mode is on (placeholder: Telegram's default).\nInline queries (@test_bot …) are not answered: there is no inline: config.",
    );
    expect(changes).toEqual([
      { supportsInlineQueries: true },
      { supportsInlineQueries: true, inlineQueryPlaceholder: "Search  things" },
    ]);
  });

  it("explains the bot with /help, listing owner commands only to the owner", async () => {
    const forOwner = await run("help");
    expect(forOwner).toMatch(/I pass messages on to a Claude Code session/);
    expect(forOwner).toMatch(/\/allow dm\|group\|both/);
    const fromBea: TgMessage = { ...ownerDm(), chat: { id: 5, type: "private" }, from: BEA };
    const forOthers = await run("help", "", fromBea);
    expect(forOthers).toMatch(/\/status/);
    expect(forOthers).not.toMatch(/\/allow/);
    const inGroup: TgMessage = { ...ownerDm(), chat: { id: -100, type: "supergroup" }, from: BEA };
    expect(await run("help", "", inGroup)).toBe(forOthers);
  });
});

describe("parseHandoffArgs (#225)", () => {
  it("reads <to>, <from> <to>, and <from> -> <to> for names with spaces", () => {
    expect(parseHandoffArgs("coder")).toEqual({ to: "coder" });
    expect(parseHandoffArgs(" design  coder ")).toEqual({ from: "design", to: "coder" });
    expect(parseHandoffArgs("my design -> the coder")).toEqual({
      from: "my design",
      to: "the coder",
    });
    expect(parseHandoffArgs("a → b")).toEqual({ from: "a", to: "b" });
    expect(parseHandoffArgs("")).toBeUndefined();
    expect(parseHandoffArgs("a b c")).toBeUndefined();
    expect(parseHandoffArgs("-> b")).toBeUndefined();
  });
});

describe("parseSpawnArgs", () => {
  it("reads <name> [folder], and the lines after as the first message", () => {
    expect(parseSpawnArgs("helper")).toEqual({
      spec: { folder: { kind: "root" }, name: "helper" },
    });
    expect(parseSpawnArgs("helper .")).toEqual({
      spec: { folder: { kind: "same" }, name: "helper" },
    });
    expect(parseSpawnArgs("helper /work/x\n  Fix CI.\nThen tell me.")).toEqual({
      spec: {
        folder: { kind: "path", path: "/work/x" },
        name: "helper",
        message: "Fix CI.\nThen tell me.",
      },
    });
  });

  it("refuses a bad line with the usage, and a bad name or folder with the reason", () => {
    expect(parseSpawnArgs("")).toEqual({ error: SPAWN_USAGE });
    expect(parseSpawnArgs("a b c")).toEqual({ error: SPAWN_USAGE });
    expect(parseSpawnArgs("Helper")).toEqual({
      error: expect.stringMatching(/^Not spawned: name must be lowercase/),
    });
    expect(parseSpawnArgs("helper work/x")).toEqual({
      error: expect.stringMatching(/^Not spawned: folder.path must be an absolute path/),
    });
  });
});
