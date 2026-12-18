import { afterEach, describe, expect, it, vi } from "vitest";
import type { TgEntity } from "../shared/format.js";
import { Logger } from "../shared/telemetry/logger.js";
import type { LogRecord } from "../shared/telemetry/otlp.js";
import { PermissionRelay, PREVIEW_SHOWN } from "./permission-relay.js";
import type { CallbackPress, InlineKeyboard, SendOptions } from "./telegram.js";

const OWNER = 1001;
const STRANGER = 1003;

class FakeTelegram {
  readonly sent: { chatId: number; text: string; options: SendOptions; messageId: number }[] = [];
  readonly answered: { id: string; text?: string }[] = [];
  readonly removed: { chatId: number; messageId: number }[] = [];
  readonly calls: { method: string; params: Record<string, unknown> }[] = [];
  #next = 500;
  failSend = false;
  failEdit = false;

  async send(chatId: number, text: string, options: SendOptions = {}) {
    if (this.failSend) {
      throw new Error("Bad Request: chat not found");
    }
    const messageId = this.#next++;
    this.sent.push({ chatId, text, options, messageId });
    return [messageId];
  }

  async answerCallback(id: string, text?: string) {
    this.answered.push({ id, ...(text !== undefined && { text }) });
  }

  async removeButtons(chatId: number, messageId: number) {
    this.removed.push({ chatId, messageId });
  }

  async callApi(method: string, params: Record<string, unknown>) {
    if (this.failEdit) {
      throw new Error("Bad Request: message to edit not found");
    }
    this.calls.push({ method, params });
    return true;
  }

  /** The Allow and Deny callback data of the last question. */
  buttons(): { allow: string; deny: string; messageId: number } {
    const last = this.sent.at(-1);
    const keyboard = last?.options.replyMarkup as InlineKeyboard;
    const row = keyboard.inline_keyboard[0] ?? [];
    return {
      allow: row[0]?.callback_data as string,
      deny: row[1]?.callback_data as string,
      messageId: last?.messageId as number,
    };
  }
}

function press(id: string, from: number, messageId: number, data: string): CallbackPress {
  return {
    id,
    from: { id: from, first_name: `user${from}` },
    message: { message_id: messageId, chat: { id: OWNER } },
    data,
  };
}

/** The text under an entity of this type. */
function under(text: string, entities: TgEntity[], type: string): string | undefined {
  const entity = entities.find((e) => e.type === type);
  return entity === undefined
    ? undefined
    : text.slice(entity.offset, entity.offset + entity.length);
}

describe("PermissionRelay", () => {
  let relay: PermissionRelay;
  let telegram: FakeTelegram;
  let records: LogRecord[];
  let metrics: { asked: number; resolved: { outcome: string; seconds: number }[] };

  function make(options: { enabled?: boolean; timeoutMs?: number } = {}): PermissionRelay {
    telegram = new FakeTelegram();
    records = [];
    metrics = { asked: 0, resolved: [] };
    relay = new PermissionRelay({
      telegram,
      ownerId: OWNER,
      enabled: options.enabled ?? true,
      timeoutMs: options.timeoutMs ?? 60_000,
      log: () => {},
      events: new Logger({ level: "debug", sinks: [(record) => records.push(record)] }),
      metrics: {
        asked: () => metrics.asked++,
        resolved: (outcome, seconds) => metrics.resolved.push({ outcome, seconds }),
      },
    });
    return relay;
  }

  const ask = (preview = "git push origin main", sessionId = "s1") =>
    relay.handle(sessionId, "teleclaude (1234abcd)", { kind: "ask", tool: "Bash", preview });

  afterEach(() => {
    relay?.stopAll();
    vi.useRealTimers();
  });

  it("answers off when the bot's permission-relay is off, asking nobody", async () => {
    make({ enabled: false });
    expect(await ask()).toEqual({ kind: "off", reason: "permission-relay is off for this bot" });
    expect(telegram.sent).toEqual([]);
  });

  it("asks the owner, audibly, with Allow and Deny buttons and the input collapsed, as data", async () => {
    make();
    const outcome = await ask("rm -rf <b>build</b>");
    expect(outcome).toEqual({ kind: "asked", requestId: 1, timeoutMs: 60_000 });
    expect(telegram.sent).toHaveLength(1);
    const [question] = telegram.sent;
    expect(question?.chatId).toBe(OWNER);
    expect(question?.options.silent).toBeUndefined();
    expect(question?.text).toContain("🔐 teleclaude (1234abcd): Bash");
    // The input is data: in a collapsed quote as given, never parsed as markup.
    expect(
      under(question?.text ?? "", question?.options.entities ?? [], "expandable_blockquote"),
    ).toBe("rm -rf <b>build</b>");
    const { allow, deny } = telegram.buttons();
    expect(allow).toMatch(/^p:1:[A-Za-z0-9_-]{8}:y$/);
    expect(deny).toMatch(/^p:1:[A-Za-z0-9_-]{8}:n$/);
    expect(metrics.asked).toBe(1);
    const asked = records.find((r) => r.event === "permission.asked");
    expect(asked?.attributes).toMatchObject({ request_id: 1, tool: "Bash", preview_chars: 19 });
    // Never the input itself in the logs.
    expect(JSON.stringify(records)).not.toContain("build");
  });

  it("shortens a long input and names a subagent", async () => {
    make();
    await relay.handle("s1", "proj (1)", {
      kind: "ask",
      tool: "Write",
      preview: "x".repeat(PREVIEW_SHOWN + 500),
      agent: "Explore",
    });
    const [question] = telegram.sent;
    expect(question?.text).toContain("proj (1) (subagent Explore): Write");
    const shown =
      under(question?.text ?? "", question?.options.entities ?? [], "expandable_blockquote") ?? "";
    expect(shown).toHaveLength(PREVIEW_SHOWN);
    expect(shown.endsWith("…")).toBe(true);
  });

  it("takes the owner's Allow: the waiting hook hears it, the verdict replaces the question and the buttons go", async () => {
    make();
    await ask();
    const waiting = relay.handle("s1", "x", { kind: "wait", requestId: 1, waitMs: 20_000 });
    const { allow, messageId } = telegram.buttons();
    expect(await relay.onPress(press("c1", OWNER, messageId, allow))).toBe(true);
    expect(await waiting).toEqual({ kind: "state", requestId: 1, state: "allowed" });
    expect(telegram.answered).toEqual([{ id: "c1", text: "Allowed." }]);
    expect(telegram.calls).toHaveLength(1);
    const edit = telegram.calls[0];
    expect(edit?.method).toBe("editMessageText");
    expect(edit?.params).toMatchObject({
      chat_id: OWNER,
      message_id: messageId,
      reply_markup: { inline_keyboard: [] },
    });
    const text = String(edit?.params.text);
    expect(text.split("\n").slice(0, 2)).toEqual([
      "✅ Allowed from Telegram",
      "teleclaude (1234abcd): Bash",
    ]);
    expect(under(text, edit?.params.entities as TgEntity[], "expandable_blockquote")).toBe(
      "git push origin main",
    );
    expect(metrics.resolved).toEqual([{ outcome: "allowed", seconds: expect.any(Number) }]);
    expect(records.find((r) => r.event === "permission.resolved")?.attributes).toMatchObject({
      request_id: 1,
      outcome: "allowed",
    });
  });

  it("takes the owner's Deny", async () => {
    make();
    await ask();
    const { deny, messageId } = telegram.buttons();
    await relay.onPress(press("c1", OWNER, messageId, deny));
    expect(await relay.handle("s1", "x", { kind: "wait", requestId: 1, waitMs: 0 })).toEqual({
      kind: "state",
      requestId: 1,
      state: "denied",
    });
    expect(String(telegram.calls[0]?.params.text)).toMatch(/^❌ Denied from Telegram\n/);
  });

  it("refuses anyone but the owner, and keeps waiting", async () => {
    make();
    await ask();
    const { allow, messageId } = telegram.buttons();
    expect(await relay.onPress(press("c1", STRANGER, messageId, allow))).toBe(true);
    expect(telegram.answered).toEqual([
      { id: "c1", text: "Only the bot's owner can answer this." },
    ]);
    expect(telegram.calls).toEqual([]);
    expect(await relay.handle("s1", "x", { kind: "wait", requestId: 1, waitMs: 0 })).toMatchObject({
      state: "pending",
    });
  });

  it("answers a late press as already decided and changes nothing", async () => {
    make();
    await ask();
    const { allow, deny, messageId } = telegram.buttons();
    await relay.onPress(press("c1", OWNER, messageId, deny));
    await relay.onPress(press("c2", OWNER, messageId, allow));
    expect(telegram.answered.at(-1)).toEqual({ id: "c2", text: "Already decided." });
    expect(telegram.calls).toHaveLength(1);
    expect(await relay.handle("s1", "x", { kind: "wait", requestId: 1, waitMs: 0 })).toMatchObject({
      state: "denied",
    });
  });

  it("never lets a stale button decide another request (a different nonce, or another message)", async () => {
    make();
    await ask();
    const { allow, messageId } = telegram.buttons();
    const forged = allow.replace(/:[A-Za-z0-9_-]{8}:/, ":AAAAAAAA:");
    await relay.onPress(press("c1", OWNER, messageId, forged));
    expect(telegram.answered.at(-1)).toEqual({
      id: "c1",
      text: "This request is no longer pending.",
    });
    expect(telegram.removed).toEqual([{ chatId: OWNER, messageId }]);
    await relay.onPress(press("c2", OWNER, messageId + 1, allow));
    expect(telegram.answered.at(-1)).toEqual({
      id: "c2",
      text: "This request is no longer pending.",
    });
    expect(await relay.handle("s1", "x", { kind: "wait", requestId: 1, waitMs: 0 })).toMatchObject({
      state: "pending",
    });
    // Another kind of button is not the relay's.
    expect(await relay.onPress(press("c3", OWNER, messageId, "a:1:y"))).toBe(false);
  });

  it("times out by itself: the verdict says to answer in the app", async () => {
    vi.useFakeTimers();
    make({ timeoutMs: 10_000 });
    await ask();
    const waiting = relay.handle("s1", "x", { kind: "wait", requestId: 1, waitMs: 20_000 });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await waiting).toMatchObject({ state: "timed-out" });
    expect(String(telegram.calls[0]?.params.text)).toMatch(/^⌛ Timed out; answer in the app\n/);
    expect(telegram.calls[0]?.params.reply_markup).toEqual({ inline_keyboard: [] });
    expect(metrics.resolved[0]?.outcome).toBe("timed-out");
  });

  it("asks a sandbox's prompt with the relay off, as the owner's alone, and a timeout denies it", async () => {
    vi.useFakeTimers();
    make({ enabled: false, timeoutMs: 10_000 });
    const asked = await relay.handle(
      "s1",
      "playground-alice",
      { kind: "ask", tool: "Write", preview: "/work/a.txt" },
      { sandbox: true },
    );
    expect(asked).toMatchObject({ kind: "asked" });
    expect(telegram.sent[0]?.text).toContain("Only your answer counts");
    expect(telegram.sent[0]?.text).not.toContain("in the app");
    const waiting = relay.handle("s1", "x", { kind: "wait", requestId: 1, waitMs: 20_000 });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await waiting).toMatchObject({ state: "timed-out" });
    expect(String(telegram.calls[0]?.params.text)).toMatch(/^⌛ Timed out; denied\n/);
  });

  it("closes when the app answered first, and a press after that is too late", async () => {
    make();
    await ask();
    expect(
      await relay.handle("s1", "x", { kind: "close", requestId: 1, reason: "app" }),
    ).toMatchObject({ state: "closed" });
    expect(String(telegram.calls[0]?.params.text)).toMatch(/^Answered in the app\n/);
    const { allow, messageId } = telegram.buttons();
    await relay.onPress(press("c1", OWNER, messageId, allow));
    expect(telegram.answered.at(-1)).toEqual({ id: "c1", text: "Already decided." });
    expect(metrics.resolved[0]?.outcome).toBe("closed-app");
  });

  it("closes a session's requests when another session attaches or none is attached", async () => {
    make();
    await ask("one", "s1");
    await ask("two", "s2");
    relay.sessionChanged("s2");
    await vi.waitFor(() => expect(telegram.calls).toHaveLength(1));
    expect(String(telegram.calls[0]?.params.text)).toMatch(/^No longer waiting/);
    expect(await relay.handle("s1", "x", { kind: "wait", requestId: 1, waitMs: 0 })).toMatchObject({
      state: "closed",
    });
    expect(await relay.handle("s2", "x", { kind: "wait", requestId: 2, waitMs: 0 })).toMatchObject({
      state: "pending",
    });
    relay.sessionChanged(undefined);
    await vi.waitFor(() => expect(telegram.calls).toHaveLength(2));
  });

  it("knows a request only by the session that asked", async () => {
    make();
    await ask();
    expect(await relay.handle("other", "x", { kind: "wait", requestId: 1, waitMs: 0 })).toEqual({
      kind: "state",
      requestId: 1,
      state: "unknown",
    });
    expect(
      await relay.handle("other", "x", { kind: "close", requestId: 1, reason: "app" }),
    ).toMatchObject({ state: "unknown" });
    expect(telegram.calls).toEqual([]);
    expect(await relay.handle("s1", "x", { kind: "wait", requestId: 99, waitMs: 0 })).toMatchObject(
      { state: "unknown" },
    );
  });

  it("fails the ask when the owner can't be reached, and takes the buttons off when the edit fails", async () => {
    make();
    telegram.failSend = true;
    await expect(ask()).rejects.toThrow(/could not ask the owner/);
    telegram.failSend = false;
    await ask();
    telegram.failEdit = true;
    const { deny, messageId } = telegram.buttons();
    await relay.onPress(press("c1", OWNER, messageId, deny));
    expect(telegram.removed).toEqual([{ chatId: OWNER, messageId }]);
    expect(records.some((r) => r.event === "permission.failed" && r.level === "warn")).toBe(true);
  });
});
