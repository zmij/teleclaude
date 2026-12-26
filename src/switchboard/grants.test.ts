import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TgEntity } from "../shared/format.js";
import type { GrantsConfig } from "../shared/grants.js";
import type { WorkAttribution } from "../shared/session-trust.js";
import { type GrantCall, GrantGate } from "./grants.js";
import { MessageStore } from "./store.js";
import type { CallbackPress, InlineKeyboard, SendOptions } from "./telegram.js";

const OWNER = 1001;
const ANN = 2002;
const STRANGER = 3003;

class FakeTelegram {
  readonly sent: { chatId: number; text: string; options: SendOptions; messageId: number }[] = [];
  readonly answered: { id: string; text?: string }[] = [];
  readonly removed: { chatId: number; messageId: number }[] = [];
  readonly calls: { method: string; params: Record<string, unknown> }[] = [];
  #next = 500;
  failSend = false;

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
    this.calls.push({ method, params });
    return true;
  }

  /** The last prompt's buttons, by their text, and its message. */
  last(): { buttons: { text: string; data: string }[]; messageId: number; text: string } {
    const last = this.sent.at(-1);
    const keyboard = last?.options.replyMarkup as InlineKeyboard;
    return {
      buttons: keyboard.inline_keyboard.flat().map((button) => ({
        text: button.text,
        data: (button as { callback_data: string }).callback_data,
      })),
      messageId: last?.messageId as number,
      text: last?.text as string,
    };
  }

  button(prefix: string): string {
    const found = this.last().buttons.find((button) => button.text.startsWith(prefix));
    return found?.data as string;
  }
}

function press(from: number, messageId: number, data: string): CallbackPress {
  return {
    id: `cb-${from}-${data}`,
    from: { id: from },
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

const ann: WorkAttribution = { kind: "person", id: ANN, access: "dm" };

describe("GrantGate", () => {
  let dir: string;
  let store: MessageStore;
  let telegram: FakeTelegram;
  let config: GrantsConfig | undefined;
  let gate: GrantGate;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "teleclaude-grants-"));
    store = MessageStore.open(path.join(dir, "bot.sqlite"));
    telegram = new FakeTelegram();
    config = undefined;
    gate = new GrantGate({
      telegram,
      ownerId: OWNER,
      store: store.permissionGrants,
      config: () => config,
      person: (userId) => (userId === ANN ? { name: "Ann Smith", username: "ann" } : undefined),
      log: () => {},
      now: () => 1_000,
    });
  });

  afterEach(async () => {
    vi.useRealTimers();
    gate.stopAll();
    store.close();
    await rm(dir, { recursive: true, force: true });
  });

  const call = (
    overrides: { [K in keyof GrantCall]?: GrantCall[K] | undefined } = {},
  ): GrantCall => {
    const made: GrantCall = {
      capability: "images.generate",
      attribution: ann,
      source: { kind: "session", name: "artist", roles: ["artist"] },
      role: "artist",
      ask: {
        what: "🎨 Image",
        details: ["1024x1024", "1 image"],
        preview: "A watercolour of the harbour at dawn",
      },
      threadId: 7,
    };
    for (const [key, value] of Object.entries(overrides)) {
      if (value === undefined) delete (made as unknown as Record<string, unknown>)[key];
      else (made as unknown as Record<string, unknown>)[key] = value;
    }
    return made;
  };

  /** Starts a check and waits for its prompt. */
  async function asked(overrides: Partial<GrantCall> = {}) {
    const before = telegram.sent.length;
    const verdict = gate.check(call(overrides));
    await vi.waitFor(() => expect(telegram.sent.length).toBe(before + 1));
    return { verdict };
  }

  it("asks the owner, naming the person, the session and role, and the request as data", async () => {
    const { verdict } = await asked();
    const sent = telegram.sent[0];
    expect(sent?.chatId).toBe(OWNER);
    expect(sent?.options.threadId).toBe(7);
    expect(sent?.text).toContain("🎨 Image for Ann Smith (@ann, 2002); DM access");
    expect(sent?.text).toContain(
      "Session artist (role artist), holds artist · 1024x1024 · 1 image",
    );
    expect(sent?.text).toContain("Capability: images.generate");
    const entities = sent?.options.entities ?? [];
    expect(under(sent?.text ?? "", entities, "expandable_blockquote")).toBe(
      "A watercolour of the harbour at dawn",
    );
    expect(telegram.last().buttons.map((button) => button.text)).toEqual([
      "✅ Allow once",
      "♾ Allow always for Ann",
      "❌ Deny",
      "⛔ Deny always for Ann",
    ]);
    expect(await gate.onPress(press(OWNER, telegram.last().messageId, telegram.button("✅")))).toBe(
      true,
    );
    expect(await verdict).toMatchObject({ outcome: "allowed", reason: "allowed-once" });
    // Once leaves no record: the next call asks again.
    expect(store.permissionGrants.list()).toEqual([]);
    expect(telegram.calls.at(-1)?.params.text).toContain("✅ Allowed once");
    expect(telegram.calls.at(-1)?.params.reply_markup).toEqual({ inline_keyboard: [] });
  });

  it("names a sandbox session and whose it is, and keeps an always grant to its creator", async () => {
    const creator: WorkAttribution = { kind: "person", id: ANN, access: "dm", creator: true };
    const verdict = gate.check(
      call({
        attribution: creator,
        role: undefined,
        sandbox: "playground",
        sandboxCreator: ANN,
        source: { kind: "session", name: "ann-games", roles: [] },
      }),
    );
    await vi.waitFor(() => expect(telegram.sent).toHaveLength(1));
    const text = telegram.last().text;
    expect(text).toContain("🎨 Image for Ann Smith (@ann, 2002); creator, DM access");
    expect(text).toContain(
      "Sandbox session ann-games, sandbox playground of Ann Smith (@ann, 2002) · 1024x1024",
    );
    await gate.onPress(press(OWNER, telegram.last().messageId, telegram.button("♾")));
    expect(await verdict).toMatchObject({ outcome: "allowed", reason: "allowed-always" });
    // Kept for Ann, not for the owner: an owner's own call still asks.
    expect(store.permissionGrants.list()).toMatchObject([
      { subject: { kind: "person", id: ANN }, verdict: "allow" },
    ]);
    const owners = gate.check(
      call({ attribution: { kind: "person", id: OWNER, access: "owner" } }),
    );
    await vi.waitFor(() => expect(telegram.sent).toHaveLength(2));
    gate.stopAll();
    expect(await owners).toMatchObject({ reason: "stopped" });
    // A shared (per-profile) sandbox names no one creator.
    void gate.check(
      call({
        attribution: { kind: "person", id: STRANGER, access: "group" },
        sandbox: "solo",
        source: { kind: "session", name: "s", roles: [] },
      }),
    );
    await vi.waitFor(() => expect(telegram.sent).toHaveLength(3));
    expect(telegram.last().text).toContain(
      "Sandbox session s (role artist), sandbox solo (shared by its creators)",
    );
  });

  it("records the prompt and its verdict in the bot's history", async () => {
    gate.stopAll();
    gate = new GrantGate({
      telegram,
      ownerId: OWNER,
      store: store.permissionGrants,
      config: () => config,
      log: () => {},
      now: () => 1_000,
      recordSent: (sent) => store.recordSent({ chatId: OWNER, ...sent, by: "switchboard" }),
      recordEdit: (messageId, text) => {
        const own = store.ownMessage(OWNER, { messageId });
        if (own !== undefined) {
          store.recordEdit(own, text, "switchboard");
        }
      },
    });
    const { verdict } = await asked();
    const { messageId, text } = telegram.last();
    const recorded = store.ownMessage(OWNER, { messageId });
    expect(recorded).toMatchObject({ text, threadId: 7 });
    await gate.onPress(press(OWNER, messageId, telegram.button("❌")));
    expect(await verdict).toMatchObject({ outcome: "denied" });
    const edited = store.ownMessage(OWNER, { messageId });
    expect(edited?.text).toContain("❌ Denied");
    expect(store.editsOf(edited?.row ?? 0)).toMatchObject([
      { by: "switchboard", oldText: text, newText: edited?.text },
    ]);
  });

  it("shortens a long request in the prompt, as the permission relay does", async () => {
    await asked({ ask: { what: "🎨 Image", preview: "x".repeat(1000) } });
    const sent = telegram.sent[0];
    const quoted = under(sent?.text ?? "", sent?.options.entities ?? [], "expandable_blockquote");
    expect(quoted?.length).toBe(400);
    expect(quoted?.endsWith("…")).toBe(true);
  });

  it("keeps Allow always and Deny always for the person, and stops asking", async () => {
    let { verdict } = await asked();
    await gate.onPress(press(OWNER, telegram.last().messageId, telegram.button("♾")));
    expect(await verdict).toMatchObject({ outcome: "allowed", reason: "allowed-always" });
    expect(store.permissionGrants.list()).toMatchObject([
      {
        subject: { kind: "person", id: ANN },
        capability: "images.generate",
        verdict: "allow",
        givenAt: 1_000,
        source: { kind: "session", name: "artist" },
      },
    ]);
    // The same person from an app: the grant covers it, with no prompt.
    expect(
      await gate.check(call({ source: { kind: "app", id: "board", title: "Board" } })),
    ).toMatchObject({ outcome: "allowed", reason: "grant" });
    expect(telegram.sent).toHaveLength(1);

    // Another person is asked; Deny always for them.
    const bob: WorkAttribution = { kind: "person", id: 4004, access: "group" };
    ({ verdict } = await asked({ attribution: bob }));
    await gate.onPress(press(OWNER, telegram.last().messageId, telegram.button("⛔")));
    expect(await verdict).toMatchObject({ outcome: "denied", reason: "denied-always" });
    expect(await gate.check(call({ attribution: bob }))).toMatchObject({
      outcome: "denied",
      reason: "denial",
    });
    expect(telegram.sent).toHaveLength(2);
  });

  it("denies a peer bot's work with no prompt", async () => {
    expect(
      await gate.check(call({ attribution: { kind: "trigger", trigger: "peer-bot" } })),
    ).toMatchObject({ outcome: "denied", reason: "peer-bot" });
    expect(telegram.sent).toEqual([]);
  });

  it("prompts for the owner's own calls too, and for a terminal's (the owner's)", async () => {
    const { verdict } = await asked({
      attribution: { kind: "person", id: OWNER, access: "owner" },
    });
    expect(telegram.last().text).toContain("for you (1001)");
    expect(telegram.last().buttons.map((button) => button.text)).toContain(
      "♾ Allow always for you",
    );
    await gate.onPress(press(OWNER, telegram.last().messageId, telegram.button("♾")));
    expect(await verdict).toMatchObject({ outcome: "allowed" });
    // A session's own terminal acts as the owner: the owner's grant covers it.
    expect(await gate.check(call({ attribution: { kind: "unknown" } }))).toMatchObject({
      outcome: "allowed",
      reason: "grant",
    });
  });

  it("keys a timer's and a watch's grants on them, not on the person", async () => {
    const timer: WorkAttribution = { kind: "person", id: ANN, access: "dm", timer: "tm-ab" };
    let { verdict } = await asked({ attribution: timer });
    expect(telegram.last().text).toContain("for timer tm-ab, set for Ann Smith (@ann, 2002)");
    expect(telegram.last().buttons.map((button) => button.text)).toContain(
      "♾ Allow always for this timer",
    );
    await gate.onPress(press(OWNER, telegram.last().messageId, telegram.button("♾")));
    expect(await verdict).toMatchObject({ outcome: "allowed", reason: "allowed-always" });
    expect(store.permissionGrants.list()[0]?.subject).toEqual({
      kind: "timer",
      timer: "tm-ab",
      person: ANN,
    });
    // Ann herself is still asked.
    ({ verdict } = await asked());
    await gate.onPress(press(OWNER, telegram.last().messageId, telegram.button("❌")));
    expect(await verdict).toMatchObject({ outcome: "denied", reason: "denied-once" });

    ({ verdict } = await asked({
      attribution: { kind: "trigger", trigger: "github-webhook", watch: "github:o/r" },
    }));
    expect(telegram.last().text).toContain("for watch github:o/r");
    await gate.onPress(press(OWNER, telegram.last().messageId, telegram.button("⛔")));
    expect(await verdict).toMatchObject({ outcome: "denied", reason: "denied-always" });
    expect(
      await gate.check(
        call({ attribution: { kind: "trigger", trigger: "github-poll", watch: "github:o/r" } }),
      ),
    ).toMatchObject({ outcome: "denied", reason: "denial" });
  });

  it("offers only once for work with nobody to key a grant on", async () => {
    const { verdict } = await asked({
      attribution: { kind: "trigger", trigger: "telegram-event" },
    });
    expect(telegram.last().buttons.map((button) => button.text)).toEqual([
      "✅ Allow once",
      "❌ Deny",
    ]);
    // A forged "always" press is refused.
    const always = telegram.button("✅").replace(/:o$/, ":a");
    await gate.onPress(press(OWNER, telegram.last().messageId, always));
    expect(telegram.answered.at(-1)?.text).toBe("This request can only be allowed or denied once.");
    await gate.onPress(press(OWNER, telegram.last().messageId, telegram.button("✅")));
    expect(await verdict).toMatchObject({ outcome: "allowed", reason: "allowed-once" });
    expect(store.permissionGrants.list()).toEqual([]);
  });

  it("allows by the config's grants, but a stored denial wins", async () => {
    config = new Map([
      ["images.generate", [{ people: ["creator"] }, { role: "artist" }, { sandbox: "helpers" }]],
    ]);
    expect(await gate.check(call())).toMatchObject({ outcome: "allowed", reason: "config" });
    expect(
      await gate.check(
        call({
          role: undefined,
          attribution: { kind: "person", id: 5, access: "stranger", creator: true },
        }),
      ),
    ).toMatchObject({ outcome: "allowed", reason: "config" });
    expect(await gate.check(call({ role: undefined, sandbox: "helpers" }))).toMatchObject({
      outcome: "allowed",
      reason: "config",
    });
    expect(telegram.sent).toEqual([]);
    store.permissionGrants.put({
      subject: { kind: "person", id: ANN },
      capability: "images.generate",
      verdict: "deny",
      givenAt: 1,
      source: { kind: "session", name: "artist" },
    });
    expect(await gate.check(call())).toMatchObject({ outcome: "denied", reason: "denial" });
  });

  it("counts only the owner's press, and never a stale or forged one", async () => {
    const { verdict } = await asked();
    const { messageId } = telegram.last();
    const allow = telegram.button("✅");
    await gate.onPress(press(STRANGER, messageId, allow));
    expect(telegram.answered.at(-1)?.text).toBe("Only the bot's owner can answer this.");
    // Another nonce: a stale button never decides this request.
    const forged = allow.replace(/^(gr:\d+:)[^:]+/, "$1AAAAAAAA");
    await gate.onPress(press(OWNER, messageId, forged));
    expect(telegram.answered.at(-1)?.text).toBe("This request is no longer pending.");
    expect(telegram.removed).toEqual([{ chatId: OWNER, messageId }]);
    // On another message.
    await gate.onPress(press(OWNER, messageId + 1, allow));
    expect(telegram.answered.at(-1)?.text).toBe("This request is no longer pending.");
    expect(await gate.onPress({ id: "x", from: { id: OWNER }, data: "p:1:abcdefgh:y" })).toBe(
      false,
    );
    expect(gate.pending).toBe(1);
    await gate.onPress(press(OWNER, messageId, telegram.button("❌")));
    expect(await verdict).toMatchObject({ outcome: "denied", reason: "denied-once" });
    // Decided: a later press is no longer pending.
    await gate.onPress(press(OWNER, messageId, allow));
    expect(telegram.answered.at(-1)?.text).toBe("This request is no longer pending.");
  });

  it("times out as a soft deny: nothing stored, and the next call asks again", async () => {
    vi.useFakeTimers();
    const verdict = gate.check(call({ timeoutMs: 5 * 60_000 }));
    await vi.advanceTimersByTimeAsync(0);
    expect(telegram.sent).toHaveLength(1);
    expect(telegram.sent[0]?.text).toContain("Waits 5 min");
    await vi.advanceTimersByTimeAsync(5 * 60_000 - 1);
    expect(gate.pending).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await verdict).toMatchObject({ outcome: "timed-out", reason: "timeout" });
    expect(telegram.calls.at(-1)?.params.text).toContain("⌛ Timed out");
    expect(store.permissionGrants.list()).toEqual([]);
    const again = gate.check(call());
    await vi.advanceTimersByTimeAsync(0);
    expect(telegram.sent).toHaveLength(2);
    // The default wait is five minutes.
    expect(telegram.sent[1]?.text).toContain("Waits 5 min");
    gate.stopAll();
    expect(await again).toMatchObject({ outcome: "denied", reason: "stopped" });
  });

  it("refuses an unknown capability and says when the owner can't be asked", async () => {
    expect(await gate.check(call({ capability: "video.generate" }))).toMatchObject({
      outcome: "denied",
      reason: "unknown-capability",
    });
    telegram.failSend = true;
    expect(await gate.check(call())).toMatchObject({ outcome: "denied", reason: "failed" });
  });
});
