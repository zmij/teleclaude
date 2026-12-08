import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { answerCommand, type CommandContext } from "./commands.js";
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
    context = { ownerId: OWNER, store, attachedLabel: undefined, recentForward: undefined };
  });

  afterEach(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  const run = (command: Parameters<typeof answerCommand>[0], args = "", message = ownerDm()) =>
    answerCommand(command, args, message, context);

  it("reports the connected session", () => {
    expect(run("status")).toBe("No Claude session is connected.");
    context.attachedLabel = "project (abc)";
    expect(run("status")).toBe("Connected to Claude session: project (abc)");
  });

  it("grants access to the sender of a forwarded message the owner replies to", () => {
    const reply = ownerDm({ reply_to_message: forwardedFrom(BEA) });
    expect(run("allow", "dm", reply)).toBe("Bea (@bea, 5) now has private-chat access.");
    expect(store.access(OWNER).dmUsers).toEqual(new Set([5]));
    expect(store.access(OWNER).groupUsers).toEqual(new Set());
  });

  it("uses the owner's recent forward when the command is sent on its own", () => {
    context.recentForward = forwardedFrom(BEA);
    expect(run("allow", "both")).toBe("Bea (@bea, 5) now has private-chat and group access.");
    expect(store.access(OWNER)).toMatchObject({
      dmUsers: new Set([5]),
      groupUsers: new Set([5]),
    });
  });

  it("accepts a numeric user ID", () => {
    expect(run("allow", "group 777")).toBe("777 now has group access.");
    expect(store.access(OWNER).groupUsers).toEqual(new Set([777]));
  });

  it("explains how to use /allow when the scope or the person is missing", () => {
    expect(run("allow")).toMatch(/^Forward a message from the person/);
    expect(run("allow", "everything")).toMatch(/^Forward a message from the person/);
    expect(run("allow", "dm")).toMatch(/^Forward a message from the person/);
  });

  it("explains when the forwarded sender hides their account", () => {
    context.recentForward = ownerDm({
      forward_origin: { type: "hidden_user", sender_user_name: "Mystery" },
    });
    expect(run("allow", "dm")).toMatch(/Mystery.*hides their account.*numeric Telegram ID/s);
    expect(store.grants()).toEqual([]);
  });

  it("refuses bots, channels and the owner", () => {
    context.recentForward = forwardedFrom({ id: 9, is_bot: true });
    expect(run("allow", "dm")).toBe("Bots cannot be given access.");
    context.recentForward = ownerDm({ forward_origin: { type: "channel" } });
    expect(run("allow", "dm")).toBe("That message was not forwarded from a person.");
    expect(run("allow", `dm ${OWNER}`)).toBe("You always have access.");
  });

  it("revokes one scope or all", () => {
    store.grant({ id: 5, name: "Bea", username: "bea" }, "dm");
    store.grant({ id: 5 }, "group");

    expect(run("revoke", "dm 5")).toBe("Revoked private-chat access for Bea (@bea, 5).");
    expect(store.access(OWNER).dmUsers).toEqual(new Set());

    context.recentForward = forwardedFrom(BEA);
    expect(run("revoke")).toBe("Revoked private-chat and group access for Bea (@bea, 5).");
    expect(run("revoke")).toBe("Bea (@bea, 5) had no private-chat and group access.");
  });

  it("lists who has access", () => {
    expect(run("users")).toBe("No one besides you has access.");
    store.grant({ id: 5, name: "Bea", username: "bea" }, "dm");
    store.grant({ id: 7 }, "group");
    expect(run("users")).toBe("Access besides you:\n• Bea (@bea, 5): DM\n• 7: group");
  });

  it("keeps owner commands to the owner, in their private chat", () => {
    const fromBea: TgMessage = { ...ownerDm(), chat: { id: 5, type: "private" }, from: BEA };
    expect(run("users", "", fromBea)).toBe("Only the bot's owner can use /users.");
    const inGroup: TgMessage = { ...ownerDm(), chat: { id: -100, type: "supergroup" } };
    expect(run("allow", "dm 5", inGroup)).toBe("Use /allow in your private chat with me.");
    expect(store.grants()).toEqual([]);
    expect(run("status", "", fromBea)).toBe("No Claude session is connected.");
  });
});
