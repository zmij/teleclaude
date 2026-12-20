import { describe, expect, it } from "vitest";
import type { HarnessSession } from "./harness/events.js";
import { type OwnerRef, SessionInput } from "./input.js";

function session(): HarnessSession & { sent: string[] } {
  const sent: string[] = [];
  return {
    sent,
    send: (text) => sent.push(text),
    interrupt: () => {},
    answer: () => {},
    listCommands: () => {},
    setModel: () => {},
  };
}

const ref = (messageId: number): OwnerRef => ({ chatId: 1, messageId });

describe("SessionInput", () => {
  it("hands out prompts in order and keeps the unseen ones for the next process", () => {
    let saves = 0;
    const input = new SessionInput({ changed: () => saves++, log: () => {}, debug: () => {} });
    input.add({ text: "one", live: true });
    input.add({ text: "two", live: true });
    const s = session();
    const first = input.next(() => {});
    input.newTurn(s, first?.text ?? "");
    const second = input.next(() => {});
    input.intoTurn(s, second?.text ?? "");
    expect(s.sent).toEqual(["one", "two"]);
    expect(input.unseen).toBe(1);
    expect(input.saved()).toEqual(["two"]);
    input.taken("one");
    expect(input.unseen).toBe(1);
    input.requeueUnseen();
    expect(input.unseen).toBe(0);
    expect(input.head).toEqual({ text: "two", live: true });
    expect(saves).toBeGreaterThan(0);
  });

  it("asks the switchboard about a marked prompt and drops a cancelled album", async () => {
    const held: OwnerRef[] = [];
    let again = 0;
    const input = new SessionInput({
      hold: async (r) => {
        held.push(r);
      },
      release: async () => [],
      changed: () => {},
      log: () => {},
      debug: () => {},
    });
    const a = { text: "a", ref: ref(1), group: "g" };
    const b = { text: "b", ref: ref(2), group: "g" };
    input.add(a);
    expect(input.mark(a)).toBe(true);
    input.add(b);
    expect(input.mark(b)).toBe(false);
    expect(held).toEqual([ref(1)]);
    expect(input.next(() => again++)).toBeUndefined();
    expect(input.releasing).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(again).toBe(1);
    expect(input.length).toBe(0);
    expect(input.releasing).toBe(false);
  });

  it("keeps the ids of marked prompts only, and restores them marked", () => {
    const input = new SessionInput({
      hold: async () => {},
      changed: () => {},
      log: () => {},
      debug: () => {},
    });
    input.add({ text: "plain", ref: ref(1) });
    const marked = { text: "marked", ref: ref(2) };
    input.add(marked);
    input.mark(marked);
    const saved = input.saved();
    expect(saved).toEqual(["plain", { text: "marked", ref: ref(2) }]);
    const again = new SessionInput({ changed: () => {}, log: () => {}, debug: () => {} });
    again.restore(saved);
    expect(again.length).toBe(2);
    expect(again.saved()).toEqual(saved);
  });

  it("takes out and edits a waiting prompt by its message", () => {
    const input = new SessionInput({ changed: () => {}, log: () => {}, debug: () => {} });
    input.add({ text: "x", ref: ref(5), group: "g" });
    input.add({ text: "y", ref: ref(6), group: "g" });
    input.add({ text: "z", ref: ref(7) });
    expect(input.edit((r) => r.messageId === 7, "z2")).toBe(true);
    expect(input.takeOut((r) => r.messageId === 6)?.map((p) => p.text)).toEqual(["x", "y"]);
    expect(input.head?.text).toBe("z2");
    expect(input.takeOut((r) => r.messageId === 99)).toBeUndefined();
  });
});
