import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import type {
  ButtonAnswer,
  ExtensionStorage,
  HelperAnswer,
  HelperAsk,
  SendOptions,
  StoredMessage,
  StoredMessagesQuery,
  StoredSecretaryMessage,
  StoredSecretaryMessagesQuery,
  StoredSessionMessagesQuery,
  StoredSessionMessageView,
} from "../../src/extension-sdk/index.js";
import {
  BACKFILL_BATCH,
  BACKFILL_MAX_FAILURES,
  BACKFILL_PACE_MS,
  BACKFILL_RESUME_MS,
  BACKFILL_RETRY_MS,
  mergeSpans,
  type NoteTranscription,
} from "./backfill.js";
import { type KnowledgeConfig, parseKnowledgeSection } from "./config.js";
import { Registry } from "./core/registry.js";
import { Knowledge, type KnowledgeDeps } from "./knowledge.js";
import type { SpamLabels } from "./spam-labels.js";

const OWNER = 100;
const CHAT = -1001;
const FAMILY = -2002;
const DAY = 24 * 60 * 60 * 1000;
/** "Now" in the tests: the history lies in the 30 days before it. */
const NOW = 1_800_000_000_000;

const SECTION = {
  projects: {
    default: {
      collect: ["addressed", "watch", "agent"],
      kinds: {
        subject: { description: "An area someone works in", lifetime: "judged" },
        risk: { description: "A possible problem", lifetime: "30d" },
      },
    },
    family: {
      chats: [FAMILY],
      collect: ["all"],
      kinds: { plan: { description: "A plan", lifetime: "judged" } },
    },
  },
};

function memoryStorage(): ExtensionStorage {
  const map = new Map<string, unknown>();
  return {
    get: (key) => (map.has(key) ? structuredClone(map.get(key)) : undefined),
    set: (key, value) => map.set(key, structuredClone(value)),
    delete: (key) => map.delete(key),
    keys: (prefix = "") => [...map.keys()].filter((key) => key.startsWith(prefix)).sort(),
  };
}

/** The switchboard's store as `sdk.history.messages` reads it. */
function fakeHistory(stored: StoredMessage[]) {
  const reads: StoredMessagesQuery[] = [];
  const read = (query: StoredMessagesQuery): StoredMessage[] => {
    reads.push(query);
    const key = (m: StoredMessage) => [m.chatId, m.threadId ?? 0, m.at, m.cursor.seq];
    const after = (a: number[], b: number[]): boolean => {
      for (let i = 0; i < a.length; i += 1) {
        if ((a[i] as number) !== (b[i] as number)) {
          return (a[i] as number) > (b[i] as number);
        }
      }
      return false;
    };
    return stored
      .filter(
        (m) =>
          (query.since === undefined || m.at >= query.since) &&
          (query.until === undefined || m.at <= query.until) &&
          (query.chats === undefined || query.chats.includes(m.chatId)) &&
          (query.excludeChats === undefined || !query.excludeChats.includes(m.chatId)) &&
          // A note without a caption only when asked for (`notes`).
          (query.notes === true || m.text.trim() !== "") &&
          (query.after === undefined ||
            after(key(m), [
              query.after.chatId,
              query.after.threadId,
              query.after.at,
              query.after.seq,
            ])),
      )
      .sort((a, b) => (after(key(a), key(b)) ? 1 : -1))
      .slice(0, query.limit);
  };
  return { read, reads };
}

/** The switchboard's store as `sdk.history.sessionMessages` reads it. */
function fakeSessionHistory(stored: StoredSessionMessageView[]) {
  return (query: StoredSessionMessagesQuery): StoredSessionMessageView[] => {
    const key = (m: StoredSessionMessageView): [string, number, number] => [
      m.conversation,
      m.at,
      m.cursor.seq,
    ];
    const after = (a: [string, number, number], b: [string, number, number]): boolean =>
      a[0] !== b[0] ? a[0] > b[0] : a[1] !== b[1] ? a[1] > b[1] : a[2] > b[2];
    return stored
      .filter(
        (m) =>
          (query.since === undefined || m.at >= query.since) &&
          (query.until === undefined || m.at <= query.until) &&
          (query.after === undefined ||
            after(key(m), [query.after.conversation, query.after.at, query.after.seq])),
      )
      .sort((a, b) => (after(key(a), key(b)) ? 1 : -1))
      .slice(0, query.limit);
  };
}

/** Secretary mode's record as `sdk.history.secretaryMessages` reads it. */
function fakeSecretary(stored: StoredSecretaryMessage[]) {
  return {
    read: (query: StoredSecretaryMessagesQuery): StoredSecretaryMessage[] => {
      const key = (m: StoredSecretaryMessage): [number, number, number] => [
        m.chatId,
        m.at,
        m.cursor.seq,
      ];
      const after = (a: [number, number, number], b: [number, number, number]): boolean =>
        a[0] !== b[0] ? a[0] > b[0] : a[1] !== b[1] ? a[1] > b[1] : a[2] > b[2];
      return stored
        .filter(
          (m) =>
            (query.since === undefined || m.at >= query.since) &&
            (query.until === undefined || m.at <= query.until) &&
            (query.chats === undefined || query.chats.includes(m.chatId)) &&
            (query.after === undefined ||
              after(key(m), [query.after.chatId, query.after.at, query.after.seq])),
        )
        .sort((a, b) => (after(key(a), key(b)) ? 1 : -1))
        .slice(0, query.limit);
    },
  };
}

let secretarySeq = 0;
/** A recorded message of the owner's chat with `chatId`: theirs, or the owner's (`outgoing`). */
function secretaryMessage(
  chatId: number,
  at: number,
  text: string,
  extra: Partial<StoredSecretaryMessage> = {},
): StoredSecretaryMessage {
  secretarySeq += 1;
  const outgoing = extra.outgoing ?? false;
  return {
    cursor: { chatId, at, seq: secretarySeq },
    chatId,
    chatName: "Ann",
    messageId: secretarySeq,
    at,
    outgoing,
    from: outgoing ? { id: OWNER, name: "Owner" } : { id: chatId, name: "Ann" },
    kind: "text",
    text,
    ...extra,
  };
}

let sessionSeq = 0;
/** A stored session message from `from` to `to` (identities), at `at`. */
function sessionMessage(
  from: string,
  to: string[],
  at: number,
  text: string,
  extra: Partial<StoredSessionMessageView> = {},
): StoredSessionMessageView {
  sessionSeq += 1;
  const conversation =
    extra.roles !== undefined
      ? `${from}|role:${[...extra.roles].sort().join(",")}`
      : [from, ...to].sort().join("|");
  return {
    cursor: { conversation, at, seq: sessionSeq },
    conversation,
    at,
    from: { identity: from, name: from.toUpperCase() },
    to: to.map((identity) => ({ identity, name: identity.toUpperCase() })),
    text,
    ...extra,
  };
}

let seq = 0;
function stored(
  chatId: number,
  threadId: number | undefined,
  at: number,
  text: string,
  extra: Partial<StoredMessage> = {},
): StoredMessage {
  seq += 1;
  return {
    cursor: { chatId, threadId: threadId ?? 0, at, seq },
    chatId,
    ...(threadId !== undefined && { threadId }),
    messageId: seq,
    at,
    from: { id: 7, name: "Ann" },
    text,
    via: "addressed",
    ...extra,
  };
}

interface Harness {
  knowledge: Knowledge;
  registry: Registry;
  asks: HelperAsk[];
  answers: (HelperAnswer | Error)[];
  owner: { text: string; options?: SendOptions }[];
  sent: { chatId: number; text: string; options?: SendOptions }[];
  edits: { chatId: number; messageId: number; text: string; options?: SendOptions }[];
  timers: { ms: number; run: () => void; cancelled: boolean }[];
  storage: ExtensionStorage;
  history: ReturnType<typeof fakeHistory>;
  clock: { now: number };
  /** Runs the due timers, then lets what they started settle. */
  fire: () => Promise<void>;
  press: (data: string, user?: number) => Promise<ButtonAnswer | undefined>;
  command: (args: string, chatId?: number) => Promise<string | undefined>;
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 30; i += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
};

function harness(
  messages: StoredMessage[],
  shared?: { storage: ExtensionStorage; registry: Registry },
  section: unknown = SECTION,
  sessionMessages?: StoredSessionMessageView[],
  secretaryMessages?: StoredSecretaryMessage[],
  transcription?: NoteTranscription,
  extra: Partial<KnowledgeDeps> = {},
): Harness {
  const registry = shared?.registry ?? new Registry(new DatabaseSync(":memory:"));
  const config: KnowledgeConfig = parseKnowledgeSection(section, { where: "x" });
  const h = {
    registry,
    asks: [] as HelperAsk[],
    answers: [] as (HelperAnswer | Error)[],
    owner: [] as Harness["owner"],
    sent: [] as Harness["sent"],
    edits: [] as Harness["edits"],
    timers: [] as Harness["timers"],
    storage: shared?.storage ?? memoryStorage(),
    history: fakeHistory(messages),
    clock: { now: NOW },
  };
  const deps: KnowledgeDeps = {
    registry,
    config: () => config,
    ask: async (request) => {
      h.asks.push(request);
      const answer = h.answers.shift() ?? { data: {} };
      if (answer instanceof Error) {
        throw answer;
      }
      return answer;
    },
    storage: h.storage,
    ownerId: OWNER,
    owner: async (text, options) => {
      h.owner.push({ text, ...(options !== undefined && { options }) });
      return [500 + h.owner.length];
    },
    send: async (chatId, text, options) => {
      h.sent.push({ chatId, text, ...(options !== undefined && { options }) });
      return [900 + h.sent.length];
    },
    edit: async (chatId, messageId, text, options) => {
      h.edits.push({ chatId, messageId, text, ...(options !== undefined && { options }) });
    },
    history: h.history.read,
    ...(sessionMessages !== undefined && {
      sessionHistory: fakeSessionHistory(sessionMessages),
    }),
    ...(secretaryMessages !== undefined && { secretary: fakeSecretary(secretaryMessages) }),
    ...(transcription !== undefined && { transcription }),
    button: (text, data) => ({ text, data }),
    writeKind: async () => ({ files: [], backups: [] }),
    now: () => h.clock.now,
    setTimer: (ms, run) => {
      const timer = { ms, run, cancelled: false };
      h.timers.push(timer);
      return { cancel: () => (timer.cancelled = true) };
    },
    log: { debug: () => {}, info: () => {}, warn: () => {} },
  };
  const knowledge = new Knowledge({ ...deps, ...extra });
  const fire = async () => {
    const due = h.timers.filter((timer) => !timer.cancelled);
    h.timers.length = 0;
    for (const timer of due) {
      h.clock.now += timer.ms;
      timer.run();
    }
    await settle();
  };
  const press = async (data: string, user = OWNER) => {
    const answer = await knowledge.onPress({
      data,
      chatId: OWNER,
      messageId: 901,
      user: { id: user },
    });
    await settle();
    return answer;
  };
  const command = (args: string, chatId = OWNER) =>
    knowledge.concernsCommand({ chatId, user: { id: OWNER }, args: `backfill ${args}` });
  return { ...h, knowledge, fire, press, command };
}

/** The messages the model was given in the nth ask. */
function batchOf(h: Harness, n: number): { from: string; text: string }[] {
  const data = h.asks[n]?.data as { messages?: { from: string; text: string }[] } | undefined;
  return data?.messages ?? [];
}

/** The Start button's data in the last plan sent. */
function startData(h: Harness): string {
  const buttons = h.sent.at(-1)?.options?.buttons?.[0] ?? [];
  const start = buttons.find((button) => button.text === "Start");
  if (start === undefined || !("data" in start)) {
    throw new Error("no Start button");
  }
  return start.data;
}

/** A conversation of n addressed messages, a minute apart, starting `daysAgo` days back. */
function conversation(chatId: number, threadId: number | undefined, n: number, daysAgo: number) {
  return Array.from({ length: n }, (_, i) =>
    stored(chatId, threadId, NOW - daysAgo * DAY + i * 60_000, `message ${i + 1} about webhooks`),
  );
}

describe("spans", () => {
  it("merges overlapping and touching spans, and keeps the list bounded", () => {
    expect(
      mergeSpans([
        [10, 20],
        [1, 5],
        [21, 30],
        [6, 6],
        [40, 50],
      ]),
    ).toEqual([
      [1, 6],
      [10, 30],
      [40, 50],
    ]);
    const many = Array.from({ length: 300 }, (_, i): [number, number] => [i * 10, i * 10 + 1]);
    expect(mergeSpans(many).length).toBeLessThanOrEqual(200);
  });
});

describe("/concerns backfill", () => {
  it("says what it would read before anything starts, and starts only on the owner's Start", async () => {
    const h = harness([
      ...conversation(CHAT, 5, 40, 10),
      ...conversation(CHAT, 6, 3, 9),
      stored(CHAT, 5, NOW - 8 * DAY, "unrelated chatter", { via: "other" }),
      stored(FAMILY, undefined, NOW - 8 * DAY, "the family's"),
    ]);
    expect(await h.command("")).toBeUndefined();
    const plan = h.sent.at(-1)?.text ?? "";
    expect(plan).toMatch(/Backfill project default from the whole stored history/);
    expect(plan).toMatch(/43 message\(s\) in 2 conversation\(s\), about 3 call\(s\)/);
    expect(plan).toMatch(/Messages between sessions are read too/);
    expect(h.asks).toHaveLength(0);

    expect(await h.press(startData(h), 7)).toEqual({ toast: "Only the bot's owner can do this." });
    expect(h.asks).toHaveLength(0);

    expect(await h.press(startData(h))).toEqual({ toast: "Started." });
    // The plan's message is closed; the progress goes to the owner, with Stop.
    expect(h.edits[0]).toMatchObject({ messageId: 901, options: { buttons: [] } });
    expect(h.owner[0]?.text).toMatch(/Backfilling knowledge for project default/);
    expect(h.owner[0]?.options?.buttons?.[0]?.[0]?.text).toBe("Stop");
    // One batch at a time, as side work, then a pause before the next.
    expect(h.asks).toHaveLength(1);
    expect(h.asks[0]?.side).toBe(true);
    const first = { messages: batchOf(h, 0) };
    expect(first.messages).toHaveLength(BACKFILL_BATCH);
    expect(h.timers.filter((t) => !t.cancelled).map((t) => t.ms)).toEqual([BACKFILL_PACE_MS]);
    await h.fire();
    expect(h.asks).toHaveLength(2);
    expect(batchOf(h, 1)).toHaveLength(10);
    await h.fire();
    expect(h.asks).toHaveLength(3);
    expect(batchOf(h, 2)).toHaveLength(3);
    await h.fire();
    expect(h.asks).toHaveLength(3);
    expect(h.edits.at(-1)?.text).toMatch(
      /Backfill of project default done: 2 of 2 conversation\(s\), 43 message\(s\) read in 3 model call\(s\)/,
    );
    expect(h.edits.at(-1)?.options?.buttons).toEqual([]);
    expect(h.knowledge.backfill.running).toBe(false);

    // The same range again: nothing left to read, and no Start.
    const sent = h.sent.length;
    expect(await h.command("")).toMatch(/Nothing to backfill in project default/);
    expect(h.sent).toHaveLength(sent);
  });

  it("registers concerns at the messages' own times, with their senders as parties", async () => {
    const messages = conversation(CHAT, 5, 3, 20);
    const h = harness(messages);
    h.answers.push({
      data: {
        add: [
          { kind: "subject", text: "Moving watches to webhooks", from: ["m1", "m3"] },
          { kind: "risk", text: "Webhooks need a public URL", from: ["m2"] },
        ],
      },
    });
    await h.command("");
    await h.press(startData(h));
    const live = h.registry.live("default", {});
    const subject = live.find((record) => record.concern.kind === "subject");
    expect(subject).toMatchObject({
      conversation: `chat:${CHAT}:5`,
      origin: "extracted",
      firstSeen: messages[0]?.at,
      lastSeen: messages[2]?.at,
      parties: [{ kind: "person", id: "7", name: "Ann" }],
    });
    // A 30-day risk from 20 days ago is live; the lifetimes run as of the messages.
    expect(live.find((record) => record.concern.kind === "risk")?.firstSeen).toBe(messages[1]?.at);
    await h.fire();
    expect(h.edits.at(-1)?.text).toMatch(/2 concern\(s\) found/);
  });

  it("ends a concern whose age was over by a later batch's time", async () => {
    const h = harness([
      ...conversation(CHAT, 5, BACKFILL_BATCH, 60),
      ...conversation(CHAT, 5, 2, 20),
    ]);
    h.answers.push({ data: { add: [{ kind: "risk", text: "Old risk", from: ["m1"] }] } });
    await h.command("");
    await h.press(startData(h));
    await h.fire();
    const [risk] = h.registry.live("default", {});
    expect(risk).toBeUndefined();
    expect(h.registry.counts("default").ended).toBe(1);
  });

  it("ends a concern not seen for its kind's max-age, as of the messages' own times", async () => {
    const section = structuredClone(SECTION) as {
      projects: { default: { kinds: Record<string, unknown> } };
    };
    section.projects.default.kinds.subject = {
      description: "An area someone works in",
      lifetime: "judged",
      "max-age": "30d",
    };
    const later = conversation(CHAT, 5, 2, 20);
    const h = harness(
      [...conversation(CHAT, 5, BACKFILL_BATCH, 100), ...later],
      undefined,
      section,
    );
    h.answers.push({ data: { add: [{ kind: "subject", text: "Old subject", from: ["m1"] }] } });
    await h.command("");
    await h.press(startData(h));
    expect(h.registry.live("default", {})).toHaveLength(1);
    await h.fire();
    expect(h.registry.live("default", {})).toHaveLength(0);
    expect(h.registry.get(1)).toMatchObject({
      state: "ended",
      endedReason: "not seen for 30d",
      // Ended at the later batch's time, not at the backfill's.
      endedAt: later[1]?.at,
    });
  });

  it("gives the model the dates, and doesn't carry a concern seen across a gap past its max-age", async () => {
    const section = structuredClone(SECTION) as {
      projects: { default: { kinds: Record<string, unknown> } };
    };
    section.projects.default.kinds.subject = {
      description: "An area someone works in",
      lifetime: "judged",
      "max-age": "30d",
    };
    // The second batch holds the old exchange's last two messages and, a year on, a new one.
    const old = conversation(CHAT, 5, BACKFILL_BATCH + 2, 400);
    const later = conversation(CHAT, 5, 2, 10);
    const h = harness([...old, ...later], undefined, section);
    h.answers.push({ data: { add: [{ kind: "subject", text: "Old order", from: ["m1"] }] } });
    h.answers.push({ data: { seen: [1] } });
    await h.command("");
    await h.press(startData(h));
    await h.fire();
    const data = h.asks[1]?.data as {
      live: { id: number; firstSeen: string; lastSeen: string }[];
      messages: { ref: string; date: string }[];
    };
    const date = (at: number | undefined) => new Date(at ?? 0).toISOString().slice(0, 10);
    expect(data.live).toEqual([
      expect.objectContaining({ id: 1, firstSeen: date(old[0]?.at), lastSeen: date(old[0]?.at) }),
    ]);
    expect(data.messages.map((message) => message.date)).toEqual(
      [old[30], old[31], later[0], later[1]].map((message) => date(message?.at)),
    );
    // Seen by the old messages at most: the sweep would have ended it before the new ones.
    expect(h.registry.get(1)?.lastSeen).toBe(old[31]?.at);
  });

  it("has the pass label a screening project's messages, as history (docs/design/spam-filter.md#backfill)", async () => {
    const section = structuredClone(SECTION) as { projects: { family: Record<string, unknown> } };
    section.projects.family.spam = true;
    const labelled: { refs: string[]; history: boolean }[] = [];
    const subjects: number[] = [];
    const h = harness(
      [
        stored(FAMILY, undefined, NOW - 5 * DAY, "free crypto", { via: "other" }),
        stored(FAMILY, undefined, NOW - 5 * DAY + 1, "an answer", {
          via: "own",
          from: { id: 0, name: "the bot", bot: true },
        }),
      ],
      undefined,
      section,
      undefined,
      undefined,
      undefined,
      {
        spam: {
          subject: () => undefined,
          storedSubject: (message, secretary) => {
            if ((message as StoredMessage).via === "own" || secretary) return undefined;
            subjects.push(message.messageId);
            return {
              chat: message.chatId,
              message: message.messageId,
              secretary: false,
              sender: message.from.id,
              context: "group",
              hashes: ["00"],
              access: false,
              verdict: "untrained",
              score: 0.5,
              at: message.at,
            };
          },
          labels: {
            called: () => {},
            labelled: async (
              _project: unknown,
              items: { label: { ref: string } }[],
              history: boolean,
            ) => {
              labelled.push({ refs: items.map((item) => item.label.ref), history });
            },
          } as unknown as SpamLabels,
        },
      },
    );
    h.answers.push({ data: { spam: [["m1", "spam", 0.9, "crypto"]] } });
    await h.command("family");
    await h.press(startData(h));
    expect(h.asks[0]?.data).toMatchObject({ spamLabel: ["m1"] });
    expect(subjects).toHaveLength(1);
    expect(labelled).toEqual([{ refs: ["m1"], history: true }]);
  });

  it("applies the project's collection policy, as the live path does", async () => {
    const h = harness([
      stored(CHAT, 5, NOW - 5 * DAY, "addressed"),
      stored(CHAT, 5, NOW - 5 * DAY + 1, "watched", { via: "watch" }),
      stored(CHAT, 5, NOW - 5 * DAY + 2, "chatter", { via: "other" }),
      stored(CHAT, 5, NOW - 5 * DAY + 3, "a session's answer", {
        via: "own",
        from: { id: 0, name: "the bot", bot: true },
      }),
      stored(CHAT, 5, NOW - 5 * DAY + 4, "No session is attached", {
        via: "own",
        switchboard: true,
        from: { id: 0, name: "the bot", bot: true },
      }),
      stored(FAMILY, undefined, NOW - 5 * DAY, "family chatter", { via: "other" }),
    ]);
    await h.command("default");
    await h.press(startData(h));
    const texts = batchOf(h, 0);
    expect(texts.map((m) => m.text)).toEqual(["addressed", "watched", "a session's answer"]);
    expect(texts[2]?.from).toBe("the bot");
    await h.fire();
    // `all` takes everything in the family's chat.
    await h.command("family");
    expect(h.sent.at(-1)?.text).toMatch(/Backfill project family/);
    expect(h.sent.at(-1)?.text).toMatch(/1 message\(s\) in 1 conversation\(s\)/);
  });

  it("skips what the spam filter marked spam, unless the owner labelled it not spam", async () => {
    const h = harness([
      stored(CHAT, 5, NOW - 5 * DAY, "addressed"),
      stored(CHAT, 5, NOW - 5 * DAY + 1, "cheap pills", {
        screen: { verdict: "spam", score: 0.98 },
      }),
      stored(CHAT, 5, NOW - 5 * DAY + 2, "a real one", {
        screen: { verdict: "spam", score: 0.91, label: "ham" },
      }),
    ]);
    await h.command("default");
    await h.press(startData(h));
    expect(batchOf(h, 0).map((m) => m.text)).toEqual(["addressed", "a real one"]);
  });

  it("skips what the extension saw live, and what an earlier backfill read", async () => {
    const h = harness([...conversation(CHAT, 5, 2, 10), ...conversation(CHAT, 7, 2, 1)]);
    // Seen live a day ago: the extension was on then.
    h.knowledge.observe({
      type: "message",
      chatId: CHAT,
      threadId: 7,
      messageId: 9999,
      at: NOW - 2 * DAY,
      chatType: "supergroup",
      from: { id: 7, name: "Ann" },
      text: "live",
      via: "addressed",
    });
    h.knowledge.stop();
    const later = harness([...conversation(CHAT, 5, 2, 10), ...conversation(CHAT, 7, 2, 1)], {
      storage: h.storage,
      registry: h.registry,
    });
    await later.command("");
    expect(later.sent.at(-1)?.text).toMatch(/2 message\(s\) in 1 conversation\(s\)/);
    // An age: only what is younger.
    expect(await later.command("5d")).toMatch(/Nothing to backfill/);
    expect(later.history.reads.at(-1)?.since).toBe(NOW - 5 * DAY);
  });

  it("refuses what it doesn't understand, and a second backfill while one runs", async () => {
    const h = harness(conversation(CHAT, 5, 40, 3));
    expect(await h.command("soon")).toMatch(/neither a project .* nor a starting point/);
    expect(await h.command("2026-11-01")).toBeUndefined();
    await h.press(startData(h));
    expect(await h.command("")).toMatch(/A backfill is running already/);
  });

  it("closes a second plan started while one runs", async () => {
    const h = harness(conversation(CHAT, 5, 40, 3));
    await h.command("");
    const first = startData(h);
    await h.command("");
    const second = startData(h);
    await h.press(first);
    const edits = h.edits.length;
    expect(await h.press(second)).toMatchObject({ toast: "A backfill is running already." });
    expect(h.edits.slice(edits)).toEqual([
      expect.objectContaining({
        text: "Backfill of project default: not started, a backfill is running already.",
        options: { buttons: [] },
      }),
    ]);
  });

  it("stops on the owner's Stop, keeping what was read", async () => {
    const h = harness([...conversation(CHAT, 5, 40, 10), ...conversation(CHAT, 6, 3, 9)]);
    await h.command("");
    await h.press(startData(h));
    expect(h.asks).toHaveLength(1);
    const stop = h.owner[0]?.options?.buttons?.[0]?.[0];
    expect(await h.press(stop !== undefined && "data" in stop ? stop.data : "")).toEqual({
      toast: "Stopping after the current batch.",
    });
    expect(h.asks).toHaveLength(1);
    expect(h.edits.at(-1)?.text).toMatch(/Backfill of project default stopped by you/);
    expect(h.knowledge.backfill.running).toBe(false);
    // The rest is still there to read, and only the rest.
    await h.command("");
    expect(h.sent.at(-1)?.text).toMatch(/13 message\(s\) in 2 conversation\(s\)/);
  });

  it("resumes after a restart from where it was", async () => {
    const messages = [...conversation(CHAT, 5, 40, 10), ...conversation(CHAT, 6, 3, 9)];
    const h = harness(messages);
    await h.command("");
    await h.press(startData(h));
    expect(h.asks).toHaveLength(1);
    h.knowledge.stop(); // the switchboard stops while it waits
    const next = harness(messages, { storage: h.storage, registry: h.registry });
    expect(next.knowledge.backfill.running).toBe(true);
    next.knowledge.backfill.resume();
    await settle();
    expect(next.edits.at(-1)?.text).toMatch(/resumed after a restart/);
    expect(next.timers.map((t) => t.ms)).toEqual([BACKFILL_RESUME_MS]);
    await next.fire();
    expect(next.asks).toHaveLength(1);
    expect(batchOf(next, 0)).toHaveLength(10);
    await next.fire();
    await next.fire();
    expect(next.edits.at(-1)?.text).toMatch(/done: 2 of 2 conversation\(s\), 43 message\(s\)/);
  });

  it("ends cleanly when the model can't be asked, and says so", async () => {
    const h = harness(conversation(CHAT, 5, 3, 3));
    for (let i = 0; i < BACKFILL_MAX_FAILURES; i += 1) {
      h.answers.push(new Error("no session is attached"));
    }
    await h.command("");
    await h.press(startData(h));
    for (let i = 1; i < BACKFILL_MAX_FAILURES; i += 1) {
      expect(h.timers.filter((t) => !t.cancelled).map((t) => t.ms)).toEqual([BACKFILL_RETRY_MS]);
      await h.fire();
    }
    expect(h.asks).toHaveLength(BACKFILL_MAX_FAILURES);
    expect(h.edits.at(-1)?.text).toMatch(
      /ended: the model could not be asked 5 times in a row \(no session is attached\)/,
    );
    expect(h.knowledge.backfill.running).toBe(false);
  });

  it("names the session a bot message was sent for, as the live path does", async () => {
    const h = harness([
      stored(CHAT, 5, NOW - 5 * DAY, "a session's answer", {
        via: "own",
        from: { id: 0, name: "the bot", bot: true },
        session: { identity: "id-dev", name: "dev" },
      }),
    ]);
    h.answers.push({ data: { add: [{ kind: "subject", text: "Webhooks", from: ["m1"] }] } });
    await h.command("");
    await h.press(startData(h));
    expect(batchOf(h, 0)[0]?.from).toBe("the bot, for session dev");
    expect(h.registry.live("default", {})[0]?.parties).toEqual([
      { kind: "session", id: "id-dev", name: "dev" },
    ]);
  });

  it("reads the messages between sessions after the chats', each in its sender's project", async () => {
    const sessions = [
      sessionMessage("id-a", ["id-b"], NOW - 4 * DAY, "the deploy failed on webhooks", {
        concerns: [
          { kind: "risk", text: "Deploys break webhooks" },
          { kind: "nope", text: "x" },
        ],
      }),
      sessionMessage("id-b", ["id-a"], NOW - 4 * DAY + 1000, "I'll look at it"),
      sessionMessage("id-a", [], NOW - 3 * DAY, "who reviews this?", { roles: ["qa"] }),
      sessionMessage("id-a", ["id-b"], NOW - 3 * DAY + 5, "   "),
    ];
    const h = harness(
      [stored(CHAT, 5, NOW - 5 * DAY, "a chat message")],
      undefined,
      SECTION,
      sessions,
    );
    await h.command("");
    const plan = h.sent.at(-1)?.text ?? "";
    expect(plan).toMatch(/4 message\(s\) in 3 conversation\(s\), about 3 call\(s\)/);
    h.answers.push(
      { data: {} },
      { data: { add: [{ kind: "subject", text: "Webhooks", from: ["m1", "m2"] }] } },
    );
    await h.press(startData(h));
    expect(batchOf(h, 0).map((m) => m.text)).toEqual(["a chat message"]);
    await h.fire();
    // A conversation between two sessions: one batch, labelled with the senders.
    expect(batchOf(h, 1)).toMatchObject(
      [
        { from: "session ID-A", text: "the deploy failed on webhooks" },
        { from: "session ID-B", text: "I'll look at it" },
      ].map((m, i) => ({ ref: `m${i + 1}`, ...m })),
    );
    const subject = h.registry.live("default", { kind: "subject" })[0];
    expect(subject).toMatchObject({
      conversation: "agent:id-a|id-b",
      firstSeen: NOW - 4 * DAY,
      parties: [
        { kind: "session", id: "id-a", name: "ID-A" },
        { kind: "session", id: "id-b", name: "ID-B" },
      ],
    });
    // What the sender said it is about, as given (a kind the project lacks is refused).
    const risk = h.registry.live("default", { kind: "risk" })[0];
    expect(risk).toMatchObject({
      origin: "given",
      session: "id-a",
      conversation: "agent:id-a|id-b",
      firstSeen: NOW - 4 * DAY,
    });
    await h.fire();
    expect(batchOf(h, 2)).toMatchObject([
      { ref: "m1", from: "session ID-A", text: "who reviews this?" },
    ]);
    await h.fire();
    expect(h.asks).toHaveLength(3);
    expect(h.edits.at(-1)?.text).toMatch(/done: 3 of 3 conversation\(s\), 4 message\(s\)/);
    // Read once: nothing left.
    expect(await h.command("")).toMatch(/Nothing to backfill/);
  });

  it("reads no session messages for a project that doesn't collect them, nor what was seen live", async () => {
    const sessions = [sessionMessage("id-a", ["id-b"], NOW - 2 * DAY, "hello")];
    const chatsOnly = harness(
      [],
      undefined,
      { projects: { default: { collect: ["addressed"], kinds: SECTION.projects.default.kinds } } },
      sessions,
    );
    expect(await chatsOnly.command("")).toMatch(/Nothing to backfill/);
    // Seen live: the extension was on when it was sent.
    const h = harness([], undefined, SECTION, sessions);
    h.knowledge.observe({
      type: "session-message",
      at: NOW - 3 * DAY,
      from: { identity: "id-x" },
      to: [{ identity: "id-y" }],
      text: "live",
    });
    h.knowledge.stop();
    const later = harness([], { storage: h.storage, registry: h.registry }, SECTION, sessions);
    expect(await later.command("")).toMatch(/Nothing to backfill/);
  });

  it("backfills a project that collects only the messages between sessions", async () => {
    const sessions = [sessionMessage("id-a", ["id-b"], NOW - 2 * DAY, "hello")];
    const h = harness(
      [stored(CHAT, 5, NOW - 5 * DAY, "a chat message")],
      undefined,
      { projects: { default: { collect: ["agent"], kinds: SECTION.projects.default.kinds } } },
      sessions,
    );
    await h.command("");
    expect(h.sent.at(-1)?.text).toMatch(/1 message\(s\) in 1 conversation\(s\)/);
    await h.press(startData(h));
    expect(batchOf(h, 0)).toMatchObject([{ ref: "m1", from: "session ID-A", text: "hello" }]);
  });

  it("doesn't read its own messages back on the live path", async () => {
    const h = harness(conversation(CHAT, 5, 3, 3));
    await h.command("");
    const plan = h.sent.at(-1)?.text ?? "";
    h.knowledge.observe({ type: "sent", chatId: OWNER, messageIds: [1], at: NOW, text: plan });
    expect(h.knowledge.waiting).toBe(0);
    h.knowledge.observe({ type: "sent", chatId: OWNER, messageIds: [2], at: NOW, text: "other" });
    expect(h.knowledge.waiting).toBe(1);
  });

  describe("secretary chats", () => {
    const PERSONAL = {
      projects: {
        default: { collect: ["addressed"], kinds: SECTION.projects.default.kinds },
        personal: {
          collect: ["secretary"],
          kinds: { commitment: { description: "Something promised", lifetime: "judged" } },
        },
      },
    };
    const ANN = 501;
    const HELPER = 502;
    const helperBot = {
      chatName: "Helper",
      chatBot: true,
      from: { id: HELPER, name: "Helper", bot: true },
    };

    it("reads each recorded chat as a conversation of its own, as the live path does", async () => {
      const record = [
        secretaryMessage(ANN, NOW - 6 * DAY, "can you send the report by Friday?"),
        secretaryMessage(ANN, NOW - 6 * DAY + 1000, "yes, Friday it is", { outgoing: true }),
        secretaryMessage(ANN, NOW - 6 * DAY + 2000, "thanks (fixed)", {
          edited: true,
          deleted: true,
        }),
        secretaryMessage(HELPER, NOW - 5 * DAY, "hi", {
          outgoing: true,
          chatName: "Helper",
          chatBot: true,
        }),
        secretaryMessage(HELPER, NOW - 5 * DAY + 1000, "Your order shipped", helperBot),
        // A status line: a bot's message edited in place, never read.
        secretaryMessage(HELPER, NOW - 5 * DAY + 2000, "✓ 1 tool · 6 s", {
          ...helperBot,
          edited: true,
        }),
      ];
      const h = harness(
        [stored(CHAT, 5, NOW - 5 * DAY, "a chat message")],
        undefined,
        PERSONAL,
        undefined,
        record,
      );
      expect(await h.command("personal")).toBeUndefined();
      const plan = h.sent.at(-1)?.text ?? "";
      expect(plan).toMatch(/Backfill project personal/);
      expect(plan).toMatch(/5 message\(s\) in 2 conversation\(s\), about 2 call\(s\)/);
      expect(plan).toMatch(/Your private chats that secretary mode recorded are read too/);
      h.answers.push({
        data: { add: [{ kind: "commitment", text: "Report due Friday", from: ["m1", "m2"] }] },
      });
      await h.press(startData(h));
      // The other side's words as theirs, the owner's as what they wrote; the latest text.
      expect(batchOf(h, 0)).toMatchObject([
        {
          ref: "m1",
          from: "Ann, writing to the owner in their private chat",
          text: "can you send the report by Friday?",
        },
        {
          ref: "m2",
          from: "the owner (Owner), writing to Ann in their private chat",
          text: "yes, Friday it is",
        },
        {
          ref: "m3",
          // Deleted since: still read, marked so.
          from: "Ann, writing to the owner in their private chat (deleted later)",
          text: "thanks (fixed)",
        },
      ]);
      expect(h.registry.live("personal", {})[0]).toMatchObject({
        conversation: `secretary:${ANN}`,
        firstSeen: NOW - 6 * DAY,
        parties: [
          { kind: "person", id: String(ANN), name: "Ann" },
          { kind: "person", id: String(OWNER), name: "Owner" },
        ],
      });
      await h.fire();
      expect(batchOf(h, 1)).toMatchObject([
        {
          ref: "m1",
          from: "the owner (Owner), writing to the bot Helper in their private chat",
          text: "hi",
        },
        {
          ref: "m2",
          from: "Helper (a bot), writing to the owner in their private chat",
          text: "Your order shipped",
        },
      ]);
      await h.fire();
      expect(h.asks).toHaveLength(2);
      expect(h.edits.at(-1)?.text).toMatch(/done: 2 of 2 conversation\(s\), 5 message\(s\)/);
      // Read once: nothing left.
      expect(await h.command("personal")).toMatch(/Nothing to backfill/);
    });

    it("skips what the extension saw live, and reads none for a project without secretary", async () => {
      const record = [secretaryMessage(ANN, NOW - 2 * DAY, "see you at 5")];
      const h = harness([], undefined, PERSONAL, undefined, record);
      h.knowledge.observe({
        type: "business-message",
        chatId: ANN,
        messageId: 9,
        at: NOW - 3 * DAY,
        outgoing: false,
        from: { id: ANN, name: "Ann" },
        text: "live",
      });
      h.knowledge.stop();
      const later = harness(
        [],
        { storage: h.storage, registry: h.registry },
        PERSONAL,
        undefined,
        record,
      );
      expect(await later.command("personal")).toMatch(/Nothing to backfill/);
      const without = harness([], undefined, SECTION, undefined, record);
      expect(await without.command("default")).toMatch(/Nothing to backfill/);
    });
  });

  describe("excludes", () => {
    const EXCLUDING = {
      ...SECTION,
      exclude: { chats: ["@quiet_chat", -3003], senders: ["bots"], kinds: ["sticker"] },
      projects: {
        ...SECTION.projects,
        personal: {
          collect: ["secretary"],
          kinds: { commitment: { description: "Something promised", lifetime: "judged" } },
        },
      },
    };
    const live = (over: Record<string, unknown>) => ({
      type: "message" as const,
      chatId: CHAT,
      messageId: 1,
      at: NOW,
      chatType: "supergroup",
      from: { id: 7, name: "Ann" },
      text: "hello",
      via: "addressed" as const,
      kind: "text",
      ...over,
    });

    it("keeps excluded messages from the live path", () => {
      const h = harness([], undefined, EXCLUDING);
      h.knowledge.observe(live({ chatUsername: "Quiet_Chat" }));
      h.knowledge.observe(live({ chatId: -3003 }));
      h.knowledge.observe(live({ from: { id: 8, name: "Helper", bot: true } }));
      h.knowledge.observe(live({ kind: "sticker" }));
      h.knowledge.observe({
        type: "business-message",
        chatId: 501,
        messageId: 1,
        at: NOW,
        outgoing: false,
        from: { id: 501, name: "Helper", bot: true },
        text: "beep",
      });
      expect(h.knowledge.waiting).toBe(0);
      // The bot's own messages in a chat excluded by its username, known from the chat's messages.
      h.knowledge.observe(live({ chatId: -4004, chatUsername: "quiet_chat" }));
      h.knowledge.observe({ type: "sent", chatId: -4004, messageIds: [2], at: NOW, text: "hi" });
      expect(h.knowledge.waiting).toBe(0);
      h.knowledge.observe(live({}));
      expect(h.knowledge.waiting).toBe(1);
    });

    it("keeps excluded messages from the backfill, the secretary chats' too", async () => {
      const h = harness(
        [
          stored(CHAT, 5, NOW - 5 * DAY, "kept"),
          stored(CHAT, 5, NOW - 5 * DAY + 1, "a bot's", { from: { id: 8, bot: true } }),
          stored(CHAT, 5, NOW - 5 * DAY + 2, "(sticker)", { kind: "sticker" }),
          stored(-4004, undefined, NOW - 5 * DAY, "quiet", { chatUsername: "quiet_chat" }),
          stored(-3003, undefined, NOW - 5 * DAY, "quiet too"),
          stored(CHAT, 5, NOW - 5 * DAY + 3, "a session's", {
            via: "own",
            from: { id: 0, name: "the bot", bot: true },
          }),
        ],
        undefined,
        EXCLUDING,
        undefined,
        [
          secretaryMessage(501, NOW - 4 * DAY, "promised"),
          secretaryMessage(502, NOW - 4 * DAY, "beep", {
            chatBot: true,
            from: { id: 502, bot: true },
          }),
          secretaryMessage(503, NOW - 4 * DAY, "(sticker)", { kind: "sticker" }),
        ],
      );
      await h.command("default");
      expect(h.sent.at(-1)?.text).toMatch(/2 message\(s\) in 1 conversation\(s\)/);
      await h.press(startData(h));
      expect(batchOf(h, 0).map((m) => m.text)).toEqual(["kept", "a session's"]);
      await h.fire();
      await h.command("personal");
      expect(h.sent.at(-1)?.text).toMatch(/1 message\(s\) in 1 conversation\(s\)/);
    });
  });

  describe("voice notes", () => {
    /** A voice note without a caption (or with one), as the store has it. */
    const voice = (
      chatId: number,
      threadId: number | undefined,
      at: number,
      extra: Partial<StoredMessage> = {},
    ): StoredMessage =>
      stored(chatId, threadId, at, "", {
        kind: "voice",
        note: { kind: "voice", duration: 12 },
        ...extra,
      });

    /** The bot's transcriber as `sdk.history` has it: stores what it transcribes, as the store does. */
    function fakeTranscription(
      messages: StoredMessage[],
      state = "ready",
      failing: readonly number[] = [],
      record: StoredSecretaryMessage[] = [],
    ) {
      const calls: number[] = [];
      const secretaryCalls: number[] = [];
      const transcription: NoteTranscription = {
        transcribeSecretary: async (chatId, messageId) => {
          secretaryCalls.push(messageId);
          if (failing.includes(messageId)) {
            throw new Error("the note is 900 s long; notes over 600 s are not transcribed");
          }
          const text = `secretary words ${messageId}`;
          const message = record.find((m) => m.chatId === chatId && m.messageId === messageId);
          if (message?.note !== undefined) {
            message.note = { ...message.note, transcript: text };
          }
          return text;
        },
        state: async () => state,
        transcribe: async (chatId, messageId) => {
          calls.push(messageId);
          if (failing.includes(messageId)) {
            throw new Error("the note is 25 MB; Telegram lets bots download at most 20 MB");
          }
          const text = `words of note ${messageId}`;
          const message = messages.find((m) => m.chatId === chatId && m.messageId === messageId);
          if (message?.note !== undefined) {
            message.note = { ...message.note, transcript: text };
          }
          return text;
        },
      };
      return { calls, secretaryCalls, transcription };
    }

    /** The toggle's button in the last plan sent, if any. */
    const toggleOf = (h: Harness) => {
      const button = h.sent.at(-1)?.options?.buttons?.[1]?.[0];
      return button !== undefined && "data" in button ? button : undefined;
    };

    it("shows how many have no transcript, with a toggle that is off", async () => {
      const messages = [
        stored(CHAT, 5, NOW - 5 * DAY, "hello"),
        voice(CHAT, 5, NOW - 5 * DAY + 1),
        voice(CHAT, 5, NOW - 5 * DAY + 2),
        // Transcribed before: read as its transcript, nothing to fetch.
        voice(CHAT, 5, NOW - 5 * DAY + 3, {
          note: { kind: "voice", duration: 3, transcript: "already said" },
        }),
      ];
      const fake = fakeTranscription(messages);
      const h = harness(messages, undefined, SECTION, undefined, undefined, fake.transcription);
      await h.command("");
      const plan = h.sent.at(-1)?.text ?? "";
      expect(plan).toMatch(/2 message\(s\) in 1 conversation\(s\)/);
      expect(plan).toMatch(
        /2 voice note\(s\) in the chats have no transcript yet: transcribing them is off/,
      );
      expect(toggleOf(h)?.text).toBe("Transcribe voice notes: off");

      // Off: nothing is fetched; the stored transcript is read, marked as one.
      await h.press(startData(h));
      await h.fire();
      expect(fake.calls).toEqual([]);
      expect(batchOf(h, 0).map((m) => m.text)).toEqual([
        "hello",
        "[voice message 0:03, transcribed] already said",
      ]);
      expect(batchOf(h, 0)[1]?.from).toMatch(/Ann, in a voice note: the transcript of their words/);
    });

    it("says so instead of the toggle when transcription isn't set up", async () => {
      const messages = [stored(CHAT, 5, NOW - 5 * DAY, "hello"), voice(CHAT, 5, NOW - 5 * DAY + 1)];
      const fake = fakeTranscription(messages, "not-configured");
      const h = harness(messages, undefined, SECTION, undefined, undefined, fake.transcription);
      await h.command("");
      expect(h.sent.at(-1)?.text).toMatch(
        /1 voice note\(s\) in the chats have no transcript yet, and are read only by any caption: transcription isn't set up for this bot/,
      );
      expect(toggleOf(h)).toBeUndefined();
      expect(await h.press("bt:whatever")).toEqual({ toast: "Expired." });
    });

    it("transcribes them before extraction when turned on, and counts what can't be", async () => {
      const messages = [
        stored(CHAT, 5, NOW - 5 * DAY, "hello"),
        voice(CHAT, 5, NOW - 5 * DAY + 1),
        voice(CHAT, 5, NOW - 5 * DAY + 2),
        voice(CHAT, 5, NOW - 5 * DAY + 3, { text: "with a caption" }),
      ];
      const [, first, tooLarge, captioned] = messages as [
        StoredMessage,
        StoredMessage,
        StoredMessage,
        StoredMessage,
      ];
      const fake = fakeTranscription(messages, "ready", [tooLarge.messageId, captioned.messageId]);
      const h = harness(messages, undefined, SECTION, undefined, undefined, fake.transcription);
      await h.command("");
      expect(h.sent.at(-1)?.text).toMatch(/3 voice note\(s\) in the chats have no transcript yet/);
      const toggle = toggleOf(h);
      expect(await h.press(toggle?.data ?? "")).toEqual({
        toast: "Voice notes will be transcribed.",
      });
      expect(h.edits.at(-1)?.text).toMatch(/transcribing them is on/);
      expect(h.edits.at(-1)?.options?.buttons?.[1]?.[0]?.text).toBe("Transcribe voice notes: on");
      expect(fake.calls).toEqual([]);

      await h.press(startData(h));
      expect(h.owner[0]?.text).toMatch(/0 of 3 voice note\(s\) transcribed/);
      await h.fire();
      expect(fake.calls).toEqual([first.messageId, tooLarge.messageId, captioned.messageId]);
      // The transcript reaches the extractor, marked; the failed ones as they were.
      expect(batchOf(h, 0).map((m) => m.text)).toEqual([
        "hello",
        `[voice message 0:12, transcribed] words of note ${first.messageId}`,
        "with a caption",
      ]);
      expect(h.edits.at(-1)?.text).toMatch(
        /done: .*3 message\(s\) read in 1 model call\(s\), 1 of 3 voice note\(s\) transcribed, 2 could not be \(read as they were\)/,
      );
    });

    it("keeps the choice when it resumes after a restart", async () => {
      const messages = [
        ...conversation(CHAT, 5, 40, 10),
        voice(CHAT, 6, NOW - 9 * DAY),
        stored(CHAT, 6, NOW - 9 * DAY + 1, "after the note"),
      ];
      const fake = fakeTranscription(messages);
      const h = harness(messages, undefined, SECTION, undefined, undefined, fake.transcription);
      await h.command("");
      await h.press(toggleOf(h)?.data ?? "");
      await h.press(startData(h));
      expect(h.asks).toHaveLength(1);
      h.knowledge.stop();
      const again = fakeTranscription(messages);
      const next = harness(
        messages,
        { storage: h.storage, registry: h.registry },
        SECTION,
        undefined,
        undefined,
        again.transcription,
      );
      next.knowledge.backfill.resume();
      await settle();
      expect(next.edits.at(-1)?.text).toMatch(
        /resumed after a restart.*voice note\(s\) transcribed/,
      );
      await next.fire();
      await next.fire();
      await next.fire();
      expect(again.calls).toHaveLength(1);
      expect(batchOf(next, 1).map((m) => m.text)).toEqual([
        expect.stringMatching(/^\[voice message 0:12, transcribed\] words of note/),
        "after the note",
      ]);
      expect(next.edits.at(-1)?.text).toMatch(/1 of 1 voice note\(s\) transcribed/);
    });

    it("never fetches an excluded message's note", async () => {
      const section = { ...SECTION, exclude: { chats: [-3003] } };
      const messages = [
        stored(CHAT, 5, NOW - 5 * DAY, "hello"),
        voice(CHAT, 5, NOW - 5 * DAY + 1),
        voice(-3003, undefined, NOW - 5 * DAY),
      ];
      const fake = fakeTranscription(messages);
      const h = harness(messages, undefined, section, undefined, undefined, fake.transcription);
      await h.command("");
      expect(h.sent.at(-1)?.text).toMatch(/1 voice note\(s\) in the chats have no transcript yet/);
      await h.press(toggleOf(h)?.data ?? "");
      await h.press(startData(h));
      await h.fire();
      expect(fake.calls).toEqual([messages[1]?.messageId]);
    });

    describe("in the secretary chats", () => {
      const ANN = 501;
      const OTHER = 502;
      const secretaryOnly = (extra: object = {}) => ({
        projects: {
          default: {
            collect: ["secretary"],
            kinds: { commitment: { description: "Something promised", lifetime: "judged" } },
          },
        },
        ...extra,
      });
      /** A recorded voice note: its file kept unless `noFile`. */
      const secretaryVoice = (
        chatId: number,
        at: number,
        note: Partial<NonNullable<StoredSecretaryMessage["note"]>> = {},
      ): StoredSecretaryMessage =>
        secretaryMessage(chatId, at, "(voice)", {
          kind: "voice",
          note: { kind: "voice", duration: 12, ...note },
        });

      it("counts the notes recorded before files were kept apart, and leaves them all alone when off", async () => {
        const record = [
          secretaryMessage(ANN, NOW - 4 * DAY, "can we meet?"),
          secretaryVoice(ANN, NOW - 4 * DAY + 1),
          secretaryVoice(ANN, NOW - 4 * DAY + 2, { duration: 3, transcript: "already said" }),
          secretaryVoice(ANN, NOW - 4 * DAY + 3, { noFile: true }),
        ];
        const fake = fakeTranscription([], "ready", [], record);
        const h = harness([], undefined, secretaryOnly(), undefined, record, fake.transcription);
        await h.command("");
        const plan = h.sent.at(-1)?.text ?? "";
        expect(plan).toMatch(/4 message\(s\) in 1 conversation\(s\)/);
        expect(plan).toMatch(
          /1 voice note\(s\) in your secretary chats have no transcript yet: transcribing them is off/,
        );
        expect(plan).toMatch(
          /1 voice note\(s\) in your secretary chats were recorded before secretary mode kept their files/,
        );
        expect(toggleOf(h)?.text).toBe("Transcribe voice notes: off");

        await h.press(startData(h));
        await h.fire();
        expect(fake.secretaryCalls).toEqual([]);
        // The stored transcript is read, marked as one; the rest by their kind.
        expect(batchOf(h, 0).map((m) => m.text)).toEqual([
          "can we meet?",
          "(voice)",
          "[voice message 0:03, transcribed] already said",
          "(voice)",
        ]);
        expect(batchOf(h, 0)[2]?.from).toBe(
          "Ann, writing to the owner in their private chat, in a voice note: the transcript of their words",
        );
      });

      it("transcribes the ones with a file when on, never an excluded or file-less one", async () => {
        const record = [
          secretaryVoice(ANN, NOW - 4 * DAY),
          secretaryVoice(ANN, NOW - 4 * DAY + 1, { duration: 900 }),
          secretaryVoice(ANN, NOW - 4 * DAY + 2, { noFile: true }),
          secretaryVoice(OTHER, NOW - 4 * DAY),
        ];
        const [first, tooLong] = record as [StoredSecretaryMessage, StoredSecretaryMessage];
        const fake = fakeTranscription([], "ready", [tooLong.messageId], record);
        const h = harness(
          [],
          undefined,
          secretaryOnly({ exclude: { chats: [OTHER] } }),
          undefined,
          record,
          fake.transcription,
        );
        await h.command("");
        expect(h.sent.at(-1)?.text).toMatch(
          /2 voice note\(s\) in your secretary chats have no transcript yet/,
        );
        await h.press(toggleOf(h)?.data ?? "");
        await h.press(startData(h));
        await h.fire();
        expect(fake.secretaryCalls).toEqual([first.messageId, tooLong.messageId]);
        expect(fake.calls).toEqual([]);
        expect(batchOf(h, 0).map((m) => m.text)).toEqual([
          `[voice message 0:12, transcribed] secretary words ${first.messageId}`,
          "(voice)",
          "(voice)",
        ]);
        expect(h.edits.at(-1)?.text).toMatch(
          /1 of 2 voice note\(s\) transcribed, 1 could not be \(read as they were\)/,
        );
      });

      it("names the chats' and the secretary chats' notes in one line", async () => {
        const record = [secretaryVoice(ANN, NOW - 4 * DAY)];
        const messages = [
          stored(CHAT, 5, NOW - 5 * DAY, "hello"),
          stored(CHAT, 5, NOW - 5 * DAY + 1, "", {
            kind: "voice",
            note: { kind: "voice", duration: 12 },
          }),
        ];
        const fake = fakeTranscription(messages, "ready", [], record);
        const both = {
          projects: {
            default: {
              collect: ["addressed", "watch", "secretary"],
              kinds: SECTION.projects.default.kinds,
            },
          },
        };
        const h = harness(messages, undefined, both, undefined, record, fake.transcription);
        await h.command("");
        expect(h.sent.at(-1)?.text).toMatch(
          /1 voice note\(s\) in the chats and 1 in your secretary chats have no transcript yet: transcribing them is off/,
        );
      });
    });
  });
});

describe("history imported into secretary mode's record (an envoy backfill)", () => {
  const PERSONAL = {
    projects: {
      default: { collect: ["addressed"], kinds: SECTION.projects.default.kinds },
      personal: {
        collect: ["secretary"],
        kinds: { commitment: { description: "Something promised", lifetime: "judged" } },
      },
    },
  };
  const ANN = 601;
  const BOB = 602;
  const CAROL = 603;

  /** A transcriber of the record's notes, as `sdk.history` has it: what it was asked. */
  const transcriber = (calls: number[]): NoteTranscription => ({
    state: async () => "ready",
    transcribe: async () => {
      throw new Error("not a chat's note");
    },
    transcribeSecretary: async (_chatId, messageId) => {
      calls.push(messageId);
      return `spoken words ${messageId}`;
    },
  });

  it("reads the imported chats only, for the project collecting secretary, quietly", async () => {
    const record = [
      secretaryMessage(ANN, NOW - 40 * DAY, "the contract is due on the 5th"),
      secretaryMessage(BOB, NOW - 40 * DAY, "see you at the dentist"),
      // Before the span imported: not read.
      secretaryMessage(ANN, NOW - 400 * DAY, "an old message"),
    ];
    const h = harness([], undefined, PERSONAL, undefined, record);
    h.knowledge.observe({
      type: "secretary-imported",
      chats: [ANN],
      since: NOW - 60 * DAY,
      until: NOW,
      at: NOW,
    });
    await settle();
    expect(h.asks).toHaveLength(1);
    expect(batchOf(h, 0).map((m) => m.text)).toEqual(["the contract is due on the 5th"]);
    expect(h.knowledge.status().imports?.follows).toMatch(/project personal/);
    await h.fire();
    // Done: nothing said to the owner, no plan, no progress message.
    expect(h.owner).toEqual([]);
    expect(h.sent).toEqual([]);
    expect(h.knowledge.status().imports?.progress).toBeUndefined();
  });

  it("transcribes the imported voice notes first with transcribe-live", async () => {
    const record = [
      secretaryMessage(ANN, NOW - 3 * DAY, "", {
        kind: "voice",
        text: "(voice)",
        note: { kind: "voice", duration: 12 },
      }),
    ];
    const calls: number[] = [];
    const h = harness(
      [],
      undefined,
      { ...PERSONAL, "transcribe-live": true },
      undefined,
      record,
      transcriber(calls),
    );
    h.knowledge.observe({ type: "secretary-imported", chats: [ANN], until: NOW, at: NOW });
    await settle();
    expect(calls).toEqual([record[0]?.messageId]);
    expect(batchOf(h, 0)[0]?.text).toContain(`spoken words ${record[0]?.messageId}`);
  });

  it("doesn't transcribe without transcribe-live", async () => {
    const record = [
      secretaryMessage(ANN, NOW - 3 * DAY, "", {
        kind: "voice",
        text: "(voice)",
        note: { kind: "voice", duration: 12 },
      }),
    ];
    const calls: number[] = [];
    const h = harness([], undefined, PERSONAL, undefined, record, transcriber(calls));
    h.knowledge.observe({ type: "secretary-imported", chats: [ANN], until: NOW, at: NOW });
    await settle();
    expect(calls).toEqual([]);
  });

  it("does nothing when no project collects secretary chats", async () => {
    const record = [secretaryMessage(ANN, NOW - 3 * DAY, "the contract is due")];
    const h = harness([], undefined, SECTION, undefined, record);
    h.knowledge.observe({ type: "secretary-imported", chats: [ANN], until: NOW, at: NOW });
    await settle();
    expect(h.asks).toEqual([]);
    expect(h.knowledge.status().imports).toBeUndefined();
  });

  it("keeps imports told while one runs as one trailing job, which starts after it", async () => {
    // Ann's chat takes two batches: the job waits its pace between them.
    const record = [
      ...Array.from({ length: BACKFILL_BATCH + 1 }, (_, i) =>
        secretaryMessage(ANN, NOW - 3 * DAY + i * 1000, `contract note ${i}`),
      ),
      secretaryMessage(BOB, NOW - 3 * DAY, "dentist on Monday"),
      secretaryMessage(CAROL, NOW - 3 * DAY, "the car is ready"),
    ];
    const h = harness([], undefined, PERSONAL, undefined, record);
    h.knowledge.observe({ type: "secretary-imported", chats: [ANN], until: NOW, at: NOW });
    await settle();
    expect(h.asks).toHaveLength(1);
    h.knowledge.observe({ type: "secretary-imported", chats: [BOB], until: NOW, at: NOW });
    h.knowledge.observe({ type: "secretary-imported", chats: [CAROL], until: NOW, at: NOW });
    await settle();
    expect(h.asks).toHaveLength(1);
    expect(h.knowledge.status().imports?.progress).toMatch(/More imported history waits for it/);
    // The first job reads its second batch and ends; the trailing one reads both chats.
    for (let round = 0; round < 4; round++) {
      await h.fire();
    }
    expect(h.asks).toHaveLength(4);
    expect(batchOf(h, 1).map((m) => m.text)).toEqual([`contract note ${BACKFILL_BATCH}`]);
    expect([...batchOf(h, 2), ...batchOf(h, 3)].map((m) => m.text)).toEqual([
      "dentist on Monday",
      "the car is ready",
    ]);
  });
});
