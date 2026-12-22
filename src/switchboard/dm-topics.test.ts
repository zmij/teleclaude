import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CREATE_RETRY_MS,
  DM_TOPICS_SCHEMA,
  DmThreads,
  DmTopicStore,
  DmTopics,
  dmTopicIntro,
  dmTopicPort,
  MAX_NAMED_TOPICS,
  sessionRole,
  TOPICS_ENABLED_TTL_MS,
} from "./dm-topics.js";
import { OwnerTopic } from "./owner-topic.js";
import { MessageStore } from "./store.js";
import { MissingThreadError, type SendOptions, type TelegramPort } from "./telegram.js";

const OWNER = 41;
const FRIEND = 42;
const NOBODY = 43;

function memoryStore(): DmTopicStore {
  const db = new DatabaseSync(":memory:");
  db.exec(DM_TOPICS_SCHEMA);
  return new DmTopicStore(db);
}

function topics(overrides: Partial<ConstructorParameters<typeof DmTopics>[0]> = {}) {
  let clock = 1_000_000;
  let next = 100;
  const creates: { chatId: number; name: string }[] = [];
  let enabledCalls = 0;
  const state = { enabled: true, failCreate: false };
  const dm = new DmTopics({
    ownerId: OWNER,
    topicsEnabled: async () => {
      enabledCalls++;
      return state.enabled;
    },
    hasDmAccess: (id) => id === FRIEND,
    create: async (chatId, name) => {
      creates.push({ chatId, name });
      if (state.failCreate) {
        throw new Error("Bad Request: not enough rights");
      }
      return next++;
    },
    store: memoryStore(),
    now: () => clock,
    log: () => {},
    ...overrides,
  });
  return {
    dm,
    creates,
    state,
    enabledCalls: () => enabledCalls,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

describe("DmTopics", () => {
  it("gives the owner General and Status, people with DM access General, others nothing", async () => {
    const t = topics();
    await t.dm.ensure(OWNER);
    await t.dm.ensure(FRIEND);
    await t.dm.ensure(NOBODY);
    expect(t.creates).toEqual([
      { chatId: OWNER, name: "General" },
      { chatId: OWNER, name: "Status" },
      { chatId: FRIEND, name: "General" },
    ]);
    expect(await t.dm.thread(FRIEND, "status")).toBeUndefined();
    expect(await t.dm.thread(-100, "general")).toBeUndefined();
    // Known now: nothing created again.
    await t.dm.ensure(OWNER);
    expect(t.creates).toHaveLength(3);
  });

  it("creates nothing while the bot's private chats have no topics, asking Telegram once in a while", async () => {
    const t = topics();
    t.state.enabled = false;
    expect(await t.dm.thread(OWNER, "general")).toBeUndefined();
    expect(await t.dm.thread(OWNER, "general")).toBeUndefined();
    expect(t.enabledCalls()).toBe(1);
    t.state.enabled = true;
    t.advance(TOPICS_ENABLED_TTL_MS);
    expect(await t.dm.thread(OWNER, "general")).toBe(100);
    expect(t.enabledCalls()).toBe(2);
  });

  it("posts a first message in every topic it creates, so clients show it (#225)", async () => {
    const intros: { chatId: number; threadId: number; role: string; name: string }[] = [];
    const t = topics({
      intro: async (chatId, threadId, role, name) => {
        intros.push({ chatId, threadId, role, name });
      },
    });
    await t.dm.ensure(OWNER);
    const session = await t.dm.sessionTopic("id-a", "alpha");
    const named = await t.dm.named("poc");
    expect(intros).toEqual([
      { chatId: OWNER, threadId: 100, role: "general", name: "General" },
      { chatId: OWNER, threadId: 101, role: "status", name: "Status" },
      { chatId: OWNER, threadId: session, role: sessionRole("id-a"), name: "alpha" },
      { chatId: OWNER, threadId: named, role: "topic:poc", name: "poc" },
    ]);
    // Known topics are not introduced again.
    await t.dm.ensure(OWNER);
    await t.dm.sessionTopic("id-a", "alpha");
    expect(intros).toHaveLength(4);
  });

  it("finds a topic by name without making one, and forgets one so the name makes a new one", async () => {
    const t = topics();
    expect(t.dm.namedKnown("site")).toBeUndefined();
    const stray = await t.dm.named("site");
    expect(t.dm.namedKnown(" site ")).toBe(stray);
    const own = await t.dm.sessionTopic("id-a", "alpha");
    // Forgetting by thread drops only a topic by name, never a session's own.
    t.dm.forgetNamed(own as number);
    expect(t.dm.known(OWNER, sessionRole("id-a"))).toBe(own);
    t.dm.forgetNamed(stray as number);
    expect(t.dm.namedKnown("site")).toBeUndefined();
    expect(await t.dm.named("site")).not.toBe(stray);
  });

  it("keeps a topic whose first message fails, and logs it", async () => {
    const logs: string[] = [];
    const t = topics({
      intro: async () => {
        throw new Error("Bad Request: thread not found");
      },
      log: (text) => logs.push(text),
    });
    expect(await t.dm.thread(OWNER, "general")).toBe(100);
    expect(logs.some((l) => l.includes("first message of the General topic"))).toBe(true);
  });

  it("says in each first message what the topic is for", () => {
    expect(dmTopicIntro("general", "General", true, "alpha")).toBe(
      "Front desk: messages here, and those outside any topic, go to the front desk (alpha).",
    );
    expect(dmTopicIntro("general", "General", false)).toBe("Messages here go to the bot.");
    expect(dmTopicIntro("status", "Status", true)).toContain("Status:");
    expect(dmTopicIntro(sessionRole("x"), "alpha", true, undefined, true)).toMatch(
      /^alpha: this sandbox session's requests to you .* your messages here don't reach it\.$/,
    );
    expect(dmTopicIntro(sessionRole("x"), "alpha", true)).toBe(
      "alpha: messages here go to this session.",
    );
  });

  it("creates nothing when turned off", async () => {
    const t = topics({ disabled: true });
    await t.dm.ensure(OWNER);
    expect(t.creates).toEqual([]);
  });

  it("keeps no Status topic when turned off, sending what goes there to General", async () => {
    const t = topics({ noStatus: true });
    await t.dm.ensure(OWNER);
    expect(t.creates).toEqual([{ chatId: OWNER, name: "General" }]);
    const general = await t.dm.thread(OWNER, "general");
    expect(general).toBeDefined();
    expect(await t.dm.thread(OWNER, "status")).toBe(general);
    expect(t.creates).toHaveLength(1);
  });

  it("creates a topic once when two sends ask together", async () => {
    const t = topics();
    const [a, b] = await Promise.all([
      t.dm.thread(FRIEND, "general"),
      t.dm.thread(FRIEND, "general"),
    ]);
    expect(a).toBe(100);
    expect(b).toBe(100);
    expect(t.creates).toHaveLength(1);
  });

  it("waits before trying again after creating failed", async () => {
    const t = topics();
    t.state.failCreate = true;
    expect(await t.dm.thread(FRIEND, "general")).toBeUndefined();
    expect(await t.dm.thread(FRIEND, "general")).toBeUndefined();
    expect(t.creates).toHaveLength(1);
    t.state.failCreate = false;
    t.advance(CREATE_RETRY_MS);
    expect(await t.dm.thread(FRIEND, "general")).toBe(100);
  });

  it("creates a standing topic again, and knows which role a thread has", async () => {
    const t = topics();
    const general = await t.dm.thread(OWNER, "general");
    expect(t.dm.roleOf(OWNER, general as number)).toBe("general");
    expect(t.dm.roleOf(OWNER, 999)).toBeUndefined();
    const again = await t.dm.recreate(OWNER, "general");
    expect(again).not.toBe(general);
    expect(t.dm.known(OWNER, "general")).toBe(again);
  });
});

describe("named topics (code commands)", () => {
  it("finds or creates an owner's topic by name, once, and none without topics", async () => {
    const t = topics();
    expect(await t.dm.threaded(OWNER)).toBe(true);
    const errors = await t.dm.named("Errors");
    expect(await t.dm.named(" Errors ")).toBe(errors);
    expect(t.creates).toEqual([{ chatId: OWNER, name: "Errors" }]);
    expect(t.dm.roleOf(OWNER, errors as number)).toBe("topic:Errors");
    await expect(t.dm.named("")).rejects.toThrow(/1 to 128/);
    await expect(t.dm.named("two\nlines")).rejects.toThrow(/one line/);

    const off = topics();
    off.state.enabled = false;
    expect(await off.dm.threaded(OWNER)).toBe(false);
    expect(await off.dm.named("Errors")).toBeUndefined();
    expect(off.creates).toEqual([]);
    const disabled = topics({ disabled: true });
    expect(await disabled.dm.named("Errors")).toBeUndefined();
  });

  it("keeps the number of named topics bounded", async () => {
    const t = topics();
    for (let i = 0; i < MAX_NAMED_TOPICS; i++) {
      await t.dm.named(`t${i}`);
    }
    await expect(t.dm.named("one more")).rejects.toThrow(/named topics already/);
    expect(await t.dm.named("t0")).toBe(100);
  });

  it("creates a deleted named topic again when a send finds it gone", async () => {
    const p = port(undefined);
    const errors = (await p.dm.named("Errors")) as number;
    p.raw.gone.add(errors);
    await p.telegram.send(OWNER, "boom", { threadId: errors });
    expect(p.creates.map((c) => c.name)).toEqual(["Errors", "Errors"]);
    expect(p.raw.sends.at(-1)?.options.threadId).toBe(errors + 1);
    expect(p.dm.known(OWNER, "topic:Errors")).toBe(errors + 1);
  });
});

describe("session topics (#225)", () => {
  it("makes a session's own topic once, by identity, named after it", async () => {
    const t = topics();
    const thread = await t.dm.sessionTopic("id-a", "alpha\nproject");
    expect(await t.dm.sessionTopic("id-a", "renamed")).toBe(thread);
    expect(t.creates).toEqual([{ chatId: OWNER, name: "alpha project" }]);
    expect(t.dm.known(OWNER, sessionRole("id-a"))).toBe(thread);
    expect(t.dm.sessionOf(thread as number)).toBe("id-a");
    expect(t.dm.sessionOf(999)).toBeUndefined();

    const off = topics();
    off.state.enabled = false;
    expect(await off.dm.sessionTopic("id-a", "alpha")).toBeUndefined();
    expect(off.creates).toEqual([]);
  });

  it("takes over a runner session's named topic instead of making another", async () => {
    const t = topics();
    const named = (await t.dm.named("alpha")) as number;
    expect(await t.dm.sessionTopic("id-a", "alpha", true)).toBe(named);
    expect(t.creates).toHaveLength(1);
    expect(t.dm.roleOf(OWNER, named)).toBe(sessionRole("id-a"));
    expect(t.dm.known(OWNER, "topic:alpha")).toBeUndefined();
  });

  it("turns topics on as known once the switchboard enabled them", async () => {
    const t = topics();
    t.state.enabled = false;
    expect(await t.dm.threaded(OWNER)).toBe(false);
    t.dm.markEnabled();
    expect(await t.dm.threaded(OWNER)).toBe(true);
  });

  it("names a session's topic made again after its identity", async () => {
    const t = topics({ sessionName: (identity) => (identity === "id-a" ? "alpha" : undefined) });
    await t.dm.sessionTopic("id-a", "alpha");
    await t.dm.recreate(OWNER, sessionRole("id-a"));
    expect(t.creates.map((c) => c.name)).toEqual(["alpha", "alpha"]);
  });
});

class Port {
  readonly sends: { chatId: number; text: string; options: SendOptions }[] = [];
  readonly gone = new Set<number>();
  #secret = "private field";
  async send(chatId: number, text: string, options: SendOptions = {}) {
    if (options.threadId !== undefined && this.gone.has(options.threadId)) {
      if (options.strictThread === true) {
        throw new MissingThreadError(chatId, options.threadId);
      }
      this.sends.push({ chatId, text, options: { ...options, threadId: undefined } });
      return [1];
    }
    this.sends.push({ chatId, text, options });
    return [1];
  }
  secret() {
    return this.#secret;
  }
}

function port(ownerThread: number | undefined) {
  const t = topics();
  const owner = new OwnerTopic(OWNER, () => ownerThread);
  const threads = new DmThreads(OWNER, owner, t.dm);
  const raw = new Port();
  return {
    ...t,
    owner,
    threads,
    raw,
    telegram: dmTopicPort(raw as unknown as TelegramPort, threads),
  };
}

describe("dmTopicPort", () => {
  it("sends the owner's messages to the owner's topic, else General; others to General", async () => {
    const p = port(7);
    await p.telegram.send(OWNER, "a");
    await p.telegram.send(FRIEND, "b");
    p.owner.seen(OWNER, OWNER, undefined);
    await p.telegram.send(OWNER, "c");
    expect(p.raw.sends.map((s) => s.options.threadId)).toEqual([7, 100, 101]);
  });

  it("keeps a given thread, groups, ephemeral sends and chats without DM access as they are", async () => {
    const p = port(undefined);
    await p.telegram.send(OWNER, "a", { threadId: 3 });
    await p.telegram.send(-100, "b");
    await p.telegram.send(OWNER, "c", { ephemeral: { receiverId: OWNER } });
    await p.telegram.send(NOBODY, "d");
    expect(p.raw.sends.map((s) => s.options.threadId)).toEqual([
      3,
      undefined,
      undefined,
      undefined,
    ]);
    expect(p.creates).toEqual([]);
  });

  it("creates a deleted standing topic again and sends there, once", async () => {
    const p = port(undefined);
    await p.telegram.send(FRIEND, "a");
    p.raw.gone.add(100);
    await p.telegram.send(FRIEND, "b");
    expect(p.raw.sends.map((s) => [s.text, s.options.threadId])).toEqual([
      ["a", 100],
      ["b", 101],
    ]);
  });

  it("forgets the owner's deleted topic for General", async () => {
    const p = port(7);
    p.raw.gone.add(7);
    await p.telegram.send(OWNER, "a");
    expect(p.raw.sends.at(-1)?.options.threadId).toBe(100);
    expect(p.owner.current()).toBeUndefined();
  });

  it("lets the port send a thread it doesn't keep to the chat itself", async () => {
    const p = port(undefined);
    p.raw.gone.add(3);
    await p.telegram.send(OWNER, "a", { threadId: 3 });
    expect(p.raw.sends.at(-1)?.options.threadId).toBeUndefined();
    expect(p.creates).toEqual([]);
  });

  it("passes other methods through, bound to the port", () => {
    const p = port(undefined);
    expect((p.telegram as unknown as Port).secret()).toBe("private field");
  });
});

describe("the dm_topics table", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "dm-topics-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("upgrades a schema 31 store with it", () => {
    const file = path.join(dir, "bot.sqlite");
    MessageStore.open(file).close();
    const db = new DatabaseSync(file);
    db.exec("DROP TABLE dm_topics; PRAGMA user_version = 31;");
    db.close();
    const store = MessageStore.open(file);
    store.dmTopics.set(OWNER, "status", 9, 1);
    expect(store.dmTopics.get(OWNER, "status")).toBe(9);
    store.close();
    const check = new DatabaseSync(file, { readOnly: true });
    expect(check.prepare("PRAGMA user_version").get()).toEqual({ user_version: 82 });
    check.close();
  });
});
