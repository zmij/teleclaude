import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SidecarConnection } from "../src/shared/client.js";
import { type BotConfig, Secret } from "../src/shared/config.js";
import type { SessionEvent } from "../src/shared/protocol.js";
import { type Sidecar, startSidecar } from "../src/sidecar/app.js";
import { REFUSAL, type TgMessage } from "../src/sidecar/routing.js";
import { MessageStore } from "../src/sidecar/store.js";
import type {
  OutgoingMedia,
  PollingEnd,
  SendMediaOptions,
  TelegramPort,
} from "../src/sidecar/telegram.js";
import type { PollUpdate, SendPollArgs, TgPoll } from "../src/sidecar/tg-poll.js";

const OWNER = 1001;
const FRIEND = 1002;
const STRANGER = 1003;
const PEN_PAL = 1004;
const GROUP = -100777;

/** Stands in for Telegram: lets the test inject updates and polling failures. */
class FakeTelegram implements TelegramPort {
  readonly sent: { chatId: number; text: string; threadId?: number }[] = [];
  readonly typing: { chatId: number; threadId?: number }[] = [];
  readonly reactions: { chatId: number; messageId: number; emoji: string }[] = [];
  polling = false;
  starts = 0;
  menus: { scope: string; commands: string[] }[] = [];
  #onMessage: ((message: TgMessage) => Promise<void>) | undefined;
  #onPoll: ((update: PollUpdate) => Promise<void>) | undefined;
  readonly polls: SendPollArgs[] = [];
  readonly stopped: { chatId: number; messageId: number }[] = [];
  #nextPoll = 1;
  #pollState = new Map<string, TgPoll>();
  #onEnd: ((end: PollingEnd) => void) | undefined;

  async identify() {
    return { id: 900, username: "test_bot" };
  }

  async send(chatId: number, text: string, threadId?: number) {
    this.sent.push({ chatId, text, ...(threadId !== undefined && { threadId }) });
  }

  readonly downloads: { fileId: string; destination: string }[] = [];
  readonly media: { chatId: number; files: OutgoingMedia[]; options: SendMediaOptions }[] = [];

  async downloadFile(fileId: string, destination: string) {
    this.downloads.push({ fileId, destination });
    await writeFile(destination, `contents of ${fileId}`);
    return 11;
  }

  async sendMedia(chatId: number, files: OutgoingMedia[], options: SendMediaOptions) {
    this.media.push({ chatId, files, options });
    return files.map((_, index) => 500 + index);
  }

  async react(chatId: number, messageId: number, emoji: string) {
    this.reactions.push({ chatId, messageId, emoji });
  }

  async sendTyping(chatId: number, threadId?: number) {
    this.typing.push({ chatId, ...(threadId !== undefined && { threadId }) });
  }

  async sendPoll(args: SendPollArgs) {
    this.polls.push(args);
    const id = `poll${this.#nextPoll++}`;
    const poll: TgPoll = {
      id,
      question: args.question,
      options: args.options.map((option, index) => ({
        text: option.text,
        voter_count: 0,
        persistent_id: `${id}-${index}`,
      })),
      total_voter_count: 0,
      is_closed: false,
      is_anonymous: args.is_anonymous,
      type: args.type,
      allows_multiple_answers: args.allows_multiple_answers ?? false,
    };
    this.#pollState.set(id, poll);
    return { messageId: 500 + this.#nextPoll, poll };
  }

  async stopPoll(chatId: number, messageId: number) {
    this.stopped.push({ chatId, messageId });
    const poll = [...this.#pollState.values()].at(-1) as TgPoll;
    return { ...poll, is_closed: true, total_voter_count: 2 };
  }

  pollUpdate(update: PollUpdate) {
    return this.#onPoll?.(update);
  }

  startPolling(
    onMessage: (message: TgMessage) => Promise<void>,
    onEnd: (end: PollingEnd) => void,
    onPoll?: (update: PollUpdate) => Promise<void>,
  ) {
    this.#onPoll = onPoll;
    this.#onMessage = onMessage;
    this.#onEnd = onEnd;
    this.polling = true;
    this.starts++;
  }

  async stopPolling() {
    this.polling = false;
  }

  async describeBot() {
    return {
      id: 900,
      username: "test_bot",
      canJoinGroups: true,
      canReadAllGroupMessages: true,
      topicsEnabled: false,
      canManageBots: false,
    };
  }

  async describeGroup(chatId: number) {
    if (chatId !== GROUP) {
      throw new Error("Bad Request: chat not found");
    }
    return {
      id: GROUP,
      title: "Team",
      type: "supergroup",
      status: "administrator",
      rights: ["can_pin_messages"],
      isForum: true,
      joinToSend: false,
      memberPermissions: ["can_send_messages"],
    };
  }

  async setCommands(
    commands: { command: string; description: string }[],
    scope?: { type: string; chat_id?: number },
  ) {
    const name = scope?.type === "chat" ? `chat:${scope.chat_id}` : (scope?.type ?? "default");
    this.menus.push({ scope: name, commands: commands.map((c) => c.command) });
  }

  receive(message: TgMessage) {
    return this.#onMessage?.(message);
  }

  fail(end: PollingEnd) {
    this.polling = false;
    this.#onEnd?.(end);
  }
}

/** A short forward-grouping idle gap, so tests need not wait the real 700 ms. */
const GROUP_WINDOW_MS = 40;
/** Moves the sidecar's clock forward (for the recent-forwards limit). */
let clockShift = 0;

let nextId = 1;
function dm(from: number, text: string): TgMessage {
  return {
    message_id: nextId++,
    date: 1_700_000_000,
    chat: { id: from, type: "private" },
    from: { id: from, first_name: `user${from}` },
    text,
  };
}

function inGroup(from: number, text: string, mention = true): TgMessage {
  return {
    message_id: nextId++,
    date: 1_700_000_000,
    chat: { id: GROUP, type: "supergroup", title: "Team" },
    from: { id: from, first_name: `user${from}`, username: `u${from}` },
    text,
    entities: mention ? [{ type: "mention", offset: 0, length: 9 }] : [],
  };
}

describe("sidecar with Telegram, store and sessions", () => {
  let dir: string;
  let telegram: FakeTelegram;
  let store: MessageStore;
  let sidecar: Sidecar;
  let socketPath: string;
  const connections: SidecarConnection[] = [];

  const bot: BotConfig = {
    name: "test_bot",
    token: new Secret("1:fake"),
    ownerId: OWNER,
    retentionMs: 7 * 24 * 60 * 60 * 1000,
    commands: new Map([
      [
        "start",
        { description: "Say hello", response: "Hi! I relay messages to a busy developer." },
      ],
      ["hello", { description: "Get a greeting" }],
    ]),
  };

  async function attachedSession(id: string): Promise<SessionEvent[]> {
    const bridge = await SidecarConnection.connect(socketPath);
    connections.push(bridge);
    const events: SessionEvent[] = [];
    bridge.onEvent((event) => events.push(event));
    await bridge.request({ type: "register", sessionId: id, label: id });
    await bridge.request({ type: "attach", sessionId: id });
    return events;
  }

  async function request(body: Parameters<SidecarConnection["request"]>[0]) {
    const connection = await SidecarConnection.connect(socketPath);
    connections.push(connection);
    return connection.request(body);
  }

  const storedActions = () => {
    const db = new DatabaseSync(path.join(dir, "bot.sqlite"), { readOnly: true });
    try {
      return db.prepare("SELECT sender_id, action, reason FROM messages ORDER BY id").all();
    } finally {
      db.close();
    }
  };

  beforeEach(async () => {
    clockShift = 0;
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-app-"));
    socketPath = path.join(dir, "bot.sock");
    telegram = new FakeTelegram();
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    store.grant({ id: FRIEND }, "group");
    store.grant({ id: PEN_PAL }, "dm");
    sidecar = await startSidecar({
      bot,
      telegram,
      store,
      socketPath,
      idleTimeoutMs: 60_000,
      forwardGrouping: { idleMs: GROUP_WINDOW_MS, maxMs: GROUP_WINDOW_MS * 10 },
      now: () => Date.now() + clockShift,
      onIdle: () => {},
      log: () => {},
    });
  });

  afterEach(async () => {
    for (const connection of connections.splice(0)) {
      connection.close();
    }
    await sidecar.stop();
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("starts polling and publishes command menus by target", () => {
    expect(telegram.polling).toBe(true);
    expect(telegram.menus).toEqual([
      { scope: "all_private_chats", commands: ["start", "hello", "status"] },
      { scope: "all_group_chats", commands: ["start", "hello", "status"] },
      {
        scope: `chat:${OWNER}`,
        commands: ["start", "hello", "status", "allow", "revoke", "users", "info"],
      },
    ]);
  });

  it("adds the attached session's project commands to the menu and routing", async () => {
    const events = await attachedSession("a");
    telegram.menus.length = 0;
    await request({
      type: "commands",
      sessionId: "a",
      commands: {
        deploy: { description: "Deploy staging" },
        hours: { description: "Office hours", response: "10 to 18 CET." },
      },
    });
    await vi.waitFor(() => expect(telegram.menus).toHaveLength(3));
    expect(telegram.menus[0]).toEqual({
      scope: "all_private_chats",
      commands: ["start", "hello", "deploy", "hours", "status"],
    });

    // A bare /deploy in a group is ours now, and goes to the session.
    const command = (text: string): TgMessage => ({
      ...inGroup(FRIEND, text, false),
      entities: [{ type: "bot_command", offset: 0, length: text.length }],
    });
    await telegram.receive(command("/deploy"));
    await vi.waitFor(() =>
      expect(events.at(-1)).toMatchObject({ type: "message", command: { name: "deploy" } }),
    );
    await telegram.receive(command("/hours"));
    expect(telegram.sent.at(-1)).toMatchObject({ chatId: GROUP, text: "10 to 18 CET." });

    // Once the session detaches, the menu is the configured one again.
    telegram.menus.length = 0;
    await request({ type: "detach", sessionId: "a" });
    await vi.waitFor(() => expect(telegram.menus).toHaveLength(3));
    expect(telegram.menus[0]?.commands).toEqual(["start", "hello", "status"]);
  });

  it("refuses project commands that clash with teleclaude's own", async () => {
    await attachedSession("a");
    await expect(
      request({ type: "commands", sessionId: "a", commands: { status: { description: "x" } } }),
    ).rejects.toThrow(/one of teleclaude's own commands/);
  });

  it("collects forwarded messages and lets the session read them with the next instruction", async () => {
    const events = await attachedSession("a");
    const forwarded = (text: string): TgMessage => ({
      ...dm(OWNER, text),
      forward_origin: { type: "user", sender_user: { id: 77, first_name: "Ann" } },
    });
    const first = forwarded("we should ship on Friday");
    await telegram.receive(first);
    await telegram.receive(forwarded("no, Monday"));
    expect(telegram.reactions).toEqual([
      { chatId: OWNER, messageId: first.message_id, emoji: "👀" },
      { chatId: OWNER, messageId: first.message_id + 1, emoji: "👀" },
    ]);
    expect(events.filter((event) => event.type === "message")).toEqual([]);
    expect(telegram.typing).toEqual([]);

    await telegram.receive(dm(OWNER, "summarise this"));
    await vi.waitFor(() =>
      expect(events.at(-1)).toMatchObject({
        type: "message",
        text: "summarise this",
        forwarded: [first.message_id, first.message_id + 1],
      }),
    );

    const reply = await request({
      type: "history",
      sessionId: "a",
      range: { kind: "since-instruction" },
    });
    expect(reply.history).toMatchObject({
      chatId: OWNER,
      truncated: false,
      messages: [
        { text: "we should ship on Friday", forwardedFrom: "Ann" },
        { text: "no, Monday", forwardedFrom: "Ann" },
        { text: "summarise this", delivered: true },
      ],
    });
  });

  describe("forwarded messages sent with an instruction", () => {
    const forwarded = (text: string): TgMessage => ({
      ...dm(OWNER, text),
      forward_origin: { type: "user", sender_user: { id: 77, first_name: "Ann" } },
    });
    const messages = (events: SessionEvent[]) => events.filter((e) => e.type === "message");

    it("attaches forwards that follow a comment, as Telegram sends them", async () => {
      const events = await attachedSession("a");
      const comment = dm(OWNER, "try transcribing this");
      await telegram.receive(comment);
      const voice = forwarded("a forwarded note");
      await telegram.receive(voice);
      expect(messages(events)).toEqual([]);
      expect(telegram.typing).toEqual([]);

      await vi.waitFor(() => expect(messages(events)).toHaveLength(1));
      expect(messages(events)[0]).toMatchObject({
        text: "try transcribing this",
        forwarded: [voice.message_id],
      });
      expect(telegram.typing).toEqual([{ chatId: OWNER }]);

      const reply = await request({
        type: "history",
        sessionId: "a",
        range: { kind: "list", ids: [voice.message_id] },
      });
      expect(reply.history?.messages.map((m) => m.text)).toEqual(["a forwarded note"]);
      const since = await request({
        type: "history",
        sessionId: "a",
        range: { kind: "since-instruction" },
      });
      expect(since.history?.messages.map((m) => m.text)).toEqual([
        "try transcribing this",
        "a forwarded note",
      ]);
    });

    it("leaves forwards that come after the window collected, for the next instruction", async () => {
      const events = await attachedSession("a");
      await telegram.receive(dm(OWNER, "first"));
      await vi.waitFor(() => expect(messages(events)).toHaveLength(1));
      const late = forwarded("too late");
      await telegram.receive(late);
      await new Promise((resolve) => setTimeout(resolve, GROUP_WINDOW_MS * 3));
      expect(messages(events)).toHaveLength(1);
      expect(messages(events)[0]).not.toHaveProperty("forwarded");

      await telegram.receive(dm(OWNER, "now this"));
      await vi.waitFor(() => expect(messages(events)).toHaveLength(2));
      expect(messages(events)[1]).toMatchObject({ text: "now this", forwarded: [late.message_id] });
    });

    it("ends the group at a forward from another second, which stays collected", async () => {
      const events = await attachedSession("a");
      await telegram.receive(dm(OWNER, "look at this"));
      const other = { ...forwarded("sent later"), date: 1_700_000_005 };
      await telegram.receive(other);
      await vi.waitFor(() => expect(messages(events)).toHaveLength(1));
      expect(messages(events)[0]).not.toHaveProperty("forwarded");
      expect(telegram.reactions.at(-1)).toMatchObject({ messageId: other.message_id });
    });

    it("attaches several forwards of the same second with consecutive ids", async () => {
      const events = await attachedSession("a");
      const comment = dm(OWNER, "apply these comments");
      await telegram.receive(comment);
      for (const text of ["one", "two", "three"]) {
        await telegram.receive(forwarded(text));
      }
      await vi.waitFor(() => expect(messages(events)).toHaveLength(1));
      expect(messages(events)[0]).toMatchObject({
        forwarded: [comment.message_id + 1, comment.message_id + 2, comment.message_id + 3],
      });
    });

    it("attaches earlier forwards only if they arrived within two minutes", async () => {
      const events = await attachedSession("a");
      const stale = forwarded("from long ago");
      await telegram.receive(stale);
      clockShift = 3 * 60 * 1000;
      const fresh = forwarded("just now");
      await telegram.receive(fresh);
      clockShift += 60 * 1000;
      await telegram.receive({ ...dm(OWNER, "what about these?"), date: 1_700_000_100 });
      await vi.waitFor(() => expect(messages(events)).toHaveLength(1));
      expect(messages(events)[0]).toMatchObject({ forwarded: [fresh.message_id] });
      const old = await request({
        type: "history",
        sessionId: "a",
        range: { kind: "list", ids: [stale.message_id] },
      });
      expect(old.history?.messages.map((m) => m.text)).toEqual(["from long ago"]);
    });

    it("delivers a waiting instruction first when another one arrives", async () => {
      const events = await attachedSession("a");
      await telegram.receive(dm(OWNER, "one"));
      await telegram.receive(dm(OWNER, "two"));
      await vi.waitFor(() => expect(messages(events)).toHaveLength(2));
      expect(messages(events).map((e) => (e.type === "message" ? e.text : ""))).toEqual([
        "one",
        "two",
      ]);
    });
  });

  it("lists contacts for the attached session only", async () => {
    await attachedSession("a");
    await telegram.receive(inGroup(FRIEND, "@test_bot hi"));
    await expect(
      request({ type: "contacts", sessionId: "b", kind: "all", limit: 5 }),
    ).rejects.toThrow(/only the attached session/);
    const reply = await request({ type: "contacts", sessionId: "a", kind: "all", limit: 5 });
    expect(reply.contacts?.groups).toEqual([
      expect.objectContaining({ id: GROUP, title: "Team", messages: 1 }),
    ]);
    expect(reply.contacts?.users).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: FRIEND,
          access: { dm: false, group: true },
          groupMessages: 1,
        }),
        expect.objectContaining({ id: PEN_PAL, access: { dm: true, group: false } }),
      ]),
    );
  });

  it("serves history only to the attached session and for chats it may send to", async () => {
    await attachedSession("a");
    await telegram.receive(inGroup(OWNER, "chatter", false));
    await expect(
      request({ type: "history", sessionId: "b", range: { kind: "last", count: 5 } }),
    ).rejects.toThrow(/only the attached session/);
    await expect(
      request({
        type: "history",
        sessionId: "a",
        chatId: GROUP,
        range: { kind: "last", count: 5 },
      }),
    ).rejects.toThrow(/history covers only/);

    await telegram.receive(inGroup(OWNER, "@test_bot hi"));
    const reply = await request({
      type: "history",
      sessionId: "a",
      chatId: GROUP,
      range: { kind: "last", count: 5 },
    });
    expect(reply.history?.messages.map((message) => message.text)).toEqual([
      "chatter",
      "@test_bot hi",
    ]);
  });

  describe("media", () => {
    const photoMessage = (): TgMessage => ({
      ...dm(OWNER, "x"),
      text: undefined,
      caption: "what is this?",
      photo: [
        { file_id: "PHOTO_ID", file_unique_id: "U1", width: 800, height: 600, file_size: 4096 },
      ],
    });

    it("delivers media with a description and downloads it into the session's directory", async () => {
      const events = await attachedSession("a");
      const photo = photoMessage();
      await telegram.receive(photo);
      await vi.waitFor(() =>
        expect(events.at(-1)).toMatchObject({
          type: "message",
          text: "what is this?",
          messageId: photo.message_id,
          media: { kind: "photo", description: "[photo 800×600, 4 KB]", downloadable: true },
        }),
      );
      expect(JSON.stringify(events)).not.toContain("PHOTO_ID");

      const into = path.join(dir, "session-scratch");
      await mkdir(into);
      const reply = await request({
        type: "download",
        sessionId: "a",
        messageId: photo.message_id,
        dir: into,
      });
      const written = path.join(into, `telegram-${OWNER}-${photo.message_id}-photo.jpg`);
      expect(reply.download).toEqual({
        path: written,
        size: 11,
        kind: "photo",
        mime: "image/jpeg",
      });
      expect(await readFile(written, "utf8")).toBe("contents of PHOTO_ID");
    });

    it("refuses downloads it cannot do", async () => {
      await attachedSession("a");
      const photo = photoMessage();
      await telegram.receive(photo);
      const download = (body: Partial<{ messageId: number; dir: string; chatId: number }>) =>
        request({ type: "download", sessionId: "a", messageId: photo.message_id, dir, ...body });

      await expect(download({ dir: path.join(dir, "missing") })).rejects.toThrow(/not a directory/);
      await expect(download({ dir: "relative" })).rejects.toThrow(/absolute/);
      await expect(download({ messageId: 99999 })).rejects.toThrow(/no stored media/);
      await expect(download({ chatId: GROUP })).rejects.toThrow(/only the owner's chat/);

      // A link where the file would go is not followed.
      await symlink(
        "/etc/hostname",
        path.join(dir, `telegram-${OWNER}-${photo.message_id}-photo.jpg`),
      );
      await expect(download({})).rejects.toThrow(/symbolic link/);

      await telegram.receive({
        ...dm(OWNER, "x"),
        text: undefined,
        sticker: { file_id: "S", file_unique_id: "S1", emoji: "👍" },
      });
      await expect(download({ messageId: nextId - 1 })).rejects.toThrow(/only be described/);
      await telegram.receive({
        ...dm(OWNER, "x"),
        text: undefined,
        document: { file_id: "BIG", file_unique_id: "B1", file_size: 30 * 1024 * 1024 },
      });
      await expect(download({ messageId: nextId - 1 })).rejects.toThrow(/at most 20 MB/);
      expect(telegram.downloads).toEqual([]);
    });

    it("sends single files and albums from the session's paths", async () => {
      await attachedSession("a");
      const png = path.join(dir, "chart.png");
      const mp4 = path.join(dir, "clip.mp4");
      const ogg = path.join(dir, "note.ogg");
      for (const file of [png, mp4, ogg]) {
        await writeFile(file, "data");
      }
      const one = await request({
        type: "send-media",
        sessionId: "a",
        files: [{ path: png }],
        caption: "the chart",
        spoiler: true,
      });
      expect(one.sent).toEqual({ messageIds: [500] });
      expect(telegram.media.at(-1)).toMatchObject({
        chatId: OWNER,
        files: [{ path: png, kind: "photo" }],
        options: { caption: "the chart", spoiler: true },
      });

      const album = await request({
        type: "send-media",
        sessionId: "a",
        files: [{ path: png }, { path: mp4 }],
      });
      expect(album.sent).toEqual({ messageIds: [500, 501] });

      await expect(
        request({ type: "send-media", sessionId: "a", files: [{ path: png }, { path: ogg }] }),
      ).rejects.toThrow(/album can mix photos and videos/);
      await expect(
        request({
          type: "send-media",
          sessionId: "a",
          files: [{ path: path.join(dir, "nope.png") }],
        }),
      ).rejects.toThrow(/not a readable file/);
      await expect(
        request({ type: "send-media", sessionId: "a", files: [{ path: "chart.png" }] }),
      ).rejects.toThrow(/absolute/);
      await expect(
        request({ type: "send-media", sessionId: "b", files: [{ path: png }] }),
      ).rejects.toThrow(/only the attached session/);
      expect(telegram.media).toHaveLength(2);
    });
  });

  describe("polls", () => {
    const vote = (pollId: string, userId: number, optionIds: number[]) =>
      telegram.pollUpdate({
        kind: "answer",
        answer: {
          poll_id: pollId,
          user: { id: userId, first_name: `user${userId}` },
          option_ids: optionIds,
        },
      });

    it("sends a non-anonymous poll by default and stores every vote and change", async () => {
      const events = await attachedSession("a");
      const reply = await request({
        type: "poll-create",
        sessionId: "a",
        poll: { question: "Ship on Friday?", options: ["yes", "no"] },
      });
      expect(telegram.polls[0]).toEqual({
        chat_id: OWNER,
        question: "Ship on Friday?",
        options: [{ text: "yes" }, { text: "no" }],
        is_anonymous: false,
        type: "regular",
      });
      const id = reply.poll?.id as string;
      await vote(id, OWNER, [0]);
      await vote(id, OWNER, [1]);
      await vote(id, 2001, [0]);
      await vote(id, 2001, []);

      const results = await request({ type: "poll-results", sessionId: "a", pollId: id });
      expect(results.poll?.voters).toEqual([
        expect.objectContaining({
          voter: { id: OWNER, name: `user${OWNER}` },
          allowed: true,
          optionIds: [1],
          history: [
            expect.objectContaining({ optionIds: [0] }),
            expect.objectContaining({ optionIds: [1] }),
          ],
        }),
        expect.objectContaining({
          voter: expect.objectContaining({ id: 2001 }),
          allowed: false,
          optionIds: [],
        }),
      ]);
      // Votes are not delivered unless asked for.
      expect(events.filter((event) => event.type === "poll-vote")).toEqual([]);
      const list = await request({ type: "polls", sessionId: "a", open: true });
      expect(list.polls?.map((poll) => poll.question)).toEqual(["Ship on Friday?"]);
    });

    it("delivers votes when asked and closes after enough answers", async () => {
      const events = await attachedSession("a");
      const reply = await request({
        type: "poll-create",
        sessionId: "a",
        poll: { question: "Lunch?", options: ["pizza", "sushi"], minAnswers: 2, notifyVotes: true },
      });
      const id = reply.poll?.id as string;
      await vote(id, OWNER, [1]);
      await vote(id, PEN_PAL, [0]);
      await vi.waitFor(() =>
        expect(events.at(-1)).toMatchObject({ type: "poll-closed", reason: "min-answers" }),
      );
      expect(events.filter((event) => event.type === "poll-vote")).toEqual([
        expect.objectContaining({ options: ["sushi"], allowed: true, totalVoters: 1 }),
        expect.objectContaining({ options: ["pizza"], totalVoters: 2 }),
      ]);
      expect(telegram.stopped).toHaveLength(1);
      // A late Telegram close update does not report the poll twice.
      await telegram.pollUpdate({
        kind: "poll",
        poll: {
          id,
          question: "Lunch?",
          options: [],
          total_voter_count: 2,
          is_closed: true,
          is_anonymous: false,
          type: "regular",
          allows_multiple_answers: false,
        },
      });
      expect(events.filter((event) => event.type === "poll-closed")).toHaveLength(1);
    });

    it("closes on its timer, passes the close date to Telegram, and closes on request", async () => {
      const events = await attachedSession("a");
      await request({
        type: "poll-create",
        sessionId: "a",
        poll: { question: "Quick?", options: ["a", "b"], closeAfterMs: 5000, silent: true },
      });
      expect(telegram.polls[0]).toMatchObject({ disable_notification: true });
      expect(telegram.polls[0]?.close_date).toBeGreaterThan(Date.now() / 1000);
      await vi.waitFor(
        () => expect(events.at(-1)).toMatchObject({ type: "poll-closed", reason: "timer" }),
        { timeout: 8000 },
      );

      const other = await request({
        type: "poll-create",
        sessionId: "a",
        poll: { question: "Manual?", options: ["a", "b"] },
      });
      const closed = await request({
        type: "poll-close",
        sessionId: "a",
        pollId: other.poll?.id as string,
      });
      expect(closed.poll).toMatchObject({ closedBy: "session", totalVoters: 2 });
    }, 15_000);

    it("lets only the attached session use polls, and only in chats it may send to", async () => {
      await attachedSession("a");
      await expect(
        request({
          type: "poll-create",
          sessionId: "b",
          poll: { question: "q", options: ["a", "b"] },
        }),
      ).rejects.toThrow(/only the attached session/);
      await expect(
        request({
          type: "poll-create",
          sessionId: "a",
          poll: { question: "q", options: ["a", "b"], chatId: GROUP },
        }),
      ).rejects.toThrow(/polls go only to/);
      await expect(
        request({ type: "poll-results", sessionId: "a", pollId: "nope" }),
      ).rejects.toThrow(/no poll nope/);
    });
  });

  it("lets the owner grant access by forwarding a message and sending /allow", async () => {
    const stranger = { id: 2001, first_name: "New", username: "newbie" };
    await telegram.receive({
      ...dm(OWNER, "hello from newbie"),
      forward_origin: { type: "user", sender_user: stranger },
    });
    await telegram.receive({
      ...dm(OWNER, "/allow dm"),
      entities: [{ type: "bot_command", offset: 0, length: 6 }],
    });

    expect(telegram.sent.at(-1)).toEqual({
      chatId: OWNER,
      text: "New (@newbie, 2001) now has private-chat access.",
    });
    const events = await attachedSession("a");
    await telegram.receive(dm(2001, "hi, I'm in"));
    await vi.waitFor(() =>
      expect(events.at(-1)).toMatchObject({ type: "message", text: "hi, I'm in" }),
    );
  });

  describe("info", () => {
    it("answers an info request with the bot overview and known groups", async () => {
      await telegram.receive(inGroup(OWNER, "chatter", false));
      const reply = await request({ type: "info", sessionId: "anyone" });

      expect(reply.info).toEqual({
        kind: "bot",
        info: {
          bot: expect.objectContaining({ username: "test_bot", canReadAllGroupMessages: true }),
          polling: true,
          transcription: "not-configured",
          retentionMs: 7 * 24 * 60 * 60 * 1000,
          grants: { dm: 1, group: 1 },
          groups: [{ id: GROUP, type: "supergroup", title: "Team" }],
        },
      });
    });

    it("describes one group, or says why it cannot", async () => {
      expect((await request({ type: "info", sessionId: "x", chatId: GROUP })).info).toMatchObject({
        kind: "group",
        group: { status: "administrator", rights: ["can_pin_messages"], isForum: true },
      });
      expect((await request({ type: "info", sessionId: "x", chatId: -1 })).info).toEqual({
        kind: "group",
        group: { id: -1, type: "unknown" },
        error: "Bad Request: chat not found",
      });
    });

    it("answers /info in the owner's private chat", async () => {
      await telegram.receive(inGroup(OWNER, "chatter", false));
      await telegram.receive({
        ...dm(OWNER, "/info"),
        entities: [{ type: "bot_command", offset: 0, length: 5 }],
      });
      const text = telegram.sent.at(-1)?.text ?? "";
      expect(text).toContain("@test_bot (900)");
      expect(text).toContain("• Team: administrator (pin messages)");
    });
  });

  describe("the bot's own commands", () => {
    const cmd = (message: TgMessage, text: string): TgMessage => ({
      ...message,
      text,
      entities: [{ type: "bot_command", offset: 0, length: text.split(" ")[0]?.length ?? 0 }],
    });

    it("answers a command with a configured response itself", async () => {
      const events = await attachedSession("a");
      await telegram.receive(cmd(dm(OWNER, ""), "/start"));
      expect(telegram.sent.at(-1)).toEqual({
        chatId: OWNER,
        text: "Hi! I relay messages to a busy developer.",
      });
      expect(events).toEqual([{ type: "attached" }]);
    });

    it("passes other commands to the session, marked as Telegram commands", async () => {
      const events = await attachedSession("a");
      await telegram.receive(cmd(inGroup(FRIEND, "", false), "/hello everyone"));
      await vi.waitFor(() =>
        expect(events.at(-1)).toMatchObject({
          type: "message",
          text: "/hello everyone",
          command: { name: "hello", args: "everyone" },
          chat: { id: GROUP },
        }),
      );
    });
  });

  describe("/status", () => {
    const command = (message: TgMessage, text: string): TgMessage => ({
      ...message,
      text,
      entities: [{ type: "bot_command", offset: 0, length: text.split(" ")[0]?.length ?? 0 }],
    });

    it("tells the owner in a private chat that no session is connected", async () => {
      await telegram.receive(command(dm(OWNER, ""), "/status"));
      expect(telegram.sent.at(-1)).toEqual({
        chatId: OWNER,
        text: "No Claude session is connected.",
      });
    });

    it("answers users with group access in the group, naming the connected session", async () => {
      const events = await attachedSession("project-a");
      await telegram.receive(command(inGroup(FRIEND, "", false), "/status@test_bot"));

      expect(telegram.sent.at(-1)).toEqual({
        chatId: GROUP,
        text: "Connected to Claude session: project-a",
      });
      expect(events).toEqual([{ type: "attached" }]); // never forwarded to the session
    });

    it("answers users with only DM access, in their private chat", async () => {
      await telegram.receive(command(dm(PEN_PAL, ""), "/status"));
      expect(telegram.sent.at(-1)?.chatId).toBe(PEN_PAL);
    });

    it("answers in the thread the command came from", async () => {
      await telegram.receive({
        ...command(dm(OWNER, ""), "/status"),
        message_thread_id: 9,
        is_topic_message: true,
      });
      expect(telegram.sent.at(-1)).toMatchObject({ chatId: OWNER, threadId: 9 });
    });

    it("refuses strangers privately and ignores them in groups", async () => {
      await telegram.receive(command(dm(STRANGER, ""), "/status"));
      expect(telegram.sent.at(-1)).toEqual({ chatId: STRANGER, text: REFUSAL });

      const before = telegram.sent.length;
      await telegram.receive(command(inGroup(STRANGER, "", false), "/status"));
      expect(telegram.sent).toHaveLength(before);
    });

    it("ignores the command when it names another bot", async () => {
      const before = telegram.sent.length;
      await telegram.receive(command(inGroup(OWNER, "", false), "/status@other_bot"));
      expect(telegram.sent).toHaveLength(before);
    });
  });

  it("forwards the owner's private messages with their chat", async () => {
    const events = await attachedSession("a");
    const message = dm(OWNER, "run the tests");
    await telegram.receive(message);

    await vi.waitFor(() =>
      expect(events.at(-1)).toEqual({
        type: "message",
        text: "run the tests",
        chat: { id: OWNER, type: "private" },
        from: { id: OWNER, name: `user${OWNER}` },
        messageId: message.message_id,
      }),
    );
  });

  it("shows typing while the attached session works on a message, and not without one", async () => {
    await telegram.receive(dm(PEN_PAL, "anyone there?"));
    await vi.waitFor(() => expect(telegram.sent.at(-1)?.chatId).toBe(PEN_PAL));
    expect(telegram.typing).toEqual([]);

    const events = await attachedSession("a");
    await telegram.receive(dm(PEN_PAL, "hello"));
    await vi.waitFor(() =>
      expect(events.at(-1)).toMatchObject({ type: "message", chat: { id: PEN_PAL } }),
    );
    expect(telegram.typing).toEqual([{ chatId: PEN_PAL }]);
  });

  it("forwards private messages from users granted DM access, and lets the session reply", async () => {
    const events = await attachedSession("a");
    await telegram.receive(dm(PEN_PAL, "hello"));

    await vi.waitFor(() =>
      expect(events.at(-1)).toMatchObject({ type: "message", chat: { id: PEN_PAL } }),
    );
    await request({ type: "send", sessionId: "a", text: "hi back", chatId: PEN_PAL });
    expect(telegram.sent.at(-1)).toEqual({ chatId: PEN_PAL, text: "hi back" });
  });

  it("applies access granted while running", async () => {
    const events = await attachedSession("a");
    await telegram.receive(dm(STRANGER, "first"));
    expect(telegram.sent.at(-1)).toEqual({ chatId: STRANGER, text: REFUSAL });

    store.grant({ id: STRANGER }, "dm");
    await telegram.receive(dm(STRANGER, "second"));
    await vi.waitFor(() =>
      expect(events.at(-1)).toMatchObject({ type: "message", text: "second" }),
    );
  });

  it("keeps the thread of a private-chat thread message and replies into it", async () => {
    const events = await attachedSession("a");
    await telegram.receive({
      ...dm(OWNER, "in a thread"),
      message_thread_id: 42,
      is_topic_message: true,
    });

    await vi.waitFor(() =>
      expect(events.at(-1)).toMatchObject({
        type: "message",
        chat: { id: OWNER, type: "private", threadId: 42 },
      }),
    );
    await request({
      type: "send",
      sessionId: "a",
      text: "threaded reply",
      chatId: OWNER,
      threadId: 42,
    });
    expect(telegram.sent.at(-1)).toEqual({ chatId: OWNER, text: "threaded reply", threadId: 42 });
  });

  it("ignores a thread id on messages that are not topic messages", async () => {
    const events = await attachedSession("a");
    await telegram.receive({ ...inGroup(OWNER, "@test_bot hi"), message_thread_id: 7 });
    await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: "message" }));
    expect(events.at(-1)).not.toHaveProperty("chat.threadId");
  });

  it("answers in the thread when refusing or when no session is attached", async () => {
    await telegram.receive({ ...dm(STRANGER, "hi"), message_thread_id: 5, is_topic_message: true });
    expect(telegram.sent.at(-1)).toEqual({ chatId: STRANGER, text: REFUSAL, threadId: 5 });

    await telegram.receive({
      ...dm(OWNER, "anyone?"),
      message_thread_id: 6,
      is_topic_message: true,
    });
    await vi.waitFor(() =>
      expect(telegram.sent.at(-1)).toMatchObject({ chatId: OWNER, threadId: 6 }),
    );
  });

  it("refuses strangers politely and never forwards them", async () => {
    const events = await attachedSession("a");
    await telegram.receive(dm(STRANGER, "let me in"));

    expect(telegram.sent.at(-1)).toEqual({ chatId: STRANGER, text: REFUSAL });
    expect(events).toEqual([{ type: "attached" }]);
  });

  it("forwards group mentions from allowed users and lets the session reply there", async () => {
    const events = await attachedSession("a");
    await telegram.receive(inGroup(FRIEND, "@test_bot summarise"));

    await vi.waitFor(() =>
      expect(events.at(-1)).toMatchObject({
        type: "message",
        text: "@test_bot summarise",
        chat: { id: GROUP, type: "supergroup", title: "Team" },
        from: { id: FRIEND, username: `u${FRIEND}` },
      }),
    );
    await request({ type: "send", sessionId: "a", text: "here you go", chatId: GROUP });
    expect(telegram.sent.at(-1)).toEqual({ chatId: GROUP, text: "here you go" });
  });

  it("does not let the session send to a group nobody allowed addressed", async () => {
    await attachedSession("a");
    await telegram.receive(inGroup(STRANGER, "@test_bot do my homework"));
    await telegram.receive(inGroup(OWNER, "just chatting", false));

    await expect(
      request({ type: "send", sessionId: "a", text: "hi", chatId: GROUP }),
    ).rejects.toMatchObject({ code: "chat-not-allowed" });
  });

  it("stores every received message with its outcome", async () => {
    await attachedSession("a");
    await telegram.receive(dm(OWNER, "one"));
    await telegram.receive(dm(STRANGER, "two"));
    await telegram.receive(inGroup(OWNER, "three", false));
    await telegram.receive(inGroup(STRANGER, "@test_bot four"));

    expect(storedActions()).toEqual([
      { sender_id: OWNER, action: "forward", reason: null },
      { sender_id: STRANGER, action: "refuse", reason: null },
      { sender_id: OWNER, action: "ignore", reason: "not-addressed" },
      { sender_id: STRANGER, action: "ignore", reason: "not-allowed" },
    ]);
  });

  it("stops on a polling conflict, tells the attached session, and resumes on request", async () => {
    const events = await attachedSession("a");

    telegram.fail({ kind: "conflict" });
    await vi.waitFor(() =>
      expect(events.at(-1)).toEqual({ type: "polling-stopped", reason: "conflict" }),
    );
    expect(telegram.starts).toBe(1); // no automatic retry
    expect((await request({ type: "status", sessionId: "a" })).status?.polling).toBe(false);

    await request({ type: "resume-polling", sessionId: "a" });
    expect(telegram.starts).toBe(2);
    await vi.waitFor(() => expect(events.at(-1)).toEqual({ type: "polling-resumed" }));
  });
});
