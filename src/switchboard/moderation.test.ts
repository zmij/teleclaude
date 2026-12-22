import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ButtonPress, ModerationAction } from "../extension-sdk/index.js";
import type { GroupInfo } from "../shared/protocol.js";
import { handleAccessRequest } from "./access-requests.js";
import { Moderation, parseModerationAction } from "./moderation.js";
import type { TgMessage } from "./routing.js";
import { MessageStore } from "./store.js";

const OWNER = 100;
const BOT = 999;
const GROUP = -100_200;
const BASIC = -300;
const SPAMMER = 7;
const OTHER = 8;
const CHANNEL = -100_777;
const ADMIN = 50;

const ALL_RIGHTS = ["can_delete_messages", "can_restrict_members"];

function message(
  chat: TgMessage["chat"],
  id: number,
  from: number,
  extra: Partial<TgMessage> = {},
): TgMessage {
  return {
    message_id: id,
    date: 1_700_000_000,
    chat,
    from: { id: from, first_name: `user${from}` },
    text: "buy followers",
    ...extra,
  };
}

describe("a spam flag's actions, checked by the switchboard", () => {
  let dir: string;
  let store: MessageStore;
  let botRights: Map<number, Partial<GroupInfo> | Error>;
  let members: Map<number, Record<string, unknown> | Error>;
  let calls: { method: string; params: Record<string, unknown> }[];
  let failing: string | undefined;
  let revoked: number[];
  let logs: string[];
  let moderation: Moderation;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-moderation-"));
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    const group = { id: GROUP, type: "supergroup" as const, title: "Family" };
    const basic = { id: BASIC, type: "group" as const, title: "Old" };
    store.record(message(group, 1, SPAMMER), { action: "collect" });
    store.record(message(group, 2, SPAMMER), { action: "collect" });
    store.record(message(group, 3, OTHER), { action: "collect" });
    // A channel's post: Telegram's stand-in account is its `from`.
    store.record(message(group, 4, 136817688, { sender_chat: { id: CHANNEL, type: "channel" } }), {
      action: "collect",
    });
    store.record(message(basic, 5, SPAMMER), { action: "collect" });
    store.record(message({ id: SPAMMER, type: "private" }, 6, SPAMMER), {
      action: "refuse",
    } as never);
    store.grant({ id: SPAMMER, name: "Eve" }, "dm");
    botRights = new Map();
    members = new Map();
    calls = [];
    failing = undefined;
    revoked = [];
    logs = [];
    moderation = new Moderation({
      telegram: {
        describeGroup: async (chatId) => {
          const info = botRights.get(chatId) ?? {
            status: "administrator",
            rights: ALL_RIGHTS,
            type: chatId === BASIC ? "group" : "supergroup",
          };
          if (info instanceof Error) throw info;
          return {
            id: chatId,
            isForum: false,
            joinToSend: false,
            memberPermissions: [],
            ...info,
          } as GroupInfo;
        },
        callApi: async (method, params) => {
          if (method === "getChatMember") {
            const member = members.get(params.user_id as number) ?? { status: "member" };
            if (member instanceof Error) throw member;
            return member;
          }
          calls.push({ method, params });
          if (method === failing) throw new Error("Bad Request: not enough rights");
          return true;
        },
      },
      admin: store.admin,
      store: {
        senders: (chatId, ids) => store.sendersOf(chatId, ids),
        markDeleted: (chatId, ids, at) => store.markDeletedIn(chatId, ids, at),
      },
      botId: BOT,
      ownerId: OWNER,
      revoke: async (userId) => {
        revoked.push(userId);
        return (
          await handleAccessRequest(
            {
              store,
              ownerId: OWNER,
              botId: BOT,
              askOwner: () => Promise.reject(new Error("no")),
              tellOwner: async () => {},
              requestedBy: () => "test",
            },
            { action: "revoke", who: String(userId), scope: "both" },
          )
        ).summary;
      },
      events: {
        info: (event, _body, attributes) => logs.push(`${event} ${JSON.stringify(attributes)}`),
        warn: (event) => logs.push(event),
      },
      now: () => 5_000,
    });
  });

  afterEach(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  const press = (user = OWNER): ButtonPress => ({
    data: "s:flag:y:d",
    chatId: OWNER,
    messageId: 900,
    user: { id: user },
  });
  const act = (action: ModerationAction, user = OWNER) =>
    moderation.act("knowledge", press(user), action);
  const deleted = (chatId: number) =>
    store
      .history({ chatId, range: { kind: "last", count: 50 }, limit: 50 })
      .messages.filter((m) => m.deleted === true)
      .map((m) => m.id);

  it("deletes the sender's messages only, marks them deleted and records it", async () => {
    const outcome = await act({
      kind: "delete",
      chatId: GROUP,
      senderId: SPAMMER,
      messageIds: [1, 2, 3, 77],
    });
    expect(outcome).toMatchObject({ status: "done", deleted: 2, skipped: 2 });
    expect(calls).toEqual([
      { method: "deleteMessages", params: { chat_id: GROUP, message_ids: [1, 2] } },
    ]);
    expect(deleted(GROUP)).toEqual([1, 2]);
    const record = store.admin.action(outcome.actionId as number);
    expect(record).toMatchObject({
      chatId: GROUP,
      action: { kind: "delete-messages", messageIds: [1, 2] },
      requestedBy: "knowledge spam flag, pressed by the owner",
      status: "done",
    });
    expect(logs.some((line) => line.startsWith("moderation.action"))).toBe(true);
  });

  it("refuses messages that aren't the sender's, and never acts on the owner or the bot", async () => {
    expect(
      await act({ kind: "delete", chatId: GROUP, senderId: SPAMMER, messageIds: [3] }),
    ).toMatchObject({
      status: "refused",
      summary: expect.stringMatching(/none of these messages/),
    });
    expect(
      await act({ kind: "ban", chatId: GROUP, senderId: OWNER, messageIds: [1] }),
    ).toMatchObject({ status: "refused", summary: expect.stringMatching(/never acted on/) });
    expect(calls).toEqual([]);
    expect(() =>
      parseModerationAction({ kind: "ban", chatId: GROUP, senderId: 7, messageIds: [] }),
    ).toThrow(/1-100 message ids/);
    expect(() =>
      parseModerationAction({ kind: "report", chatId: GROUP, senderId: 7, messageIds: [1] }),
    ).toThrow(/unknown action/);
    expect(() => parseModerationAction({ kind: "undo" })).toThrow(/action's id/);
  });

  it("checks the bot's right again at the press, and names what it lacks", async () => {
    botRights.set(GROUP, {
      status: "administrator",
      rights: ["can_restrict_members"],
      type: "supergroup",
    });
    expect(
      await act({ kind: "delete", chatId: GROUP, senderId: SPAMMER, messageIds: [1] }),
    ).toEqual({
      status: "refused",
      summary: "the bot lacks the admin right can_delete_messages there",
      missing: { who: "bot", right: "can_delete_messages" },
    });
    botRights.set(GROUP, { status: "member", rights: [], type: "supergroup" });
    expect(
      (await act({ kind: "ban", chatId: GROUP, senderId: SPAMMER, messageIds: [1] })).missing,
    ).toEqual({ who: "bot", right: "administrator" });
    botRights.set(GROUP, new Error("chat not found"));
    expect(
      (await act({ kind: "ban", chatId: GROUP, senderId: SPAMMER, messageIds: [1] })).summary,
    ).toMatch(/rights can't be read/);
    expect(calls).toEqual([]);
    expect(store.admin.action(1)).toBeUndefined();
  });

  it("bans a person and deletes the flagged messages; a channel by banChatSenderChat", async () => {
    const outcome = await act({
      kind: "ban",
      chatId: GROUP,
      senderId: SPAMMER,
      messageIds: [1, 2],
    });
    expect(outcome).toMatchObject({ status: "done", summary: "banned user 7", deleted: 2 });
    expect(calls).toEqual([
      { method: "banChatMember", params: { chat_id: GROUP, user_id: SPAMMER } },
      { method: "deleteMessages", params: { chat_id: GROUP, message_ids: [1, 2] } },
    ]);
    calls = [];
    const channel = await act({ kind: "ban", chatId: GROUP, senderId: CHANNEL, messageIds: [4] });
    expect(channel).toMatchObject({ status: "done", deleted: 1 });
    expect(calls).toEqual([
      { method: "banChatSenderChat", params: { chat_id: GROUP, sender_chat_id: CHANNEL } },
      { method: "deleteMessages", params: { chat_id: GROUP, message_ids: [4] } },
    ]);
    // A channel can't be muted, and a group can't be banned from itself.
    expect(
      (await act({ kind: "mute", chatId: GROUP, senderId: CHANNEL, messageIds: [4] })).status,
    ).toBe("refused");
    expect(
      (await act({ kind: "ban", chatId: GROUP, senderId: GROUP, messageIds: [4] })).summary,
    ).toMatch(/in itself/);
  });

  it("bans without deleting where the bot may ban but not delete, and says so", async () => {
    botRights.set(GROUP, {
      status: "administrator",
      rights: ["can_restrict_members"],
      type: "supergroup",
    });
    const outcome = await act({ kind: "ban", chatId: GROUP, senderId: SPAMMER, messageIds: [1] });
    expect(outcome).toMatchObject({
      status: "done",
      note: "their messages were not deleted: the bot lacks the admin right can_delete_messages there",
    });
    expect(calls.map((c) => c.method)).toEqual(["banChatMember"]);
  });

  it("lets a group's administrators act within their own rights, asked at the press", async () => {
    members.set(ADMIN, { status: "administrator", can_restrict_members: true });
    const banned = await act(
      { kind: "ban", chatId: GROUP, senderId: SPAMMER, messageIds: [1] },
      ADMIN,
    );
    // They may ban, not delete: the ban stands, the messages stay.
    expect(banned).toMatchObject({
      status: "done",
      note: "their messages were not deleted: you need the right can_delete_messages there",
    });
    expect(store.admin.action(banned.actionId as number)?.requestedBy).toBe(
      "knowledge spam flag, pressed by administrator 50",
    );
    expect(
      await act({ kind: "delete", chatId: GROUP, senderId: SPAMMER, messageIds: [1] }, ADMIN),
    ).toMatchObject({
      status: "refused",
      missing: { who: "presser", right: "can_delete_messages" },
    });
    members.set(ADMIN, { status: "member" });
    expect(
      (await act({ kind: "delete", chatId: GROUP, senderId: SPAMMER, messageIds: [1] }, ADMIN))
        .summary,
    ).toMatch(/only the bot's owner or an administrator/);
    members.set(ADMIN, new Error("timeout"));
    expect(
      (await act({ kind: "delete", chatId: GROUP, senderId: SPAMMER, messageIds: [1] }, ADMIN))
        .summary,
    ).toMatch(/couldn't confirm/);
    // In a basic group, any administrator holds every right.
    members.set(ADMIN, { status: "administrator" });
    expect(
      (await act({ kind: "delete", chatId: BASIC, senderId: SPAMMER, messageIds: [5] }, ADMIN))
        .status,
    ).toBe("done");
    // Never in a private chat.
    expect(
      (await act({ kind: "delete", chatId: SPAMMER, senderId: SPAMMER, messageIds: [6] }, ADMIN))
        .summary,
    ).toBe("only the bot's owner can do this");
  });

  it("mutes in supergroups only, and undoes a mute and a ban of its own flag", async () => {
    const muted = await act({ kind: "mute", chatId: GROUP, senderId: SPAMMER, messageIds: [1] });
    expect(muted.status).toBe("done");
    const restrict = calls.at(-1);
    expect(restrict?.method).toBe("restrictChatMember");
    expect(Object.values(restrict?.params.permissions as object).every((on) => on === false)).toBe(
      true,
    );
    expect(
      (await act({ kind: "mute", chatId: BASIC, senderId: SPAMMER, messageIds: [5] })).missing,
    ).toEqual({ who: "bot", right: "supergroup" });

    const undone = await act({ kind: "undo", actionId: muted.actionId as number });
    expect(undone).toMatchObject({ status: "done", summary: "lifted the mute" });
    const lift = calls.at(-1);
    expect(lift?.method).toBe("restrictChatMember");
    expect(Object.values(lift?.params.permissions as object).every((on) => on === true)).toBe(true);

    const banned = await act({ kind: "ban", chatId: GROUP, senderId: CHANNEL, messageIds: [4] });
    calls = [];
    expect((await act({ kind: "undo", actionId: banned.actionId as number })).status).toBe("done");
    expect(calls).toEqual([
      { method: "unbanChatSenderChat", params: { chat_id: GROUP, sender_chat_id: CHANNEL } },
    ]);
    const person = await act({ kind: "ban", chatId: GROUP, senderId: SPAMMER, messageIds: [1] });
    calls = [];
    await act({ kind: "undo", actionId: person.actionId as number });
    expect(calls).toEqual([
      {
        method: "unbanChatMember",
        params: { chat_id: GROUP, user_id: SPAMMER, only_if_banned: true },
      },
    ]);
    // Not another extension's, not a delete, not a record that isn't there.
    expect(
      (
        await moderation.act("other", press(), {
          kind: "undo",
          actionId: person.actionId as number,
        })
      ).status,
    ).toBe("refused");
    const removed = await act({
      kind: "delete",
      chatId: GROUP,
      senderId: SPAMMER,
      messageIds: [2],
    });
    expect((await act({ kind: "undo", actionId: removed.actionId as number })).summary).toMatch(
      /no ban or mute/,
    );
    expect((await act({ kind: "undo", actionId: 9999 })).status).toBe("refused");
  });

  it("revokes access in the bot's private chat, for the owner only, and records it", async () => {
    expect(store.accessOf(SPAMMER, OWNER)).not.toBe("none");
    const outcome = await act({
      kind: "revoke",
      chatId: SPAMMER,
      senderId: SPAMMER,
      messageIds: [6],
    });
    expect(outcome).toMatchObject({ status: "done", summary: expect.stringMatching(/revoked/) });
    expect(revoked).toEqual([SPAMMER]);
    expect(store.accessOf(SPAMMER, OWNER)).toBe("none");
    expect(store.admin.action(outcome.actionId as number)).toMatchObject({
      action: { kind: "revoke-access", userId: SPAMMER },
      status: "done",
    });
    expect(
      (await act({ kind: "revoke", chatId: GROUP, senderId: SPAMMER, messageIds: [1] })).status,
    ).toBe("refused");
    expect(
      (await act({ kind: "revoke", chatId: SPAMMER, senderId: OTHER, messageIds: [6] })).summary,
    ).toMatch(/only the person it is with/);
    // Deleting in a private chat needs no right.
    expect(
      (await act({ kind: "delete", chatId: SPAMMER, senderId: SPAMMER, messageIds: [6] })).status,
    ).toBe("done");
    expect(revoked).toEqual([SPAMMER]);
  });

  it("records a call Telegram refuses as failed", async () => {
    failing = "banChatMember";
    const outcome = await act({ kind: "ban", chatId: GROUP, senderId: SPAMMER, messageIds: [1] });
    expect(outcome).toMatchObject({
      status: "failed",
      summary: "Telegram refused: Bad Request: not enough rights",
    });
    expect(store.admin.action(outcome.actionId as number)?.status).toBe("failed");
    expect(calls.map((c) => c.method)).toEqual(["banChatMember"]);
  });
});
