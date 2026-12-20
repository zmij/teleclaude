import { describe, expect, it } from "vitest";
import type { MessagePayload, RoutedEvent, SessionEvent } from "../shared/protocol.js";
import { type PeopleLookup, workRoleOf, workStartOf } from "./work-attribution.js";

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
    // The watch is named as metering names it: grants are keyed on it.
    expect(kind(github("webhook"))).toEqual({
      kind: "trigger",
      trigger: "github-webhook",
      watch: "github:a/b",
    });
    expect(kind(github("poll"))).toEqual({
      kind: "trigger",
      trigger: "github-poll",
      watch: "github:a/b",
    });
    expect(kind(github())).toEqual({
      kind: "trigger",
      trigger: "github-poll",
      watch: "github:a/b",
    });
    expect(
      kind({
        type: "watch-event",
        watch: { source: "feeds", target: "news", route: "agent" },
        event: { source: "feeds", target: "news", at: 1, summary: "x" },
      }),
    ).toEqual({ kind: "trigger", trigger: "event-source", watch: "feeds:news" });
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

  it("attributes a timer's fire to whom its setter worked for, and a closed poll to its origin", () => {
    const fire = {
      type: "timer" as const,
      id: "tm-1",
      setBy: { kind: "session" as const, identity: "i", name: "a" },
      setAt: 1,
      scheduledFor: 2,
      firedAt: 2,
    };
    // A fire from before the record starts nothing, as before.
    expect(workStartOf(fire, people)).toBeUndefined();
    expect(
      workStartOf({ ...fire, attribution: { kind: "person", id: 300, access: "dm" } }, people),
    ).toEqual({ start: { kind: "person", id: 300, access: "dm", timer: "tm-1" } });
    expect(workStartOf({ ...fire, attribution: { kind: "unknown" } }, people)).toEqual({
      start: { kind: "unknown", timer: "tm-1" },
    });
    const poll = {
      type: "poll-closed" as const,
      poll: {
        id: "p",
        chatId: 1,
        messageId: 2,
        question: "?",
        type: "regular" as const,
        anonymous: false,
        multipleAnswers: false,
        options: [],
        totalVoters: 0,
        createdAt: 1,
        notifyVotes: false,
        voters: [],
      },
      reason: "timer" as const,
    };
    expect(workStartOf(poll, people)).toEqual({
      start: { kind: "trigger", trigger: "poll-closed" },
    });
    expect(
      workStartOf({ ...poll, attribution: { kind: "person", id: 300, access: "dm" } }, people),
    ).toEqual({ start: { kind: "person", id: 300, access: "dm" } });
  });

  it("names the role the work is for", () => {
    const message = {
      type: "message" as const,
      text: "hi",
      from: { id: 300 },
      chat: { id: 300, type: "private" },
      messageId: 1,
    } as unknown as RoutedEvent;
    expect(workRoleOf(message)).toBeUndefined();
    expect(workRoleOf({ ...message, asRole: "artist" } as RoutedEvent)).toBe("artist");
    expect(workRoleOf({ ...message, role: "critic" } as RoutedEvent)).toBe("critic");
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
