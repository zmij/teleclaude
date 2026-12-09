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

  it("transfers attachment atomically, telling the previous session who took over", () => {
    registry.attach("session-a");
    const result = registry.attach("session-b");

    expect(result.effects).toEqual([
      {
        kind: "session",
        connection: A,
        event: { type: "detached", reason: "taken-over", by: "project-b" },
      },
      { kind: "session", connection: B, event: { type: "attached" } },
      { kind: "owner", notice: "attached", text: "Attached to project-b." },
    ]);
    expect(registry.status("session-a").attached).toBe(false);
    expect(registry.status("session-b").attached).toBe(true);
  });

  it("re-attaches only while nobody else is attached, and says it reconnected", () => {
    registry.attach("session-b");
    expect(registry.attach("session-a", { ifUnattached: true })).toEqual({
      ok: false,
      error: "taken",
      effects: [],
      attachedLabel: "project-b",
    });
    expect(registry.attached?.sessionId).toBe("session-b");

    registry.detach("session-b");
    expect(registry.attach("session-a", { ifUnattached: true })).toEqual({
      ok: true,
      effects: [
        { kind: "session", connection: A, event: { type: "attached" } },
        { kind: "owner", notice: "reattached", text: "Attached to project-a (reconnected)." },
      ],
    });
    // Already attached: still a no-op.
    expect(registry.attach("session-a", { ifUnattached: true })).toEqual({ ok: true, effects: [] });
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

  it("lets only the attached session send", () => {
    expect(registry.canSend("session-a")).toBe(false);
    registry.attach("session-a");
    expect(registry.canSend("session-a")).toBe(true);
    expect(registry.canSend("session-b")).toBe(false);
    expect(registry.canSend("session-x")).toBe(false);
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

  it("never has more than one session attached", () => {
    const sessions = ["session-a", "session-b", "session-a", "session-b", "session-a"];
    for (const session of sessions) {
      registry.attach(session);
      const attachedCount = ["session-a", "session-b"].filter(
        (s) => registry.status(s).attached,
      ).length;
      expect(attachedCount).toBe(1);
    }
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
