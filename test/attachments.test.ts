import { describe, expect, it } from "vitest";
import {
  NO_ATTACHMENTS,
  readAttachments,
  withBot,
  withDelegation,
  withoutBot,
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
});
