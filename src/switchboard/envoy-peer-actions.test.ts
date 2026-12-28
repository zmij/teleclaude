import { describe, expect, it } from "vitest";
import type { AccountState, EnvoyLinkEvent } from "../shared/envoy.js";
import {
  EnvoyPeerActions,
  type EnvoyPeerActionsDeps,
  PRESS_MAX_AGE_MS,
  type PressRecord,
} from "./envoy-peer-actions.js";
import type { SecretaryRecorded } from "./moderation.js";

const OWNER = 1001;
const BOT = 900;
const SPAMMER = 5;
const NOW = 10_000_000;

interface Harness {
  actions: EnvoyPeerActions;
  sent: { account: string; event: EnvoyLinkEvent }[];
  records: { chatId: number; kind: string; status: string }[];
  /** Who each record says asked. */
  requestedBy: string[];
  finished: { id: number; status: string; detail: string }[];
  logs: string[];
  set: {
    account?: string | undefined;
    link?: { linked: boolean; state?: AccountState; userId?: number } | undefined;
    sendTaken: boolean;
    connected: boolean;
    recorded: Map<number, SecretaryRecorded>;
    /** The chats whose other side wrote, as the record keeps it. */
    wrote: Set<number>;
    now: number;
  };
}

function harness(overrides: Partial<EnvoyPeerActionsDeps> = {}): Harness {
  const sent: Harness["sent"] = [];
  const records: Harness["records"] = [];
  const requestedBy: string[] = [];
  const finished: Harness["finished"] = [];
  const logs: string[] = [];
  const set: Harness["set"] = {
    account: "me",
    link: { linked: true, state: { state: "logged-in" }, userId: OWNER },
    sendTaken: true,
    connected: true,
    recorded: new Map([[7, { incoming: true, fromId: SPAMMER, date: 1, deleted: false }]]),
    wrote: new Set([SPAMMER]),
    now: NOW,
  };
  const actions = new EnvoyPeerActions({
    ownerId: OWNER,
    botId: BOT,
    account: async () => set.account,
    link: () => set.link,
    send: (account, event) => {
      if (!set.sendTaken) {
        return false;
      }
      sent.push({ account, event });
      return true;
    },
    secretary: {
      connection: () =>
        set.connected ? { id: "conn", enabled: true, rights: ["can_reply"] } : undefined,
      messages: (_connection, chatId, ids) =>
        new Map(
          chatId === SPAMMER
            ? [...set.recorded].filter(([id]) => ids.includes(id))
            : ([] as [number, SecretaryRecorded][]),
        ),
      username: (_connection, chatId) => (chatId === SPAMMER ? "spammer" : undefined),
      wrote: (_connection, chatId) => set.wrote.has(chatId),
    },
    admin: {
      recordAction: (chatId, action, _description, by, status) => {
        records.push({ chatId: chatId ?? 0, kind: action.kind, status });
        requestedBy.push(by);
        return records.length;
      },
      finishAction: (id, status, detail) => {
        finished.push({ id, status, detail: detail ?? "" });
        return true;
      },
    },
    events: {
      info: (event: string) => void logs.push(event),
      warn: (event: string) => void logs.push(event),
    } as unknown as EnvoyPeerActionsDeps["events"],
    now: () => set.now,
    newId: () => "req-1",
    ...overrides,
  });
  return { actions, sent, records, requestedBy, finished, logs, set };
}

const press = (id = "cb-1", userId = OWNER, at = NOW): PressRecord => ({ id, userId, at });
const blockAndReport = { chatId: SPAMMER, messageIds: [7], actions: ["block", "report-spam"] };

/** Lets the request go out. */
async function sentThen(h: Harness): Promise<void> {
  for (let i = 0; i < 10 && h.sent.length === 0; i++) {
    await Promise.resolve();
  }
}

describe("a block and report through the envoy", () => {
  it("sends one request for the owner's fresh press and finishes the record from the answer", async () => {
    const h = harness();
    const outcome = h.actions.act("knowledge", press(), blockAndReport);
    await sentThen(h);
    expect(h.sent).toEqual([
      {
        account: "me",
        event: {
          type: "envoy-peer-action",
          account: "me",
          request: "req-1",
          chatId: SPAMMER,
          actions: ["report-spam", "block"],
          messageId: 7,
          username: "spammer",
          by: { press: "cb-1", userId: OWNER },
        },
      },
    ]);
    expect(h.records).toEqual([{ chatId: SPAMMER, kind: "envoy-peer-action", status: "running" }]);
    // Another account's answer, or one to another request, is not this one's.
    h.actions.answered("other", "req-1", []);
    h.actions.answered("me", "req-2", []);
    h.actions.answered("me", "req-1", [
      { action: "report-spam", outcome: "done", method: "messages.reportSpam" },
      { action: "block", outcome: "done" },
    ]);
    const got = await outcome;
    expect(got.status).toBe("done");
    expect(got.results?.map((r) => r.outcome)).toEqual(["done", "done"]);
    expect(h.finished).toEqual([
      { id: 1, status: "done", detail: "report-spam done (messages.reportSpam); block done" },
    ]);
    expect(h.logs).toContain("envoy.peer_action");
  });

  it("passes the newest of a press's flagged messages that are theirs", async () => {
    const h = harness();
    h.set.recorded.set(9, { incoming: true, fromId: SPAMMER, date: 2, deleted: false });
    h.set.recorded.set(12, { incoming: false, fromId: OWNER, date: 3, deleted: false });
    const outcome = h.actions.act("knowledge", press(), {
      ...blockAndReport,
      messageIds: [7, 12, 9],
    });
    await sentThen(h);
    expect(h.sent[0]?.event).toMatchObject({ messageId: 9 });
    h.actions.answered("me", "req-1", []);
    await outcome;
  });

  it("records a partial answer as failed, and the envoy's refusal as refused", async () => {
    const h = harness();
    const first = h.actions.act("knowledge", press("cb-1"), blockAndReport);
    await sentThen(h);
    h.actions.answered("me", "req-1", [
      { action: "report-spam", outcome: "failed", code: "PEER_ID_INVALID" },
      { action: "block", outcome: "done" },
    ]);
    expect((await first).status).toBe("done");
    expect(h.finished[0]?.status).toBe("failed");
    h.sent.length = 0;
    const second = h.actions.act("knowledge", press("cb-2"), blockAndReport);
    await sentThen(h);
    h.actions.answered("me", "req-1", [], "the account isn't logged in");
    expect(await second).toMatchObject({
      status: "refused",
      summary: "the account isn't logged in",
    });
  });

  it("refuses a non-owner's, a stale, and a reused press, before anything goes out", async () => {
    const h = harness();
    expect(await h.actions.act("knowledge", press("a", 2002), blockAndReport)).toMatchObject({
      status: "refused",
      summary: "only the bot's owner can do this",
    });
    expect(
      await h.actions.act(
        "knowledge",
        press("b", OWNER, NOW - PRESS_MAX_AGE_MS - 1),
        blockAndReport,
      ),
    ).toMatchObject({ status: "refused", summary: expect.stringMatching(/too old/) });
    // The first use of a press goes out; its link closing fails it, and it can't be used again.
    const first = h.actions.act("knowledge", press("c"), blockAndReport);
    await sentThen(h);
    h.actions.linkClosed("me");
    expect(await first).toMatchObject({
      status: "failed",
      summary: expect.stringMatching(/press again/),
    });
    expect(await h.actions.act("knowledge", press("c"), blockAndReport)).toMatchObject({
      status: "refused",
      summary: "this press was answered already",
    });
    expect(h.sent).toHaveLength(1);
    expect(h.logs.filter((l) => l === "envoy.peer_action_refused")).toHaveLength(3);
  });

  it("refuses chats it may not act on", async () => {
    const h = harness();
    let n = 0;
    const act = (value: unknown) => h.actions.act("knowledge", press(`p${n++}`), value);
    for (const chatId of [OWNER, BOT]) {
      expect(await act({ ...blockAndReport, chatId })).toMatchObject({
        status: "refused",
        summary: expect.stringMatching(/never blocked or reported/),
      });
    }
    // A message that is the owner's own, or that isn't in the record.
    h.set.recorded = new Map([[7, { incoming: false, fromId: OWNER, date: 1, deleted: false }]]);
    expect(await act(blockAndReport)).toMatchObject({
      status: "refused",
      summary: expect.stringMatching(/none of these messages/),
    });
    expect(await act({ ...blockAndReport, messageIds: [8] })).toMatchObject({ status: "refused" });
    h.set.connected = false;
    expect(await act(blockAndReport)).toMatchObject({
      status: "refused",
      summary: expect.stringMatching(/secretary mode/),
    });
    // Malformed: a group, no messages, block and unblock together.
    await expect(act({ ...blockAndReport, chatId: -100 })).rejects.toThrow(/private chat/);
    await expect(act({ ...blockAndReport, messageIds: [] })).rejects.toThrow(/messageIds/);
    await expect(act({ ...blockAndReport, actions: ["block", "unblock"] })).rejects.toThrow(
      /actions/,
    );
    expect(h.sent).toEqual([]);
    expect(h.records).toEqual([]);
  });

  it("says what the owner's login lacks", async () => {
    const h = harness();
    let n = 0;
    const act = () => h.actions.act("knowledge", press(`p${n++}`), blockAndReport);
    h.set.account = undefined;
    expect(await act()).toMatchObject({ status: "refused", login: "none" });
    expect(await h.actions.status()).toEqual({ linked: false });
    h.set.account = "me";
    h.set.link = undefined;
    expect(await act()).toMatchObject({ status: "refused", login: "not-linked" });
    h.set.link = { linked: true, state: { state: "revoked" }, userId: OWNER };
    expect(await act()).toMatchObject({
      status: "refused",
      login: "revoked",
      summary: expect.stringMatching(/revoked/),
    });
    h.set.link = {
      linked: true,
      state: { state: "flood-wait", until: NOW + 60_000 },
      userId: OWNER,
    };
    expect(await act()).toMatchObject({ status: "refused", login: "flood-wait" });
    // Another person's account is not the owner's login.
    h.set.link = { linked: true, state: { state: "logged-in" }, userId: 2002 };
    expect(await act()).toMatchObject({ status: "refused" });
    expect(await h.actions.status()).toMatchObject({ account: "me", linked: false });
    // A flood wait that is over lets it go.
    h.set.link = { linked: true, state: { state: "flood-wait", until: NOW - 1 }, userId: OWNER };
    const going = act();
    await sentThen(h);
    expect(h.sent).toHaveLength(1);
    h.actions.answered("me", "req-1", [{ action: "block", outcome: "done" }]);
    expect((await going).status).toBe("done");
    expect(h.sent).toHaveLength(1);
  });

  it("fails at once when the link doesn't take the request", async () => {
    const h = harness();
    h.set.sendTaken = false;
    expect(await h.actions.act("knowledge", press(), blockAndReport)).toMatchObject({
      status: "failed",
      summary: expect.stringMatching(/isn't linked/),
    });
    expect(h.finished[0]?.status).toBe("failed");
  });
});

describe("an automatic report and block (sure-spam: auto)", () => {
  const reportAndBlock = { chatId: SPAMMER, messageIds: [7], actions: ["report-spam", "block"] };

  it("sends one request without a press, for the owner, recorded as automatic", async () => {
    const h = harness({ hasAccess: () => false });
    const outcome = h.actions.auto("knowledge", reportAndBlock);
    await sentThen(h);
    expect(h.sent).toEqual([
      {
        account: "me",
        event: {
          type: "envoy-peer-action",
          account: "me",
          request: "req-1",
          chatId: SPAMMER,
          actions: ["report-spam", "block"],
          messageId: 7,
          username: "spammer",
          by: { press: "auto-req-1", userId: OWNER },
        },
      },
    ]);
    expect(h.records).toEqual([{ chatId: SPAMMER, kind: "envoy-peer-action", status: "running" }]);
    h.actions.answered("me", "req-1", [
      { action: "report-spam", outcome: "done" },
      { action: "block", outcome: "done" },
    ]);
    expect((await outcome).status).toBe("done");
  });

  it("never takes someone with access, or whose access can't be told", async () => {
    const withAccess = harness({ hasAccess: (userId) => userId === SPAMMER });
    expect(await withAccess.actions.auto("knowledge", reportAndBlock)).toMatchObject({
      status: "refused",
      summary: "someone with access to the bot is never blocked without your press",
    });
    const unknown = harness();
    expect((await unknown.actions.auto("knowledge", reportAndBlock)).status).toBe("refused");
    expect([...withAccess.sent, ...unknown.sent]).toEqual([]);
  });

  it("only reports and blocks: never deletes the chat or unblocks by itself", async () => {
    const h = harness({ hasAccess: () => false });
    for (const actions of [["delete-history"], ["unblock"], ["block", "delete-history"]]) {
      expect(
        await h.actions.auto("knowledge", { chatId: SPAMMER, messageIds: [7], actions }),
      ).toMatchObject({
        status: "refused",
        summary: "only a report and a block are ever done without the owner's press",
      });
    }
    expect(h.sent).toEqual([]);
  });

  it("checks the chat, the messages and the login as for a press", async () => {
    const owner = harness({ hasAccess: () => false });
    expect(
      (await owner.actions.auto("knowledge", { ...reportAndBlock, chatId: OWNER })).summary,
    ).toBe("the bot and its owner are never blocked or reported");
    const notTheirs = harness({ hasAccess: () => false });
    notTheirs.set.recorded = new Map([
      [7, { incoming: false, fromId: OWNER, date: 1, deleted: false }],
    ]);
    expect((await notTheirs.actions.auto("knowledge", reportAndBlock)).status).toBe("refused");
    const flood = harness({ hasAccess: () => false });
    flood.set.link = {
      linked: true,
      state: { state: "flood-wait", until: NOW + 60_000 },
      userId: OWNER,
    };
    expect(await flood.actions.auto("knowledge", reportAndBlock)).toMatchObject({
      status: "refused",
      login: "flood-wait",
    });
    expect([...owner.sent, ...notTheirs.sent, ...flood.sent]).toEqual([]);
  });
});

describe("a secretary session's report and block (sdk.envoy.sessionAction)", () => {
  const session = { identity: "sess-1", name: "morgana" };
  const reportAndBlock = { chatId: SPAMMER, actions: ["block", "report-spam"] };

  it("sends one request for the session's call, recorded as that session's", async () => {
    // Access to the bot doesn't matter: the session decides.
    const h = harness({ hasAccess: () => true });
    const outcome = h.actions.session("knowledge", session, reportAndBlock);
    await sentThen(h);
    expect(h.sent).toEqual([
      {
        account: "me",
        event: {
          type: "envoy-peer-action",
          account: "me",
          request: "req-1",
          chatId: SPAMMER,
          actions: ["report-spam", "block"],
          username: "spammer",
          by: { press: "session-req-1", userId: OWNER },
        },
      },
    ]);
    expect(h.records).toEqual([{ chatId: SPAMMER, kind: "envoy-peer-action", status: "running" }]);
    expect(h.requestedBy).toEqual([
      "knowledge tool, called by session morgana (sess-1, secretary role)",
    ]);
    h.actions.answered("me", "req-1", [
      { action: "report-spam", outcome: "done" },
      { action: "block", outcome: "done" },
    ]);
    expect((await outcome).status).toBe("done");
    expect(h.finished[0]?.status).toBe("done");
  });

  it("passes the newest of the session's named messages that are theirs, else the record's latest", async () => {
    const h = harness({
      secretary: {
        connection: () => ({ id: "conn", enabled: true, rights: ["can_reply"] }),
        messages: (_connection, chatId, ids) =>
          new Map(
            chatId === SPAMMER
              ? [...h.set.recorded].filter(([id]) => ids.includes(id))
              : ([] as [number, SecretaryRecorded][]),
          ),
        wrote: () => true,
        latestIncomingId: () => 30,
      },
    });
    h.set.recorded.set(9, { incoming: true, fromId: SPAMMER, date: 2, deleted: false });
    h.set.recorded.set(12, { incoming: false, fromId: OWNER, date: 3, deleted: false });
    const named = h.actions.session("knowledge", session, {
      ...reportAndBlock,
      messageIds: [7, 9, 12, 40],
    });
    await sentThen(h);
    expect(h.sent[0]?.event).toMatchObject({ messageId: 9 });
    h.actions.answered("me", "req-1", []);
    await named;
    h.sent.length = 0;
    const bare = h.actions.session("knowledge", session, reportAndBlock);
    await sentThen(h);
    expect(h.sent[0]?.event).toMatchObject({ messageId: 30 });
    h.actions.answered("me", "req-1", []);
    await bare;
    await expect(
      h.actions.session("knowledge", session, { ...reportAndBlock, messageIds: [0] }),
    ).rejects.toThrow(/messageIds/);
  });

  it("takes a report or a block alone, and never anything else", async () => {
    const h = harness();
    const blocking = h.actions.session("knowledge", session, {
      chatId: SPAMMER,
      actions: ["block"],
    });
    await sentThen(h);
    expect(h.sent[0]?.event).toMatchObject({ actions: ["block"] });
    h.actions.answered("me", "req-1", [{ action: "block", outcome: "done" }]);
    expect((await blocking).status).toBe("done");
    for (const actions of [["delete-history"], ["unblock"], ["block", "delete-history"], []]) {
      await expect(
        h.actions.session("knowledge", session, { chatId: SPAMMER, actions }),
      ).rejects.toThrow(/actions/);
    }
    expect(h.sent).toHaveLength(1);
  });

  it("refuses the owner, the bot, and someone who never wrote in a secretary chat", async () => {
    const h = harness();
    for (const chatId of [OWNER, BOT]) {
      expect(
        await h.actions.session("knowledge", session, { ...reportAndBlock, chatId }),
      ).toMatchObject({
        status: "refused",
        summary: "the bot and its owner are never blocked or reported",
      });
    }
    h.set.wrote = new Set();
    expect(await h.actions.session("knowledge", session, reportAndBlock)).toMatchObject({
      status: "refused",
      summary: expect.stringMatching(/never wrote in a secretary chat/),
    });
    h.set.connected = false;
    expect(await h.actions.session("knowledge", session, reportAndBlock)).toMatchObject({
      status: "refused",
      summary: expect.stringMatching(/secretary mode/),
    });
    expect(h.sent).toEqual([]);
    expect(h.logs.filter((l) => l === "envoy.peer_action_refused")).toHaveLength(4);
  });

  it("says what the owner's login lacks, in loginWhy's words", async () => {
    const h = harness();
    h.set.link = { linked: true, state: { state: "logged-out" }, userId: OWNER };
    expect(await h.actions.session("knowledge", session, reportAndBlock)).toMatchObject({
      status: "refused",
      login: "logged-out",
      summary: "your account isn't logged in through the envoy: /envoy to log in",
    });
    h.set.account = undefined;
    expect(await h.actions.session("knowledge", session, reportAndBlock)).toMatchObject({
      status: "refused",
      login: "none",
    });
    expect(h.sent).toEqual([]);
  });

  it("fails, to be tried again, when the link closes before the answer", async () => {
    const h = harness();
    const going = h.actions.session("knowledge", session, reportAndBlock);
    await sentThen(h);
    h.actions.linkClosed("me");
    expect(await going).toMatchObject({
      status: "failed",
      summary: expect.stringMatching(/try again/),
    });
  });
});
