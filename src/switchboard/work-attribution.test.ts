import { describe, expect, it } from "vitest";
import type { MessagePayload, SessionEvent } from "../shared/protocol.js";
import { type PeopleLookup, workStartOf } from "./work-attribution.js";

const OWNER = 100;
const CREATOR = 200;
const people: PeopleLookup = {
  ownerId: OWNER,
  accessOf: (id) => (id === 300 ? "dm" : id === 400 ? "both" : "none"),
  isCreator: (id) => id === CREATOR,
};

const payload = (from: MessagePayload["from"]): MessagePayload => ({
  text: "hi",
  chat: { id: -1, type: "supergroup" },
  from,
});

describe("what starts a session's work", () => {
  it("attributes a message to the person who wrote it, with their access now", () => {
    expect(workStartOf({ type: "message", ...payload({ id: OWNER }) }, people)).toEqual({
      start: { kind: "person", id: OWNER, access: "owner" },
    });
    // The switchboard's lookup wins over what the event says.
    expect(
      workStartOf({ type: "message", ...payload({ id: 300, access: "group" }) }, people),
    ).toEqual({ start: { kind: "person", id: 300, access: "dm" } });
    expect(workStartOf({ type: "message", ...payload({ id: CREATOR }) }, people)).toEqual({
      start: { kind: "person", id: CREATOR, access: "stranger", creator: true },
    });
    // Without a lookup, the event's word; no access is a stranger's.
    expect(
      workStartOf(
        { type: "message", ...payload({ id: 400, access: "group" }) },
        { ownerId: OWNER, isCreator: () => false },
      ),
    ).toEqual({ start: { kind: "person", id: 400, access: "group" } });
    expect(workStartOf({ type: "message", ...payload({ id: 999, peer: true }) }, people)).toEqual({
      start: { kind: "trigger", trigger: "peer-bot" },
    });
  });

  it("takes held messages as a whole: the latest is the instruction", () => {
    const event: SessionEvent = {
      type: "held-messages",
      messages: [payload({ id: 300 }), payload({ id: OWNER })],
    };
    expect(workStartOf(event, people)?.start).toEqual({
      kind: "person",
      id: OWNER,
      access: "owner",
    });
  });

  it("inherits a session message's attribution, its sender the requester unless it answers", () => {
    const base = {
      type: "session-message" as const,
      from: { identity: "id-dev", name: "dev" },
      text: "draw",
      sentAt: 1,
    };
    expect(
      workStartOf({ ...base, attribution: { kind: "person", id: OWNER, access: "owner" } }, people),
    ).toEqual({ start: { kind: "person", id: OWNER, access: "owner" }, requester: "id-dev" });
    // From before attributions: unknown, never trusted.
    expect(workStartOf(base, people)).toEqual({ start: { kind: "unknown" }, requester: "id-dev" });
    // An answer works for whom it carries; replies to the session's posts stay where they went.
    const dm = { kind: "person" as const, id: 300, access: "dm" as const };
    expect(workStartOf({ ...base, attribution: dm, answers: true }, people)).toEqual({
      start: dm,
      keepRequester: true,
    });
    expect(workStartOf({ ...base, attribution: dm, replyTo: "mc-1" }, people)).toEqual({
      start: dm,
      keepRequester: true,
    });
    expect(
      workStartOf({ ...base, collected: { role: "critic", line: "1 of 1 answered." } }, people),
    ).toBeUndefined();
  });

  it("names the non-human triggers", () => {
    const github = (via?: "webhook" | "poll"): SessionEvent => ({
      type: "watch-event",
      watch: { source: "github", target: "a/b", route: "agent" },
      event: {
        source: "github",
        repo: "a/b",
        kind: "release",
        action: "published",
        number: 1,
        title: "v1",
        state: "published",
        labels: [],
        url: "https://example.invalid",
        at: 1,
        ...(via !== undefined && { via }),
      },
    });
    const kind = (event: SessionEvent) => workStartOf(event, people)?.start;
    expect(kind(github("webhook"))).toEqual({ kind: "trigger", trigger: "github-webhook" });
    expect(kind(github("poll"))).toEqual({ kind: "trigger", trigger: "github-poll" });
    expect(kind(github())).toEqual({ kind: "trigger", trigger: "github-poll" });
    expect(
      kind({
        type: "watch-event",
        watch: { source: "feeds", target: "news", route: "agent" },
        event: { source: "feeds", target: "news", at: 1, summary: "x" },
      }),
    ).toEqual({ kind: "trigger", trigger: "event-source" });
    expect(kind({ type: "watch-backlog", events: [], count: 0 })).toEqual({
      kind: "trigger",
      trigger: "watch-backlog",
    });
    expect(
      kind({
        type: "topic-watch-event",
        chatId: -1,
        threadId: 2,
        event: "topic-closed",
        at: 1,
      }),
    ).toEqual({ kind: "trigger", trigger: "telegram-event" });
    expect(
      kind({
        type: "topic-watch-event",
        chatId: -1,
        threadId: 2,
        event: "topic-closed",
        at: 1,
        by: { id: 300 },
      }),
    ).toEqual({ kind: "person", id: 300, access: "dm" });
  });

  it("attributes presses, votes and requests to the person, and leaves notices alone", () => {
    expect(
      workStartOf(
        {
          type: "button-press",
          chatId: 1,
          messageId: 2,
          text: "Go",
          label: "go",
          user: { id: OWNER },
        },
        people,
      )?.start,
    ).toEqual({ kind: "person", id: OWNER, access: "owner" });
    expect(workStartOf({ type: "attached" }, people)).toBeUndefined();
    expect(
      workStartOf({ type: "owner-answer", requestId: 1, allowed: true, text: "ok" }, people),
    ).toBeUndefined();
  });
});
