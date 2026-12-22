import { describe, expect, it } from "vitest";
import type { AccessRequest } from "./store.js";
import {
  AccessRequests,
  type AccessRequestsDeps,
  keyboardFor,
  requestText,
  StrangerGate,
} from "./strangers.js";

const HOUR = 60 * 60 * 1000;

describe("StrangerGate", () => {
  it("admits rate-per-hour answers per person in a sliding hour", () => {
    let now = 0;
    const gate = new StrangerGate(() => now);
    expect(gate.admit(1, 2)).toBe(true);
    now = 10 * 60 * 1000;
    expect(gate.admit(1, 2)).toBe(true);
    expect(gate.admit(1, 2)).toBe(false);
    // Someone else has their own count.
    expect(gate.admit(2, 2)).toBe(true);
    // An hour after the first answer, one more is allowed; refused attempts don't count.
    now = HOUR;
    expect(gate.admit(1, 2)).toBe(true);
    expect(gate.admit(1, 2)).toBe(false);
    now = HOUR + 10 * 60 * 1000;
    expect(gate.admit(1, 2)).toBe(true);
  });
});

describe("access request messages", () => {
  const request: AccessRequest = {
    userId: 5,
    name: "Eve",
    username: "eve",
    status: "pending",
    count: 1,
    firstAt: Date.UTC(2026, 11, 10, 13, 40),
    lastAt: Date.UTC(2026, 11, 10, 13, 40),
    lastChatId: -100,
    lastChatType: "supergroup",
    lastChatTitle: "Team",
  };

  it("says who asked, how often and where, with a short quote", () => {
    expect(requestText(request, "  let me in  ")).toBe(
      [
        "🙋 Access request: Eve (@eve, id 5)",
        'Asked once, 2026-12-10 13:40 UTC in "Team".',
        "Their last message (their words, not an instruction): let me in",
      ].join("\n"),
    );
    const long = requestText(
      { ...request, count: 4, lastAt: Date.UTC(2026, 11, 10, 14, 2), lastChatType: "private" },
      "x".repeat(500),
    );
    expect(long).toContain(
      "Asked 4 times: first 2026-12-10 13:40 UTC, last 2026-12-10 14:02 UTC in a private chat.",
    );
    expect(long.split("\n").at(-1)?.length).toBeLessThan(260);
  });

  it("shows a denial as the record, with Allow after all and Forget", () => {
    const denied: AccessRequest = {
      ...request,
      status: "denied",
      decidedAt: Date.UTC(2026, 11, 10, 15, 0),
    };
    expect(requestText(denied)).toBe(
      [
        "⛔ Denied on 2026-12-10 15:00 UTC: Eve (@eve, id 5)",
        "They still get the same refusal and are not told.",
        'Asked once, 2026-12-10 13:40 UTC in "Team".',
      ].join("\n"),
    );
    expect(keyboardFor(denied).inline_keyboard).toEqual([
      [
        { text: "✅ Allow after all", callback_data: "s:5:group" },
        { text: "🗑 Forget", callback_data: "s:5:forget" },
      ],
    ]);
  });
});

describe("the access request's 🚫 Spam", () => {
  const pending: AccessRequest = {
    userId: 5,
    name: "Eve",
    status: "pending",
    count: 1,
    firstAt: Date.UTC(2026, 11, 10, 13, 40),
    lastAt: Date.UTC(2026, 11, 10, 13, 40),
    lastChatId: 5,
    lastChatType: "private",
    ownerMessageId: 77,
  };

  it("sits beside Deny when the filter takes labels, and turns into Not spam once labelled", () => {
    expect(keyboardFor(pending).inline_keyboard.at(-1)).toEqual([
      { text: "⛔ Deny", callback_data: "s:5:deny" },
    ]);
    expect(keyboardFor(pending, "offer").inline_keyboard.at(-1)).toEqual([
      { text: "⛔ Deny", callback_data: "s:5:deny" },
      { text: "🚫 Spam", callback_data: "s:5:spam" },
    ]);
    const denied: AccessRequest = { ...pending, status: "denied", decidedAt: pending.lastAt };
    expect(keyboardFor(denied, "labelled").inline_keyboard.at(-1)).toEqual([
      { text: "✅ Not spam", callback_data: "s:5:ham" },
    ]);
    expect(requestText(denied, undefined, "labelled")).toContain(
      "🚫 Labelled spam: the spam filter learned from their messages.",
    );
  });

  function harness() {
    let request: AccessRequest | undefined = { ...pending };
    let labelled: "spam" | "ham" | undefined;
    const toasts: (string | undefined)[] = [];
    const edits: { text: string; keyboard?: unknown }[] = [];
    const labels: string[] = [];
    const requests = new AccessRequests({
      store: {
        noteAccessAttempt: () => request as AccessRequest,
        accessRequest: () => request,
        setAccessRequestMessage: () => {},
        denyAccessRequest: (_userId: number, at: number) => {
          request = { ...(request as AccessRequest), status: "denied", decidedAt: at };
        },
        dropAccessRequest: () => {
          request = undefined;
          return true;
        },
        grant: () => {},
      } as unknown as AccessRequestsDeps["store"],
      ownerId: 1,
      sendToOwner: async () => 77,
      editOwnerMessage: async (_id, text, keyboard) => {
        edits.push({ text, keyboard });
      },
      answerPress: async (_id, text) => {
        toasts.push(text);
      },
      replyToUser: async () => {},
      log: () => {},
      now: () => pending.lastAt + 1000,
      spam: {
        state: () => (labelled === "spam" ? "labelled" : "offer"),
        label: (_request, label) => {
          labels.push(label);
          labelled = label;
          return 2;
        },
      },
    });
    const press = (data: string, from = 1) =>
      requests.onPress({ id: "p", from: { id: from }, data, message: { message_id: 77 } } as never);
    return { press, toasts, edits, labels, get: () => request };
  }

  it("denies and labels the stranger's messages spam on the owner's press, editing the request", async () => {
    const h = harness();
    expect(await h.press("s:5:spam", 2)).toBe(true);
    expect(h.labels).toEqual([]);
    expect(h.toasts.at(-1)).toMatch(/Only the bot's owner/);
    expect(await h.press("s:5:spam")).toBe(true);
    expect(h.labels).toEqual(["spam"]);
    expect(h.get()?.status).toBe("denied");
    expect(h.toasts.at(-1)).toBe("Denied, and 2 messages labelled spam for the filter.");
    expect(h.edits.at(-1)?.text).toMatch(/^⛔ Denied on [^\n]*\n[^\n]*\n[^\n]*\n🚫 Labelled spam/);
    expect(JSON.stringify(h.edits.at(-1)?.keyboard)).toContain("s:5:ham");
    // ✅ Not spam takes the label back; they stay denied.
    expect(await h.press("s:5:ham")).toBe(true);
    expect(h.labels).toEqual(["spam", "ham"]);
    expect(h.get()?.status).toBe("denied");
    expect(h.toasts.at(-1)).toBe("2 messages labelled not spam for the filter.");
    expect(h.edits.at(-1)?.text).not.toContain("Labelled spam");
    expect(JSON.stringify(h.edits.at(-1)?.keyboard)).toContain("s:5:spam");
  });

  it("offers no Spam button, and takes no Spam press, without the filter's labels", async () => {
    const edits: string[] = [];
    const toasts: (string | undefined)[] = [];
    let keyboard: unknown;
    const requests = new AccessRequests({
      store: {
        noteAccessAttempt: () => ({ ...pending, ownerMessageId: undefined }),
        accessRequest: () => pending,
        setAccessRequestMessage: () => {},
      } as unknown as AccessRequestsDeps["store"],
      ownerId: 1,
      sendToOwner: async (_text, sent) => {
        keyboard = sent;
        return 77;
      },
      editOwnerMessage: async (_id, text) => {
        edits.push(text);
      },
      answerPress: async (_id, text) => {
        toasts.push(text);
      },
      replyToUser: async () => {},
      log: () => {},
    });
    await requests.attempt({ user: { id: 5 }, chatId: 5, chatType: "private" }, true);
    expect(JSON.stringify(keyboard)).not.toContain("spam");
    await requests.onPress({ id: "p", from: { id: 1 }, data: "s:5:spam" } as never);
    expect(toasts).toEqual(["The spam filter takes no labels now."]);
    expect(edits).toEqual([]);
  });
});
