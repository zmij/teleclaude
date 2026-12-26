import { describe, expect, it } from "vitest";
import {
  type Access,
  isEphemeral,
  isEphemeralToBot,
  mentionsBot,
  messageText,
  replyTarget,
  route,
  senderName,
  type TgMessage,
  textWithLinks,
} from "./routing.js";

const bot = { id: 900, username: "Test_Bot" };
const OWNER = 1;
const FRIEND = 2;
const STRANGER = 3;
const PEN_PAL = 4;
const access: Access = {
  ownerId: OWNER,
  dmUsers: new Set([PEN_PAL]),
  groupUsers: new Set([FRIEND]),
};

function dm(from: number, text?: string): TgMessage {
  return {
    message_id: 1,
    date: 1_700_000_000,
    chat: { id: from, type: "private" },
    from: { id: from, first_name: "U" },
    ...(text !== undefined && { text }),
  };
}

function group(from: number, text: string, entities: TgMessage["entities"] = []): TgMessage {
  return {
    message_id: 2,
    date: 1_700_000_000,
    chat: { id: -100123, type: "supergroup", title: "Team" },
    from: { id: from, first_name: "U" },
    text,
    entities,
  };
}

/** A group message mentioning @Test_Bot at the start. */
function mention(from: number, rest = " please look"): TgMessage {
  return group(from, `@test_bot${rest}`, [{ type: "mention", offset: 0, length: 9 }]);
}

describe("route: private chats", () => {
  it("forwards the owner's text", () => {
    expect(route(dm(OWNER, "hi"), bot, access)).toEqual({ action: "forward", text: "hi" });
  });

  it("forwards users granted DM access", () => {
    expect(route(dm(PEN_PAL, "hi"), bot, access)).toEqual({ action: "forward", text: "hi" });
  });

  it("refuses anyone else, users with only group access included", () => {
    expect(route(dm(STRANGER, "hi"), bot, access)).toEqual({ action: "refuse" });
    expect(route(dm(FRIEND, "hi"), bot, access)).toEqual({ action: "refuse" });
    expect(route(dm(STRANGER), bot, access)).toEqual({ action: "refuse" });
  });

  it("does not forward the owner's messages without text", () => {
    expect(route(dm(OWNER), bot, access)).toEqual({ action: "ignore", reason: "no-text" });
  });

  it("forwards a captioned media message's caption", () => {
    const message = { ...dm(OWNER), caption: "look at this" };
    expect(route(message, bot, access)).toEqual({ action: "forward", text: "look at this" });
  });
});

describe("route: ephemeral messages", () => {
  const toBot = (from: number, text: string, entities: TgMessage["entities"] = []): TgMessage => ({
    ...group(from, text, entities),
    message_id: 0,
    ephemeral_message_id: 4242,
    receiver_user: { id: bot.id, is_bot: true, first_name: "Bot" },
  });

  it("recognises an ephemeral message to the bot", () => {
    expect(isEphemeral(toBot(OWNER, "hi"))).toBe(true);
    expect(isEphemeralToBot(toBot(OWNER, "hi"), bot)).toBe(true);
    expect(isEphemeral(group(OWNER, "hi"))).toBe(false);
  });

  it("takes it as addressed to the bot without a mention, under the usual access", () => {
    expect(route(toBot(OWNER, "only between us"), bot, access)).toEqual({
      action: "forward",
      text: "only between us",
    });
    expect(route(toBot(FRIEND, "hi"), bot, access).action).toBe("forward");
    expect(route(toBot(STRANGER, "hi"), bot, access)).toEqual({
      action: "ignore",
      reason: "not-allowed",
    });
  });

  it("takes an undeclared ephemeral command as the bot's", () => {
    const command = toBot(OWNER, "/deploy now", [{ type: "bot_command", offset: 0, length: 7 }]);
    expect(route(command, bot, access)).toEqual({
      action: "forward",
      text: "/deploy now",
      command: { name: "deploy", args: "now" },
    });
    const status = toBot(FRIEND, "/status", [{ type: "bot_command", offset: 0, length: 7 }]);
    expect(route(status, bot, access)).toEqual({ action: "command", command: "status", args: "" });
  });
});

describe("route: groups", () => {
  it("forwards mentions from the owner and from group users", () => {
    expect(route(mention(OWNER), bot, access)).toEqual({
      action: "forward",
      text: "@test_bot please look",
    });
    expect(route(mention(FRIEND), bot, access).action).toBe("forward");
  });

  it("ignores mentions from users not granted group access", () => {
    const notAllowed = { action: "ignore", reason: "not-allowed" };
    expect(route(mention(STRANGER), bot, access)).toEqual(notAllowed);
    expect(route(mention(PEN_PAL), bot, access)).toEqual(notAllowed);
  });

  it("ignores messages that do not address the bot, even from the owner", () => {
    expect(route(group(OWNER, "just chatting"), bot, access)).toEqual({
      action: "ignore",
      reason: "not-addressed",
    });
  });

  it("ignores mentions of other bots and users", () => {
    const other = group(OWNER, "@test_bot2 hi", [{ type: "mention", offset: 0, length: 10 }]);
    expect(route(other, bot, access).action).toBe("ignore");
  });

  it("ignores channel posts, bots and messages without a sender", () => {
    const channel: TgMessage = { ...mention(OWNER), chat: { id: -1, type: "channel" } };
    const fromBot: TgMessage = { ...mention(OWNER), from: { id: 77, is_bot: true } };
    const { from: _, ...anonymous } = mention(OWNER);
    expect(route(channel, bot, access)).toEqual({ action: "ignore", reason: "unsupported-chat" });
    expect(route(fromBot, bot, access)).toEqual({ action: "ignore", reason: "from-bot" });
    expect(route(anonymous, bot, access)).toEqual({ action: "ignore", reason: "unsupported-chat" });
  });
});

describe("route: peer bots", () => {
  const PEER = 70;
  const OTHER_BOT = 71;
  const withPeers: Access = { ...access, peerBots: new Set([PEER, bot.id]) };
  const asBot = (message: TgMessage, id: number): TgMessage => ({
    ...message,
    from: { id, is_bot: true, first_name: "B", username: `b${id}` },
  });

  it("delivers a peer's group message that mentions the bot, as data", () => {
    expect(route(asBot(mention(OWNER), PEER), bot, withPeers)).toEqual({
      action: "forward",
      text: "@test_bot please look",
      peer: true,
    });
  });

  it("delivers a peer's reply to the bot's message", () => {
    const reply: TgMessage = {
      ...asBot(group(OWNER, "answer"), PEER),
      reply_to_message: {
        message_id: 1,
        date: 1,
        chat: { id: -100123, type: "supergroup" },
        from: { id: bot.id, is_bot: true },
      },
    };
    expect(route(reply, bot, withPeers)).toEqual({ action: "forward", text: "answer", peer: true });
  });

  it("stores a peer's message that does not address the bot", () => {
    expect(route(asBot(group(OWNER, "chatter"), PEER), bot, withPeers)).toEqual({
      action: "ignore",
      reason: "peer-not-addressed",
    });
  });

  it("never runs a peer's command, but passes one naming the bot on as text", () => {
    const named = asBot(
      group(OWNER, "/allow@test_bot bot 5", [{ type: "bot_command", offset: 0, length: 15 }]),
      PEER,
    );
    expect(route(named, bot, withPeers)).toEqual({
      action: "forward",
      text: "/allow@test_bot bot 5",
      peer: true,
    });
    const bare = asBot(
      group(OWNER, "/allow bot 5", [{ type: "bot_command", offset: 0, length: 6 }]),
      PEER,
    );
    expect(route(bare, bot, withPeers)).toEqual({ action: "ignore", reason: "peer-not-addressed" });
  });

  it("ignores bots that are not peers, a peer in a private chat, forwards, and itself", () => {
    expect(route(asBot(mention(OWNER), OTHER_BOT), bot, withPeers)).toEqual({
      action: "ignore",
      reason: "from-bot",
    });
    expect(route(asBot(dm(OWNER, "hi"), PEER), bot, withPeers)).toEqual({
      action: "ignore",
      reason: "from-bot",
    });
    const forwarded: TgMessage = {
      ...asBot(mention(OWNER), PEER),
      forward_origin: { type: "user", sender_user: { id: OWNER } },
    };
    expect(route(forwarded, bot, withPeers)).toEqual({ action: "ignore", reason: "forwarded" });
    // Another teleclaude bot's queued-message notice, by its buttons; other buttons don't count.
    const button = (data: unknown) => ({
      ...asBot(mention(OWNER), PEER),
      reply_markup: { inline_keyboard: [[{ text: "x", callback_data: data }]] },
    });
    expect(route(button("qm:c:-100123:5"), bot, withPeers)).toEqual({
      action: "ignore",
      reason: "peer-queue-notice",
    });
    expect(route(button("pick:1"), bot, withPeers)).toMatchObject({ action: "forward" });
    expect(route(button(5), bot, withPeers)).toMatchObject({ action: "forward" });
    expect(route(asBot(mention(OWNER), bot.id), bot, withPeers)).toEqual({
      action: "ignore",
      reason: "from-bot",
    });
    // Without peers, every bot is ignored as before.
    expect(route(asBot(mention(OWNER), PEER), bot, access)).toEqual({
      action: "ignore",
      reason: "from-bot",
    });
  });
});

describe("route: replies to the bot", () => {
  const botMessage: TgMessage = {
    message_id: 10,
    date: 1_700_000_000,
    chat: { id: -100123, type: "supergroup", title: "Team" },
    from: { id: bot.id, is_bot: true, first_name: "Bot" },
    text: "earlier answer",
  };
  const reply = (from: number, extra: Partial<TgMessage> = {}): TgMessage => ({
    ...group(from, "and also this"),
    reply_to_message: botMessage,
    ...extra,
  });

  it("counts a reply to the bot's message as addressing it, for people with group access", () => {
    expect(route(reply(OWNER), bot, access)).toEqual({ action: "forward", text: "and also this" });
    expect(route(reply(FRIEND), bot, access)).toEqual({ action: "forward", text: "and also this" });
    expect(route(reply(STRANGER), bot, access)).toEqual({
      action: "ignore",
      reason: "not-allowed",
    });
  });

  it("takes any kind of reply, a voice message included", () => {
    const { text: _text, ...noText } = reply(FRIEND);
    const voice: TgMessage = {
      ...noText,
      voice: { file_id: "f", file_unique_id: "u", duration: 4 },
    } as TgMessage;
    expect(route(voice, bot, access)).toEqual({ action: "forward", text: "" });
  });

  it("ignores replies to other people and a forum topic's first message", () => {
    const other = { ...botMessage, from: { id: 55, first_name: "Someone" } };
    expect(route(reply(OWNER, { reply_to_message: other }), bot, access)).toEqual({
      action: "ignore",
      reason: "not-addressed",
    });
    const topicRoot = { ...botMessage, message_id: 7 };
    expect(
      route(
        reply(OWNER, { reply_to_message: topicRoot, is_topic_message: true, message_thread_id: 7 }),
        bot,
        access,
      ),
    ).toEqual({ action: "ignore", reason: "not-addressed" });
  });
});

describe("route: bot commands", () => {
  const command = (message: TgMessage, text: string): TgMessage => ({
    ...message,
    text,
    entities: [{ type: "bot_command", offset: 0, length: text.split(" ")[0]?.length ?? 0 }],
  });

  it("recognises /status from anyone with access, in private chats and groups", () => {
    const status = { action: "command", command: "status", args: "" };
    expect(route(command(dm(OWNER), "/status"), bot, access)).toEqual(status);
    expect(route(command(dm(PEN_PAL), "/status"), bot, access)).toEqual(status);
    expect(route(command(dm(FRIEND), "/status"), bot, access)).toEqual(status);
    expect(route(command(group(FRIEND, ""), "/status"), bot, access)).toEqual(status);
    expect(route(command(group(PEN_PAL, ""), "/status@Test_Bot"), bot, access)).toEqual(status);
  });

  it("answers /help itself, for anyone with access, and refuses strangers", () => {
    const help = { action: "command", command: "help", args: "" };
    expect(route(command(dm(PEN_PAL), "/help"), bot, access)).toEqual(help);
    expect(route(command(group(FRIEND, ""), "/help"), bot, access)).toEqual(help);
    expect(route(command(dm(STRANGER), "/help"), bot, access)).toEqual({ action: "refuse" });
  });

  it("refuses strangers in private and ignores them in groups", () => {
    expect(route(command(dm(STRANGER), "/status"), bot, access)).toEqual({ action: "refuse" });
    expect(route(command(group(STRANGER, ""), "/status"), bot, access)).toEqual({
      action: "ignore",
      reason: "not-allowed",
    });
  });

  it("does not treat other bots' or unknown commands as switchboard commands", () => {
    expect(route(command(group(OWNER, ""), "/status@other_bot"), bot, access)).toEqual({
      action: "ignore",
      reason: "not-addressed",
    });
    expect(route(command(dm(OWNER), "/deploy now"), bot, access)).toEqual({
      action: "forward",
      text: "/deploy now",
      command: { name: "deploy", args: "now" },
    });
  });

  it("forwards the bot's own Telegram commands, or answers configured ones", () => {
    const commands = new Map<string, { response?: string }>([
      ["start", { response: "Hi!" }],
      ["hello", {}],
    ]);
    expect(route(command(dm(OWNER), "/start"), bot, access, commands)).toEqual({
      action: "respond",
      text: "Hi!",
    });
    expect(route(command(dm(PEN_PAL), "/hello there"), bot, access, commands)).toEqual({
      action: "forward",
      text: "/hello there",
      command: { name: "hello", args: "there" },
    });
    expect(route(command(dm(STRANGER), "/hello"), bot, access, commands)).toEqual({
      action: "refuse",
    });
  });

  it("answers commands open to anyone for strangers, in private chats only", () => {
    const commands = new Map<
      string,
      { response?: string; code?: unknown; app?: string; access?: string }
    >([
      ["start", { response: "Hi!", access: "any" }],
      ["roll", { code: {}, access: "any" }],
      ["play", { app: "dice", access: "any" }],
      ["hello", {}],
      // Open to anyone, but a session would answer it: never taken (the config refuses it anyway).
      ["ask", { access: "any" }],
    ]);
    const asStranger = (text: string) => route(command(dm(STRANGER), text), bot, access, commands);
    expect(asStranger("/start")).toEqual({ action: "respond", text: "Hi!" });
    expect(asStranger("/roll 2d6")).toEqual({ action: "respond", code: "roll", args: "2d6" });
    expect(asStranger("/play")).toEqual({ action: "respond", app: "dice" });
    expect(asStranger("/hello")).toEqual({ action: "refuse" });
    expect(asStranger("/ask why")).toEqual({ action: "refuse" });
    // Their plain messages are refused as ever.
    expect(route(dm(STRANGER, "hi"), bot, access, commands)).toEqual({ action: "refuse" });
    // Groups: as before, only people with group access.
    expect(route(command(group(STRANGER, ""), "/roll"), bot, access, commands)).toEqual({
      action: "ignore",
      reason: "not-allowed",
    });
    expect(route(command(group(FRIEND, ""), "/roll"), bot, access, commands)).toEqual({
      action: "respond",
      code: "roll",
      args: "",
    });
  });

  it("keeps commands to the kinds of chat they declare (where:)", () => {
    const commands = new Map<
      string,
      { response?: string; code?: unknown; access?: string; where?: "private" | "groups" | "all" }
    >([
      ["dm", { response: "dm only", where: "private" }],
      ["grp", { response: "groups only", where: "groups" }],
      ["plain", { response: "as today" }],
      ["game", { code: {}, access: "any", where: "all" }],
      ["solo", { code: {}, access: "any" }],
    ]);
    const at = (from: number, text: string, inGroup: boolean) =>
      route(command(inGroup ? group(from, "") : dm(from), text), bot, access, commands);
    // Defaults unchanged: a command without where works wherever the chat's rules let people in.
    expect(at(FRIEND, "/plain", true)).toEqual({ action: "respond", text: "as today" });
    expect(at(PEN_PAL, "/plain", false)).toEqual({ action: "respond", text: "as today" });
    expect(at(OWNER, "/solo", true)).toEqual({ action: "respond", code: "solo", args: "" });
    // Declared kinds only: people with access are told where clearly asked, else ignored.
    expect(at(OWNER, "/dm", false)).toEqual({ action: "respond", text: "dm only" });
    expect(at(OWNER, "/grp", false)).toEqual({
      action: "respond",
      text: "/grp isn't available here.",
    });
    expect(at(FRIEND, "/dm", true)).toEqual({ action: "ignore", reason: "not-here" });
    expect(at(FRIEND, "/dm@test_bot", true)).toEqual({
      action: "respond",
      text: "/dm isn't available here.",
    });
    expect(at(FRIEND, "/grp", true)).toEqual({ action: "respond", text: "groups only" });
    // Open to anyone in groups only when it says so; strangers elsewhere as ever.
    expect(at(STRANGER, "/game 2d6", true)).toEqual({
      action: "respond",
      code: "game",
      args: "2d6",
    });
    expect(at(STRANGER, "/game", false)).toEqual({ action: "respond", code: "game", args: "" });
    expect(at(STRANGER, "/solo", true)).toEqual({ action: "ignore", reason: "not-allowed" });
    expect(at(STRANGER, "/solo", false)).toEqual({ action: "respond", code: "solo", args: "" });
    expect(at(STRANGER, "/plain", true)).toEqual({ action: "ignore", reason: "not-allowed" });
    expect(route(group(STRANGER, "hello @test_bot"), bot, access, commands)).toMatchObject({
      action: "ignore",
    });
  });

  it("takes bare group commands only when it declares them, explicit ones always", () => {
    const commands = new Map<string, { response?: string }>([["hello", {}]]);
    const inGroup = (from: number, text: string) => command(group(from, ""), text);

    expect(route(inGroup(FRIEND, "/hello"), bot, access, commands)).toMatchObject({
      action: "forward",
      command: { name: "hello" },
    });
    // A bare command it does not declare is most likely another bot's.
    expect(route(inGroup(FRIEND, "/weather"), bot, access, commands)).toEqual({
      action: "ignore",
      reason: "not-addressed",
    });
    expect(route(inGroup(FRIEND, "/weather@test_bot"), bot, access, commands)).toMatchObject({
      action: "forward",
      command: { name: "weather" },
    });
    expect(route(inGroup(FRIEND, "/hello@other_bot"), bot, access, commands)).toEqual({
      action: "ignore",
      reason: "not-addressed",
    });
    // Group commands need group access, like mentions.
    expect(route(inGroup(PEN_PAL, "/hello"), bot, access, commands)).toEqual({
      action: "ignore",
      reason: "not-allowed",
    });
  });

  it("only counts a command at the start of the message", () => {
    const late: TgMessage = {
      ...dm(OWNER, "please /status"),
      entities: [{ type: "bot_command", offset: 7, length: 7 }],
    };
    expect(route(late, bot, access)).toEqual({ action: "forward", text: "please /status" });
  });
});

describe("route: media", () => {
  const photo = { photo: [{ file_id: "F", file_unique_id: "U", width: 10, height: 10 }] };

  it("delivers media without a caption like text, and stores the rest", () => {
    expect(route({ ...dm(OWNER), ...photo }, bot, access)).toEqual({ action: "forward", text: "" });
    expect(route({ ...dm(STRANGER), ...photo }, bot, access)).toEqual({ action: "refuse" });
    expect(route({ ...group(OWNER, ""), text: undefined, ...photo }, bot, access)).toEqual({
      action: "ignore",
      reason: "not-addressed",
    });
  });

  it("delivers captioned media addressed to the bot in a group", () => {
    const message: TgMessage = {
      ...group(FRIEND, ""),
      text: undefined,
      entities: undefined,
      caption: "@test_bot what is this",
      caption_entities: [{ type: "mention", offset: 0, length: 9 }],
      ...photo,
    };
    expect(route(message, bot, access)).toEqual({
      action: "forward",
      text: "@test_bot what is this",
    });
  });
});

describe("route: forwarded messages", () => {
  const forwarded = (message: TgMessage): TgMessage => ({
    ...message,
    forward_origin: { type: "user", sender_user: { id: 77, first_name: "Someone" } },
  });
  const command = (from: number, text: string): TgMessage => ({
    ...dm(from, text),
    entities: [{ type: "bot_command", offset: 0, length: text.split(" ")[0]?.length ?? 0 }],
  });

  it("collects forwards from people with DM access, without delivering them", () => {
    expect(route(forwarded(dm(OWNER, "look at this")), bot, access)).toEqual({ action: "collect" });
    expect(route(forwarded(dm(PEN_PAL, "and this")), bot, access)).toEqual({ action: "collect" });
    expect(route(forwarded(dm(OWNER)), bot, access)).toEqual({ action: "collect" });
    expect(route(forwarded(dm(STRANGER, "hi")), bot, access)).toEqual({ action: "refuse" });
  });

  it("never runs a forwarded command or takes a forwarded mention as addressing the bot", () => {
    expect(route(forwarded(command(OWNER, "/allow dm")), bot, access)).toEqual({
      action: "collect",
    });
    expect(
      route(forwarded(command(OWNER, "/deploy")), bot, access, new Map([["deploy", {}]])),
    ).toEqual({ action: "collect" });
    expect(route(forwarded(mention(OWNER)), bot, access)).toEqual({
      action: "ignore",
      reason: "forwarded",
    });
  });
});

describe("mentionsBot", () => {
  it("matches @username case-insensitively anywhere in the text", () => {
    const message = group(OWNER, "hey @TEST_BOT, ping", [
      { type: "mention", offset: 4, length: 9 },
    ]);
    expect(mentionsBot(message, bot)).toBe(true);
  });

  it("uses UTF-16 offsets, as Telegram does", () => {
    // The emoji is two UTF-16 code units, so the mention starts at offset 3.
    const message = group(OWNER, "🙂 @test_bot", [{ type: "mention", offset: 3, length: 9 }]);
    expect(mentionsBot(message, bot)).toBe(true);
  });

  it("matches a text mention by user id", () => {
    const message = group(OWNER, "Bot, ping", [
      { type: "text_mention", offset: 0, length: 3, user: { id: bot.id } },
    ]);
    expect(mentionsBot(message, bot)).toBe(true);
  });

  it("reads caption entities for captioned media", () => {
    const message: TgMessage = {
      ...group(OWNER, ""),
      caption: "@test_bot see",
      caption_entities: [{ type: "mention", offset: 0, length: 9 }],
    };
    const { text: _, entities: __, ...captioned } = message;
    expect(mentionsBot(captioned, bot)).toBe(true);
  });

  it("does not treat plain text containing the handle as a mention", () => {
    expect(mentionsBot(group(OWNER, "@test_bot without entity"), bot)).toBe(false);
  });
});

describe("senderName", () => {
  it("prefers the full name, then the username", () => {
    expect(senderName({ id: 1, first_name: "Ada", last_name: "L" })).toBe("Ada L");
    expect(senderName({ id: 1, username: "ada" })).toBe("ada");
    expect(senderName(undefined)).toBeUndefined();
  });
});

describe("textWithLinks", () => {
  it("writes each text link's address after its text", () => {
    const text = "See Releases and docs.";
    expect(
      textWithLinks(text, [
        { type: "text_link", offset: 4, length: 8, url: "https://t.me/c/1/13/16" },
        { type: "text_link", offset: 17, length: 4, url: "https://example.com/docs" },
        { type: "bold", offset: 0, length: 3 },
      ]),
    ).toBe("See Releases (https://t.me/c/1/13/16) and docs (https://example.com/docs).");
  });

  it("counts offsets in UTF-16 units, so emoji before a link keep it in place", () => {
    // "🗓" is two UTF-16 units; the link covers "Roadmap".
    const text = "🗓 Roadmap sync";
    expect(
      textWithLinks(text, [{ type: "text_link", offset: 3, length: 7, url: "https://x.y" }]),
    ).toBe("🗓 Roadmap (https://x.y) sync");
  });

  it("leaves a link whose text is its address, and text without links, as they are", () => {
    expect(
      textWithLinks("https://x.y", [
        { type: "text_link", offset: 0, length: 11, url: "https://x.y" },
      ]),
    ).toBe("https://x.y");
    expect(textWithLinks("plain", undefined)).toBe("plain");
  });

  it("is used for captions too", () => {
    expect(
      messageText({
        message_id: 1,
        date: 1,
        chat: { id: 1, type: "private" },
        caption: "photo of Releases",
        caption_entities: [{ type: "text_link", offset: 9, length: 8, url: "https://r" }],
      }),
    ).toBe("photo of Releases (https://r)");
  });
});

describe("replyTarget", () => {
  const root: TgMessage = { message_id: 7, date: 1, chat: { id: -1, type: "supergroup" } };
  const inTopic = (reply: TgMessage): TgMessage => ({
    message_id: 20,
    date: 1,
    chat: { id: -1, type: "supergroup" },
    is_topic_message: true,
    message_thread_id: 7,
    reply_to_message: reply,
  });

  it("is none for the topic's first message, which every topic message replies to", () => {
    expect(replyTarget(inTopic(root))).toBeUndefined();
  });

  it("is none for a private chat topic's created message, whose id isn't the thread's", () => {
    const created: TgMessage = {
      message_id: 510,
      date: 1,
      chat: { id: 41, type: "private" },
      forum_topic_created: { name: "site" },
    };
    const message: TgMessage = {
      message_id: 1327,
      date: 1,
      chat: { id: 41, type: "private" },
      is_topic_message: true,
      message_thread_id: 921117,
      reply_to_message: created,
    };
    expect(replyTarget(message)).toBeUndefined();
  });

  it("is the replied-to message for a real reply inside a topic", () => {
    const earlier: TgMessage = { message_id: 15, date: 1, chat: { id: -1, type: "supergroup" } };
    expect(replyTarget(inTopic(earlier))?.message_id).toBe(15);
  });
});

describe("route: replies that continue a conversation with the bot", () => {
  const PEER = 70;
  const OTHER_BOT = 71;
  const chat = { id: -100123, type: "supergroup" as const, title: "Team" };
  /** A message someone wrote earlier that mentions @Test_Bot (or another bot). */
  const mentioning = (handle = "@test_bot"): TgMessage => ({
    message_id: 20,
    date: 1_700_000_000,
    chat,
    from: { id: 55, first_name: "Someone" },
    text: `${handle} can you check`,
    entities: [{ type: "mention", offset: 0, length: handle.length }],
  });
  const plain: TgMessage = {
    message_id: 21,
    date: 1_700_000_000,
    chat,
    from: { id: OWNER, first_name: "Owner" },
    text: "a follow-up",
  };
  const replyTo = (from: number, target: TgMessage): TgMessage => ({
    ...group(from, "and one more thing"),
    reply_to_message: target,
  });
  const asBot = (message: TgMessage, id: number): TgMessage => ({
    ...message,
    from: { id, is_bot: true, first_name: "B", username: `b${id}` },
  });
  /** This bot's store says message 21 of the chat reached the session. */
  const delivered = (ids: number[]): Access["wasAddressed"] => {
    return (chatId, messageId) => chatId === chat.id && ids.includes(messageId);
  };

  it("addresses the bot when the replied-to message mentions it, under the usual access", () => {
    const target = mentioning();
    expect(route(replyTo(OWNER, target), bot, access)).toEqual({
      action: "forward",
      text: "and one more thing",
    });
    expect(route(replyTo(FRIEND, target), bot, access)).toEqual({
      action: "forward",
      text: "and one more thing",
    });
    expect(route(replyTo(STRANGER, target), bot, access)).toEqual({
      action: "ignore",
      reason: "not-allowed",
    });
  });

  it("does not address the bot for a reply to a message that mentions another bot", () => {
    expect(route(replyTo(OWNER, mentioning("@other_bot")), bot, access)).toEqual({
      action: "ignore",
      reason: "not-addressed",
    });
  });

  it("follows a reply chain: a reply to a message that reached the session addresses the bot", () => {
    // #27 the bot's message, #28 a reply to it (delivered), #29 a reply to #28.
    const withStore: Access = { ...access, wasAddressed: delivered([21]) };
    expect(route(replyTo(OWNER, plain), bot, withStore)).toEqual({
      action: "forward",
      text: "and one more thing",
    });
    expect(route(replyTo(FRIEND, plain), bot, withStore)).toEqual({
      action: "forward",
      text: "and one more thing",
    });
    expect(route(replyTo(STRANGER, plain), bot, withStore)).toEqual({
      action: "ignore",
      reason: "not-allowed",
    });
  });

  it("does not address the bot for a reply to the owner's @all, even one that mentioned it", () => {
    const fanOut = (chatId: number, messageId: number) =>
      chatId === chat.id && (messageId === 20 || messageId === 21);
    const withStore: Access = { ...access, wasAddressed: delivered([21]), ownerFanOut: fanOut };
    for (const target of [plain, mentioning()]) {
      expect(route(replyTo(FRIEND, target), bot, withStore)).toEqual({
        action: "ignore",
        reason: "not-addressed",
      });
    }
  });

  it("does not follow a reply to a message that never reached the session through this bot", () => {
    // Ignored here (or delivered only through another bot, whose store this isn't).
    const withStore: Access = { ...access, wasAddressed: delivered([]) };
    expect(route(replyTo(OWNER, plain), bot, withStore)).toEqual({
      action: "ignore",
      reason: "not-addressed",
    });
    // Without a store lookup, only the replied-to message itself is checked.
    expect(route(replyTo(OWNER, plain), bot, access)).toEqual({
      action: "ignore",
      reason: "not-addressed",
    });
  });

  it("lets an allowed peer bot continue the same way, and no other bot", () => {
    const peers: Access = { ...access, peerBots: new Set([PEER]), wasAddressed: delivered([21]) };
    expect(route(asBot(replyTo(OWNER, mentioning()), PEER), bot, peers)).toEqual({
      action: "forward",
      text: "and one more thing",
      peer: true,
    });
    expect(route(asBot(replyTo(OWNER, plain), PEER), bot, peers)).toEqual({
      action: "forward",
      text: "and one more thing",
      peer: true,
    });
    expect(route(asBot(replyTo(OWNER, mentioning()), OTHER_BOT), bot, peers)).toEqual({
      action: "ignore",
      reason: "from-bot",
    });
  });
});
