import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Reply, SwitchboardConnection, SwitchboardError } from "../src/shared/client.js";
import type { PollState } from "../src/shared/polls.js";
import type { SessionEvent } from "../src/shared/protocol.js";
import { Logger } from "../src/shared/telemetry/logger.js";
import type { LogRecord } from "../src/shared/telemetry/otlp.js";
import type { TimerAction, TimerRouteSpec } from "../src/shared/timers.js";
import { JobClock, type TimerFire } from "../src/switchboard/jobs.js";
import { type Messenger, SwitchboardServer } from "../src/switchboard/server.js";
import { MessageStore } from "../src/switchboard/store.js";
import type { CodeTimerSetter, TimerRecord } from "../src/switchboard/timer-store.js";
import { Timers } from "../src/switchboard/timers.js";

/**
 * Timers (docs/timers.md): a session sets one through the switchboard, which
 * keeps it in its store and, when it fires, gives its event to the session
 * that set it (or where it routed it), held while that session is away.
 */

const OWNER_CHAT = 1001;
const NOON = Date.UTC(2026, 11, 18, 12, 0);

const GROUP = -100777;

class Quiet implements Messenger {
  readonly sent: { chatId: number; text: string; threadId?: number; from: string }[] = [];
  async send(
    chatId: number,
    text: string,
    threadId: number | undefined,
    from: string,
  ): Promise<number[]> {
    this.sent.push({ chatId, text, ...(threadId !== undefined && { threadId }), from });
    return [900 + this.sent.length];
  }
}

interface Session {
  bridge: SwitchboardConnection;
  events: SessionEvent[];
  identity: string;
}

type TimerEvent = Extract<SessionEvent, { type: "timer" }>;

describe("switchboard IPC: timers", () => {
  let dir: string;
  let socketPath: string;
  let store: MessageStore;
  let server: SwitchboardServer;
  let timers: Timers;
  let clock: JobClock;
  let messenger: Quiet;
  let allowed: Set<number>;
  let closed: string[];
  let unpinned: { chatId: number; messageId: number }[];
  let codeRuns: { timer: TimerRecord; fire: TimerFire; refused?: string }[];
  /** What a program's timer run does, besides being counted (a re-arm, say). */
  let onCodeRun: ((record: TimerRecord) => void) | undefined;
  const poll = (id: string) =>
    ({ id, question: "q", chatId: GROUP, messageId: 5, options: [] }) as never as PollState;
  let logged: LogRecord[];
  let now: number;
  let wake: (() => void) | undefined;
  const open: SwitchboardConnection[] = [];

  async function ctl(body: Parameters<SwitchboardConnection["request"]>[0]): Promise<Reply> {
    const connection = await SwitchboardConnection.connect(socketPath);
    try {
      return await connection.request(body);
    } finally {
      connection.close();
    }
  }

  const timer = (sessionId: string, action: TimerAction) =>
    ctl({ type: "timer", sessionId, action });

  async function refusal(promise: Promise<Reply>): Promise<{ code: string; message: string }> {
    try {
      await promise;
    } catch (error) {
      if (error instanceof SwitchboardError) {
        return { code: error.code, message: error.message };
      }
      throw error;
    }
    return { code: "accepted", message: "" };
  }

  async function attach(
    sessionId: string,
    name: string,
    id?: string,
    roles?: string[],
  ): Promise<Session> {
    const bridge = await SwitchboardConnection.connect(socketPath);
    open.push(bridge);
    const events: SessionEvent[] = [];
    bridge.onEvent((event) => events.push(event));
    await bridge.request({ type: "register", sessionId, label: `project-${sessionId}` });
    const reply = await ctl({
      type: "attach",
      sessionId,
      identity: { ...(id !== undefined && { id }), name, project: `/work/${name}`, host: "box" },
      features: ["hand-offs"],
      ...(roles !== undefined && { roles }),
    });
    return { bridge, events, identity: reply.identity?.id ?? "" };
  }

  const fired = (session: Session): TimerEvent[] =>
    session.events.filter((event): event is TimerEvent => event.type === "timer");

  /** Moves the clock and wakes the timers, as the system timer would. */
  const advance = (ms: number): void => {
    now += ms;
    const pending = wake;
    wake = undefined;
    pending?.();
  };

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-timers-ipc-"));
    socketPath = path.join(dir, "bot.sock");
    now = NOON;
    messenger = new Quiet();
    allowed = new Set([OWNER_CHAT, GROUP]);
    closed = [];
    unpinned = [];
    codeRuns = [];
    onCodeRun = undefined;
    logged = [];
    await boot();
  });

  /** Stops the switchboard, as a restart does; boot() starts it again on the same store. */
  async function shutDown(): Promise<void> {
    clock.stop();
    for (const connection of open.splice(0)) {
      connection.close();
    }
    await server.close();
    store.close();
  }

  async function boot(): Promise<void> {
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    wake = undefined;
    const events = new Logger({ level: "debug", sinks: [(record) => logged.push(record)] }, "jobs");
    clock = new JobClock({
      jobs: new Map(),
      run: async () => ({ ok: true }) as never,
      runs: { lastRun: () => undefined, started: () => {} },
      tellOwner: () => {},
      events,
      now: () => now,
      timers: { store: store.timers, fire: (record, fire) => server.fireTimer(record, fire) },
      setTimer: (_ms, callback) => {
        wake = callback;
        return () => {
          if (wake === callback) {
            wake = undefined;
          }
        };
      },
    });
    timers = new Timers({
      store: store.timers,
      events,
      now: () => now,
      changed: () => clock.rescheduled(),
    });
    server = new SwitchboardServer({
      messenger,
      polls: {
        create: async () => {
          throw new Error("not here");
        },
        close: async (pollId: string) => {
          closed.push(pollId);
          return { ...poll(pollId), closedAt: now };
        },
        results: (pollId: string) => {
          if (!pollId.startsWith("p")) {
            throw new Error("no such poll");
          }
          return poll(pollId);
        },
        list: () => [],
      },
      unpinMessage: async (chatId: number, messageId: number) => {
        unpinned.push({ chatId, messageId });
      },
      runCodeTimer: async (record, fire, refused) => {
        codeRuns.push({ timer: record, fire, ...(refused !== undefined && { refused }) });
        onCodeRun?.(record);
      },
      ownerChatId: OWNER_CHAT,
      canSendTo: (chatId) => allowed.has(chatId),
      sessions: store.sessions,
      handOffsDir: path.join(dir, "hand-offs"),
      timers,
      roles: {
        default: "generic",
        defined: new Map([
          ["front-desk", { dispatch: "one-active" }],
          ["reviewer", { dispatch: "first-available" }],
        ]),
      },
    });
    await server.listen(socketPath);
    clock.start();
  }

  afterEach(async () => {
    await shutDown();
    await rm(dir, { recursive: true, force: true });
  });

  it("gives a session its timer when it fires, with its note and who set it", async () => {
    const a = await attach("a", "quiz");
    const set = await timer("a", {
      kind: "set",
      spec: { in: "30m", name: "polls", note: "close the quiz polls" },
    });
    expect(set.timer?.timer).toMatchObject({
      name: "polls",
      next: NOON + 30 * 60_000,
      route: "this session",
      setBy: { identity: a.identity, name: "quiz" },
    });
    expect(set.timer?.summary).toContain("Timer set: polls");
    advance(30 * 60_000);
    await vi.waitFor(() => expect(fired(a)).toHaveLength(1));
    expect(fired(a)[0]).toEqual({
      type: "timer",
      id: set.timer?.timer?.id,
      name: "polls",
      note: "close the quiz polls",
      setBy: { kind: "session", identity: a.identity, name: "quiz" },
      setAt: NOON,
      scheduledFor: NOON + 30 * 60_000,
      firedAt: NOON + 30 * 60_000,
      // Nothing delivered started the setter's work (its terminal): whom the fire works for.
      attribution: { kind: "unknown" },
    });
    expect((await timer("a", { kind: "list" })).timer?.timers).toEqual([]);
  });

  it("holds a timer for a session that is away, until it attaches again", async () => {
    const a = await attach("a", "quiz");
    await timer("a", { kind: "set", spec: { in: "5m", note: "close the polls" } });
    a.bridge.close();
    await vi.waitFor(() => expect(server.sessions).toBe(0));
    advance(5 * 60_000);
    const back = await attach("a2", "quiz", a.identity);
    expect(back.identity).toBe(a.identity);
    await vi.waitFor(() => expect(fired(back)).toHaveLength(1));
    expect(fired(back)[0]).toMatchObject({ note: "close the polls", held: true });
  });

  it("routes a timer to another session, or to the front desk", async () => {
    const a = await attach("a", "front");
    const b = await attach("b", "poc");
    await timer("b", {
      kind: "set",
      spec: { in: "1m", note: "for front", route: { kind: "session", to: "front" } },
    });
    await timer("a", {
      kind: "set",
      spec: { in: "2m", note: "for the desk", route: { kind: "role", role: "front-desk" } },
    });
    advance(60_000);
    await vi.waitFor(() => expect(fired(a)).toHaveLength(1));
    expect(fired(a)[0]).toMatchObject({ note: "for front", setBy: { name: "poc" } });
    expect(fired(b)).toEqual([]);
    advance(60_000);
    await vi.waitFor(() => expect(fired(a)).toHaveLength(2));
    expect(fired(a)[1]).toMatchObject({ note: "for the desk", setBy: { name: "front" } });
  });

  it("refuses a route to a session or role the bot doesn't know", async () => {
    await attach("a", "quiz");
    const unknown = await refusal(
      timer("a", { kind: "set", spec: { in: "1m", route: { kind: "session", to: "nobody" } } }),
    );
    expect(unknown.code).toBe("timer-failed");
    expect(unknown.message).toContain("no session");
    const role = await refusal(
      timer("a", { kind: "set", spec: { in: "1m", route: { kind: "role", role: "coder" } } }),
    );
    expect(role.message).toBe("no role coder on this bot");
  });

  it("lists and cancels a session's own timers; the owner's sessions see them all", async () => {
    await attach("a", "quiz");
    await attach("b", "poc");
    await timer("a", { kind: "set", spec: { in: "1h", name: "polls" } });
    const theirs = await timer("b", { kind: "set", spec: { cron: "0 9 * * *", timezone: "UTC" } });
    expect((await timer("a", { kind: "list" })).timer?.timers?.map((view) => view.name)).toEqual([
      "polls",
    ]);
    const all = await timer("a", { kind: "list", all: true });
    expect(all.timer?.timers).toHaveLength(2);
    expect(all.timer?.summary).toContain("set by poc");
    // By name: only its own.
    const none = await refusal(timer("b", { kind: "cancel", name: "polls" }));
    expect(none.message).toBe('this session has no timer called "polls"');
    const cancelled = await timer("a", { kind: "cancel", name: "polls" });
    expect(cancelled.timer?.cancelled?.name).toBe("polls");
    // By id: the owner's sessions cancel any.
    const id = theirs.timer?.timer?.id as string;
    expect((await timer("a", { kind: "cancel", id })).timer?.cancelled?.id).toBe(id);
    expect((await timer("a", { kind: "list", all: true })).timer?.summary).toBe(
      "No timers on this bot.",
    );
  });

  it("refuses a session that is not attached, and a time that can't be", async () => {
    await attach("a", "quiz");
    const unattached = await refusal(timer("zz", { kind: "set", spec: { in: "1m" } }));
    expect(unattached.code).toBe("not-attached");
    const passed = await refusal(timer("a", { kind: "set", spec: { at: "2020-01-01T00:00Z" } }));
    expect(passed.code).toBe("timer-failed");
    expect(passed.message).toContain("has passed");
  });

  describe("a timer waits once for a target that is away", () => {
    const skips = () => logged.filter((record) => record.event === "timer.skipped");
    const firings = () => logged.filter((record) => record.event === "timer.fired");

    /** Sets a timer firing every minute; its id. */
    async function everyMinute(sessionId: string, route?: TimerRouteSpec): Promise<string> {
      const set = await timer(sessionId, {
        kind: "set",
        spec: {
          cron: "* * * * *",
          timezone: "UTC",
          note: "check",
          ...(route !== undefined && { route }),
        },
      });
      return set.timer?.timer?.id as string;
    }

    /** Moves the clock to the timer's next fire, and waits for it. */
    async function fire(id: string): Promise<number> {
      const due = store.timers.get(id)?.due as number;
      const before = firings().length;
      advance(due - now);
      await vi.waitFor(() => expect(firings()).toHaveLength(before + 1));
      return due;
    }

    async function away(session: Session, left: number): Promise<void> {
      session.bridge.close();
      await vi.waitFor(() => expect(server.sessions).toBe(left));
    }

    it("holds one event for an away session, counting the fires skipped meanwhile", async () => {
      const a = await attach("a", "quiz");
      const id = await everyMinute("a");
      await away(a, 0);
      const first = await fire(id);
      await fire(id);
      const third = await fire(id);
      expect(store.sessions.heldItems(a.identity)).toHaveLength(1);
      expect(skips().map((record) => record.attributes)).toEqual([
        expect.objectContaining({ timer: id, setter: `session:${a.identity}` }),
        expect.objectContaining({ timer: id }),
      ]);
      expect(String(skips()[0]?.attributes.reason)).toContain("still waits");
      // The timer keeps its schedule all the same.
      expect(store.timers.get(id)?.firedAt).toBe(third);
      const next = store.timers.get(id)?.due;

      const back = await attach("a2", "quiz", a.identity);
      await vi.waitFor(() => expect(fired(back)).toHaveLength(1));
      expect(fired(back)[0]).toMatchObject({
        id,
        held: true,
        scheduledFor: first,
        skipped: 2,
        lastSkipped: third,
        recurring: { next },
      });

      // Delivered, the next fire is held again, once.
      await away(back, 0);
      const fourth = await fire(id);
      const fifth = await fire(id);
      const again = await attach("a3", "quiz", a.identity);
      await vi.waitFor(() => expect(fired(again)).toHaveLength(1));
      expect(fired(again)[0]).toMatchObject({
        scheduledFor: fourth,
        skipped: 1,
        lastSkipped: fifth,
      });
    });

    it("still knows a fire waits after a switchboard restart", async () => {
      const a = await attach("a", "quiz");
      const id = await everyMinute("a");
      await away(a, 0);
      const first = await fire(id);
      await shutDown();
      logged = [];
      await boot();
      const second = await fire(id);
      expect(skips()).toHaveLength(1);
      const back = await attach("a2", "quiz", a.identity);
      await vi.waitFor(() => expect(fired(back)).toHaveLength(1));
      expect(fired(back)[0]).toMatchObject({
        scheduledFor: first,
        skipped: 1,
        lastSkipped: second,
      });
    });

    it("gives an attached session every fire", async () => {
      const a = await attach("a", "quiz");
      const id = await everyMinute("a");
      await fire(id);
      await fire(id);
      await fire(id);
      await vi.waitFor(() => expect(fired(a)).toHaveLength(3));
      expect(fired(a).every((event) => event.skipped === undefined)).toBe(true);
      expect(skips()).toEqual([]);
    });

    it("keeps one event for a role whose holders are away", async () => {
      await attach("f", "front", undefined, ["front-desk"]);
      await attach("g", "other");
      const r = await attach("r", "review", undefined, ["reviewer"]);
      const id = await everyMinute("f", { kind: "role", role: "reviewer" });
      await away(r, 2);
      const first = await fire(id);
      await fire(id);
      const third = await fire(id);
      expect(skips()).toHaveLength(2);
      const back = await attach("r2", "review", r.identity, ["reviewer"]);
      await vi.waitFor(() => expect(fired(back)).toHaveLength(1));
      expect(fired(back)[0]).toMatchObject({
        id,
        asRole: "reviewer",
        scheduledFor: first,
        skipped: 2,
        lastSkipped: third,
      });
    });

    it("keeps one event for the front desk while none is attached", async () => {
      const a = await attach("a", "front");
      const id = await everyMinute("a", { kind: "role", role: "front-desk" });
      await away(a, 0);
      const first = await fire(id);
      const second = await fire(id);
      expect(skips()).toHaveLength(1);
      const desk = await attach("d", "desk");
      await vi.waitFor(() => expect(fired(desk)).toHaveLength(1));
      expect(fired(desk)[0]).toMatchObject({
        id,
        scheduledFor: first,
        skipped: 1,
        lastSkipped: second,
      });
    });

    it("holds a program's routed timer once too", async () => {
      const a = await attach("a", "quiz");
      const digest: CodeTimerSetter = { kind: "code", program: "job", name: "digest", chatId: 42 };
      const set = server.codeTimer(digest, {
        op: "set",
        timer: { cron: "* * * * *", timezone: "UTC", route: "quiz" },
      });
      const id = set.timer?.id as string;
      await away(a, 0);
      const first = await fire(id);
      await fire(id);
      const back = await attach("a2", "quiz", a.identity);
      await vi.waitFor(() => expect(fired(back)).toHaveLength(1));
      expect(fired(back)[0]).toMatchObject({ scheduledFor: first, skipped: 1 });
      expect(codeRuns).toEqual([]);
    });
  });

  describe("action timers", () => {
    it("sends a prepared message itself when it fires, with no session told", async () => {
      const a = await attach("a", "quiz");
      const set = await timer("a", {
        kind: "set",
        spec: {
          in: "10m",
          do: { kind: "send", text: "Scores at 21:00!", chatId: GROUP, threadId: 4 },
        },
      });
      expect(set.timer?.summary).toContain(`then send a message to chat ${GROUP}, topic 4`);
      advance(10 * 60_000);
      const inGroup = () => messenger.sent.filter((sent) => sent.chatId === GROUP);
      await vi.waitFor(() => expect(inGroup()).toHaveLength(1));
      expect(inGroup()[0]).toEqual({
        chatId: GROUP,
        text: "Scores at 21:00!",
        threadId: 4,
        from: "switchboard",
      });
      // A reply to it goes to the session that prepared it.
      const id = 900 + messenger.sent.indexOf(inGroup()[0] as never) + 1;
      expect(store.sessions.madeBy(`${GROUP}:${id}`)).toBe(a.identity);
      expect(fired(a)).toEqual([]);
    });

    it("closes a poll and unpins a message; the owner's chat by default", async () => {
      await attach("a", "quiz");
      await timer("a", {
        kind: "set",
        spec: { in: "1m", do: { kind: "close-poll", pollId: "p1" } },
      });
      await timer("a", { kind: "set", spec: { in: "2m", do: { kind: "unpin", messageId: 12 } } });
      advance(60_000);
      await vi.waitFor(() => expect(closed).toEqual(["p1"]));
      advance(60_000);
      await vi.waitFor(() => expect(unpinned).toEqual([{ chatId: OWNER_CHAT, messageId: 12 }]));
    });

    it("refuses at set time what the session may not do", async () => {
      await attach("a", "quiz");
      const chat = await refusal(
        timer("a", {
          kind: "set",
          spec: { in: "1m", do: { kind: "send", text: "x", chatId: 42 } },
        }),
      );
      expect(chat.message).toContain("may not post in chat 42");
      const unknown = await refusal(
        timer("a", { kind: "set", spec: { in: "1m", do: { kind: "close-poll", pollId: "x9" } } }),
      );
      expect(unknown.message).toBe("no poll x9 on this bot");
    });

    it("checks again when it fires, and tells the setter what was not done", async () => {
      const a = await attach("a", "quiz");
      await timer("a", {
        kind: "set",
        spec: { in: "1m", name: "scores", do: { kind: "send", text: "Scores", chatId: GROUP } },
      });
      // The bot left the group meanwhile.
      allowed.delete(GROUP);
      advance(60_000);
      await vi.waitFor(() => expect(fired(a)).toHaveLength(1));
      expect(messenger.sent.filter((sent) => sent.chatId === GROUP)).toEqual([]);
      expect(fired(a)[0]).toMatchObject({
        name: "scores",
        do: { kind: "send", chatId: GROUP },
        failed: expect.stringContaining(`may not post in chat ${GROUP}`),
      });
    });
  });

  describe("code timers", () => {
    const remind: CodeTimerSetter = {
      kind: "code",
      program: "command",
      name: "remind",
      chatId: GROUP,
    };
    const digest: CodeTimerSetter = { kind: "code", program: "job", name: "digest", chatId: 42 };

    it("runs the program that set it again, with the data it kept", async () => {
      const set = server.codeTimer(remind, {
        op: "set",
        timer: { name: "later", in: "2h", data: { text: "water the plants" } },
      });
      expect(set.timer).toMatchObject({
        name: "later",
        route: "this program",
        setBy: { kind: "code", program: "command", name: "remind" },
        data: { text: "water the plants" },
      });
      advance(2 * 3_600_000);
      await vi.waitFor(() => expect(codeRuns).toHaveLength(1));
      expect(codeRuns[0]?.timer).toMatchObject({
        name: "later",
        setter: "code:command:remind",
        spec: { by: remind, data: { text: "water the plants" } },
      });
      expect(codeRuns[0]?.fire).toMatchObject({ scheduledFor: NOON + 2 * 3_600_000, late: false });
      expect(server.codeTimer(remind, { op: "list" }).timers).toEqual([]);
    });

    it("lists and cancels a program's own timers only", async () => {
      server.codeTimer(remind, { op: "set", timer: { name: "a", in: "1h" } });
      const theirs = server.codeTimer(digest, {
        op: "set",
        timer: { name: "a", cron: "0 9 * * *" },
      });
      expect(server.codeTimer(remind, { op: "list" }).timers?.map((view) => view.name)).toEqual([
        "a",
      ]);
      expect(() => server.codeTimer(remind, { op: "cancel", id: theirs.timer?.id })).toThrow(
        `/remind has no timer ${theirs.timer?.id}`,
      );
      expect(server.codeTimer(digest, { op: "cancel", name: "a" }).summary).toContain(
        "Cancelled: a",
      );
      expect(() => server.codeTimer(digest, { op: "list" })).not.toThrow();
      expect(server.codeTimer(digest, { op: "list" }).summary).toBe("job digest has no timers.");
      // The owner's sessions see a program's timers with the rest.
      await attach("a", "quiz");
      const all = await timer("a", { kind: "list", all: true });
      expect(all.timer?.summary).toContain("set by /remind");
    });

    it("hands a routed one to a session, naming the program, with its data", async () => {
      const a = await attach("a", "quiz");
      server.codeTimer(digest, {
        op: "set",
        timer: { in: "1m", note: "summarise", route: "quiz", data: { day: 3 } },
      });
      advance(60_000);
      await vi.waitFor(() => expect(fired(a)).toHaveLength(1));
      expect(fired(a)[0]).toMatchObject({
        note: "summarise",
        setBy: { kind: "code", program: "job", name: "digest" },
        data: { day: 3 },
      });
      expect(codeRuns).toEqual([]);
    });

    it("refuses an action, a route it can't resolve, and data too large", () => {
      expect(() =>
        server.codeTimer(remind, {
          op: "set",
          timer: { in: "1m", do: { kind: "unpin", messageId: 3 } },
        }),
      ).toThrow("takes no action");
      expect(() =>
        server.codeTimer(remind, { op: "set", timer: { in: "1m", route: "nobody" } }),
      ).toThrow("no session");
      expect(() =>
        server.codeTimer(remind, {
          op: "set",
          timer: { in: "1m", data: "x".repeat(20_000) },
        }),
      ).toThrow("at most 16384 bytes");
      expect(() => server.codeTimer(remind, { op: "pause" })).toThrow("op must be");
    });

    describe("set from an inline card's run", () => {
      const card = (inlineMessageId: string): CodeTimerSetter => ({
        kind: "code",
        program: "command",
        name: "duel",
        chatId: 0,
        card: { inlineMessageId, poster: 77, result: "game" },
      });

      it("fires once for its card, to the second, not late", async () => {
        server.codeTimer(card("im-1"), {
          op: "set",
          timer: { name: "tick:im-1", in: "5s", data: { left: 25 } },
        });
        advance(4_999);
        expect(codeRuns).toEqual([]);
        advance(1);
        await vi.waitFor(() => expect(codeRuns).toHaveLength(1));
        expect(codeRuns[0]?.timer.spec.by).toEqual(card("im-1"));
        expect(codeRuns[0]?.timer.spec.data).toEqual({ left: 25 });
        expect(codeRuns[0]?.fire).toMatchObject({ scheduledFor: NOON + 5_000, late: false });
      });

      it("refuses cron and a route", () => {
        expect(() =>
          server.codeTimer(card("im-1"), { op: "set", timer: { cron: "* * * * *" } }),
        ).toThrow("fires once (in or at), not on a cron schedule");
        expect(() =>
          server.codeTimer(card("im-1"), {
            op: "set",
            timer: { in: "5s", route: "front-desk" },
          }),
        ).toThrow("takes no route");
      });

      it("replaces by name, and is listed and cancelled from the command's other runs", () => {
        server.codeTimer(card("im-1"), { op: "set", timer: { name: "tick:im-1", in: "5s" } });
        const again = server.codeTimer(card("im-1"), {
          op: "set",
          timer: { name: "tick:im-1", in: "10s" },
        });
        expect(again.replaced?.name).toBe("tick:im-1");
        server.codeTimer(card("im-2"), { op: "set", timer: { name: "tick:im-2", in: "5s" } });
        // A later press on the card, or any run of the command, sees them all.
        expect(
          server.codeTimer(card("im-1"), { op: "list" }).timers?.map((view) => view.name),
        ).toEqual(["tick:im-2", "tick:im-1"]);
        const chatRun: CodeTimerSetter = { ...card("im-1"), chatId: GROUP };
        delete chatRun.card;
        expect(server.codeTimer(chatRun, { op: "cancel", name: "tick:im-2" }).cancelled?.name).toBe(
          "tick:im-2",
        );
        expect(
          server.codeTimer(card("im-1"), { op: "cancel", name: "tick:im-1" }).cancelled?.name,
        ).toBe("tick:im-1");
        expect(server.codeTimer(card("im-1"), { op: "list" }).timers).toEqual([]);
      });

      it("survives a switchboard restart, with its card", async () => {
        server.codeTimer(card("im-3"), { op: "set", timer: { name: "reveal", in: "25s" } });
        await shutDown();
        await boot();
        advance(25_000);
        await vi.waitFor(() => expect(codeRuns).toHaveLength(1));
        expect(codeRuns[0]?.timer.spec.by).toEqual(card("im-3"));
        expect(codeRuns[0]?.fire.late).toBe(false);
      });

      it("re-arms every 5 seconds from its own runs, on time", async () => {
        // The program's timer run sets the next tick, as a countdown does.
        onCodeRun = (record) => {
          const left = (record.spec.data as { left: number }).left;
          if (left > 0) {
            server.codeTimer(card("im-4"), {
              op: "set",
              timer: { name: "tick:im-4", in: "5s", data: { left: left - 5 } },
            });
          }
        };
        server.codeTimer(card("im-4"), {
          op: "set",
          timer: { name: "tick:im-4", in: "5s", data: { left: 25 } },
        });
        for (let tick = 1; tick <= 6; tick++) {
          advance(5_000);
          await vi.waitFor(() => expect(codeRuns).toHaveLength(tick));
          expect(codeRuns[tick - 1]?.fire).toEqual({
            scheduledFor: now,
            firedAt: now,
            late: false,
          });
        }
        advance(5_000);
        expect(codeRuns.map((run) => (run.timer.spec.data as { left: number }).left)).toEqual([
          25, 20, 15, 10, 5, 0,
        ]);
        expect(server.codeTimer(card("im-4"), { op: "list" }).timers).toEqual([]);
      });
    });
  });
});
