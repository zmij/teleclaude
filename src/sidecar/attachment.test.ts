import { beforeEach, describe, expect, it } from "vitest";
import { Attachments } from "./attachment.js";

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
        text: "project-a detached. project-b is now the front desk.",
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
      effects: [{ kind: "owner", notice: "attached", text: "project-b is now the front desk." }],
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
