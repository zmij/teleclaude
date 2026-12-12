import { beforeEach, describe, expect, it } from "vitest";
import { Attachments, type Effect } from "./attachment.js";

// Connection ids for sessions A and B.
const A = 1;
const B = 2;

describe("Attachments", () => {
  let registry: Attachments;

  beforeEach(() => {
    registry = new Attachments();
    registry.register(A, "session-a", "project-a");
    registry.register(B, "session-b", "project-b");
  });

  it("starts with no session attached", () => {
    expect(registry.attached).toBeUndefined();
    expect(registry.status("session-a")).toEqual({ registered: true, attached: false });
  });

  it("attaches a session and tells it and the owner", () => {
    const result = registry.attach("session-a");

    expect(result).toEqual({
      ok: true,
      effects: [
        { kind: "session", connection: A, event: { type: "attached" } },
        { kind: "owner", notice: "attached", text: "Attached to project-a." },
      ],
    });
    expect(registry.attached?.sessionId).toBe("session-a");
    expect(registry.status("session-b")).toEqual({
      registered: true,
      attached: false,
      attachedLabel: "project-a",
    });
  });

  it("attaches a second session beside the first, which stays the front desk", () => {
    registry.attach("session-a", { at: 1000 });
    const result = registry.attach("session-b", { at: 2000 });

    expect(result.effects).toEqual([
      { kind: "session", connection: B, event: { type: "attached" } },
      {
        kind: "owner",
        notice: "attached",
        text: "Attached to project-b. project-a stays the front desk.",
      },
    ]);
    expect(registry.status("session-a").attached).toBe(true);
    expect(registry.status("session-b")).toEqual({
      registered: true,
      attached: true,
      attachedLabel: "project-a",
    });
    expect(registry.attached?.sessionId).toBe("session-a");
    expect(registry.attachedAll()).toEqual([
      { connection: A, sessionId: "session-a", label: "project-a", attachedAt: 1000 },
      { connection: B, sessionId: "session-b", label: "project-b", attachedAt: 2000 },
    ]);
  });

  it("re-attaches beside others, and says it reconnected", () => {
    registry.attach("session-b");
    expect(registry.attach("session-a", { ifUnattached: true })).toEqual({
      ok: true,
      effects: [
        { kind: "session", connection: A, event: { type: "attached" } },
        {
          kind: "owner",
          notice: "reattached",
          text: "Attached to project-a (reconnected). project-b stays the front desk.",
        },
      ],
    });
    expect(registry.attached?.sessionId).toBe("session-b");
    // Already attached: still a no-op.
    expect(registry.attach("session-a", { ifUnattached: true })).toEqual({ ok: true, effects: [] });
  });

  it("hands the front desk to the next oldest when it detaches or its connection closes", () => {
    registry.register(3, "session-c", "project-c");
    registry.attach("session-a");
    registry.attach("session-b");
    registry.attach("session-c");

    expect(registry.detach("session-a")).toEqual([
      { kind: "session", connection: A, event: { type: "detached", reason: "requested" } },
      {
        kind: "owner",
        notice: "detached",
        text: "Front desk is now project-b (project-a detached).",
      },
    ]);
    expect(registry.attached?.sessionId).toBe("session-b");
    // A session that is not the front desk leaves without a word about it.
    expect(registry.unregister(3)).toEqual([
      { kind: "owner", notice: "disconnected", text: "project-c disconnected." },
    ]);
    expect(registry.unregister(B)).toEqual([
      { kind: "owner", notice: "disconnected", text: "project-b disconnected." },
    ]);
    expect(registry.attached).toBeUndefined();
  });

  it("makes a session the front desk on purpose", () => {
    registry.attach("session-a");
    registry.attach("session-b");
    expect(registry.attach("session-b", { front: true })).toEqual({
      ok: true,
      effects: [
        { kind: "owner", notice: "front-desk", text: "Front desk is now project-b (taken over)." },
      ],
    });
    expect(registry.attachedAll().map((attached) => attached.sessionId)).toEqual([
      "session-b",
      "session-a",
    ]);

    registry.register(3, "session-c", "project-c");
    const result = registry.attach("session-c", { front: true });
    expect(result.effects.at(-1)).toEqual({
      kind: "owner",
      notice: "attached",
      text: "Attached to project-c. It is the front desk; 2 other session(s) attached.",
    });
    expect(registry.attached?.sessionId).toBe("session-c");
  });

  it("replaces a session on purpose, in its place in the order", () => {
    registry.attach("session-a");
    registry.attach("session-b");
    registry.register(3, "session-c", "project-c");
    const result = registry.attach("session-c", { replacing: "session-a" });

    expect(result.effects.slice(0, 2)).toEqual([
      {
        kind: "session",
        connection: A,
        event: { type: "detached", reason: "taken-over", by: "project-c" },
      },
      { kind: "session", connection: 3, event: { type: "attached" } },
    ]);
    expect(registry.attachedAll().map((attached) => attached.sessionId)).toEqual([
      "session-c",
      "session-b",
    ]);
    expect(registry.canSend("session-a")).toBe(false);
  });

  it("treats attaching an already attached session as a no-op", () => {
    registry.attach("session-a");
    expect(registry.attach("session-a")).toEqual({ ok: true, effects: [] });
  });

  it("refuses to attach an unregistered session", () => {
    expect(registry.attach("session-x")).toEqual({
      ok: false,
      error: "not-registered",
      effects: [],
    });
    expect(registry.attached).toBeUndefined();
  });

  it("lets only attached sessions send", () => {
    expect(registry.canSend("session-a")).toBe(false);
    registry.attach("session-a");
    expect(registry.canSend("session-a")).toBe(true);
    expect(registry.canSend("session-b")).toBe(false);
    expect(registry.canSend("session-x")).toBe(false);
    registry.attach("session-b");
    expect(registry.canSend("session-b")).toBe(true);
    expect(registry.attachedSession("session-b")?.connection).toBe(B);
  });

  it("ignores a detach request from a detached session", () => {
    registry.attach("session-a");
    expect(registry.detach("session-b")).toEqual([]);
    expect(registry.attached?.sessionId).toBe("session-a");
  });

  it("clears attachment when the attached session detaches", () => {
    registry.attach("session-a");
    expect(registry.detach("session-a")).toEqual([
      { kind: "session", connection: A, event: { type: "detached", reason: "requested" } },
      { kind: "owner", notice: "detached", text: "project-a detached." },
    ]);
    expect(registry.attached).toBeUndefined();
    expect(registry.canSend("session-a")).toBe(false);
  });

  it("clears attachment when the attached session's connection closes", () => {
    registry.attach("session-a");
    expect(registry.unregister(A)).toEqual([
      { kind: "owner", notice: "disconnected", text: "project-a disconnected." },
    ]);
    expect(registry.attached).toBeUndefined();
    expect(registry.status("session-a")).toEqual({ registered: false, attached: false });
  });

  it("keeps attachment when a detached session's connection closes", () => {
    registry.attach("session-a");
    expect(registry.unregister(B)).toEqual([]);
    expect(registry.attached?.sessionId).toBe("session-a");
  });

  it("does not restore attachment when a session reconnects", () => {
    registry.attach("session-a");
    registry.unregister(A);
    registry.register(3, "session-a", "project-a");

    expect(registry.attached).toBeUndefined();
    expect(registry.canSend("session-a")).toBe(false);
  });

  it("replaces an older connection of the same session without inheriting attachment", () => {
    registry.attach("session-a");
    const effects = registry.register(3, "session-a", "project-a");

    expect(effects).toEqual([
      { kind: "session", connection: A, event: { type: "detached", reason: "replaced" } },
      { kind: "owner", notice: "disconnected", text: "project-a disconnected." },
    ]);
    expect(registry.attached).toBeUndefined();
    expect(registry.size).toBe(2);
    // The replaced connection closing afterwards changes nothing.
    expect(registry.unregister(A)).toEqual([]);
    expect(registry.status("session-a")).toEqual({ registered: true, attached: false });
  });

  it("keeps the attach order however often sessions attach again", () => {
    const sessions = ["session-b", "session-a", "session-b", "session-a", "session-b"];
    for (const session of sessions) {
      registry.attach(session);
    }
    expect(registry.attachedAll().map((attached) => attached.sessionId)).toEqual([
      "session-b",
      "session-a",
    ]);
  });

  it("ignores unknown connections and rejects duplicate connection ids", () => {
    expect(registry.unregister(99)).toEqual([]);
    expect(() => registry.register(A, "session-c", "project-c")).toThrow();
  });

  it("counts registered connections", () => {
    expect(registry.size).toBe(2);
    registry.unregister(A);
    registry.unregister(B);
    expect(registry.size).toBe(0);
  });
});

describe("Attachments: choosing the front desk", () => {
  const C = 3;
  let registry: Attachments;
  const order = (): string[] => registry.attachedAll().map((attached) => attached.sessionId);
  const ownerTexts = (effects: readonly Effect[]): string[] =>
    effects.flatMap((effect) => (effect.kind === "owner" ? [effect.text] : []));

  beforeEach(() => {
    registry = new Attachments();
    registry.register(A, "session-a", "project-a");
    registry.register(B, "session-b", "project-b");
    registry.register(C, "session-c", "project-c");
  });

  it("keeps the oldest as the front desk when no session is capable", () => {
    registry.attach("session-a", { at: 1 });
    registry.attach("session-b", { at: 2 });
    expect(registry.attached?.sessionId).toBe("session-a");
    registry.detach("session-a");
    expect(registry.attached?.sessionId).toBe("session-b");
  });

  it("gives the role to a capable session attaching while a stand-in has it", () => {
    registry.attach("session-a", { at: 1 });
    const result = registry.attach("session-b", { at: 2, capable: true });
    expect(registry.attached?.sessionId).toBe("session-b");
    expect(ownerTexts(result.effects)).toEqual([
      "Attached to project-b.",
      "Front desk is now project-b (project-a was standing in).",
    ]);
    expect(result.effects.at(-1)).toMatchObject({ notice: "front-desk" });
    // A second capable session leaves it where it is.
    registry.attach("session-c", { at: 3, capable: true });
    expect(order()).toEqual(["session-b", "session-a", "session-c"]);
  });

  it("picks a capable session when the front desk leaves, before an older one that is not", () => {
    registry.attach("session-a", { at: 1, capable: true });
    registry.attach("session-b", { at: 2 });
    registry.attach("session-c", { at: 3, capable: true });
    const effects = registry.detach("session-a");
    expect(registry.attached?.sessionId).toBe("session-c");
    expect(ownerTexts(effects)).toEqual(["Front desk is now project-c (project-a detached)."]);
    const closed = registry.unregister(C);
    // No capable session left: the oldest stands in.
    expect(registry.attached?.sessionId).toBe("session-b");
    expect(ownerTexts(closed)).toEqual(["Front desk is now project-b (project-c disconnected)."]);
  });

  it("says there is no front desk when the last capable one leaves alone", () => {
    registry.attach("session-a", { capable: true });
    expect(ownerTexts(registry.detach("session-a"))).toEqual([
      "project-a detached. No front desk: no session is attached.",
    ]);
  });

  it("does not switch back when a former front desk returns", () => {
    registry.attach("session-a", { at: 1, capable: true });
    registry.attach("session-b", { at: 2, capable: true });
    registry.detach("session-a");
    expect(registry.attached?.sessionId).toBe("session-b");
    registry.attach("session-a", { at: 3, capable: true });
    expect(registry.attached?.sessionId).toBe("session-b");
    expect(order()).toEqual(["session-b", "session-a"]);
  });

  it("uses the picker among the capable sessions", () => {
    registry = new Attachments({
      pick: (candidates) => candidates.find((c) => c.label === "project-c")?.sessionId,
    });
    registry.register(A, "session-a", "project-a");
    registry.register(B, "session-b", "project-b");
    registry.register(C, "session-c", "project-c");
    registry.attach("session-a", { at: 1, capable: true });
    registry.attach("session-b", { at: 2, capable: true });
    registry.attach("session-c", { at: 3, capable: true });
    registry.detach("session-a");
    expect(registry.attached?.sessionId).toBe("session-c");
  });

  it("makes a session the front desk on the owner's choice", () => {
    registry.attach("session-a", { capable: true });
    registry.attach("session-b");
    const result = registry.makeFront("session-b");
    expect(result).toMatchObject({ ok: true, changed: true, previous: { sessionId: "session-a" } });
    expect(ownerTexts(result.effects)).toEqual([
      "Front desk is now project-b (chosen by the owner).",
    ]);
    expect(registry.attached?.sessionId).toBe("session-b");
    expect(registry.makeFront("session-b")).toEqual({ ok: true, changed: false, effects: [] });
    expect(registry.makeFront("session-c")).toEqual({
      ok: false,
      error: "not-attached",
      effects: [],
    });
  });

  it("re-picks when capability is declared or dropped", () => {
    registry.attach("session-a");
    registry.attach("session-b");
    expect(ownerTexts(registry.setCapable("session-b", true))).toEqual([
      "Front desk is now project-b (project-a was standing in).",
    ]);
    expect(registry.isCapable("session-b")).toBe(true);
    // Nothing changes when it is said again.
    expect(registry.setCapable("session-b", true)).toEqual([]);
    // No capable session to hand it to: it stays.
    expect(registry.setCapable("session-b", false)).toEqual([]);
    expect(registry.attached?.sessionId).toBe("session-b");
    registry.setCapable("session-a", true);
    registry.setCapable("session-b", true);
    // A capable session takes the role from a front desk that is not.
    expect(registry.attached?.sessionId).toBe("session-a");
    expect(ownerTexts(registry.setCapable("session-a", false))).toEqual([
      "Front desk is now project-b (project-a is no longer capable).",
    ]);
  });
});
