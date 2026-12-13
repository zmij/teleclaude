import { describe, expect, it } from "vitest";
import {
  DEFAULT_WIDGET_TYPE,
  describeHoldings,
  NO_ATTACHMENTS,
  readAttachments,
  withBot,
  withDelegation,
  withOffline,
  withoutBot,
  withRoles,
  withTagOverrides,
  withTopicWatches,
  withWidgetHandler,
} from "../hooks/attachments.js";

describe("persisted attachments", () => {
  it("reads anything that is not this version's shape as no attachments", () => {
    for (const value of [
      undefined,
      null,
      3,
      "x",
      [],
      {},
      { version: 2, bots: {} },
      { version: 1 },
    ]) {
      expect(readAttachments(value)).toEqual(NO_ATTACHMENTS);
    }
  });

  it("keeps known parts and drops unknown or broken ones", () => {
    expect(
      readAttachments({
        version: 1,
        bots: {
          a: { delegation: { mode: "agent", model: "haiku", escalation: "tool", extra: 1 } },
          b: { delegation: { mode: "off" } },
          c: null,
          "": {},
        },
        other: true,
      }),
    ).toEqual({
      version: 1,
      bots: { a: { delegation: { mode: "delegate", model: "haiku", escalation: "tool" } }, b: {} },
    });
  });

  it("round-trips connect, delegate, undelegate and disconnect", () => {
    let state = withBot(NO_ATTACHMENTS, "a");
    state = withDelegation(state, "a", {
      mode: "triage",
      instructions: "be brief",
      replaceInstructions: true,
    });
    expect(readAttachments(JSON.parse(JSON.stringify(state)))).toEqual(state);
    // Connecting again keeps the delegation.
    expect(withBot(state, "a").bots.a?.delegation?.mode).toBe("triage");
    expect(withDelegation(state, "a", undefined).bots.a).toEqual({});
    expect(withoutBot(state, "a")).toEqual(NO_ATTACHMENTS);
  });

  it("remembers the session's offline rule (#225) and reads it back", () => {
    let state = withBot(NO_ATTACHMENTS, "a");
    state = withOffline(state, "a", "front-desk");
    expect(readAttachments(state).bots.a).toEqual({ offline: "front-desk" });
    expect(withOffline(state, "a", undefined).bots.a).toEqual({});
    expect(withOffline(NO_ATTACHMENTS, "a", "hold")).toEqual(NO_ATTACHMENTS);
    expect(readAttachments({ version: 1, bots: { a: { offline: "drop" } } }).bots.a).toEqual({});
  });

  it("remembers the session's roles as a person's command set them (roles)", () => {
    let state = withBot(NO_ATTACHMENTS, "a");
    state = withRoles(state, "a", ["front-desk", "designer"]);
    expect(readAttachments(state).bots.a).toEqual({ roles: ["front-desk", "designer"] });
    // Generic on purpose is kept, unlike none set.
    expect(readAttachments(withRoles(state, "a", [])).bots.a).toEqual({ roles: [] });
    expect(withRoles(state, "a", undefined).bots.a).toEqual({});
    expect(withRoles(NO_ATTACHMENTS, "a", ["designer"])).toEqual(NO_ATTACHMENTS);
    expect(readAttachments({ version: 1, bots: { a: { roles: ["Bad name"] } } }).bots.a).toEqual(
      {},
    );
  });

  it("reads front-desk capable from before roles as the front-desk role", () => {
    expect(readAttachments({ version: 1, bots: { a: { frontDesk: true } } }).bots.a).toEqual({
      roles: ["front-desk"],
    });
    expect(readAttachments({ version: 1, bots: { a: { frontDesk: false } } }).bots.a).toEqual({});
    expect(
      readAttachments({ version: 1, bots: { a: { frontDesk: true, roles: ["designer"] } } }).bots.a,
    ).toEqual({ roles: ["designer"] });
  });

  it("records no delegation for a bot the session is not attached to", () => {
    expect(withDelegation(NO_ATTACHMENTS, "a", { mode: "delegate" })).toEqual(NO_ATTACHMENTS);
  });

  it("remembers widget handlers per type next to the delegation, and reads them back", () => {
    let state = withBot(NO_ATTACHMENTS, "a");
    state = withDelegation(state, "a", { mode: "triage" });
    state = withWidgetHandler(state, "a", "clock", { route: "triage", instructions: "Time." });
    state = withWidgetHandler(state, "a", DEFAULT_WIDGET_TYPE, {
      route: "delegate",
      model: "haiku",
    });
    // Changing the delegation keeps the widget handlers, and the other way round.
    state = withDelegation(state, "a", undefined);
    expect(state.bots.a).toEqual({
      widgetHandlers: {
        clock: { route: "triage", instructions: "Time." },
        "*": { route: "delegate", model: "haiku" },
      },
    });
    expect(readAttachments(JSON.parse(JSON.stringify(state)))).toEqual(state);
    state = withWidgetHandler(state, "a", "clock", undefined);
    state = withWidgetHandler(state, "a", DEFAULT_WIDGET_TYPE, undefined);
    expect(state.bots.a).toEqual({});
    // Only for an attached bot; broken entries are dropped when read.
    expect(withWidgetHandler(state, "b", "clock", { route: "agent" })).toBe(state);
    expect(
      readAttachments({
        version: 1,
        bots: { a: { widgetHandlers: { "a b": { route: "agent" }, x: { route: "robot" } } } },
      }),
    ).toEqual({ version: 1, bots: { a: {} } });
  });

  it("remembers a session's changes to the watched tags", () => {
    let state = withBot(NO_ATTACHMENTS, "a");
    state = withTagOverrides(state, "a", [
      { tag: "bug", watch: { route: "delegate", model: "haiku", retention: "3d" } },
      { tag: "log" },
    ]);
    expect(readAttachments(JSON.parse(JSON.stringify(state)))).toEqual(state);
    expect(withTagOverrides(state, "a", []).bots.a).toEqual({});
    expect(withTagOverrides(state, "b", [{ tag: "x" }])).toBe(state);
    expect(
      readAttachments({
        version: 1,
        bots: { a: { tagOverrides: [{ tag: "bad tag" }, { tag: "ok", watch: [1] }, 5] } },
      }),
    ).toEqual({ version: 1, bots: { a: { tagOverrides: [{ tag: "ok" }] } } });
  });

  it("remembers the forum topics a session watches", () => {
    let state = withBot(NO_ATTACHMENTS, "a");
    state = withTopicWatches(state, "a", [
      { chat: -100, topic: 3, route: "triage", from: "allowed" },
      { chat: -100, topic: 4 },
    ]);
    expect(readAttachments(JSON.parse(JSON.stringify(state)))).toEqual(state);
    expect(withTopicWatches(state, "a", []).bots.a).toEqual({});
    expect(withTopicWatches(state, "b", [{ chat: -1, topic: 1 }])).toBe(state);
    expect(
      readAttachments({
        version: 1,
        bots: {
          a: { topicWatches: [{ chat: "x", topic: 1 }, { chat: -1 }, 5, { chat: -1, topic: 2 }] },
        },
      }),
    ).toEqual({ version: 1, bots: { a: { topicWatches: [{ chat: -1, topic: 2 }] } } });
  });

  it("reads the names from before the shared route vocabulary as their new names", () => {
    expect(
      readAttachments({
        version: 1,
        bots: {
          a: {
            delegation: { mode: "agent+triage", model: "haiku" },
            widgetHandlers: { "*": { mode: "session" }, clock: { mode: "agent" } },
            tagOverrides: [
              { tag: "bug", watch: { to: "agent", model: "haiku" } },
              { tag: "idea", watch: { to: "session" } },
            ],
          },
        },
      }),
    ).toEqual({
      version: 1,
      bots: {
        a: {
          delegation: { mode: "delegate+triage", model: "haiku" },
          widgetHandlers: { "*": { route: "agent" }, clock: { route: "delegate" } },
          tagOverrides: [
            { tag: "bug", watch: { route: "delegate", model: "haiku" } },
            { tag: "idea", watch: { route: "agent" } },
          ],
        },
      },
    });
  });
});

describe("what a session holds (#225)", () => {
  it("says nothing without an attached bot", () => {
    expect(describeHoldings([])).toBeUndefined();
  });

  it("lists each bot's identity and subscriptions", () => {
    const text = describeHoldings([
      {
        bot: "my_bot",
        identity: { id: "0190a0b0-0000-7000-8000-000000000001", name: "api" },
        entry: {
          tagOverrides: [{ tag: "bug", watch: { route: "delegate" } }, { tag: "idea" }],
          topicWatches: [{ chat: -100, topic: 7 }],
          delegation: { mode: "triage" },
          widgetHandlers: { [DEFAULT_WIDGET_TYPE]: { route: "agent" } },
        },
      },
      { bot: "other_bot", entry: {} },
    ]);
    expect(text).toContain('- my_bot as "api" (identity 0190a0b0-0000-7000-8000-000000000001):');
    expect(text).toContain("  watches #bug (to delegate)");
    expect(text).toContain("  stopped watching #idea");
    expect(text).toContain("  watches topic 7 in chat -100");
    expect(text).toContain("  delegates routine messages (triage)");
    expect(text).toContain("  widget requests go to agent");
    expect(text).toContain("- other_bot:\n  nothing beyond the attachment");
  });
});
