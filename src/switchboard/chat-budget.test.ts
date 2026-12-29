import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { budgetKind, ChatBudget, type ChatBudgetDeps, OVER_BUDGET_WARN_MS } from "./chat-budget.js";

interface Sent {
  method: string;
  payload: Record<string, unknown>;
  at: number;
}

describe("budgetKind", () => {
  it("sorts calls from dropped first to never dropped, and leaves reads out", () => {
    expect(budgetKind("sendChatAction")).toBe("action");
    expect(budgetKind("sendMessageDraft")).toBe("draft");
    expect(budgetKind("editMessageText")).toBe("edit");
    expect(budgetKind("editMessageReplyMarkup")).toBe("edit");
    expect(budgetKind("sendMessage")).toBe("message");
    expect(budgetKind("sendPhoto")).toBe("message");
    expect(budgetKind("sendPoll")).toBe("message");
    expect(budgetKind("deleteMessage")).toBe("message");
    expect(budgetKind("getUpdates")).toBeUndefined();
    expect(budgetKind("getChatMember")).toBeUndefined();
  });
});

describe("ChatBudget", () => {
  let sent: Sent[];
  let counted: string[];

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    sent = [];
    counted = [];
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const budget = (deps: ChatBudgetDeps = {}, perMinute = 20, burst = 5) =>
    new ChatBudget(
      { perMinute, burst },
      {
        ...deps,
        events: {
          counted: (kind, outcome) => counted.push(`${kind}:${outcome}`),
          ...deps.events,
        },
      },
    );

  /** Runs one call through the budget; the fake Telegram answers with the call's own text. */
  const call = (b: ChatBudget, method: string, payload: Record<string, unknown>) =>
    b.run(
      method,
      payload,
      async (latest) => {
        const p = latest as Record<string, unknown>;
        sent.push({ method, payload: p, at: Date.now() });
        return { ok: true, result: p.text ?? true };
      },
      () => ({ ok: true, result: "skipped" }),
    );

  it("sends a burst at once, then paces the rest at the sustained rate", async () => {
    const b = budget();
    const results = Array.from({ length: 8 }, (_, i) =>
      call(b, "sendMessage", { chat_id: 1, text: `m${i}` }),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toHaveLength(5);
    expect(b.waiting(1)).toBe(3);
    // 20 a minute: one every 3 s.
    await vi.advanceTimersByTimeAsync(3_000);
    expect(sent).toHaveLength(6);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(sent).toHaveLength(8);
    expect(await Promise.all(results)).toEqual(
      Array.from({ length: 8 }, (_, i) => ({ ok: true, result: `m${i}` })),
    );
    expect(sent.map((s) => s.payload.text)).toEqual(Array.from({ length: 8 }, (_, i) => `m${i}`));
    expect(counted).toEqual(["message:queued", "message:queued", "message:queued"]);
  });

  it("never drops a message under load, and keeps to the budget over time", async () => {
    const b = budget();
    const results: Promise<unknown>[] = [];
    // 60 messages a minute for 10 minutes: three times the budget.
    for (let i = 0; i < 600; i++) {
      results.push(call(b, "sendMessage", { chat_id: 1, text: `m${i}` }));
      await vi.advanceTimersByTimeAsync(1_000);
    }
    // In 10 minutes: the burst and 20 a minute.
    expect(sent.length).toBeLessThanOrEqual(5 + 200 + 1);
    expect(sent.length).toBeGreaterThanOrEqual(5 + 200 - 1);
    // The rest go as the budget frees: every one, in order.
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(sent).toHaveLength(600);
    expect(sent.map((s) => s.payload.text)).toEqual(results.map((_, i) => `m${i}`));
    await Promise.all(results);
    // No more than 20 in any minute after the burst.
    for (let start = sent[5]?.at ?? 0; start < (sent.at(-1)?.at ?? 0); start += 60_000) {
      expect(sent.filter((s) => s.at >= start && s.at < start + 60_000).length).toBeLessThanOrEqual(
        21,
      );
    }
  });

  it('drops "typing…" first: it needs half the burst left over and an empty line', async () => {
    const b = budget();
    expect(await call(b, "sendChatAction", { chat_id: 1, action: "typing" })).toEqual({
      ok: true,
      result: true,
    });
    await call(b, "sendMessage", { chat_id: 1, text: "a" });
    // 3 left: an action needs 1 + 2 left over.
    expect(await call(b, "sendChatAction", { chat_id: 1 })).toEqual({ ok: true, result: true });
    // 2 left: dropped, answered as Telegram would have.
    expect(await call(b, "sendChatAction", { chat_id: 1 })).toEqual({
      ok: true,
      result: "skipped",
    });
    expect(counted).toEqual(["action:skipped"]);
    // A message still goes at once.
    await call(b, "sendMessage", { chat_id: 1, text: "b" });
    expect(sent.map((s) => s.method)).toEqual([
      "sendChatAction",
      "sendMessage",
      "sendChatAction",
      "sendMessage",
    ]);
  });

  it("skips drafts while messages wait, and sends them again once the line is clear", async () => {
    const b = budget();
    for (let i = 0; i < 6; i++) {
      void call(b, "sendMessage", { chat_id: 1, text: `m${i}` });
    }
    expect(b.waiting(1)).toBe(1);
    expect(await call(b, "sendMessageDraft", { chat_id: 1, text: "draft" })).toEqual({
      ok: true,
      result: "skipped",
    });
    await vi.advanceTimersByTimeAsync(3_000);
    expect(b.waiting(1)).toBe(0);
    // The line is clear but the bucket is not: a draft needs one token left over.
    await vi.advanceTimersByTimeAsync(6_000);
    expect(await call(b, "sendMessageDraft", { chat_id: 1, text: "draft 2" })).toEqual({
      ok: true,
      result: "draft 2",
    });
    expect(counted).toContain("draft:skipped");
  });

  it("merges waiting edits of the same message: only the latest goes, every caller gets it", async () => {
    const b = budget({}, 20, 1);
    void call(b, "sendMessage", { chat_id: 1, text: "first" });
    const edits = Array.from({ length: 10 }, (_, i) =>
      call(b, "editMessageText", { chat_id: 1, message_id: 7, text: `edit ${i}` }),
    );
    const other = call(b, "editMessageText", { chat_id: 1, message_id: 8, text: "other" });
    expect(b.waiting(1)).toBe(2);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(sent.map((s) => s.payload.text)).toEqual(["first", "edit 9", "other"]);
    for (const result of await Promise.all(edits)) {
      expect(result).toEqual({ ok: true, result: "edit 9" });
    }
    expect(await other).toEqual({ ok: true, result: "other" });
    expect(counted.filter((c) => c === "edit:coalesced")).toHaveLength(9);
    expect(counted.filter((c) => c === "edit:queued")).toHaveLength(2);
  });

  it("keeps the order of the line: an edit waits behind a message sent before it", async () => {
    const b = budget({}, 20, 1);
    void call(b, "sendMessage", { chat_id: 1, text: "a" });
    void call(b, "sendMessage", { chat_id: 1, text: "b" });
    void call(b, "editMessageText", { chat_id: 1, message_id: 1, text: "a2" });
    void call(b, "deleteMessage", { chat_id: 1, message_id: 1 });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent.map((s) => s.method)).toEqual([
      "sendMessage",
      "sendMessage",
      "editMessageText",
      "deleteMessage",
    ]);
  });

  it("keeps each chat's budget apart, and leaves calls without a chat and reads alone", async () => {
    const b = budget({}, 20, 1);
    await call(b, "sendMessage", { chat_id: 1, text: "a" });
    await call(b, "sendMessage", { chat_id: 2, text: "b" });
    await call(b, "getChat", { chat_id: 1 });
    await call(b, "answerCallbackQuery", { callback_query_id: "x" });
    expect(sent).toHaveLength(4);
    void call(b, "sendMessage", { chat_id: 1, text: "c" });
    expect(b.waiting(1)).toBe(1);
    expect(b.waiting(2)).toBe(0);
  });

  it("sends what waits at once when Telegram's flood wait holds it, to fail as held", async () => {
    let holding = false;
    const b = budget({ held: (method) => holding && method === "sendMessage" }, 20, 1);
    void call(b, "sendMessage", { chat_id: 1, text: "a" });
    const waiting = call(b, "sendMessage", { chat_id: 1, text: "b" });
    expect(b.waiting(1)).toBe(1);
    // A hold of the chat's messages for an hour: the waiting call goes out at once (the
    // switchboard then refuses it as held), and the bucket refills only after the hour.
    holding = true;
    b.pause("1", Date.now() + 3_600_000);
    await waiting;
    expect(b.waiting(1)).toBe(0);
    holding = false;
    const after = call(b, "sendMessage", { chat_id: 1, text: "c" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent.map((s) => s.payload.text)).toEqual(["a", "b"]);
    await vi.advanceTimersByTimeAsync(3_600_000);
    await after;
    expect(sent.map((s) => s.payload.text)).toEqual(["a", "b", "c"]);
  });

  it("empties the bucket on a hold of the chat's actions, without pausing its refill", async () => {
    const b = budget();
    b.pause("1");
    void call(b, "sendMessage", { chat_id: 1, text: "a" });
    expect(sent).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(sent).toHaveLength(1);
  });

  it("warns once when a chat stays over its budget, and says when it is back", async () => {
    const over: number[] = [];
    const recovered: number[] = [];
    const b = budget({
      events: {
        over: (_chat, forMs) => over.push(forMs),
        recovered: (_chat, forMs) => recovered.push(forMs),
      },
    });
    for (let i = 0; i < 120; i++) {
      void call(b, "sendMessage", { chat_id: 1, text: `m${i}` });
      await vi.advanceTimersByTimeAsync(1_000);
    }
    expect(over).toHaveLength(1);
    expect(over[0]).toBeGreaterThanOrEqual(OVER_BUDGET_WARN_MS);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(over).toHaveLength(1);
    expect(recovered).toHaveLength(1);
  });

  it("does not warn about a short burst", async () => {
    const over: number[] = [];
    const b = budget({ events: { over: (_chat, forMs) => over.push(forMs) } });
    for (let i = 0; i < 10; i++) {
      void call(b, "sendMessage", { chat_id: 1, text: `m${i}` });
    }
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(sent).toHaveLength(10);
    expect(over).toEqual([]);
  });

  it("passes a failure on to every caller of a merged edit", async () => {
    const b = new ChatBudget({ perMinute: 20, burst: 1 });
    let n = 0;
    const failing = (text: string) =>
      b.run(
        "editMessageText",
        { chat_id: 1, message_id: 1, text },
        async () => {
          n += 1;
          if (n > 1) {
            throw new Error("message is not modified");
          }
          return true;
        },
        () => true,
      );
    await failing("a");
    const both = [failing("b"), failing("c")].map((p) =>
      p.then(
        () => undefined,
        (e: Error) => e,
      ),
    );
    await vi.advanceTimersByTimeAsync(3_000);
    for (const result of both) {
      expect((await result)?.message).toBe("message is not modified");
    }
  });
});
