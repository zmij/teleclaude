import { describe, expect, it } from "vitest";
import {
  DEFAULT_WIDGET_TYPE,
  NO_ATTACHMENTS,
  readAttachments,
  withBot,
  withDelegation,
  withoutBot,
  withTagOverrides,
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
      bots: { a: { delegation: { mode: "agent", model: "haiku", escalation: "tool" } }, b: {} },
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

  it("records no delegation for a bot the session is not attached to", () => {
    expect(withDelegation(NO_ATTACHMENTS, "a", { mode: "agent" })).toEqual(NO_ATTACHMENTS);
  });

  it("remembers widget handlers per type next to the delegation, and reads them back", () => {
    let state = withBot(NO_ATTACHMENTS, "a");
    state = withDelegation(state, "a", { mode: "triage" });
    state = withWidgetHandler(state, "a", "clock", { mode: "triage", instructions: "Time." });
    state = withWidgetHandler(state, "a", DEFAULT_WIDGET_TYPE, { mode: "agent", model: "haiku" });
    // Changing the delegation keeps the widget handlers, and the other way round.
    state = withDelegation(state, "a", undefined);
    expect(state.bots.a).toEqual({
      widgetHandlers: {
        clock: { mode: "triage", instructions: "Time." },
        "*": { mode: "agent", model: "haiku" },
      },
    });
    expect(readAttachments(JSON.parse(JSON.stringify(state)))).toEqual(state);
    state = withWidgetHandler(state, "a", "clock", undefined);
    state = withWidgetHandler(state, "a", DEFAULT_WIDGET_TYPE, undefined);
    expect(state.bots.a).toEqual({});
    // Only for an attached bot; broken entries are dropped when read.
    expect(withWidgetHandler(state, "b", "clock", { mode: "session" })).toBe(state);
    expect(
      readAttachments({
        version: 1,
        bots: { a: { widgetHandlers: { "a b": { mode: "agent" }, x: { mode: "robot" } } } },
      }),
    ).toEqual({ version: 1, bots: { a: {} } });
  });

  it("remembers a session's changes to the watched tags", () => {
    let state = withBot(NO_ATTACHMENTS, "a");
    state = withTagOverrides(state, "a", [
      { tag: "bug", watch: { to: "agent", model: "haiku", retention: "3d" } },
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
});
