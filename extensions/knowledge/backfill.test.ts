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
} from "../../src/extension-sdk/index.js";
import {
  BACKFILL_BATCH,
  BACKFILL_MAX_FAILURES,
  BACKFILL_PACE_MS,
  BACKFILL_RESUME_MS,
  BACKFILL_RETRY_MS,
  mergeSpans,
} from "./backfill.js";
import { type KnowledgeConfig, parseKnowledgeSection } from "./config.js";
import { Registry } from "./core/registry.js";
import { Knowledge, type KnowledgeDeps } from "./knowledge.js";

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
    button: (text, data) => ({ text, data }),
    writeKind: async () => {},
    now: () => h.clock.now,
    setTimer: (ms, run) => {
      const timer = { ms, run, cancelled: false };
      h.timers.push(timer);
      return { cancel: () => (timer.cancelled = true) };
    },
    log: { debug: () => {}, info: () => {}, warn: () => {} },
  };
  const knowledge = new Knowledge(deps);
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
    expect(plan).toMatch(/Messages between sessions are not stored/);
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

  it("doesn't read its own messages back on the live path", async () => {
    const h = harness(conversation(CHAT, 5, 3, 3));
    await h.command("");
    const plan = h.sent.at(-1)?.text ?? "";
    h.knowledge.observe({ type: "sent", chatId: OWNER, messageIds: [1], at: NOW, text: plan });
    expect(h.knowledge.waiting).toBe(0);
    h.knowledge.observe({ type: "sent", chatId: OWNER, messageIds: [2], at: NOW, text: "other" });
    expect(h.knowledge.waiting).toBe(1);
  });
});
